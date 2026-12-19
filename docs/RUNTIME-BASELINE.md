# UAT V1 · versione installata

[Stato e ripresa](STATUS.md) · [Verbale dell’aggiornamento](https://github.com/empv26/centro_change_V1/issues/21#issuecomment-7812506348) · [Configurazione demo conservata](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756)

Aggiornamento della sola [demo](https://centro-uat.empv.it/premium) completato il **17 dicembre 2026 alle 17:18 a Roma**. Finestra dalle 16:17:05 alle 16:18:19 UTC. [Autorizzazione](https://github.com/empv26/centro_change_V1/issues/21#issuecomment-7812386853) · [Guida al collaudo](qa/AVVIO-V1.md) · [Prima fattura](qa/CC-V1-FINAL.md#prova-guidata)

| Controllo | Esito |
|---|---|
| Versione | [PR #22](https://github.com/empv26/centro_change_V1/pull/22) · `centrochange.source=736d7fc797f29fbd2800373bb7d80a1d69654fc5`. Immagine Docker `sha256:3dec819535c2fb205bffd17b2e04372cd7cac27c8060689e785716e853a69fc1`. Build da archivio Git e verifica con la [ricetta di rilascio](../infra/README.md). |
| Servizi | Nove container attivi. Backend, frontend, WebSocket, scheduler e due worker sulla stessa immagine. Due worker online secondo `bench doctor`. MariaDB 11.8.8 e i due Redis hanno conservato i rispettivi container. Un solo Site, quattro volumi persistenti, rete privata. |
| App | Frappe ed ERPNext 16.50.0, Builder 1.35.1, Healthcare 16.6.1, centrochange_core 0.0.1. Nessuna migrazione di schema, modifica di ruoli o DocPerm o rigenerazione dei dati. |
| Ingresso | Nginx inoltra al frontend su `127.0.0.1:8082`. HTTPS, TLS 1.3, WebSocket 101 e cinque asset Premium verificati. Durante i controlli fino alle 16:19:07 UTC sono state osservate 654 richieste al frontend e 0 risposte HTTP 5xx. |

## Cosa è stato verificato sulla VPS

- [Gestionale](https://centro-uat.empv.it/premium) — login e logout dei 26 account demo, 3 gestionali e 23 professionali. Verifiche per ruolo e sede su pazienti, note private, configurazione e amministrazione. Due sedi, 25 profili professionali inclusi i direttori, 27 agende e quattro utenti tecnici o di sistema oltre ai 26 accessi.
- [Primo incontro](https://centro-uat.empv.it/primo-incontro) — quattro combinazioni tra due direttori e due modalità, 20 minuti gratuiti, stessi slot per direttore. Usare il calendario Europe/Rome. Prove Chromium a 1440 e 390 px fino al modulo senza inviare la prenotazione.
- Comunicazioni — otto modelli e anteprima via HTTPS. Verificati promemoria a 24 ore e pulsante di simulazione manuale dalla fattura. Invii disattivati, zero account email e coda vuota.
- Agenda e Servizi — su computer e telefono emulato, apertura della scheda di prenotazione da uno spazio libero in giorno e settimana, clic e tastiera, chiusura senza salvare. Catalogo senza seconda lista dei professionisti.
- Disponibilità — 16 disponibilità iniziali pari all’apertura delle sedi, 08:00–21:00 da lunedì a sabato. I sette turni completi e gli orari dei direttori sono invariati. Ogni fascia si può modificare. Le due sedi hanno accesso al servizio privato solo con i direttori, entro le loro disponibilità. Il servizio non è pubblico.
- Compensi — 109 regole, incluse le 50 condizioni dei collaboratori con decorrenza 17 dicembre e una limitata al 15 dicembre per la sola seduta di esempio. Le altre 58 regole preesistenti restano invariate. Il maturato include le sedute svolte e insolute. Le condizioni dei direttori sono esempi.
- Amministrazione — dalla seconda sede si vedono i dati di entrambe le sedi autorizzate per la stessa società. Verificati pagamenti, fatture emesse e ricevute, spese e prospetto di dicembre. Due fatture da 44 € già saldate prima del passaggio, 88 € incassati e 0 € da incassare. Scaricato il PDF del 15 dicembre con residuo zero. Per il prospetto di Ada la fattura fornitore da 26,40 € ha un pagamento di 10 € e un residuo di 16,40 €. Originale XML sintetico privato.
- [Fatture per mese](qa/CC-V1-AMMINISTRAZIONE-UX.md) — dicembre 2026, filtri Saldate e Parziali, dettaglio, passaggio a Spese con conservazione del mese. Verificati i valori degli Excel e le due pagine del PDF cumulativo a entrambe le larghezze. Controllati i totali con entrambe le sedi di partenza e una sola riga per pagina sulle emesse. Nessuna nuova emissione o registrazione in UAT.
- Dati alla verifica — sei pazienti, otto appuntamenti, quattro conferme, due fatture attive, una passiva, due ricevute, tre pagamenti e dodici righe GL bilanciate. La terza seduta delle prove di interfaccia e il [mese di prova](qa/MESE-V1.md) con 23 fatture attive appartengono ai rispettivi cloni.
- Scheda del paziente e impostazioni — su computer e telefono emulato, apertura del cambio intestatario e delle impostazioni fatture. Chiusura senza modifiche. I salvataggi sono stati eseguiti solo in isolamento.

## Recupero e verifiche successive

Durante questo intervento MariaDB ha conservato il container e il numero di riavvii. Nel precedente intervento del 17 dicembre era stato registrato un esaurimento di memoria prima del rilascio. Controllare la memoria prima delle build e separarle dalle prove pesanti del browser.

Backup cifrato di database, file del Site e configurazioni, checksum SHA-256 verificati. Ripristino su rete interna e volumi separati con MariaDB vuoto. Nel ripristino conservare anche proprietario e modalità della radice del volume Site. Sul clone provati avvio precedente, aggiornamento e ritorno con ricarica e verifica del modello nativo di ciascuna immagine. Clone e volumi temporanei rimossi.

Confrontati inventario delle 935 tabelle, contenuto di 30 tabelle selezionate e dati di accesso. Impronta SHA-256 del riepilogo invariata tra origine, ripristino, prove di versione e UAT dopo i controlli — `fc8e254471488250033305872d250c9e75d1da976208964ef74c1e54c8c03ff6`. La prova è sullo stesso host. Restano da definire deposito esterno, custodia, conservazione e obiettivi di recupero.

Per un eventuale ritorno autorizzato, salvaguardare le operazioni successive e acquisire una nuova copia. Ripristinare per i sei servizi la [versione precedente](https://github.com/empv26/centro_change_V1/issues/15#issuecomment-7805786262) `e50c0efb2267ac2c6ef9bdad98908973ceda8b2d`, immagine `sha256:1b82427058411800af4121f17a453560c1c74cea1ba1650b3e5e78c14d2f8722`. Eseguire `bench --site centrochange.local --force reload-doc centro_change_core print_format centro_change_fattura_di_prova` e `bench --site centrochange.local clear-cache`. Verificare immagine, modello, HTTPS, accessi, documenti e saldi. Nessun ripristino automatico del database.

## Prove precedenti

[Configurazione del 17 dicembre alle 00:14 UTC](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790200177) su `28fd5f9`. Prima della configurazione è stata verificata una seconda copia cifrata su clone separato. Provati annullamento, persistenza e ripetizione del caso senza duplicati. Solo sul clone, con annullamento, provati cambio della percentuale futura, modifica di prezzo e durata, emissione della privata dalla società per ciascun direttore, rifiuto della prenotazione da parte di un terzo professionista e [rettifica motivata](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790231750). La UAT conserva solo il caso ordinario della prima sede.

[Prima installazione](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7750606751) · [Prove precedenti e schermate su ecae9dc](https://github.com/empv26/centro_change_V1/blob/737470683c5be05de1aec2dd20ece47ed643140c/docs/RUNTIME-BASELINE.md) · [Collaudo isolato PRELIVE](qa/CC-V1-PRELIVE.md)
