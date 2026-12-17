# Centro Change V1 · attività residue

[Stato e punto di ripresa](STATUS.md) · [Issue #1](https://github.com/empv26/centro_change_V1/issues/1) · [Decisioni vigenti](DECISIONS.md) · [Registro dei requisiti](qa/FUNCTIONAL-COVERAGE-DETAIL.csv)

## Quando possiamo dire che la webapp è pronta

Per chiudere la parte operativa servono tre risultati. La [checklist di avvio](qa/AVVIO-V1.md) distingue i dati già disponibili dalle decisioni aperte e dai passaggi di produzione.

1. **Una giornata completa approvata.** Direzione, segreteria e professionista devono poter passare dal primo incontro alla prenotazione, chiudere una seduta, registrare il pagamento ed emettere la fattura una volta sola. Verificare anche la riservatezza delle note. Concludere il mese trovando le [fatture emesse e ricevute](qa/CC-V1-AMMINISTRAZIONE-UX.md), le spese, i residui e il compenso.
2. **Regole confermate con esempi verificabili.** Sul [clone operativo](qa/CC-V1-READY.md) sono già stati provati fattura, rettifica, pagamento parziale al fornitore e cambio di intestatario dopo il colloquio gratuito. Convalidare con i referenti emittente, modello, importi, compensi, privacy e testi. Il promemoria è impostato a 24 ore e la comunicazione sulla fattura è manuale. I messaggi sono simulati.
3. **Versione stabile e accettata.** Gli accessi simultanei e la stampa mensile hanno superato la prova isolata. Verificare capacità e memoria dell’ambiente di destinazione nel passaggio autorizzato. La revisione pubblicata ha superato la CI e le prove tecniche in UAT. Raccogliere l’esito del collaudo Owner, correggere eventuali anomalie, registrare l’accettazione e consolidare le modifiche approvate.

Tenere per ultimi i ritocchi di testo e grafica e gli automatismi TS e SdI. Prima dell’uso reale concordare con il commercialista la gestione degli adempimenti ancora manuali. Migrazione, copia fuori VPS e rilascio hanno una [verifica separata](#3-migrazione-e-consegna).

## 1. Collaudo operativo

La [versione installata con la Issue #21](qa/CC-V1-FINAL.md) ha superato il collaudo isolato con società fittizia. Usare la [demo UAT](RUNTIME-BASELINE.md) con gli accessi sintetici già disponibili. Per raccogliere i riscontri dell’Owner seguire la [traccia di collaudo](qa/AVVIO-V1.md#collaudo-operativo-owner). Distinguere difetti riproducibili, parametri demo e decisioni da confermare. Per ogni osservazione collegare il requisito e l’esito della verifica sulla Issue #1. Registrare esplicitamente l’esito dell’Owner e gli eventuali limiti di accettazione.

## 2. Configurazione e validazione

La [checklist di avvio](qa/AVVIO-V1.md#informazioni-ancora-necessarie) raccoglie le richieste per referente. Riutilizzare i dati già presenti nel registro riservato. L’applicazione dei valori definitivi richiede il mandato per l’ambiente interessato.

| Area | Risultato atteso |
|---|---|
| Sedi e agenda | In prova i turni provvisori seguono l’apertura. Prima dell’avvio reale rivedere le eccezioni, i turni effettivi e le abilitazioni per sede. Confermare il trattamento fiscale dei servizi e l’emittente della privata. Per ciascun direttore verificare il calendario condiviso fra sede principale e online, le pause, le assenze e il blocco degli slot occupati. |
| Accessi e pazienti | Convalidare i profili effettivi per ruolo e sede. Provare il cambio di intestatario con motivo dopo il solo colloquio gratuito e il diniego in presenza di sedute a pagamento o documenti. |
| Fatture, spese e compensi | Convalidare con il commercialista profilo italiano, modello di fattura, trattamento dei servizi, pagamenti, rettifiche, regole dei compensi, costi comuni e importi senza associazione. [Prerequisiti locali](qa/CONTABILITA-LOCALE.md) · [Modello di fattura](https://github.com/2008hitch-afk/centrochange_core/issues/214). |
| Comunicazioni e privacy | Convalidare testi, mittente, destinatari, informativa e formulazione delle disdette a 48 ore. Nessun sollecito automatico. Conservare gli invii disattivati fino al mandato specifico. Per un messaggio già accodato riutilizzare la riga nativa. Se manca, verificare manualmente prima di riprovare. [Controlli e simulazioni](qa/COMUNICAZIONI-FISCO-V1.md). |

## 3. Migrazione e consegna

- Concordare fonti, tracciati, identificativi, storico e saldi da trasferire. Adattare la [prova sintetica](../infra/prelive_rehearsal.py) ai tracciati autorizzati. Verificare duplicati, scarti, quadrature e ritorno prima di qualsiasi importazione reale.
- Prima della produzione, come [concordato con l’Owner](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790231750), verificare la copia cifrata fuori host, i tempi di recupero, la perdita tollerabile, la custodia delle chiavi e le responsabilità operative. Completare le prove pertinenti di carico, sicurezza, accessibilità e regressione sulla versione destinata al rilascio.
- Raccogliere separatamente accettazione finale, validazione fiscale e autorizzazione al rilascio. Concordare formazione, assistenza, monitoraggio, finestra e responsabile del ritorno. Il referente del sito ha confermato la fattibilità del cambio di collegamento. Il passaggio effettivo resta da coordinare. [Checklist di migrazione e Go-Live](qa/AVVIO-V1.md#migrazione-e-go-live).

## Perimetro e dipendenze

Le [attivazioni esterne](qa/AVVIO-V1.md#integrazioni-successive) richiedono decisioni dedicate. Il tracciato per il commercialista dipende dal contratto di scambio. Importazione e riconciliazione bancaria sono escluse. Le righe fuori perimetro del registro, inclusa la [correzione retroattiva dell’orario](https://github.com/2008hitch-afk/centrochange_core/issues/78), restano tali fino a decisione esplicita.

Per eventuali modifiche ai percorsi interessati, conservare i controlli indicati nella [review #209](https://github.com/2008hitch-afk/centrochange_core/pull/209#issuecomment-7638168787). In particolare, verificare le etichette personalizzate del primo incontro, la gestione dei log e del recupero del primo accesso dei direttori, i callback dopo rollback e i filtri CI quando cambiano soltanto il Dockerfile o gli strumenti di prova condivisi.
