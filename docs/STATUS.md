# Stato della V1

Il [repository V1](https://github.com/empv26/centro_change_V1) è la fonte per lo sviluppo. La baseline iniziale V1 riprende la release UAT `e5a2179`. Nel dettaglio seduta è stata aggiunta una distanza tra il bordo di focus del pulsante di ritorno e il titolo, verificata in Chromium su desktop e mobile. Nel backend della baseline iniziale la sola differenza riguarda il collaudo sintetico `dev_bootstrap.smoke`, che usa un account professionale di prova e rimuove i callback creati dalla fixture. La V1 include inoltre la ricetta di prima installazione e i controlli portabili per il nuovo repository.

## Candidata di sviluppo V1

La [PR cumulativa #11](https://github.com/empv26/centro_change_V1/pull/11) comprende il lavoro progressivo delle PR #6–10. Il [rapporto CC-V1-PRELIVE](qa/CC-V1-PRELIVE.md) documenta i sette criteri di collaudo isolato, i due ambienti di prova e la review su `66d824f`. La Factory è pronta per la revisione Owner. La build installata resta quella della [PR #5](https://github.com/empv26/centro_change_V1/pull/5).

Risolto il difetto del primo comando dopo il login. CAP-038 è superato nel perimetro di AC-3. La [tabella dei metodi](evidence/prelive/post.csv) distingue i controlli di sessione su 98 POST dalle prove con dati applicativi su 23 metodi HTTP. Nella [matrice](qa/FUNCTIONAL-COVERAGE-DETAIL.csv) risultano 60 completati, 14 da configurare, 16 da confermare, 4 integrazioni esterne e 16 fuori perimetro. La [checklist di avvio](qa/AVVIO-V1.md) raggruppa le sole decisioni e informazioni residue.

## UAT attuale

La V1 è installata dopo la reinstallazione della VPS e opera in modalità sintetica. Il controllo del 15 dicembre 2026 ha verificato immagine, servizi, HTTPS, WebSocket e stato aggregato del database. La [baseline runtime](RUNTIME-BASELINE.md) contiene le evidenze e i limiti del controllo.

## Evidenze di collaudo precedenti

- Il collaudo Premium comprende direzione, segreteria, professionista, commercialista e pubblico. Il reviewer ha esaminato 250 combinazioni di schermata e dimensioni, comprese viste popolate, modali, tastiera e touch emulato. La consegna tecnica include tipografia, spazi, agenda, pagamenti, fornitori, impostazioni e notifiche. [18 confronti sintetici](evidence/collaudo-owner-222) · [Review indipendente](https://github.com/2008hitch-afk/centrochange_core/pull/223#issuecomment-7661889118)
- I test Finance hanno confrontato documenti nativi, incassi cumulativi e parziali, compensi, fatture ricevute e quadrature. La precedente UAT ha collaudato una fattura di prova saldata da 166 €, con quattro righe da 44, 44, 39 e 39 €. [Collaudo nativo](https://github.com/2008hitch-afk/centrochange_core/actions/runs/49041265013) · [Ricevuta UAT](https://github.com/2008hitch-afk/centrochange_core/issues/222#issuecomment-7662316912)
- Sul Site sintetico sono stati provati agenda multisede, assegnazioni, riservatezza delle note, primo incontro pubblico, migrazione e rollback con conservazione dei dati. La [matrice dei 110 requisiti](qa/FUNCTIONAL-COVERAGE-DETAIL.csv) distingue ambiente, prova e lacune puntuali.

## Prove precedenti del mandato pre-Go-Live

Il [mandato CC-V1-PRELIVE](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7766658649) copre sviluppo e prove isolate. La [review della PR #3](https://github.com/empv26/centro_change_V1/pull/3#issuecomment-7766680397) è positiva su `ac8b366`. La candidata successiva comprende quel commit. Le prove del 16 dicembre riguardano un clone locale su volumi nuovi con Frappe ed ERPNext 16.50, Healthcare 16.6.1 e MariaDB 11.8.8. La matrice distingue i percorsi verificati. La versione UAT resta quella della baseline runtime.

- Due sedi, 23 professionisti e due direttori fittizi, segreteria e profilo contabile di prova. Sei accessi HTTP, primo accesso, segregazione, revoca, riassegnazione e prenotazioni. Prova separata di cambio login e sostituzione del titolare delle note. Sul clone la riconciliazione di una singola assegnazione ha conservato i permessi dei professionisti e le condivisioni di altri pazienti. Revoca e riassegnazione verificate su sessioni già aperte.
- Fattura cumulativa da due prestazioni, controllo della partita doppia e del Payment Ledger, incasso parziale su una terza seduta, storno, report e compensi. Ripetizione con una seconda Company fittizia e profilo locale abilitato nel solo processo di prova. XML nativo privato, nessuna trasmissione. Il facsimile e il profilo fiscale del centro restano da validare.
- Backup nativo con file, integrità degli archivi e ripristino SQL in un secondo schema isolato. Confrontati 2 sedi, 25 profili, 2 pazienti e 31 User inclusi quelli tecnici al momento del backup. Una seconda prova in container disconnessi ha verificato la parità del dump di 929 tabelle e del volume Site. Il backend candidato e l’immagine della baseline UAT hanno letto i file pubblici e privati e le quattro prenotazioni confermate sul database ripristinato. La prova non include invii o scritture dopo il ritorno di versione.
- Test UI sintetici desktop/mobile e prove sul clone con Chromium e backend reale. Prenotazione in sede da desktop e online da mobile emulato, login e creazione paziente senza email con apertura della scheda in entrambi i casi. Il [contratto Premium](ui/PRELIVE-INTAKE.json) e la review visiva sono nella PR #11. L’accettazione finale Owner resta aperta. Il controllo strutturale Factory non certifica l’esecuzione dei test.

## Attività aperte

L’accettazione funzionale e visiva compete all’Owner. Il [macro-goal V1 #1](https://github.com/empv26/centro_change_V1/issues/1) coordina la preparazione operativa e il go-live. Sono stati ricevuti il modulo iniziale, l’elenco professionisti, i dati di sedi e direzione, le condizioni economiche iniziali, un facsimile fattura, due modelli di consenso e i riferimenti per gli incontri online. L’Owner ha definito le modalità dei primi incontri dei direttori, una disponibilità unica per ciascuno valida per entrambe le modalità (inizialmente pari all’apertura), e il riuso dei link Meet fissi già forniti nelle conferme online. Non sono richiesti calendari separati o integrazioni Meet/Calendar. Il registro operativo riservato è stato compilato e verificato tramite lettura dei dati; l’Excel originale è conservato. Valori reali e originali restano fuori Git. Il referente del sito ha confermato la fattibilità del cambio di collegamento secondo l’Owner; nessuna modifica al sito ancora effettuata. Ricezione e decisione non attestano configurazione, importazione o collaudo.

Sono ancora aperti la preparazione della configurazione operativa e fiscale, gli adeguamenti mirati, la migrazione e i gate di consegna. La [roadmap](ROADMAP.md) indica gli input mancanti, i criteri di prova e i risultati richiesti.
