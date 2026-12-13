# Centro Change — Architecture

Frappe/ERPNext/Marley are the authoritative backend; Premium React is the single client-facing management interface. This document describes component responsibilities, not the live release. See [current decisions](docs/DECISIONS.md) and [operational status](docs/STATUS.md) for requirements, candidate gaps and verification.

The Vite application under `frontend/premium` builds separate workspace and public booking entry points. Frappe serves them from the same Site and supplies the workspace session and CSRF token. React calls the same-origin domain APIs. The scoped archive exposes five catalogues and four financial document lists. Patient and practitioner records open in their dedicated views.

Branch represents a physical location on the same Frappe Site and database. Branch opening hours intersect native practitioner schedules. Each Patient Appointment stores its location, duration and price. The service editor writes Appointment Type, its selling Item, Item Price and center eligibility in one transaction. Patient residential address fields accept partial input and are separate from the billing Customer. [Product contract #211](https://github.com/2008hitch-afk/centrochange_core/issues/211).

## Native ownership

Frappe owns authentication, User/Role primitives, permission hooks, private File storage, Communication/Notification Log, scheduler/queues and native backup. ERPNext owns Company, Customer, Supplier, Account, Cost Center, Item/Item Price/Price List, Mode of Payment, Sales Invoice, Purchase Invoice, Payment Entry, Bank/Bank Account/Bank Transaction, GL and Payment Ledger. Marley Healthcare owns the central Patient, Healthcare Practitioner identity, canonical Patient Appointment, Practitioner Schedule and Practitioner Availability. Branch is the shared center registry; explicit native Cost Center/Company mappings carry accounting context.

No upstream core is patched. Supported doctype mixins, events, permission queries and whitelisted-method overrides implement the required guards in `centrochange_core`. The candidate image pins its upstream base and application commits in [Dockerfile.single-stack-full](infra/Dockerfile.single-stack-full). The [source manifest](infra/full-single-stack-manifest.json) records the application hashes. The [UAT maintenance runbook](infra/README.md) identifies the installed topology and image checks.

## Operational extensions

- `security`: center membership, patient/practitioner assignment, replacement/reassignment/offboarding, current transactional reads, minimal append-only audit and direct/API/export/report/session guards. Native identity is reused through exact UID discovery and explicit audited assignment. DEV intake accepts fictional inputs and freezes a payload-bound retry key.
- `scheduling`: native appointment booking/move/cancel, recurring availability and exceptions, patient/practitioner overlap prevention, serialized concurrent mutation, fixed public Marco/Francesca first-meeting ingress and backend-only subsequent sessions. Item Price is resolved on the Europe/Rome booking date; service/price/currency/duration snapshots stay immutable through catalog changes and rescheduling.
- `operations`: organizational notes separate from author-only clinical notes; native appointment closure/disposition extensions; append-only operational settlements and package grant/reserve/consume/release/correct/adjust events. Exactly 48 elapsed hours is timely. 21:00 reminder and next-day 07:00 lock use Europe/Rome boundaries, retry-safe catch-up and synchronous lock enforcement. Native internal notifications are delivered by real workers.

Operational paid status is an audited fact, not accounting settlement. Package balance derives from its ledger; it is not a second money ledger. No package sale price is inferred from unit count and service tariff. Native shared Patient fields are not a clinical-note store. Management/Secretariat/Finance/Accountant do not inherit private-note access.

## Finance/Admin extensions

ERPNext owns the accounting records. A Sales Invoice Item links to the immutable economic source of its appointment. Patient payments use the fiscal Customer, scoped dimensions and native Payment Entries. A previous operational receipt maps to at most one payment. Allocation to a later invoice reuses that payment. Professional authorizations select performed appointments under effective terms and a reasoned decision. A published statement links to the received Purchase Invoice. The professional's personal area derives the identity from the authenticated user.

Manual entry, uploaded XML, PDF and the synthetic PEC adapter use one private incoming-invoice review process. An original can arrive by multiple channels. The review links the supplier, expense accounts and cost centers before posting. The dashboard reads invoice lines, native payments, receipts and compensation decisions and records the sources of each metric. Shared costs remain a separate dimension.

The pre-delivery Site uses guarded synthetic accounting. The native test print format renders the document's own company, fiscal party, rates and payment values. Banking reconciliation is outside the product scope. Real PEC and fiscal transmissions remain deferred. [Finance scope](https://github.com/2008hitch-afk/centrochange_core/issues/215).

## Separate fiscal adapters

SdI and TS have separate provider-neutral simulated adapters. Private immutable transactions/payloads and append-only attempts retain source/document versions, request hashes, actor provenance, normalized states, synthetic protocols/receipts and bounded retry classification. Real short workers execute simulations; replay and recovery do not duplicate attempts. Accepted correction descendants resolve unresolved administrative ancestors without rewriting history.

TS separately retains exact source/invoice/patient, explicit fictional expense classification, opposition and subject/transmitter snapshots. Missing/unverified inputs remain pending and cannot submit. Management may record explicit synthetic eligibility for DEV tests. TS never calls SdI. Commercialista verification, final real fiscal population/correction responsibilities, SdI route, TS subject/transmitter/credentials and production activation remain gates.

## Interfaces and runtime

Premium React composes guarded Frappe APIs; native Frappe login and technical-only Desk remain available. Public first-meeting ingress is separate; verify actual route/configuration against the installed release. Browser controls never substitute for server authorization. Finance responses from an older request/center/view cannot overwrite the current view.

The isolated `centrochange-dev` Compose project uses pinned images/apps, localhost HTTP, private DB/Redis networks and four dedicated named volumes. Fresh bootstrap completes native ERPNext setup, installs all apps, migrates, builds/exposes assets and starts backend, frontend, scheduler, two workers and WebSocket. The final candidate uses a committed image without source binds; the separately versioned development overlay is only for development/debugging. Empty-volume database startup has an initial health grace period and becomes healthy as soon as checks succeed.

## Verification and boundaries

Versioned direct, actual HTTP and pinned Playwright harnesses exercise nonempty authorized/unauthorized paths, concurrency, native money trace, corrections, privacy, idempotency and worker execution. Direct fixtures fully roll back and clear callbacks; HTTP/browser fixtures use exact synthetic ownership cleanup. Source-byte parity, fresh runtime snapshots and destroy/recreate equivalence are separate evidence. Native backup is encrypted/integrity checked outside Git; specific restore evidence does not establish full disaster-recovery or upgrade readiness.

DEV/test use synthetic data only. Real data, real fiscal transmissions and production require specific authorization and verification. Technical controls alone are not a compliance certification.
