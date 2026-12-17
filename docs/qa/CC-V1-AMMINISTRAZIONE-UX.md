# Come trovare le fatture di un mese

[Issue #15](https://github.com/empv26/centro_change_V1/issues/15) · [PR #16](https://github.com/empv26/centro_change_V1/pull/16) · [Review](https://github.com/empv26/centro_change_V1/pull/16#issuecomment-7805088972) · [Controlli CI](https://github.com/empv26/centro_change_V1/pull/16/checks) · [Versione installata](../RUNTIME-BASELINE.md)

## Percorso per la segreteria

1. Aprire **Amministrazione → Fatture emesse** per le fatture ai pazienti. Scegliere **Fatture ricevute** per quelle dei fornitori e dei professionisti. Le due sedi autorizzate della stessa società sono già riunite.
2. Scegliere mese e anno. Le frecce cambiano mese. **Scegli date** permette di impostare un intervallo e confermarlo con **Applica**. Passando a Spese, Riepilogo, Report o Esportazioni il periodo resta selezionato.
3. Cercare numero o intestatario. Chi può gestire i pagamenti può cercare anche il nome del paziente collegato alla seduta. Nelle ricevute cercare numero o fornitore e premere **Cerca**. Gli originali senza data si consultano con la casella dedicata.
4. Per vedere chi deve ancora saldare scegliere **Stato → Da incassare anche in parte**. Per i fornitori scegliere **Da pagare anche in parte**. **Parziali** mostra le fatture con un pagamento incompleto. I totali riguardano tutti i risultati della ricerca, comprese le pagine successive.
5. Premere il numero per leggere il dettaglio. Nelle emesse confermate sono visibili le date delle sedute e i pagamenti collegati accessibili. **Apri PDF** apre il singolo documento. **Scarica PDF** riunisce i documenti confermati della selezione. **Scarica Excel** esporta l’elenco filtrato. Gli originali delle ricevute restano nel dettaglio protetto.

Per creare una fattura partire da **Pagamenti pazienti** o dal pulsante in Fatture emesse. Se la seduta è già pagata, usare **Crea fattura** una volta sola. Per una fattura esistente resta disponibile il PDF.

### Come leggere le cifre

Le emesse seguono la data di emissione e le ricevute la data sul documento del fornitore. Il CSV per il commercialista segue la data di registrazione. **Già saldato** è la parte del totale che non risulta più aperta oggi. Se si incassa a febbraio una fattura di gennaio, la fattura resta in gennaio e il suo residuo si aggiorna. Riepilogo mostra invece gli incassi avvenuti nel periodo. Bozze, annullate, note di credito e documenti da verificare restano distinti dai totali delle fatture confermate in euro.

## Prova sulla demo del 17 dicembre 2026

[Installazione e controlli mirati](https://github.com/empv26/centro_change_V1/issues/15#issuecomment-7805786262) su computer e telefono emulato. Scegliere dicembre 2026. Due fatture ai pazienti da 44 € saldate e una fattura ricevuta da 26,40 €, pagata per 10 €. Scaricati e controllati i due elenchi Excel e il PDF di due pagine. [Dati e limiti della verifica](../RUNTIME-BASELINE.md).

## Evidenze isolate del 17 dicembre 2026

Revisione `e50c0efb2267ac2c6ef9bdad98908973ceda8b2d`. Prove isolate sulla webapp esistente. Dati esclusivamente sintetici. Le schermate di gennaio usano risposte simulate del test browser. Le immagini del dettaglio e di Spese provengono dal clone di novembre. Nessuno di questi esempi è stato trasferito sulla UAT.

| Criterio | Risultato | Prova |
|---|---|---|
| AC-1 · EMESSE | PASS. Gennaio, tre fatture da 168 € complessivi, 104 € saldati e 64 € residui. Selezione parziali, passaggio di anno, periodo vuoto e PDF. Sul clone dettaglio da 44 € con 20 € pagati e 24 € residui. | [Computer](../evidence/amministrazione-ux/emesse-desktop.png) · [Telefono](../evidence/amministrazione-ux/emesse-mobile.png) · [Dettaglio](../evidence/amministrazione-ux/dettaglio-desktop.png) · [Dettaglio mobile](../evidence/amministrazione-ux/dettaglio-mobile.png) |
| AC-2 · RICEVUTE | PASS. Fattura da 100 €, pagati 40 €, restano 60 €. Controllo degli originali senza data separato dal mese. | [Computer](../evidence/amministrazione-ux/ricevute-desktop.png) · [Telefono](../evidence/amministrazione-ux/ricevute-mobile.png) |
| AC-3 · PERIODO | PASS. Intervallo personalizzato, rifiuto delle date invertite, mantenimento nelle spese e nelle esportazioni. Verifica delle somme su più pagine e download Excel e PDF. | [Computer](../evidence/amministrazione-ux/periodo-desktop.png) · [Telefono](../evidence/amministrazione-ux/periodo-mobile.png) |
| AC-4 · Accessi e regressioni | PASS isolato. Quattro profili abilitati, dieci rifiuti attesi su professionista e ospite. Tastiera, schede, accessi diretti, link, lettura dopo scrittura e annullamento della transazione di prova. | [Comandi e risultati](../evidence/amministrazione-ux/prove.txt) · [Confronto](../evidence/amministrazione-ux/confronto.json) |

### Copia isolata

Base installata della precedente UAT con Frappe ed ERPNext 16.50.0, MariaDB 11.8.8 vuoto, codice e asset del ramo montati in sola lettura. Rete Docker interna senza porte pubblicate. Dati iniziali generati da `v1_month_acceptance.prepare_demo`. Verifiche API con `v1_role_acceptance.invoice_registers`, browser Chromium da 1440 e 390 px con la UI compilata. La prova principale legge 23 fatture di novembre da 44 €, per 1.012 € complessivi, 468 € saldati e 544 € residui. Nei file Excel delle otto parziali il totale è 352 € e il residuo 192 €. Il PDF contiene otto pagine. Controlli ripetuti su entrambe le dimensioni.

Una transazione aggiuntiva ha prenotato, chiuso e fatturato una seduta il 26 ottobre e una il 7 dicembre sulle due sedi. Risultati mensili di 1, 23 e 1 fatture. Con una riga per pagina il periodo complessivo ha restituito 25 fatture, 1.100 € totali e 632 € residui. Dopo il rollback il conteggio è tornato a 23. Le risorse temporanee del clone sono state rimosse.

### Review, limiti e ritorno

Le review indipendenti di `/root/review_auth` e `/root/review_ux` sul primo commit `6d74fe7` e sul delta `e50c0ef` confermano l’esito. Corretti il filtro sugli originali per società e il formato della valuta. Le prove sono circoscritte a una società e due sedi. Nessuna prova di un trasferimento di sede tra società. Periodo limitato a 366 giorni di differenza, 2.000 documenti prima dei filtri testuali e di stato, PDF fino a 150 documenti confermati. I limiti massimi di generazione PDF restano da misurare.

Riutilizzati [i permessi di lettura Frappe](https://docs.frappe.io/framework/user/en/api/database), [il generatore XLSX della versione installata](https://github.com/frappe/frappe/blob/v16.50.0/frappe/utils/xlsxutils.py) e il modello di stampa esistente. Nessuna dipendenza aggiunta o modifica a schema, ruoli e permessi assegnati. Per il ritorno ripristinare insieme backend e asset della revisione precedente, preservando tutte le registrazioni. Restano separati l’accettazione dell’Owner e il merge.
