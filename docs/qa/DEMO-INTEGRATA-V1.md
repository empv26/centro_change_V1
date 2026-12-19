# Demo integrata del 16 dicembre 2026

[Issue #1](https://github.com/empv26/centro_change_V1/issues/1) · [Registro](FUNCTIONAL-COVERAGE-DETAIL.csv) · [Configurazione e avvio](AVVIO-V1.md)

Per le prove successive consultare [PRELIVE](CC-V1-PRELIVE.md) e [READY](CC-V1-READY.md). La prima serie di prove applicative usa il commit `0f83d312c466a4594d764088ab269c3650f4d939`, immagine Docker locale `sha256:5c33fa72354ebd6c694ef0e49bcb83517c6b7282ba2d48df9ef32e2ff6f29f94`. Il commit `675b70d` aggiunge il collaudo. La review ha portato a correggere anche il caso in cui il messaggio di errore segue l’ultimo pulsante raggiungibile con Tab. La prima prova è fallita e la ripetizione è passata su desktop e mobile. Due installazioni sintetiche separate usano la stessa immagine per il mese e la presentazione. Nessuna modifica a VPS condivisa, schema, ruoli o provider.

Dopo la review, la build da `cff08a50a814e24d05e56a14a33ee05ddc79b91c` ha prodotto l’immagine `sha256:8de52ede9a297107996e9d228ee159d833ec5f0a92d3a049eaa50ce1d65244fc`. Il codice applicativo Python è invariato. La prova del ripristino aggiornata usa lo script di questa revisione sulla prima immagine. Le due serie complete Playwright precedono la correzione finale dell'alert, poi verificata con quattro prove mirate e Orca. Per le ripetizioni sul pacchetto aggiornato consultare la PR collegata alla Issue.

## Ripetere il mese

Usare un host di prova con Docker, Python 3, Node, GnuPG e le immagini dei [servizi](../../infra/test_audit09_isolated_clone.py) e del [browser](../../infra/browser/Dockerfile) in cache. Preparare le dipendenze prima dell'isolamento. Dalla radice del checkout eseguire i seguenti comandi.

```sh
(cd frontend/premium && npm ci --ignore-scripts --no-audit --no-fund)
python3 -B infra/verify_full_single_stack.py --source
docker build --build-arg SINGLE_STACK_SOURCE_SHA="$(git rev-parse HEAD)" -t cc-mese:test -f infra/Dockerfile.single-stack-full .
python3 -B infra/v1_demo.py --image cc-mese:test
```

[Lo script](../../infra/v1_demo.py) usa una rete interna, Site vuoto, nomi casuali e nessuna porta pubblicata. Esegue profilo locale su società sintetica con rollback, modelli, simulazione TS, mese prima annullato e poi persistito, prove per ruolo, browser e [ripristino](../../infra/v1_restore.py). Gli accessi HTTP modificano il clone, inclusi password temporanee, note e allegati. Al termine vengono rimossi i due ambienti. La prova completa con i valori predefiniti è stata eseguita sulla build precedente alla correzione PDF. I controlli aggiornati sono stati eseguiti per fasi sul pacchetto indicato sopra, riutilizzando i volumi sintetici dopo la sostituzione dei container.

Il valore predefinito è il 50% fittizio. Per provare altri parametri usare `--profile-stdin` e un flusso JSON privato. Esempio inventato per un indice multisede.

```json
{"percentage":50,"shifts":{"0":{"0":[[0,"09:00","17:00"],[2,"09:00","17:00"]],"1":[[1,"09:00","13:00"]]}}}
```

Indici 0–22, sede primaria pari o dispari secondo indice, sede aggiuntiva solo per 0 e 1. Giorni 0–5 da lunedì a sabato. La validazione richiede fasce compatibili con le prenotazioni di prova. Turni omessi simulati, compreso il sabato nella sede aggiuntiva. Non inserire nomi, percentuali concordate o orari individuali nel repository o nei log.

## Risultati sul pacchetto

- **Configurazione.** Due sedi e centri di costo, 23 collaboratori e due direttori. Usati sette turni anonimi completi e la percentuale già disponibile nel registro. Gli altri sedici turni sono provvisori. Verificati 50 abbinamenti sede, collaboratore e tariffa con ripetizione senza duplicati. Provate due tariffe interne sul listino condiviso tra le sedi, un servizio privato fittizio escluso dal pubblico, tre modalità di incasso e due categorie di costo. Le 14 configurazioni restano aperte per i parametri definitivi.
- **Novembre.** 21 feriali, due incontri gratuiti, 23 fatture attive, una passiva, 16 pagamenti e 40 documenti contabili complessivi. Controlli su dare e avere, crediti, compensi inclusi gli insoluti, registri ed export. Sulle due sedi [run_transitions](../../infra/v1_role_acceptance.py) ha verificato pacchetto, assenza, spostamento, disdetta al limite, nuova prenotazione, chiusura, riapertura, confronto fornitore, blocco della differenza, accettazione motivata, pagamento parziale e vista personale. Ripetizioni e rollback verificati.
- **Presentazione.** Con `bench --site centrochange.local execute` sul solo clone di presentazione sono passati i metodi di `centrochange_core.finance` denominati `patient_billing_acceptance.run`, `compensation_acceptance.run`, `payable_acceptance.run`, `economics_acceptance.run`, `incoming_acceptance.finance_surface_guards` e `patient_billing_acceptance.concurrent_http`. Provati anticipi, parziali, cumulativa di quattro righe per 166 EUR, credito di 83 EUR, rettifiche, saldo e concorrenza. Passata anche la [concorrenza sulle prenotazioni](../../infra/agenda_booking_http_acceptance.py). Il walkthrough Owner resta separato.
- **Ruoli.** Per sette identità e Guest, 804 controlli server (316 ammessi, 488 negati), 320 letture HTTP (140 e 180). In aggiunta, 124 scritture (42 e 82), 214 letture (146 e 68) e due PDF troncati respinti senza record né file residui. Lo stesso documento valido è stato allegato privatamente. Il controllo anticipato in memoria previene il file orfano riscontrato su PDF illeggibile.
- **Revoche.** Nella stessa sessione, dopo la revoca dell'assegnazione spariscono ricerca, storico, seduta, aggregati e righe CSV del professionista. L'elenco di chiusura è vuoto e il comando viene negato. Il ripristino permette la ripetizione senza modifiche. Revocata e ripristinata anche l'appartenenza di Finance e commercialista, con controllo di documento, autorizzazione del file privato tramite X-Accel-Redirect in Gunicorn, registri e report CSV per entrambe le sedi. Resta disponibile l'altra sede. Verificato anche il report riservato alla direzione. [Intestatario condiviso](../../infra/v1_scope_acceptance.py) con due pazienti e visibilità distinta per professionista.
- **CAP-038 nella PR #10.** Una richiesta incompleta prima dell'apertura di Premium aveva prodotto HTTP 500. Il [rapporto PRELIVE](CC-V1-PRELIVE.md) documenta la successiva riproduzione con dati validi, la correzione, le prove di regressione e i limiti della matrice per ruolo.
- **Browser.** Chromium sul mese con 102 viste, 80 reindirizzamenti, 62 schede, 48 download e 26 accessi anonimi ricondotti al login. Le immagini di presentazione provengono dal clone precedente alla sola modifica PDF. Le prove sintetiche su porta 5183 usano le configurazioni Playwright feedback e scoped. Dopo l'esaurimento della memoria i casi interrotti sono stati rieseguiti con un worker. Esito cumulativo di 298 superati e otto esclusioni per viewport, oltre a 76 superati nella suite scoped.
- **Accessibilità.** Corretto il ciclo di tabulazione con calendario interno e il focus sull'errore nel dialogo. Quattro prove `V1 dialoghi` superate con Chromium, Xvfb, D-Bus, accessibilità attiva e Orca 46.1 nel container senza rete. 87 eventi di sintesi registrati, inclusi paziente, chiusura, calendario e conferma. L'emulazione mobile e gli annunci registrati non attestano tutti i dispositivi, tutte le combinazioni di tecnologie assistive o la conformità completa.
- **Ripristino.** Backup Frappe con file e configurazione, archivio temporaneo cifrato AES-256 con chiave effimera, nuova rete, secondo MariaDB e Site distinto. Nella ripetizione dopo la review, 3 secondi per la copia e 23 per il recupero fino al confronto. Verificati digest di 19 tabelle, 30 file privati, totali gestionali, CSV e 534 eventi originali. Dopo la prima migrazione 555 eventi, invariati alla seconda. Le due modalità pubbliche sono salvate nella configurazione del clone. In un nuovo processo con orologio di prova sono stati confrontati gli slot di entrambi i direttori per entrambe le modalità prima e dopo il ripristino e le migrazioni. Per il sabato campione risultano 39 disponibilità in ciascuna combinazione. Tempi locali indicativi. Restano da definire deposito fuori host, custodia, conservazione e obiettivi di ripristino.

## Ritorno e limiti

Le prove non introducono migrazioni applicative. Per ripetere una versione precedente ricreare i cloni con l'immagine corrispondente. Non ripristinare il backup sintetico su un ambiente condiviso. Dopo una interruzione forzata controllare solo le risorse del prefisso casuale della prova. CI, review, accettazione, validazione fiscale e rilascio sono registrati separatamente. Le [richieste residue per referente](AVVIO-V1.md) includono le decisioni comuni a più righe.
