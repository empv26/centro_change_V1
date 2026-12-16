# CC-V1-PRELIVE · collaudo isolato del 16 dicembre 2026

[Mandato della Issue #1](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7766658649) · [PR cumulativa #11](https://github.com/empv26/centro_change_V1/pull/11) · [Registro dei 110 requisiti](FUNCTIONAL-COVERAGE-DETAIL.csv) · [Configurazioni e decisioni residue](AVVIO-V1.md)

## Esito Owner

Il 16 dicembre 2026 l’[Owner ha approvato il risultato presentato](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7788659462) per i sette criteri e per Nuovo paziente (`PATIENT-INTAKE`), unica interfaccia del Goal. La [revisione consegnata](https://github.com/empv26/centro_change_V1/tree/0082f986a3367a57f2e04a3481ed6e90bac67222) include le prove desktop e mobile. La Factory registra `VERIFIED`. L'ambiente di prova resta `PASS_OFFLINE`. La ricevuta non attesta un test manuale sulla VPS. Restano separati l'accettazione dell'intero prodotto, la validazione fiscale e il rilascio.

## Candidata

Il riferimento di collaudo è [66d824ff08361bd489a057f1f3634aac2620326f](https://github.com/empv26/centro_change_V1/commit/66d824ff08361bd489a057f1f3634aac2620326f). L'immagine locale ha ID Docker `sha256:1e90a6bd685d2f023cdc9b3956fde3e4d9cc2191c91a59f5419c4e391e745984`. Le revisioni successive di documentazione registrano le prove e la relativa accettazione. Il digest riguarda la build locale. Frappe ed ERPNext 16.50.0, Healthcare 16.6.1, MariaDB 11.8.8. Reti Docker interne, volumi temporanei, soli dati fittizi, trasporti disabilitati.

Le prove integrative su [4bf90c1](https://github.com/empv26/centro_change_V1/commit/4bf90c1f389b9c1f10eba0df07a34d79152387b8) usano l'immagine `sha256:f73df7749d2d1315c840f277086f6150355be1fc74358f1af49a934f46816ebe`. Il delta in app fino a 66d824f riguarda soltanto tre moduli di test. La ripetizione aggregata su 66d824f parte da un Site vuoto. Il clone di presentazione è distinto da quello mensile.

## Risultati per criterio

| Criterio | Esito isolato | Riscontro |
|---|---|---|
| AC-1 · Agenda | PASS | [Concorrenza HTTP](../../infra/agenda_booking_http_acceptance.py) interna e pubblica. Due richieste simultanee per lo stesso intervallo danno un successo e un conflitto previsto. Una prenotazione, un evento, ripetizione idempotente. Il contendente pubblico perdente non lascia un paziente. Lo slot scompare da entrambe le modalità. Verificate anche le sovrapposizioni fra sedi e le assenze. [Review #3](https://github.com/empv26/centro_change_V1/pull/3#issuecomment-7766680397) sulla revisione originaria. |
| AC-2 · Conferme | PASS | [Quattro prenotazioni](../../infra/director_clone_acceptance.py) ripetute per due direttori e due modalità. [Rilettura delle conferme](../evidence/prelive/confirmations.py) con 4 appuntamenti distinti, 4 esiti Simulated Sent, un tentativo e una Communication per incontro. Data, ora, durata, direttore e modalità coerenti. Sul mese, errore simulato, ripresa e ripetizione senza duplicati. Otto modelli nella prova transazionale. Zero messaggi in uscita. |
| AC-3 · Accessi | PASS | Primo comando, accessi diretti, assegnazioni, storico, note, documenti, revoca e ripristino su due sedi. Vedere CAP-038 e i limiti di copertura sotto. |
| AC-4 · Paziente | PASS | Primo incontro gratuito, [creazione in Chromium](../../infra/v1_patient_browser.cjs), intestatario, assegnazione e dettaglio persistente. Due prove ciascuna per pacchetto, spostamento, disdetta, nuova prenotazione, chiusura e riapertura con ripetizioni e annullamento della transazione. Confermato che ripetere una creazione dopo revoca non riattiva l'assegnazione. |
| AC-5 · Quadrature | PASS | [Mese sintetico](../../infra/v1_month_acceptance.py) su due sedi, 23 collaboratori e 2 direttori. 21 feriali, due primi incontri gratuiti, 23 fatture attive, una passiva, 16 pagamenti e 40 documenti contabili complessivi. Dare e avere, registri, compensi compresi gli insoluti senza soglia automatica, confronto fornitore e pagamento parziale. Profilo locale con seconda società fittizia e annullamento. Correttezza fiscale da validare esternamente. |
| AC-6 · Migrazione | PASS | [Prova di importazione](../../infra/prelive_rehearsal.py) nel secondo database dopo il ripristino. Tre pazienti, due intestatari, due appuntamenti. Sei rifiuti previsti per dati cambiati, chiave vuota, due causali confliggenti, sovrapposizione e storico protetto. L'importazione ripetuta conserva gli identificativi. Nessuna fattura, pagamento o email. Annullamento e confronto con i conteggi iniziali. Nessun caricamento di saldi reali. |
| AC-7 · Regressioni e recupero | PASS | Dettagli di recupero, review tecnica e prove visive sotto. |

## CAP-038 · accesso alle API

Prima della correzione, una nota sintetica valida inviata da una sessione appena autenticata senza token era stata accettata con HTTP 200. La precedente richiesta incompleta della PR #10 aveva prodotto 500. Il [nuovo hook](../../app/centrochange_core/centrochange_core/security/session.py) inizializza il token nativo dopo il login. Su una sessione precedente priva di token occorre ricaricare la pagina. Nessuna modifica a Frappe, ruoli o DocPerm.

- **Primo comando.** 14 sessioni nuove, sette identità e due sedi. Nota con dati validi, token assente nella prima sede ed errato nella seconda. Tutti i casi restituiscono l'errore CSRF previsto. Verificate assenza della nota e invarianza degli eventi associati.
- **Ciclo di accesso.** [Attivazione e recupero](../../infra/v1_session_acceptance.py) ripetuti sul clone mensile 4bf90c1 adattando il nome del Site isolato. Verificati scadenza per inattività, blocco simulato, collegamento di recupero monouso, revoca della sessione precedente e disattivazione. Ripristinata la durata iniziale di sessione.
- **Copertura dei metodi.** I [98 POST protetti](../evidence/prelive/post.csv) dichiarati esplicitamente respingono Guest, la richiesta autenticata senza token prima della pagina e il token errato dopo l'apertura di Premium. La serie prima della pagina usa una sola sessione. Le prove con credenziali valide e dati applicativi sono separate.
- **Autorizzazioni.** [Matrice azione, ruolo e sede](../evidence/prelive/azioni.csv) con sette identità e Guest. Nel [collaudo mensile](../../infra/v1_role_acceptance.py) risultano 804 verifiche server (316 ammesse, 488 negate), 544 letture HTTP (286 ammesse, 258 negate) e 270 scritture HTTP (66 ammesse, 204 negate). Due PDF troncati sono stati respinti senza residui. Stessa sessione prima e dopo la revoca, inclusi export, allegati privati, report e chiusure. Controllati anche account, rigenerazione del collegamento, sede, centro di costo, intestatario e audit. Il solo ruolo CC Secretariat non abilita la creazione del paziente.
- **Estensione sul clone 4bf90c1.** Altre 168 scritture in catalogo (36 ammesse, 132 negate). Per ciascuna sede sono stati preparati articolo e listino esclusivi. Provati creazione e modifica di prezzo, tipologia, servizio e pacchetto, modifica dell'articolo, ripetizione del Manager e rifiuto degli altri profili. Anche per il Manager, modifica dell'articolo condiviso o fuori sede e creazione sul listino condiviso respinte. Ripristinato il listino iniziale. I profili personali e l'intestazione fiscale sono stati riprovati usando gli account del mese al posto della fixture UAT. Una prima sovrapposizione di due suite sulla stessa tabella di audit ha causato un conflitto di transazione. Ripetute separatamente con esito positivo. Le prove di concorrenza per prenotazione e incasso restano dedicate.
- **Lettura dei file.** Le tabelle derivano dalla ripetizione strumentata sul clone 4bf90c1. Ogni cella indica il numero di richieste ammesse o negate. Entrambi gli esiti possono essere corretti al cambiare dello stato o del record. Un campo vuoto indica assenza di prova nella serie, senza inferire permessi. I 438 POST con dati applicativi nella matrice coprono 23 metodi distinti. Il file dei POST riporta inoltre le chiamate con risultato nelle tre prove server di integrazione, matrice e transizioni. In totale risultano 67 metodi con riscontro applicativo in queste tabelle, inclusi quelli esercitati direttamente sul server. Per gli altri 31 è documentata qui solo la protezione di sessione. I controlli di sessione su tutti i metodi non dimostrano ogni combinazione di metodo, ruolo e stato con dati validi.

## Precollaudo della schermata Nuovo paziente

Il [contratto](../ui/PRELIVE-INTAKE.json) riusa la direzione Premium approvata con DECISION-060. [Desktop](../evidence/prelive/clone-desktop.png) e [mobile](../evidence/prelive/clone-mobile.png) sul clone. La prova di registrazione usa identificativi sintetici. Il profilo operativo è stato esercitato tramite API simulate.

Il reviewer indipendente `/root/review_ui_prelive` ha eseguito 6 prove Playwright ufficiali e 4 supplementari, verificato le prove del clone e controllato il delta da 4bf90c1 a 66d824f. PASS tecnico su 10 criteri per 66d824f. Flusso dalla rubrica alla scheda, fedeltà all'identità approvata, gerarchia e compilazione, desktop 1440×900 e mobile 390×844, completamento dell'attività, italiano, dati minimi, gestione interna delle chiavi e recupero da errore. Dopo il 403 simulato i dati e la chiave di ripetizione sono conservati. [Quattro confronti sintetici](../evidence/prelive/comparison.json) identici alla baseline cf88e39. Il test reale sul clone conferma focus, correzione, persistenza, intestazione e assenza di duplicazione dopo ricarica. Il reviewer non ha eseguito personalmente la ripetizione Frappe finale.

## Regressioni, ripristino e verifica indipendente

- Verificati parità del manifest, sintassi e differenze Git. Su 282 test Python, 278 superati e 4 esclusi. Le tre regressioni aggiornate verificano una sede di audit esistente, gli account di conferma della fixture in uso e la creazione riservata al Manager con esplicito diniego alla segreteria limitata. Passati 167 controlli di integrazione, 3 di visibilità audit e 8 di conferma.
- [Esiti aggregati](../evidence/prelive/collaudo.txt) del comando completo. Chromium ha verificato 102 viste, 80 reindirizzamenti, 62 schede, 48 download e 26 accessi anonimi. Backup cifrato in 3 secondi, ripristino in 23 secondi fino al primo confronto. Verificati 19 insiemi di dati, 26 file privati, totali, export e i calendari dei due direttori in entrambe le modalità. Preservati tutti i 512 eventi originali. Dopo la prima migrazione 533 eventi, invariati alla seconda. Tempi locali indicativi. Rimossi gli ambienti temporanei.
- Review QA indipendente di `/root/review_demo` su `66d824f`. Il reviewer non ha partecipato allo sviluppo. Ha rieseguito 20 test offline, verificato manifest, sintassi e differenze, ricalcolato i conteggi della matrice ed esaminato i log del runtime eseguito dall’implementatore. Dopo il riscontro puntuale sulle quattro conferme e la ripetizione del recupero, ha confermato PASS sui sette criteri nel perimetro isolato e raccomandato READY_FOR_REVIEW. La review UI è separata.

La Factory v1.1 documenta lo sviluppo verticale della correzione, QA e revisione dei permessi, riuso del prototipo Premium e review visuale indipendente. Il validatore verifica la struttura delle attestazioni. Sulla candidata `66d824f` il coordinatore ha verificato i sei esiti positivi di GitHub. [Premerge](https://github.com/empv26/centro_change_V1/actions/runs/49923396359), [AUDIT-09](https://github.com/empv26/centro_change_V1/actions/runs/49923396246), [AUDIT-10](https://github.com/empv26/centro_change_V1/actions/runs/49923396284), [AUDIT-11](https://github.com/empv26/centro_change_V1/actions/runs/49923396263), [ricevute](https://github.com/empv26/centro_change_V1/actions/runs/49923396306) e [presentazione](https://github.com/empv26/centro_change_V1/actions/runs/49923396391). Per gli aggiornamenti documentali verificare i [controlli della PR](https://github.com/empv26/centro_change_V1/pull/11/checks).

## Ripetizione, ritorno e walkthrough

Seguire la [procedura di build isolata](DEMO-INTEGRATA-V1.md#ripetere-il-mese) sullo SHA indicato. Eseguire anche i controlli seguenti dalla radice.

```sh
python3 -B -m unittest discover -s tests -q
python3 -B infra/verify_full_single_stack.py --source
python3 -B scripts/goal_factory.py validate-goal --root . --goal CC-V1-PRELIVE
python3 -B scripts/goal_factory.py validate-project --root .
```

Per l'attestazione Factory usare il checkout della PR con il rapporto. Sul clone di presentazione eseguire il [percorso CI](../../.github/workflows/presentation-isolated.yml) e leggere le quattro conferme con lo script allegato nello stesso interprete del Site prima di eliminare il clone. Per la parte contabile rieseguire i sei metodi e la prova HTTP elencati nella [demo](DEMO-INTEGRATA-V1.md#risultati-sul-pacchetto).

Il ritorno del collaudo consiste nell'annullamento delle transazioni dedicate e nella rimozione dei container e dei volumi di prova. Il delta da cf88e39 non richiede migrazioni di schema. Prima di un futuro rilascio conservare immagine e copia cifrata compatibili, verificare il recupero su ambiente separato e riesaminare la protezione del primo accesso prima di riutilizzare una build precedente. Nessun ritorno di versione sulla VPS in questo collaudo.

1. Sul candidato isolato aprire i due calendari e verificare che una prenotazione tolga lo stesso intervallo a entrambe le modalità. Leggere la conferma simulata.
2. Come Manager aprire Pazienti, creare una scheda con intestatario, correggere un dato, ricaricare e cercare la persona. Confermare separatamente la schermata desktop e mobile.
3. Come professionista controllare il proprio storico e le note private. Ripetere dopo la revoca. Come commercialista verificare le letture della sede consentita.
4. Chiudere la giornata, confrontare fatture, pagamenti, residui e maturato del mese. Registrare eventuali osservazioni e l'esito Owner con lo SHA.
5. Per la configurazione reale riusare i dati disponibili. Restano le [11 decisioni e informazioni raggruppate](AVVIO-V1.md#informazioni-ancora-necessarie). Importazione dei movimenti e riconciliazione bancaria sono escluse. Accettazione Owner, integrazione Git, rilascio, invii, dati reali e Go-Live sono distinti.
