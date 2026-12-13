"""Internal availability projected from the same native records used at booking."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import frappe
from frappe.utils import flt, get_time, getdate

from centrochange_core.security.guards import current_rows
from centrochange_core.service_settings import opening_intervals, service_available
from centrochange_core.scheduling.booking import snapshot


ROME = ZoneInfo('Europe/Rome')


def _valid_local_interval(start, end):
    return (start.replace(tzinfo=ROME, fold=0).utcoffset() == start.replace(tzinfo=ROME, fold=1).utcoffset()
            and end.replace(tzinfo=ROME, fold=0).utcoffset() == end.replace(tzinfo=ROME, fold=1).utcoffset()
            and end.replace(tzinfo=ROME).astimezone(timezone.utc)
            - start.replace(tzinfo=ROME).astimezone(timezone.utc) == end - start)


def free_windows(start, end, busy):
    """Subtract sorted, possibly overlapping unavailabilities from one native shift."""
    for other_start, other_end in busy:
        if other_end <= start:
            continue
        if other_start >= end:
            break
        if start < other_start:
            yield start, other_start
        start = max(start, other_end)
        if start >= end:
            return
    if start < end:
        yield start, end


def _starts(start, end, durations, now):
    # Anchor cells to the opening/shift or the end of the actual conflict,
    # including a booking/absence from another location.
    if start.second or start.microsecond:
        start = start.replace(second=0, microsecond=0) + timedelta(minutes=1)
    step = timedelta(minutes=min(durations.values()))
    while start + step <= end:
        if start > now:
            services = [name for name, duration in durations.items()
                        if start + timedelta(minutes=duration) <= end
                        and _valid_local_interval(start, start + timedelta(minutes=duration))]
            if services:
                yield start, services
        start += step


def _busy_intervals(practitioners, start, end):
    busy = defaultdict(list)
    appointments = current_rows('Patient Appointment', {
        'practitioner': ['in', practitioners], 'appointment_date': ['between', [start, end]],
        'status': ['!=', 'Cancelled']},
        fields=['practitioner', 'appointment_date', 'appointment_time', 'duration'])
    for row in appointments:
        at = datetime.combine(getdate(row.appointment_date), get_time(row.appointment_time))
        busy[row.practitioner].append((at, at + timedelta(minutes=flt(row.duration))))
    # As in validate_slot, a recurring absence with no supported expansion
    # prevents booking for this practitioner until the scheduler can interpret it.
    recurring = set()
    for row in current_rows('Practitioner Availability', {'scope_type': 'Healthcare Practitioner',
            'scope': ['in', practitioners], 'type': 'Unavailable', 'docstatus': 1},
            fields=['scope', 'start_date', 'end_date', 'start_time', 'end_time', 'repeat']):
        if row.repeat != 'Never':
            recurring.add(row.scope)
        else:
            busy[row.scope].append((datetime.combine(getdate(row.start_date), get_time(row.start_time)),
                datetime.combine(getdate(row.end_date or row.start_date), get_time(row.end_time))))
    for windows in busy.values():
        windows.sort()
    return busy, recurring


def bookable_slots(resources, start, end):
    selected = {row['name']: row['centers'] for row in resources}
    if not selected:
        return []
    practitioners = list(selected)
    centers = sorted({center for allowed in selected.values() for center in allowed})
    schedules = {row.name: (row.cc_practitioner, row.cc_center) for row in current_rows(
        'Practitioner Schedule', {'cc_practitioner': ['in', practitioners], 'cc_center': ['in', centers],
        'disabled': 0}, fields=['name', 'cc_practitioner', 'cc_center'])
        if row.cc_center in selected[row.cc_practitioner]}
    if not schedules:
        return []
    shifts = defaultdict(list)
    for row in current_rows('Healthcare Schedule Time Slot', {'parenttype': 'Practitioner Schedule',
            'parentfield': 'time_slots', 'parent': ['in', list(schedules)]},
            fields=['parent', 'day', 'from_time', 'to_time']):
        shifts[(*schedules[row.parent], row.day)].append((get_time(row.from_time), get_time(row.to_time)))
    busy, recurring = _busy_intervals(practitioners, start, end)
    now = datetime.now(ROME).replace(tzinfo=None)
    days = [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
    slots = {}
    for center in centers:
        durations = {}
        for service in sorted(set(current_rows('CC Center Service', {'center': center, 'enabled': 1},
                                               pluck='appointment_type'))):
            try:
                duration = int(snapshot(service, center)['duration'])
            except (frappe.ValidationError, frappe.DoesNotExistError):
                continue  # Incomplete catalog entries cannot be booked.
            if duration > 0:
                durations[service] = duration
        hours = {day: opening_intervals(center, day) for day in days}
        for practitioner, allowed_centers in selected.items():
            if center not in allowed_centers or practitioner in recurring:
                continue
            eligible = {name: duration for name, duration in durations.items()
                        if service_available(name, center, practitioner)}
            if not eligible:
                continue
            for day in days:
                for shift_start, shift_end in shifts[practitioner, center, day.strftime('%A')]:
                    opening = hours[day] if hours[day] is not None else [(shift_start, shift_end)]
                    for opens, closes in opening:
                        first = datetime.combine(day, max(opens, shift_start))
                        last = datetime.combine(day, min(closes, shift_end))
                        for free_start, free_end in free_windows(first, last, busy[practitioner]):
                            for at, choices in _starts(free_start, free_end, eligible, now):
                                key = (at, practitioner, center)
                                slots.setdefault(key, set()).update(choices)
    return [{'center': center, 'practitioner': practitioner, 'appointment_date': str(at.date()),
             'appointment_time': at.strftime('%H:%M'), 'services': sorted(choices)}
            for (at, practitioner, center), choices in sorted(slots.items())]
