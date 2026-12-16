# Runtime UAT V1 · 16 dicembre 2026

Il [mandato per la demo sintetica](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7768816729) riguarda la sola VPS UAT. La [ricevuta di collaudo](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770002569) distingue la demo accessibile dal clone usato per il ripristino.

## Versione installata

- Il merge della [#3](https://github.com/empv26/centro_change_V1/pull/3) su `106b485` precede quello della [#4](https://github.com/empv26/centro_change_V1/pull/4) su [`ecae9dc265dcc66b65c08380238e8fd55242d04c`](https://github.com/empv26/centro_change_V1/commit/ecae9dc265dcc66b65c08380238e8fd55242d04c). Albero identico alla candidata `98ce28a`. Superati i cinque job dei workflow [Offline premerge](https://github.com/empv26/centro_change_V1/actions/runs/49784441110) e [Presentation](https://github.com/empv26/centro_change_V1/actions/runs/49784441070) sul merge finale.
- Build dall’archivio Git, verifica del manifesto e dell’immagine con la [ricetta di rilascio](../infra/README.md). I sei servizi applicativi condividono l’immagine Docker `sha256:b201c753eab5c1a97b234ce2178ff4a7b9cce37e1ee6cf6360a491da310a0101`. Frappe ed ERPNext 16.50.0, Builder 1.35.1, Healthcare 16.6.1, centrochange_core 0.0.1. Nove servizi attivi, due worker online, scheduler attivo, MariaDB 11.8.8 e due Redis healthy.
- [Gestionale](https://centro-uat.empv.it/premium) con login nativo e [primo incontro](https://centro-uat.empv.it/primo-incontro) via HTTPS. TLS 1.3, WebSocket 101 e apertura Engine.IO. Confronto byte per byte di app.js, public.js, app.css e logo.webp. Il [proxy della demo](../infra/uat-demo-notice.conf) aggiunge l’avviso sugli orari simulati solo all’HTML delle due pagine.

## Configurazione e prove

| Area | Esito sulla demo |
|---|---|
| Organizzazione | Due sedi, 23 professionisti, due direttori e una segreteria con accesso gestionale. Totale di 26 account individuali oltre a quattro tecnici o di sistema. I 25 profili hanno 26 agende ricorrenti perché un professionista opera in entrambe le sedi. Turni sintetici fra lunedì e venerdì, 09–18, ora di Roma. |
| Accessi | Login, sessione, lettura del gestionale e logout HTTPS per tutti i 26 account. Controlli positivi e negativi su note private, pazienti, sedi, configurazione, finanza ed export. Due contatti demo preesistenti adeguati al dominio di presentazione. |
| Primo incontro | Quattro combinazioni fra direttore e modalità, 20 minuti a 0 €. La sede principale e l’online usano gli stessi slot per direttore. Quattro prenotazioni via backend con replay e rimozione dello slot nell’altra modalità. Quattro conferme simulate, nessuna email in coda, email e SMS di registrazione disabilitati. Nessun link Meet reale impostato per la prova. |
| Agenda e incassi | Sei pazienti e sette appuntamenti, compresi due interni e una disdetta tardiva. Servizi da 44 e 39 € per 45 minuti. La disdetta da 44 € ha prodotto una fattura saldata, una ricevuta operativa, un Payment Entry e quattro righe GL bilanciate. Verificati replay, presenza nel Payment Ledger e report di dicembre con 44 € nella prima sede e zero nella seconda. |
| Compensi | 56 condizioni dimostrative per sede, professionista e servizio, più due righe pregresse conservate. Ipotesi del 50% senza soglia di insoluto. Profilo fiscale di prova e simulazione attiva. |
| Browser | Chromium a 1440×900 e 390×844 emulato. Login, agenda, ricaricamento e 44 aperture di sezione fra due direttori, segreteria e professionista. Controllati contenuto, errori ed estensione orizzontale. Apertura della nuova anagrafica e chiusura con Esc. Sul pubblico scelta della modalità, direttore, slot e apertura del modulo. [Agenda](evidence/uat-ecae9dc/marco-1440.png) · [Professionista](evidence/uat-ecae9dc/ada-390.png) · [Direzione mobile](evidence/uat-ecae9dc/francesca-390.png) · [Slot desktop](evidence/uat-ecae9dc/pubblico-1440.png) · [Slot mobile](evidence/uat-ecae9dc/pubblico-390.png) · [Modulo](evidence/uat-ecae9dc/modulo-390.png) |

## Continuità e limiti

Il checkpoint precedente al rilascio conserva a servizi fermi i quattro volumi di Site, database e Redis, i parametri runtime, gli accessi demo e la configurazione del virtual host. Archivio cifrato AES-256 con chiave separata sullo stesso host e verifica SHA-256. Ripristino su rete interna e volumi separati con confronto dei contenuti prima dell’avvio. Dopo la migrazione sul clone e poi in UAT risultavano invariati i conteggi iniziali, le 935 tabelle e l’impronta delle 95 regole Custom DocPerm. Dopo il riavvio di backend e worker i conteggi della demo coincidevano con la prova sul clone.

Sul clone, il [backend precedente](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7750606751) di `4da20bd` ha letto i dati migrati e salvato una nota organizzativa, riletta dopo il ritorno a `ecae9dc`. Worker e scheduler della versione precedente erano fermi. Prima di riattivarli in caso di rollback, riconciliare il nuovo job di conferma e le code. Non sovrascrivere le scritture successive al checkpoint.

Solo sul clone sono stati provati anche la [conferma via browser](evidence/uat-ecae9dc/clone-conferma-390.png) da entrambi i dispositivi e, in una transazione annullata, la chiusura con orologio di prova, il compenso suggerito di 22 € prima dell’incasso, autorizzazione, pubblicazione, vista personale, pagamento parziale di 10 € e revoca. Il clone e i volumi temporanei sono stati rimossi.

Review tecnica indipendente di `/root/review_uat` sulla revisione integrata e sulle evidenze. Il reviewer ha ripetuto i percorsi pubblici da tastiera fino al modulo e ha letto le prove del backend. Restano aperti la copertura di tutte le azioni per interfaccia, l’accessibilità assistiva, il carico, il restore fuori host e l’accettazione Owner. Il collaudo della demo non autorizza il Go-Live.
