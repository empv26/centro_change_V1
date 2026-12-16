# Centro Change — Copertura funzionale

La [matrice CSV](FUNCTIONAL-COVERAGE-DETAIL.csv) è il registro puntuale dei 110 requisiti: ID, scope, interfaccia, API, backend, fonte dati, ruoli, prove, stato tecnico, Issue, gap e Owner. [DECISIONS.md](../DECISIONS.md) contiene le regole vigenti; [STATUS.md](../STATUS.md) contiene lo stato consolidato e le lacune correnti.

Il [mandato Finance #215](https://github.com/2008hitch-afk/centrochange_core/issues/215) sostituisce le precedenti regole su fatturazione, soglie compensi e banca. Gli ID Finance aggiornati riportano scenari nativi e gap residui. PEC, TS e SdI reali restano rinviati. La ricevuta del rilascio, il commit e gli screenshot definitivi sono collegati alla stessa Issue.

Sulla sorgente `27552a4`, le prove contabili su Site sintetico hanno verificato l’incasso cumulativo da 166 €, anticipo, saldo, credito, concorrenza, storico compensi, isolamento personale, fatture ricevute e quadratura della dashboard. Chromium ha eseguito il ciclo con il server Frappe reale su desktop e mobile. [Suite nativa e rollback](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48984477751/job/150664757482) · [Review tecnica indipendente](https://github.com/2008hitch-afk/centrochange_core/pull/216#issuecomment-7653129614) · [Schermate Finance](https://github.com/2008hitch-afk/centrochange_core/tree/05020e1ee5c23c58f2906afa490ff50be109eb93/docs/evidence/finance-215).

La verifica UAT della stampa italiana, degli incassi e delle fatture su `ff2b168` è disponibile nella [ricevuta Finance](https://github.com/2008hitch-afk/centrochange_core/issues/215#issuecomment-7655955726).

La #214 riguarda il modello di fattura definitivo. Le prove tecniche usano documenti di test. Le condizioni economiche effettive e il walkthrough con gli operatori rimangono nella [roadmap](../ROADMAP.md).

## Come leggere la matrice

La colonna `Scope` riporta il perimetro autorizzato. `Stato` e `Owner` conservano gli esiti storici. Per i dodici requisiti multisede della Issue #211, `Stato_consolidamento` considera la candidata `2610daa`, integrata su main dalla PR #212 e installata in UAT. I requisiti estranei a #211 e #215 mantengono la valutazione del consolidamento #207. `Prova_puntuale` identifica revisione, ambiente e scenario. `Gap_da_verificare` descrive l’attività residua. Per le interfacce il contratto Factory richiede l’accettazione finale Owner prima dello stato VERIFIED. [PR #212](https://github.com/2008hitch-afk/centrochange_core/pull/212)

Sul clone Frappe con dati sintetici, Chromium ha completato la prenotazione interna dal calendario e il primo incontro Guest con indirizzo. I test server hanno verificato assegnazioni, riservatezza delle note, conflitti tra sedi e conservazione dei dati delle sedute. Cinque schermate documentano agenda con entrambe le tariffe, weekend mobile, catalogo, sedi e modulo pubblico. [Collaudo integrato](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952984015) · [Cinque schermate](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952984015/artifacts/16607629598) · [Primo incontro](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952988332)

Sul sito HTTPS UAT due account sintetici hanno verificato login, ruolo e logout. Il gestore ha aperto catalogo e sedi e applicato il filtro professionista. Il pubblico ha visto quattro offerte da 20 minuti a 0 EUR. La settimana UAT osservata era vuota. Tutte le prenotazioni di prova e le verifiche di colore su un’agenda popolata provengono dal clone. Per i dodici requisiti #211 risultano VERIFIED i due vincoli server CC-CAP-010 e CC-CAP-013 e PARTIAL gli altri dieci. Il walkthrough Owner resta aperto. [Stato operativo](../STATUS.md) · [Issue #211](https://github.com/2008hitch-afk/centrochange_core/issues/211)

| Stato di consolidamento | Criterio |
|---|---|
| VERIFIED | Una prova integrata della candidata copre il requisito nel perimetro dichiarato e sono soddisfatti i relativi gate di accettazione. |
| IMPLEMENTED_NOT_VERIFIED | Implementazione identificata. Manca una prova integrata del requisito sulla candidata. Sono possibili prove storiche, mock o verifiche del solo codice. |
| PARTIAL | La prova copre solo una parte del requisito vigente oppure resta un gap funzionale o di collaudo. Per EXT-007…012 la prova sul clone è superata e manca l’accettazione finale Owner delle interfacce sulla candidata. |
| MISSING | È accertata l’assenza dell’implementazione richiesta. |
| BLOCKED | Un prerequisito esterno impedisce di completare il requisito. Per ACT-021 serve il contratto di handoff contabile. |
| OUT_OF_SCOPE | Requisito sostituito, rinviato, escluso o non autorizzato per questa consegna. |
| UNKNOWN | Le informazioni disponibili non consentono di stabilire lo stato. Per CAP-032 va chiarito il perimetro residuo della pipeline Builder. |

[Prova della candidata per archivi, anagrafiche e documenti](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48854787458). Le prove comprendono la stampa A4 delle fatture desktop/mobile e la proiezione Payment Entry lato server. La matrice va aggiornata sullo specifico ID quando cambiano requisito, codice o prove.

## Lettura operativa V1

Le 110 righe conservano i campi tecnici e gli esiti delle [prove UAT del 16 dicembre](https://github.com/empv26/centro_change_V1/pull/5). La colonna `Evidenza_V1` precisa l'ultimo riscontro applicabile. Per le 19 righe gialle e le 16 arancioni della revisione `d55bab3`, leggere prima `Dati_disponibili`, `Applicazione_verificata` e `Fonte_configurazione`. L'indicazione di un foglio rimanda al registro riservato. La presenza dei dati, la prova in UAT sintetica e la configurazione reale sono distinte. Le tre colonne restano vuote per le righe esterne al riesame. La [prova mensile](MESE-V1.md) distingue scenari, ruoli e limiti. Per ogni attività aperta leggere insieme informazione richiesta, responsabile, conseguenza e attività necessaria. Non copiare le risposte private nella matrice.

| Stato operativo | Uso |
|---|---|
| 🟢 Completato | Comportamento implementato e provato nel perimetro indicato dalla riga. I gate formali di prodotto e rilascio restano distinti |
| 🟡 Da configurare | Applicare parametri approvati o completare la configurazione riservata |
| 🟠 Da confermare | Occorre una scelta della direzione o del commercialista |
| 🔵 Integrazione esterna | Il canale resta disattivato. Per SdI e TS sono ammesse le sole prove locali |
| 🔴 Da completare | Resta lavoro tecnico o una prova interna da eseguire |
| — Fuori perimetro | Escluso, rinviato, sostituito o privo di mandato. Non costituisce backlog autorizzato |

Perimetro e decisioni prevalgono sulla classificazione. Le simulazioni degli adapter non riaprono le trasmissioni rinviate. Il [percorso di avvio](AVVIO-V1.md) raccoglie gli input residui e le verifiche di passaggio.

Per ricostruire gli esiti GOAL-02 citati nelle colonne storiche si possono consultare il [pacchetto prove RC1](https://github.com/2008hitch-afk/centrochange_core/blob/a5cd7982506f5ed557a88603b26763ec0af5b16c/docs/uat/UAT-EVIDENCE-PACKAGE.md), le [regressioni di ottobre](https://github.com/2008hitch-afk/centrochange_core/blob/a5cd7982506f5ed557a88603b26763ec0af5b16c/docs/evidence/GOAL-02-BACKLOG-2026-10-07.md) e la [chiusura Owner del perimetro UX #75](https://github.com/2008hitch-afk/centrochange_core/issues/75#issuecomment-6604801073). Le righe di copertura conservano ambiente e revisione della prova.

## Aree del registro

| Area | Oggetto |
|---|---|
| Login / navigazione | Sessione, ruoli, redirect, ricerca, centro attivo |
| Agenda | Prenotazione, spostamento, cancellazione, conflitti, filtri |
| Pazienti | Anagrafica, intestatario, TS, assegnazioni, storico, note e pacchetti |
| Professionisti | Account, lifecycle, ACL, profilo, disponibilità |
| Servizi | Catalogo, prezzo, durata, snapshot, disponibilità |
| Chiusura giornata | Esito, pagamento, recupero, 48h, notifiche |
| Report / dashboard | Aggregazioni, scope, export e stampa |
| Archivi | Ricerca, paginazione, dettagli e documenti autorizzati |
| Accessi / audit | Permessi, segregazione, registro modifiche |
| Primo colloquio | Guest, modalità, direttori, slot, idempotenza, seduta separata |
| Finanza | Incassi, fatture attive/passive, banca, riconciliazione |
| Compensi / fiscalità | Soglie, coda amministrativa, SdI/TS, commercialista |
| Qualità trasversale | Privacy, accessi diretti, responsive, errori, persistenza, backup, upgrade |

Per ogni area autorizzata: ricognizione codice/mandato → confronto requisito e test → correzione end-to-end → prova positiva e negativa per ruolo, regressioni API/browser e integrità dati → CI/review indipendente → gate e accettazione Owner dove richiesti. Aggiornare solo gli ID effettivamente verificati con SHA, ambiente, prova e limitazioni. Non dedurre ordine o permessi di sviluppo dalla tabella.

Gli identificativi Issue e PR importati nella matrice appartengono al [repository sorgente](https://github.com/2008hitch-afk/centrochange_core). Le nuove attività fanno riferimento alle Issue V1.
La sigla `MVP-MAP` della colonna Fonte identifica la [mappa di origine delle capability](https://github.com/2008hitch-afk/centrochange_core/blob/05020e1ee5c23c58f2906afa490ff50be109eb93/docs/MVP-IMPLEMENTATION-CAPABILITY-MAP-v0.1.yaml).
