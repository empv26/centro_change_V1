# Centro Change — Classificazione tecnica delle capability

Questa tabella conserva i 40 ID di valutazione tecnica e i criteri di prova. Il contratto funzionale vigente è in [DECISIONS.md](DECISIONS.md); implementazione e accettazione sono tracciate in [STATUS.md](STATUS.md) e nella [matrice CSV](qa/FUNCTIONAL-COVERAGE-DETAIL.csv). Le classificazioni non sono una certificazione del prodotto installato. I candidati/fallback elencati non costituiscono autorizzazioni o un secondo modello dati.

## Capability

| ID | Capability | Candidati native / extension / app | Custom candidate/fallback | Test obbligatori principali | Classificazione tecnica di valutazione |
|---|---|---|---|---|---|
| CC-CAP-001 | Runtime foundation e isolamento DEV | Frappe/ERPNext container pattern; Docker Compose | infra Centro Change dedicata | versioni, rebuild, restart, network/volume isolation, no cross-project impact | **CONFIGURATION** |
| CC-CAP-002 | Identita professionista | User, Employee; Marley `Healthcare Practitioner`; eventuale Sales Person solo proiezione | `CC Professional` se il fit nativo/app e insufficiente | identity mapping, permission scope, disable/reassignment, list/direct/API | **EXTENSION** |
| CC-CAP-003 | Anagrafica paziente | Contact/Customer dove semanticamente corretti; Marley `Patient` | `CC Patient` o extension fields se necessario | identity semantics, codice fiscale/UID, CRUD, privacy, direct/API/report/export | **EXTENSION** |
| CC-CAP-004 | Assegnazione paziente-professionista | Frappe User Permission / DocShare / supported permission hooks; Marley relations se pertinenti | assignment model + permission hooks in `centrochange_core` | own/cross patient, reassignment, revoke, list/direct/API/report/export/query | **EXTENSION** |
| CC-CAP-005 | Segregazione appuntamenti per professionista | Frappe permissions/User Permission; Marley `Patient Appointment` | custom permission layer o custom appointment | list own/cross, direct read/write, API, report/export, reassignment | **EXTENSION** |
| CC-CAP-006 | Appuntamento/seduta | ERPNext/Frappe scheduling primitives; Marley `Patient Appointment` | `CC Appointment/Session` se semantica insufficiente | create/update/move/cancel, lifecycle, history, required fields, extension fit | **CONFIGURATION** |
| CC-CAP-007 | Disponibilita professionista | Marley `Practitioner Availability` / schedules | custom availability model | recurring availability, exception/absence, timezone, access scope, edit history | **EXTENSION** |
| CC-CAP-008 | No double booking / slot concurrency | native appointment validation where available | transactional lock/constraint in `centrochange_core` | concurrent booking, retry, stale slot, move collision, idempotence | **EXTENSION** |
| CC-CAP-009 | Primo incontro pubblico solo Marco/Francesca | Website/Builder + native scheduling filters; Marley portal if fit | custom booking endpoint/rule | public eligibility, allowed practitioners, race condition, abuse/input validation | **EXTENSION** |
| CC-CAP-010 | Sedute successive solo backend | Desk/role permissions / workflow | custom server-side transition/rule | public route denial, backend allow, API bypass attempts | **EXTENSION** |
| CC-CAP-011 | Prestazioni / catalogo servizi | Item, Item Group | custom service metadata only if needed | semantics, active/inactive, duration linkage, reporting compatibility | **EXTENSION** |
| CC-CAP-012 | Prezzi | Item Price / Price List | custom pricing rule only where native fit fails | effective price, historical changes, role access, future accounting compatibility | **CONFIGURATION** |
| CC-CAP-013 | Snapshot storico servizio/durata/prezzo sulla seduta | supported custom fields / snapshot on native appointment | fields/doctype in `centrochange_core` | price/duration changes after booking, historical immutability, audit | **EXTENSION** |
| CC-CAP-014 | Incasso operativo e settlement | Mode of Payment come riferimento | CC Settlement / CC Operational Receipt, allocazioni | pagamenti parziali/multi-seduta, replay, correzioni, ACL, nessun posting contabile automatico | **EXTENSION** |
| CC-CAP-015 | Percorso fatture/pagamenti/contabilità | Sales Invoice, Payment Entry, Payment Ledger | bridge con fonti economiche e incassi | mapping, idempotenza, storno, integrità contabile, nessun auto-post | **Da riconciliare con Finance/Admin e contratto vigente** |
| CC-CAP-016 | Pacchetti | Product Bundle / Subscription evaluated for semantic fit | `CC Package Template`, `CC Patient Package`, `CC Package Ledger` | reserve/release/consume/adjust, concurrency, idempotence, correction/audit | **CUSTOM** |
| CC-CAP-017 | Note organizzative | native Communication/comment mechanisms evaluated | `CC Organizational Note` | secretary access, professional access, API/report/export/direct, audit | **CONFIGURATION** |
| CC-CAP-018 | Note professionali riservate | native/private record mechanisms; Marley clinical records evaluated | `CC Professional Note` | secretary denial, assigned professional scope, API/report/export/direct/query leak tests | **CUSTOM** |
| CC-CAP-019 | Scheda paziente unificata | Desk/Form/dashboard composition; Marley patient views | custom workspace/page if needed | data aggregation, permission inheritance, performance, leakage between sections | **EXTENSION** |
| CC-CAP-020 | Patient history / clinical feed | Marley patient history endpoints | guarded extension or custom feed | assigned/cross patient, endpoint arguments, list/direct/API, non-empty fixtures, permission bypass | **EXTENSION** |
| CC-CAP-021 | Patient progress / clinical analytics | Marley patient progress methods | guarded extension/custom analytics | cross-patient reads, SQL/get_all paths, empty/non-empty fixtures, report/export consistency | **DEFERRED / EXCLUDE FROM CURRENT SURFACE** |
| CC-CAP-022 | Chiusura giornaliera sedute | Frappe scheduler/queue/workflow primitives | `CC Session Closure` | Pending/Closed/Auto Locked/Reopened, retries, idempotence, permissions, audit | **EXTENSION** |
| CC-CAP-023 | Reminder 21:00 | Notification/email + scheduler | scheduled job in `centrochange_core` | only pending sessions, duplicate prevention, retry, timezone, delivery failure | **EXTENSION** |
| CC-CAP-024 | Auto-lock 07:00 giorno successivo | scheduler/workflow extension | custom scheduled rule | boundary time, retries, idempotence, lock enforcement server-side | **EXTENSION** |
| CC-CAP-025 | Regola 48h | workflow/permission extension if fit | centralized business rule | exact boundary, timezone, override roles, API bypass, audit | **EXTENSION** |
| CC-CAP-026 | Sblocco/correzione chiusure | Role Permission / Workflow | custom correction action | authorized roles only, immutable audit, repeated corrections, direct/API | **EXTENSION** |
| CC-CAP-027 | Email / Communication / Notification | Frappe Email Account, Communication, Notification | custom templates/jobs only if required | permissions, retry, duplicate prevention, failure visibility, no secret leakage | **EXTENSION** |
| CC-CAP-028 | Reporting operativo | native Report infrastructure | custom Script/Query Report | correctness, role filtering, assigned-patient isolation, performance | **CUSTOM** |
| CC-CAP-029 | Export/print/email document surfaces | Frappe print/export/email infrastructure | explicit server-side guards/extensions | same permission boundary as UI/direct access; hidden-field/data leakage | **CONFIGURATION** |
| CC-CAP-030 | Dashboard direzionale | native dashboard/report/chart | custom dashboard | aggregate correctness, role scope, privacy, performance | **CUSTOM** |
| CC-CAP-031 | Sito pubblico branded | Frappe Website / Builder | custom blocks/pages | reproducible build, Git versionability, responsive UX, no admin leakage | **DEFERRED / EXCLUDE FROM CURRENT SURFACE** |
| CC-CAP-032 | Builder/Git reproducibility | Builder supported workflow and pinned source | custom build/deploy automation | rebuild from clean state, asset parity, version pinning, upgrade path | **DEFERRED / EXCLUDE FROM CURRENT SURFACE** |
| CC-CAP-033 | Permission model generale | Frappe Role Permission, User Permission, DocShare, supported hooks | centralized `centrochange_core` permission logic | list/direct/API/report/export/query, reassignment, cache, strict user permissions | **CUSTOM** |
| CC-CAP-034 | Audit business | Version/audit facilities where sufficient | custom immutable audit events | actor/time/before-after, protected access, correction trail, export restrictions | **CUSTOM** |
| CC-CAP-035 | Backup | bench/native DB+files backup primitives | orchestration/runbook only | DB + public/private files + config, encryption/location policy, failure handling | **CONFIGURATION** |
| CC-CAP-036 | Restore / disaster recovery | bench restore primitives | automated isolated restore procedure | clean-environment restore, version compatibility, integrity checks, measured RTO evidence | **DEFERRED / EXCLUDE FROM CURRENT SURFACE** |
| CC-CAP-037 | Upgrade/migration safety | pinned upstream versions + Frappe migrations | migration code in `centrochange_core` | clean upgrade rehearsal, schema migration, regression suite, rollback strategy | **DEFERRED / EXCLUDE FROM CURRENT SURFACE** |
| CC-CAP-038 | API/web endpoint authorization | Frappe whitelisted/REST permission mechanisms; app endpoints | wrappers/guards in `centrochange_core` | caller-controlled IDs, cross-user reads/writes, get_all/sql bypass, error behavior | **CUSTOM** |
| CC-CAP-039 | Direct/query/report leakage regression suite | native permission-aware APIs where applicable | test/guard layer | REST, URL direct, List, Report, export, custom query, app endpoints | **CUSTOM** |
| CC-CAP-040 | Operational deploy reproducibility | Compose + pinned images/apps | deploy scripts/runbook | fresh build/start, migrate, health checks, rollback, no manual container patching | **CUSTOM** |

