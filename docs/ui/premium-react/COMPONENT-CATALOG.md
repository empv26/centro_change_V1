# Componenti della Premium

Il frontend React usa la sessione Frappe del Site. Le superfici condividono controlli, tipografia e stati di errore. I colori e gli spazi di riferimento sono nei [token](DESIGN-TOKENS.md).

| Area | Componenti sorgente in `frontend/premium/src/` | Responsabilità |
|---|---|---|
| Controlli condivisi | `ui.tsx`, `style.css` | Campi data e ora, dialoghi, feedback, indicatori e pannelli espandibili da tastiera |
| Navigazione e agenda | `main.tsx`, `views.tsx`, `day_slots.tsx`, `week_grid.tsx` | Navigazione per ruolo, disponibilità e prenotazione contestuale in vista giorno e settimana |
| Scheda paziente | `patient_detail.tsx`, `patient_assignments.tsx`, `patient_billing.tsx`, `patient_packages.tsx`, `note_history.tsx` | Anagrafica, assegnazioni, pagamenti, pacchetti e consultazione autorizzata delle note |
| Direzione e professionisti | `availability_view.tsx`, `service_settings.tsx`, `compensation.tsx`, `day_closure.tsx` | Disponibilità, servizi, sedi, compensi e chiusura delle sedute |
| Finanza | `finance_workspace.tsx`, `finance_reports.tsx`, `supplier_intake.tsx`, `invoice_settings.tsx` | Rubrica professionisti e fornitori, incassi, fatture ricevute, report e impostazioni amministrative |
| Archivi, azioni e audit | `scoped_archive.tsx`, `master_archive.tsx`, `audit_log.tsx`, `api.ts` | Ricerca e dettaglio entro i permessi del backend, gestione degli esiti e tracciabilità |
| Primo incontro | `public.tsx`, `first_meeting.tsx` | Modalità, direttore, slot disponibile, dati facoltativi e conferma pubblica |

Le [immagini sintetiche di riferimento](../../evidence/collaudo-owner-222) mostrano il comportamento collaudato di pulsanti, pannelli, agenda e notifiche su desktop e mobile. React Big Calendar, Lucide e le dipendenze della UI sono versionati nel [lockfile](../../../frontend/premium/package-lock.json).
