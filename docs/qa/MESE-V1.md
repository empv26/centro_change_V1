# Collaudo V1 del 16 dicembre 2026

[Issue #1](https://github.com/empv26/centro_change_V1/issues/1) · [Contabilità locale](CONTABILITA-LOCALE.md) · [Comunicazioni](COMUNICAZIONI-FISCO-V1.md) · [Registro operativo](FUNCTIONAL-COVERAGE-DETAIL.csv)

La prima fase del collaudo usa due installazioni temporanee distinte su reti Docker interne, senza indirizzi reali né servizi di posta. L'immagine iniziale contiene lo stack di `ecae9dc`, con il codice della candidata montato in sola lettura. Il mese e la presentazione sono scenari diversi. Le prove sul clone non aggiornano lo stato dell'UAT, la validazione fiscale o il gate Owner.

## Novembre sintetico

[Scenario](../../infra/v1_month_acceptance.py) con 21 feriali, due sedi, due direttori, 23 professionisti, gestione, segreteria e contabilità in lettura. I valori economici arbitrari servono a rendere ripetibili i calcoli. Per la demo già configurata con le condizioni del registro vale la [ricevuta del 16 dicembre](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756).

| Controllo | Risultato sul clone |
|---|---|
| Due primi incontri gratuiti di 20 minuti | Sede e online, errore simulato, conferma recuperata e replay. Due Communication, zero Email Queue |
| 23 sedute da 44 EUR | Chiusura giornaliera e fatturazione. 1.012 EUR fatturati, 468 incassati e 544 a credito |
| Compensi senza soglia di insoluto | Per i 23 collaboratori, 506 EUR maturati e autorizzati. Pubblicazione individuale e replay |
| Verifica di fine mese | Margine indeterminato per due regole mancanti. Con compensi di prova dei direttori impostati esplicitamente a zero e costi di 100 EUR, margine di 406 EUR |
| Fornitore | Acquisizione XML, duplicato riconosciuto, assegnazione e rinvio della verifica, ricomparsa e chiusura sulla risoluzione. 100 EUR di costo, 40 pagati e 60 a debito |
| Quadrature | 23 Sales Invoice, una Purchase Invoice, 16 Payment Entry e 80 righe GL. Dare uguale ad avere per ciascun documento. Registri delle due sedi, CSV gestionale, libro giornale e bilancio di verifica |
| Preferenze TS | Preferenza mancante e opposizione anagrafica, controllo riservato alla direzione |

La verifica di fine mese riconcilia la gestione. La chiusura del bilancio ufficiale è esclusa dalle decisioni vigenti. I pagamenti dei professionisti sono verificati nello scenario di presentazione.

### Ripetizione, persistenza e ritorno

1. In un processo dedicato sul solo bench temporaneo con MariaDB nuova eseguire il setup DEV, senza dati di presentazione. Richiesti Administrator, `cc_synthetic_dev=1`, `cc_uat_demo=1`, `mute_emails=1`, nessun account di posta, una Company e zero sedi. Disabilitare i worker e le integrazioni. I file in infra sono script di prova da caricare nel processo con Frappe connesso. Non sono API.
2. Eseguire `run()` di v1_month_acceptance.py. La funzione confronta i conteggi dopo rollback. Le date del 2026 e il calendario storico sono intenzionali. Ripetere v1_template_acceptance e v1_local_acceptance su Site vuoto, ciascuno in un processo nuovo.
3. Per la sola prova di persistenza, in un'altra connessione sul medesimo clone ancora vuoto, caricare le definizioni di v1_month_acceptance.py. La sequenza usata nel processo usa e getta è riportata sotto. Non eseguirla sull'UAT o su un Site da conservare.

```python
require_synthetic()
assert frappe.session.user == "Administrator" and frappe.conf.mute_emails == 1
assert not frappe.db.count("Branch") and frappe.db.count("Company") == 1
assert not frappe.db.count("Email Account") and not frappe.conf.get("cc_email_booking_confirmation_enabled")
frappe.in_test = True
data = _check()
assert not frappe.db.count("Email Queue")
frappe.db.commit()
```

4. Riconnettersi ed eseguire [v1_scope_acceptance.run](../../infra/v1_scope_acceptance.py). Per due pazienti con lo stesso intestatario i totali dei due CSV coincidono. Una sola occorrenza della fattura cumulativa, totale di periodo 132 EUR, incasso 44 e residuo 88. Con due professionisti sullo stesso paziente il CC Manager vede due sedute, ciascun professionista ne vede una anche nel totale. Sei controlli su Error Log e logger con richiesta per percorso o comando. Rollback finale.
5. Sullo stesso dataset il test practitioner_center_acceptance ha usato i riferimenti di sede e utente del mese in luogo del manifest demo. Passati primo accesso, scadenza simulata, rotazione, revoca, riattivazione, cambio login, intestatari, replay, dinieghi e rollback. La verifica HTTP separata è descritta sotto.
6. Sul clone eseguire `bench --site centrochange.local backup --with-files --ignore-backup-conf`. Ripristinare il file SQL con `bench new-site recovery.local --source-sql` e gli archivi dei file nelle sottocartelle public e private del nuovo Site. Verificare che i database siano distinti e ripristinare separatamente configurazione sintetica e chiave del Site senza sostituire le credenziali DB del nuovo Site. Nessun segreto o backup lascia il clone. Eseguire `bench --site recovery.local migrate` due volte.
7. Confrontati conteggi, totali, righe del CSV gestionale, hash dei 23 XML privati e contenuto dei 424 eventi originali. PASS. La prima migrazione ha registrato 22 eventi PRACTITIONER_HOME_CENTER per i profili sintetici senza sede principale. La ripetizione ha lasciato il totale a 446. Nessuna prova di custodia fuori host.
8. Al termine distruggere solo i container, le reti e i volumi temporanei creati per queste prove. Per il ritorno applicativo mantenere insieme frontend compilato e relativo backend. Non eliminare eventi, storico contabile, modelli o file privati. Nessuna modifica di schema, ruoli o DocPerm introdotta dalle PR.

### Prova di cambio immagine

Costruita dal tree Git `e1c48b8` con `infra/Dockerfile.single-stack-full`, l'immagine locale con digest `sha256:fb20649835d70ee9ab5fd66cd0ad5d25ddbc1aea9a01f0f54dea63e394de266e` ha superato la verifica di parità. Sul volume temporaneo dei due Site, migrazione del solo Site ripristinato, lettura con la candidata, ritorno all'immagine `ecae9dc` e nuova lettura con la candidata. Nei tre passaggi coincidono importi, file XML ed eventi originali. Con la candidata coincidono anche le righe dell'export gestionale. La versione precedente non include quel registro. Le revisioni successive fino a `d55bab3` nella PR #8 riguardano il collaudo e la documentazione. Fino a tale revisione codice applicativo, manifest e asset coincidono.

Per ogni versione della sequenza candidata → precedente → candidata è stato eseguito anche il controllo dei processi in background. Copiare solo recovery.local e la configurazione del bench in un volume effimero con un Redis vuoto dedicato e rete Docker interna. Tenere sospesi gli eventi pianificati e la posta. Avviare `bench schedule`, verificare il lock nativo e avviare in sequenza i worker con le code `short,default` e `long,default,short`. Inviare su ciascuna coda dedicata un job di lettura delle Sales Invoice. In tutti e sei i casi i riferimenti restituiti coincidono con le 23 fatture del Site e la coda mail è vuota. Nessuna elaborazione automatica delle code preesistenti. Rimosso il volume temporaneo.

### Riproducibilità in DEV

Ripetuta la build da `git archive e1c48b8` con lo stesso Dockerfile e lo stesso argomento `SINGLE_STACK_SOURCE_SHA` completo, prima con riuso dei layer upstream e poi con `--no-cache`. Il secondo digest è `sha256:bc597d5119f05a173c6ed1feee8a100f28a5b21e924fd3e93d431107a82e98bc`. Verifiche di parità durante entrambe le build e rilettura del mese sui due Site anche con la seconda immagine. Coincidono importi, registri gestionali, XML ed eventi originali.

- Confrontare `Config` e `RootFS.Layers` con docker image inspect. Configurazioni di esecuzione uguali, differenze nei layer dal 20 al 25 su 25. I digest OCI identificano pacchetti distinti.
- Confrontare SHA-256 per percorso dei file regolari, escludendo link, metadati Git, cache, bytecode e node_modules. Uguali i 334 file di centrochange_core compresi gli asset Premium, i tre file in /opt/centrochange, i 728 di Builder e i 920 di Healthcare.
- Per Frappe ed ERPNext differiscono i nomi di 24 CSS e relative mappe e i due indici degli asset. Raggruppando per percorso privo dell'hash nel nome e rimuovendo solo il riferimento terminale alla mappa, coincidono 24 fogli di stile su 24. Nelle mappe varia il campo sources, che include percorsi temporanei di compilazione.
- Confrontando nome e versione delle 198 distribuzioni Python, cambia solo `types-PyYAML` da `6.0.12.20261215` a `6.0.12.20261216`. La prova riguarda la ricostruzione funzionale dell'applicazione nel perimetro DEV. Non garantisce identità binaria dell'immagine, di tutte le dipendenze o di ogni file di sistema. Per un eventuale rilascio conservare e distribuire lo stesso digest validato su tutti i servizi.

### Importazione sintetica

In un terzo Site temporaneo ripristinato dalla stessa copia è stata predisposta una sede di prova con un servizio, un professionista e due disponibilità future. Eseguito [prelive_rehearsal.rehearse](../../infra/prelive_rehearsal.py) dopo aver confermato la sola preparazione del contesto. Tre pazienti, due intestatari, due appuntamenti e sei rifiuti previsti. PASS di replay e rollback, nessun invio o registrazione contabile. Una prima esecuzione aveva incluso nel rollback anche la preparazione, invalidando il confronto dei conteggi. Per ripetere la prova separare sempre le due transazioni.

## Presentazione e API

Sul secondo Site usa e getta, preparato con presentation_acceptance, provati 4 profili professionali, 18 pazienti, 17 intestatari e 35 appuntamenti iniziali. Le fixture successive aggiungono casi dedicati. Eseguiti director_clone_acceptance, service_settings_acceptance, client_adjustments_agenda_acceptance e client_adjustments_finance_acceptance. Chromium e Frappe reali hanno coperto direzione e professionista, agenda, prenotazione interna, catalogo, sede e Guest con indirizzo, oltre al ciclo Finance mobile e desktop.

- Incasso e fattura da 166 EUR su quattro sedute, anticipo, parziali, storico delle ricevute, rettifica, credito, tentativi ripetuti e segregazione per riga su due sedi.
- Venti sedute insolute, compenso teorico 500 EUR, autorizzato 85, rinviato 415, fattura ricevuta 100, pagata 40. Prospetto personale, rettifiche, scostamenti e isolamento fra colleghi.
- Quattro canali di acquisizione simulati, tre originali privati, fattura con pagamenti 40 e 60 e residuo nullo. Quadratura della dashboard e blocco delle azioni ritirate.
- [v1_http_acceptance.run](../../infra/v1_http_acceptance.py) va eseguito in un processo dedicato nel backend dopo il browser di presentazione. Crea e conferma utenti temporanei unicamente nel DB usa e getta. Nella prima esecuzione sul clone di presentazione sono passate 60 richieste HTTP locali con direzione, commercialista della sede e di altra sede, professionista e Guest. La versione estesa è stata ripetuta sul Site temporaneo migration.local con Gunicorn su loopback, la copia del mese e `frappe.conf.cc_v1_disposable_http=1` nel solo processo di prova. Sono passati 96 controlli su sette identità e Guest. Le tre identità aggiuntive sono segreteria, Finance e professionista di altra sede. Sono compresi sei CSV, PDF con firma di formato, anteprima, elenco allegati, accesso XML, controlli fiscali e modelli. La risposta XML può delegare il contenuto a nginx. Gli hash del ripristino verificano separatamente i file su disco.

### Accesso e recupero

Sul solo Site migration.local usa e getta, già predisposto per il test HTTP con timeout di reset positivo, invii disattivati e coda vuota, eseguire [v1_session_acceptance.run](../../infra/v1_session_acceptance.py) come Administrator in un processo dedicato con il medesimo flag temporaneo. Passare un CC Manager sintetico e la sede operativa su cui è autorizzato. La prova crea un account personale e ripristina la durata originale delle sessioni prima di uscire. Eliminare il clone a fine prova.

Verificati attivazione, login e perdita di accesso dal client dopo 67 secondi con durata di un minuto. Non viene misurata la rimozione fisica della sessione lato server. Il test predispone lo stato di blocco del solo account sintetico nel tracker nativo e verifica il rifiuto di un accesso valido. Il recupero assistito dal gestore invalida la sessione precedente. La ripetizione della richiesta non espone il link e il suo riuso riceve HTTP 410. La disattivazione revoca la sessione rinnovata. Nessun invio. Separare le transazioni delle azioni gestionali successive alle richieste HTTP. Il primo tentativo con una transazione di lettura mantenuta aperta durante i login aveva generato un conflitto sul record User.

## Riesame dei parametri e delle 13 aree

Su un nuovo clone mensile usa e getta, con backend e asset montati in sola lettura, sono state ripetute le prove locali, dei modelli, del mese e dell'intestatario condiviso. La pagina personale dei compensi ora ha un titolo principale. Nella pagina Finance il medesimo componente conserva il titolo di secondo livello. L'asset JavaScript e il manifest sono stati rigenerati. Le prove precedenti di cambio immagine restano riferite alla versione indicata sopra.

- Il valore predefinito di `run()` è il 50% di prova della tabella. Eseguita separatamente la prova con `run(percentage)` e, per la persistenza sul clone, `_check(percentage)` con il parametro del registro riservato. La funzione restituisce gli importi solo per il 50% di prova. Per gli altri parametri restituisce i conteggi. Non registrare il valore o i risultati derivati nei log condivisi. Confrontati maturato e autorizzazione sul prezzo intero anche con incasso nullo. Base e compensi dei direttori restano da validare. L'autorizzazione non implica il pagamento.
- Per 23 collaboratori, due dei quali multisede nello scenario, sono state create 50 regole per sede e servizio e poi ripetute senza duplicati. Provati i due prezzi in entrambe le sedi. La durata della seconda tariffa è provvisoria. Le 23 sedute fatturate usano il servizio ordinario. I turni individuali del mese sono fittizi.
- Verificate le aperture 08–21 da lunedì a sabato. I direttori ricevono il primo incontro nella sola sede principale o online. Verificati 39 slot di sabato per ciascun direttore, nessuno di domenica e rimozione dello stesso orario da entrambe le modalità dopo la prenotazione.

### Profili e accesso diretto

Dopo la persistenza del mese, eseguire in processi distinti sullo stesso Site isolato i test seguenti. Le sette identità corrispondono a cinque ruoli applicativi, con un gestore, una segreteria, Finance, un commercialista e tre professionisti con assegnazioni diverse. Guest è l'ottavo profilo.

1. Eseguire [v1_role_acceptance.run](../../infra/v1_role_acceptance.py) con le condizioni del mese. 50 controlli per profilo e sede, più quattro dinieghi dopo revoca dell'assegnazione. 316 autorizzazioni e 488 dinieghi attesi. Verificati anche scrittura, rettifica delle note, acquisizione ripetuta della fonte economica con confronto distinto di paziente e intestatario e ritorno alle assegnazioni iniziali dopo rollback. In aggiunta ai controlli di autorizzazione, confrontati per ciascuna sede ricerca paziente, righe e totale delle sedute e CSV operativo prima e dopo la revoca. Per ciascun professionista del campione la ricerca perde il paziente, il totale passa da uno a zero e il CSV conserva solo l’intestazione.
2. Avviare Gunicorn su 8000, senza pubblicare porte. Per il solo processo di prova sul clone `centrochange.local` impostare `frappe.conf.cc_v1_disposable_http=1` ed eseguire `run_http()`. Vengono salvate credenziali casuali per i soli sette utenti sintetici e due note di prova distinte, visibili nello storico al rispettivo autore. Venti letture per profilo e sede. 140 risposte consentite, 180 dinieghi HTTP 401 o 403. Controllati anche formato PDF e CSV, presenza e assenza delle fatture campione nei registri vendite.
3. Per [Chromium](../../infra/v1_month_browser.cjs) avviare il frontend su 8080 nella sola rete interna. Con lo stesso flag nel processo temporaneo passare direttamente via pipe il JSON di `disposable_login_fixture()` allo standard input dello script Node. Questo passaggio rinnova le credenziali sintetiche. Non salvare la risposta su file o log. Usare l'immagine Playwright di `infra/browser/Dockerfile`, le dipendenze Premium e lo script montati in sola lettura, la rete del container frontend e `CC_SYNTHETIC_CLONE_BROWSER=1`. Distruggere il clone, inclusi i volumi, al termine.
4. Su desktop e mobile, con la prima sede selezionata, verificati menu e percorsi diretti delle 13 aree per le sette identità. 102 aperture e 80 reindirizzamenti alla pagina consentita. Per Guest, 26 ritorni al login. Effettuati 62 accessi ai pannelli Finance e 48 download CSV. Verificati larghezza della pagina, titolo principale e nomi accessibili di dieci tipi di controlli esposti da Chromium. I conteggi comprendono le ripetizioni per profilo e viewport.

Questa matrice riguarda le aree di navigazione e le operazioni indicate. Restano da verificare le singole azioni residue, le operazioni massive dopo revoca, il ciclo Finance completo sul pacchetto finale e il focus nei dialoghi anche con lettore di schermo. I controlli automatici dell'albero di accessibilità non attestano una prova manuale con tecnologie assistive.

## Verifiche automatiche

Dopo la correzione del titolo, superati typecheck e build con lo stesso avviso di dimensione. Playwright su 5183 con API simulate, 294 casi superati e otto esclusioni per viewport nella suite principale, altri 76 superati nella suite scoped. Il controllo Python ha eseguito 274 casi, quattro saltati. Verificata la parità dei sorgenti e la conservazione delle 19 colonne tecniche dei 110 requisiti della PR #5.

### Prove della revisione precedente

- Frontend Premium. `npm run typecheck` e `npm run build` superati con avviso di bundle oltre 500 kB. Playwright su 5183, desktop 1440 × 900 e mobile 390 × 844. Sulla versione applicativa di `e1c48b8` la ripetizione integrale ha superato 290 casi con otto esclusioni per viewport, oltre ai 76 casi della suite scoped. La ripetizione sostituisce una prova interrotta da sei arresti Chromium durante una build concorrente. Tutti e sei erano già passati nella ripetizione mirata di 32 casi.
- Sorgenti e test. `python3 -B infra/verify_full_single_stack.py --source`, `python3 -B -m unittest discover -s tests -q`, `python3 -B scripts/goal_factory.py validate-project --root .` e `git diff --check`. 273 casi Python, di cui quattro saltati. Il controllo Factory verifica la struttura. I gate del prodotto rimangono separati.
- [PR #6](https://github.com/empv26/centro_change_V1/pull/6) su `ff1f2b9`, sei workflow superati, incluso il [ciclo Finance nativo](https://github.com/empv26/centro_change_V1/actions/runs/49829046065) dopo la correzione del selettore del fornitore. Le PR successive hanno base progressiva e non ereditano l'esito CI.

## Limiti

La [matrice](FUNCTIONAL-COVERAGE-DETAIL.csv) identifica le prove mancanti per azione e profilo. Le suite sintetiche usano 5183 in container senza rete esterna. Il clone browser usa un proxy di loopback interno separato. Gli esiti CI e di review valgono sullo SHA indicato nelle rispettive PR. Non è stato attivato alcun canale esterno.