## Criteri e verifiche
Quando una capability tocca dati o autorizzazioni, i test devono considerare, se applicabili:

- Desk/UI;
- List View;
- direct document access;
- REST/API;
- whitelisted/app endpoints;
- Report;
- export;
- print/email;
- custom query/query builder;
- raw/get_all/SQL paths usati da app;
- permission state dopo reassignment/revocation;
- cache/session effects.

La UI nascosta non e un controllo di sicurezza.

## 7. Completeness gate

Una capability non puo essere proposta come `PROVEN NATIVE`, `CONFIGURATION`, `EXTENSION` o `CUSTOM` finche non sono compilati, ove pertinenti:

```text
[ ] requisito/semantica chiariti
[ ] candidati native identificati
[ ] extension supportate identificate
[ ] app pertinente valutata
[ ] custom fallback definito
[ ] criteri qualita/UX valutati
[ ] security surfaces valutate
[ ] runtime evidence presente
[ ] concurrency/idempotence testata se pertinente
[ ] reporting/export/API testati se pertinenti
[ ] upgrade/maintenance risk valutato
[ ] cleanup/rollback verificato per test mutanti
[ ] unknown residui dichiarati
[ ] raccomandazione separata dalla decisione finale
```

Se una voce non e applicabile deve essere marcata `N/A` con motivazione, non semplicemente omessa.

## 8. Regola di copertura

Il testlab deve poter produrre, per ogni `CC-CAP-NNN`, un indice di task/result/evidence. Una review periodica deve segnalare:

- capability senza test ma con runtime validation richiesta;
- capability con test `NON_PROBATIVE` non sostituiti da evidenza utile;
- capability con `FAIL/PARTIAL` senza decisione o mitigazione proposta;
- decisioni senza evidence reference;
- test mutanti senza cleanup verificato;
- nuove funzioni introdotte nel prodotto senza capability ID associato.

La fonte delle prove tecniche è il repository [centrochange-testlab](https://github.com/2008hitch-afk/centrochange-testlab), coordinator #56 e prove indicizzate per CC-CAP, oltre alla matrice CSV. Rivalutare un esito solo con evidenza pertinente alla versione pinned. Non duplicare decisioni o stato operativo in questo documento.
