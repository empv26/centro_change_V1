# UAT V1 · versione installata

[Stato e ripresa](STATUS.md) · [Verbale dell’aggiornamento](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7789215507) · [Configurazione demo conservata](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756)

Aggiornamento completato il **16 dicembre 2026 alle 23:27 UTC**, 17 dicembre alle 00:27 a Roma. Finestra operativa dalle 23:26:10 alle 23:27:09 UTC. La [configurazione sintetica successiva](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790200177) è stata verificata il 17 dicembre alle 00:14 UTC, sullo stesso codice.

| Controllo | Esito |
|---|---|
| Versione | [Merge della PR #11](https://github.com/empv26/centro_change_V1/commit/28fd5f94566aa767549312d3000e4fb8f0164352). Label `centrochange.source=28fd5f94566aa767549312d3000e4fb8f0164352`. Immagine Docker `sha256:9417ed79aab693ba5cd7322d8164af4a82b39149471054c07e5633a38ce28d3b`. Build da archivio Git e verifica con la [ricetta di rilascio](../infra/README.md). |
| Servizi | Nove container attivi. Backend, frontend, WebSocket, scheduler e due worker sulla stessa immagine. Due worker online secondo `bench doctor`. MariaDB 11.8.8 e i due Redis hanno conservato i rispettivi container. Un solo Site, quattro volumi persistenti, rete privata. |
| App | Frappe ed ERPNext 16.50.0, Builder 1.35.1, Healthcare 16.6.1, centrochange_core 0.0.1. Nessuna migrazione di schema, modifica di ruoli o DocPerm o rigenerazione dei dati. |
| Ingresso | Nginx inoltra al frontend su `127.0.0.1:8082`. HTTPS, TLS 1.3, WebSocket 101 e cinque asset Premium verificati. Nessun errore HTTP 5xx nei primi 527 accessi osservati dopo il passaggio. |

## Cosa è stato verificato sulla VPS

- [Gestionale](https://centro-uat.empv.it/premium) — login e logout dei 26 account demo, 3 gestionali e 23 professionali. Verifiche per ruolo e sede su pazienti, note private, configurazione e finanza. Due sedi, 25 profili professionali inclusi i direttori, 27 agende e quattro utenti tecnici o di sistema oltre ai 26 accessi.
- [Primo incontro](https://centro-uat.empv.it/primo-incontro) — quattro combinazioni tra due direttori e due modalità, 20 minuti gratuiti, stessi slot per direttore. Chromium a 1440×900 e 390×844 emulato fino al modulo senza inviare la prenotazione. Il test iniziale con la data UTC del giorno precedente ha ricevuto 417. La ripetizione con `Europe/Rome` e la data proposta dall’app sono riuscite.
- Comunicazioni — accesso Premium e anteprima da Notifiche su entrambe le dimensioni, otto anteprime verificate via HTTPS. Invii disattivati, zero account email e coda vuota. Nessun dato reale.
- Agenda — 16 disponibilità iniziali pari all’apertura delle sedi, 08:00–21:00 da lunedì a sabato. I sette turni completi e gli orari dei direttori sono invariati. Ogni fascia si può modificare. Le due sedi hanno accesso al servizio privato solo con i direttori, entro le loro disponibilità. Il servizio non è pubblico.
- Finanza — 109 regole, incluse le 50 condizioni dei collaboratori con decorrenza 17 dicembre e una limitata al 15 dicembre per la sola seduta di esempio. Le altre 58 regole preesistenti restano invariate. Il maturato include le sedute svolte e insolute. Le condizioni dei direttori sono esempi.
- Prospetto di dicembre — verificato in Chromium su desktop come gestore e su mobile emulato come professionista. Un diverso professionista non ha accesso. Fattura fornitore collegata al prospetto, originale XML privato sintetico, pagamento parziale e residuo aperto. Dare e avere bilanciati per documento. Nessun invio esterno.
- Dati dopo la configurazione — sei pazienti, otto appuntamenti, quattro conferme, due fatture attive, una passiva, una ricevuta, due pagamenti e dieci righe GL. Il [mese di prova](qa/MESE-V1.md) con 23 fatture attive appartiene al clone.

## Recupero e verifiche successive

Backup cifrato di database, file del Site e configurazioni, checksum SHA-256 verificati. Ripristino su rete interna e volumi separati con MariaDB vuoto. Nel ripristino conservare anche proprietario e modalità della radice del volume Site. Sul clone provati avvio precedente, aggiornamento del backend e ritorno alla versione precedente. Clone e volumi temporanei rimossi.

Al passaggio di versione, prima di aggiungere il caso amministrativo, sono stati confrontati conteggio utenti, elenco delle 935 tabelle e contenuto di 19 tabelle selezionate, inclusi ruoli e 95 Custom DocPerm. Impronta SHA-256 del riepilogo invariata tra origine, ripristino, prove di versione e UAT dopo i controlli — `2a7b0c7753941e15fc89b19000c05539e64017d3b15ae858998aa88f4ed82b40`. La prova è sullo stesso host. Restano da definire deposito esterno, custodia, conservazione e obiettivi di recupero.

Prima della configurazione è stata verificata una seconda copia cifrata su clone separato. Provati annullamento, persistenza e ripetizione del caso senza duplicati. Solo sul clone, con annullamento, provati cambio della percentuale futura, modifica di prezzo e durata, emissione della privata dalla società per ciascun direttore, rifiuto della prenotazione da parte di un terzo professionista e [rettifica motivata](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790231750). La UAT conserva solo il caso ordinario della prima sede.

Per verificare la versione confrontare label e ID immagine dei sei servizi con la tabella e la ricevuta più recente. Per un eventuale ritorno autorizzato usare il [verbale operativo](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7789215507). La versione precedente era `ecae9dc265dcc66b65c08380238e8fd55242d04c`, immagine `sha256:b201c753eab5c1a97b234ce2178ff4a7b9cce37e1ee6cf6360a491da310a0101`. Prima del ritorno riesaminare la protezione del primo comando dopo il login corretta nella PR #11 e preservare le scritture successive. Nessun ripristino automatico del database.

[Prima installazione](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7750606751) · [Prove precedenti e schermate su ecae9dc](https://github.com/empv26/centro_change_V1/blob/737470683c5be05de1aec2dd20ece47ed643140c/docs/RUNTIME-BASELINE.md) · [Collaudo isolato PRELIVE](qa/CC-V1-PRELIVE.md)
