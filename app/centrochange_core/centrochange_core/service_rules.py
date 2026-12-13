"""Validation shared by catalogue settings and release acceptance."""

import re
from datetime import time
from decimal import Decimal, InvalidOperation


def check(value):
    if str(value) not in ("0", "1", "True", "False"):
        raise ValueError("Stato non valido.")
    return int(str(value) in ("1", "True"))


def service_values(duration, price, color):
    if not re.fullmatch(r"[1-9]\d{0,3}", str(duration)) or int(duration) > 1440:
        raise ValueError("La durata deve essere espressa in minuti interi tra 1 e 1440.")
    try:
        amount = Decimal(str(price))
    except (InvalidOperation, ValueError):
        raise ValueError("Indica un prezzo valido.") from None
    if not amount.is_finite() or not 0 <= amount <= 99999999 or amount != amount.quantize(Decimal("0.01")):
        raise ValueError("Il prezzo in euro deve essere positivo o zero, con al massimo due decimali.")
    if not isinstance(color, str) or not re.fullmatch("#[0-9A-Fa-f]{6}", color):
        raise ValueError("Seleziona un colore valido.")
    return int(duration), amount, color.upper()


def opening_hours(rows):
    if not isinstance(rows, list) or len(rows) > 100:
        raise ValueError("Orari di apertura non validi.")
    normalized = []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"weekday", "start", "end"}:
            raise ValueError("Indica giorno, ora di apertura e ora di chiusura.")
        if not re.fullmatch("[0-6]", str(row["weekday"])):
            raise ValueError("Giorno della settimana non valido.")
        try:
            if not all(re.fullmatch(r"\d{2}:\d{2}", str(row[key])) for key in ("start", "end")):
                raise ValueError
            start, end = [time.fromisoformat(row[key]) for key in ("start", "end")]
        except (ValueError, TypeError):
            raise ValueError("Utilizza orari nel formato HH:MM.") from None
        if start >= end:
            raise ValueError("La chiusura deve seguire l'apertura nello stesso giorno.")
        normalized.append((int(row["weekday"]), start, end))
    normalized.sort()
    for previous, following in zip(normalized, normalized[1:]):
        if previous[0] == following[0] and previous[2] > following[1]:
            raise ValueError("Gli orari della stessa sede non possono sovrapporsi.")
    return normalized
