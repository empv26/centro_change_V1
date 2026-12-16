# Collaudo contabile isolato V1

La società fittizia usa il profilo locale esistente. Per la sola contabilità fornitori il Site deve inoltre indicare `cc_operational_payables=1` (intero). Il flag resta assente per impostazione predefinita. Il profilo demo continua a richiedere identificativi SYNTHETIC. Non usare dati reali né attivare canali esterni.

## Prerequisiti e prova

1. Usare un bench temporaneo con stack pinned, rete interna, Site sintetico nuovo, applicazioni installate, setup DEV completato, senza Branch o Email Account, con `mute_emails=1`. I test richiedono un processo Administrator dedicato senza transazioni precedenti.
2. Dalla radice del bench, inizializzare Frappe per il solo Site temporaneo, connettersi ed eseguire il contenuto di [v1_local_acceptance.py](../../infra/v1_local_acceptance.py) e `print(run())`. Il codice crea nella transazione una seconda Company italiana in EUR, associa la sede e un centro di costo, abilita simulazione e configurazione fittizia, limita i flag al processo. Un XML con destinatario incoerente deve rimanere da verificare. La bozza valida deve produrre una sola fattura da 100 EUR. Ripetere conferma e due pagamenti da 40 e 60. Verificare residuo nullo, partita doppia per documento, importi CSV, libro giornale, bilancio di verifica e conteggi dopo rollback.
3. In un processo distinto eseguire `centrochange_core.finance.reporting_acceptance.run()` con dati demo. Verificare storni, rettifiche, compensi, dinieghi per ruolo e sede, accesso contabile in lettura e assenza di contenuto clinico.
4. In Premium verificare Finanza → Esportazioni. I registri raggruppano i documenti per sede di testata. Il report gestionale considera la sede della riga, separa i costi condivisi e i residui multisede. Il CSV gestionale distingue dettaglio e totali. Sommare soltanto voci omogenee dello stesso livello. Un margine vuoto segnala dati mancanti o un filtro incompatibile. Per XML e PDF usare fatture confermate e file privati disponibili.

## Attivazione e ritorno

Il profilo locale richiede `cc_synthetic_dev=0`, `cc_operational_company` coincidente con la società predefinita e quella della sede, Italia, EUR, centro di costo valido, CC Finance Settings coerente, simulazione attiva, verifica fiscale esplicita e modello imposte. Cambiare il modello revoca la verifica. Il controllo XML locale è limitato a una fattura TD01 in euro con identità italiane e prezzi supportati. Non certifica identificativi o conformità fiscale. Il PDF locale è una copia di consultazione. Validare il modello e le diciture prima dell’uso.

Nessuna migrazione o variazione DocPerm prevista. Disattivare il flag per bloccare nuove scritture passive. Prima di ogni ritorno di versione riconciliare i documenti locali esistenti, preservare originali, ledger e audit e verificare la leggibilità sulla versione di destinazione in clone. Il codice precedente limita le operazioni passive alla sola demo. Non trasformare il Site locale in demo e non cancellare movimenti per ripristinare il codice.
