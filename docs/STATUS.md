# Stato della V1

Il [repository V1](https://github.com/empv26/centro_change_V1) è la fonte per lo sviluppo. La V1 riprende la release UAT `e5a2179`. Nel dettaglio seduta è stata aggiunta una distanza tra il bordo di focus del pulsante di ritorno e il titolo, verificata in Chromium su desktop e mobile. Nel backend la sola differenza riguarda il collaudo sintetico `dev_bootstrap.smoke`, che usa un account professionale di prova e rimuove i callback creati dalla fixture. La V1 include inoltre la ricetta di prima installazione e i controlli portabili per il nuovo repository. Il [registro del runtime](RUNTIME-BASELINE.md) identifica la sorgente installata, i servizi, gli asset e il dominio. Le Issue e PR citate come prove della baseline appartengono al repository precedente.

## Collaudo disponibile

- Il collaudo Premium comprende direzione, segreteria, professionista, commercialista e pubblico. Il reviewer ha esaminato 250 combinazioni di schermata e dimensioni, comprese viste popolate, modali, tastiera e touch emulato. La consegna tecnica include tipografia, spazi, agenda, pagamenti, fornitori, impostazioni e notifiche. [18 confronti sintetici](evidence/collaudo-owner-222) · [Review indipendente](https://github.com/2008hitch-afk/centrochange_core/pull/223#issuecomment-7661889118)
- I test Finance hanno confrontato documenti nativi, incassi cumulativi e parziali, compensi, fatture ricevute e quadrature. La UAT conserva la fattura **di prova** da 166 €, saldata, con quattro righe da 44, 44, 39 e 39 €. Per consultarla usare nella Premium la scheda del paziente dimostrativo **TEST Fattura Italia Cumulativa → Pagamenti**. [Collaudo nativo](https://github.com/2008hitch-afk/centrochange_core/actions/runs/49041265013) · [Ricevuta UAT](https://github.com/2008hitch-afk/centrochange_core/issues/222#issuecomment-7662316912)
- Sul Site sintetico sono stati provati agenda multisede, assegnazioni, riservatezza delle note, primo incontro pubblico, migrazione e rollback con conservazione dei dati. La [matrice dei 110 requisiti](qa/FUNCTIONAL-COVERAGE-DETAIL.csv) distingue ambiente, prova e lacune puntuali.

## Attività aperte

L’accettazione funzionale e visiva compete all’Owner. Restano da confermare i dati operativi delle sedi, le condizioni economiche effettive e il modello fiscale definitivo con il commercialista. PEC, SdI, Sistema TS e il collegamento al software dei commercialisti richiedono un mandato e una validazione separati. La [roadmap](ROADMAP.md) raccoglie verifiche e decisioni residue.
