# Centro Change V1 · punto di ripresa

**[Prove operative · Issue #18](qa/CC-V1-READY.md)** · La [PR #19](https://github.com/empv26/centro_change_V1/pull/19) contiene le novità su promemoria, comunicazioni manuali, accessi simultanei e intestatario. Sono state provate sul clone alla revisione `16ab507`. La demo online resta alla revisione precedente.

**[Fatture del mese · Issue #15](qa/CC-V1-AMMINISTRAZIONE-UX.md)** · In Amministrazione scegliere Fatture emesse o Fatture ricevute e dicembre 2026. La [PR #16](https://github.com/empv26/centro_change_V1/pull/16) è sulla demo. [Cosa manca per chiudere la parte operativa](ROADMAP.md#quando-possiamo-dire-che-la-webapp-è-pronta).

**La [demo UAT](https://centro-uat.empv.it/premium) è pronta per il collaudo Owner.** La versione `e50c0ef` integra il [primo riscontro](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7801882513). Ricaricare le schede già aperte. Gli accessi sono invariati. Il gestionale e il [primo incontro](https://centro-uat.empv.it/primo-incontro) usano dati sintetici. [Versione installata e verifiche](RUNTIME-BASELINE.md) · [Issue #1](https://github.com/empv26/centro_change_V1/issues/1) · [Attività successive](ROADMAP.md).

## Come riprendere

1. Leggere gli ultimi riscontri dell’Owner sulla [Issue #18](https://github.com/empv26/centro_change_V1/issues/18), sulla [Issue #15](https://github.com/empv26/centro_change_V1/issues/15) e sulla Issue #1 e confrontarli con la [configurazione della demo](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790200177) e la [ricevuta di installazione](https://github.com/empv26/centro_change_V1/issues/15#issuecomment-7805786262). La versione installata in UAT è `e50c0ef`. Verificare eventuali modifiche successive su GitHub e, se pertinente, l’immagine effettivamente servita. Un aggiornamento dei soli documenti può avere uno SHA diverso.
2. Partire dalle osservazioni del collaudo. Per ogni anomalia registrare sulla Issue versione, ruolo, sede demo, dispositivo, percorso, risultato atteso e osservato, eventuale ID della [matrice](qa/FUNCTIONAL-COVERAGE-DETAIL.csv). Omettere credenziali, persone e dati reali. Confrontare con le [decisioni vigenti](DECISIONS.md) e riprodurre in isolamento prima della correzione.
3. Riutilizzare le prove ancora applicabili. Ripetere i percorsi interessati da modifiche o regressioni e i controlli previsti per la nuova revisione. Conservare i dati della demo. Il [mese sintetico](qa/MESE-V1.md) e la [demo integrata su clone](qa/DEMO-INTEGRATA-V1.md) sono scenari di laboratorio distinti dalla VPS.
4. Per la configurazione leggere prima [dati ricevuti e 10 gruppi di informazioni per l’avvio](qa/AVVIO-V1.md), poi controllare il registro riservato e le decisioni HC-0005 più recenti. Chiedere solo le informazioni ancora mancanti. Gli originali restano fuori Git.

## Risultati acquisiti

| Passaggio | Risultato e limite |
|---|---|
| [CC-V1-READY](qa/CC-V1-READY.md) | Factory `READY_FOR_REVIEW` in isolamento. Quattro criteri superati e [due review indipendenti](https://github.com/empv26/centro_change_V1/pull/19#issuecomment-7810470726). [Versione proposta](https://github.com/empv26/centro_change_V1/pull/19) e [controlli CI](https://github.com/empv26/centro_change_V1/pull/19/checks). Le [decisioni Owner](https://github.com/empv26/centro_change_V1/issues/18#issuecomment-7810225656) risolvono tre voci del registro. Accettazione delle schermate, aggiornamento UAT, merge e rilascio sono separati. |
| [CC-V1-AMMINISTRAZIONE-UX](qa/CC-V1-AMMINISTRAZIONE-UX.md) | Factory `READY_FOR_REVIEW` in isolamento. Quattro criteri, due review tecniche e [sette workflow CI](https://github.com/empv26/centro_change_V1/pull/16/checks) superati. [Controlli UAT](https://github.com/empv26/centro_change_V1/issues/15#issuecomment-7805786262) completati. Restano aperti accettazione Owner e merge. |
| [CC-V1-RIALLINEAMENTO-UX](qa/CC-V1-RIALLINEAMENTO-UX.md) | Revisione precedente `5cdaca4` della [PR #13](https://github.com/empv26/centro_change_V1/pull/13). Sei criteri isolati, due review e [sette workflow CI](https://github.com/empv26/centro_change_V1/pull/13/checks) superati. [Documentazione e Factory](https://github.com/empv26/centro_change_V1/pull/14) in review. Restano aperti accettazione Owner e merge. |
| [CC-V1-PRELIVE](qa/CC-V1-PRELIVE.md) | Factory EMPV v1.1 `VERIFIED`. Sette criteri superati in isolamento, review su `66d824f`. CAP-038 copre [98 POST per i controlli di sessione](evidence/prelive/post.csv) e 23 metodi HTTP con dati applicativi. |
| [Accettazione Owner](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7788659462) | Approvati il collaudo isolato e Nuovo paziente desktop/mobile. L’accettazione dell’intero prodotto è ancora aperta. |
| [Merge della PR #11](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7789008083) | [Sette workflow superati](https://github.com/empv26/centro_change_V1/pull/11/checks) su `b037052`, stesso albero del merge `28fd5f9`. Le PR #6–10 sono già comprese. La [PR #5](https://github.com/empv26/centro_change_V1/pull/5) descrive l’installazione precedente. Evitare di reintegrare quelle revisioni. |
| [Aggiornamento UAT](RUNTIME-BASELINE.md) | Completato il 17 dicembre 2026 alle 13:21 italiane. Verificati 26 accessi, permessi, prenotazione, servizi, registri mensili, PDF ed Excel. Produzione, dati reali, validazione fiscale e attivazioni esterne restano separati. |

## Cosa provare adesso

Seguire la [traccia Owner](qa/AVVIO-V1.md#collaudo-operativo-owner). Nella prima sede è già pubblicato un prospetto di dicembre per il profilo demo Ada. Restano da pagare 16,40 € alla professionista. Entrambe le fatture ai pazienti sono già saldate. In Amministrazione → Pagamenti pazienti si può scaricare il PDF. Evitare di ricreare il caso.

Le [14 configurazioni di avvio](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7790231750) hanno un esito specifico nella colonna `Esito_demo` del CSV. **11 configurate o esemplificate sulla UAT, una rettifica provata solo sul clone e due verifiche di backup e ripristino sullo stesso host.** La copia fuori host è rinviata a prima della produzione. Nessuna di queste 14 voci impedisce il collaudo operativo.

## Lettura del registro

La [matrice CSV](qa/FUNCTIONAL-COVERAGE-DETAIL.csv) conserva 110 ID. In `Stato_operativo` risultano **63 completati, 14 da configurare per l’avvio reale, 13 da confermare, 4 integrazioni esterne, 16 fuori perimetro e 0 da completare**. Un esito tecnico positivo vale per il solo perimetro provato. Importazione e riconciliazione bancaria sono escluse. Restano disponibili bonifico e conti di pagamento.

- Per il riscontro V1 leggere `Evidenza_V1`. Per le attività aperte leggere informazione richiesta, responsabile, conseguenza e attività necessaria. Prima di coinvolgere il cliente verificare anche `Dati_disponibili`, `Applicazione_verificata` e `Fonte_configurazione` dove compilati. Un campo vuoto da solo non prova che manchi il dato.
- `Stato`, `Owner`, `Stato_consolidamento`, prove e lacune precedenti descrivono le revisioni indicate. Le Issue importate appartengono al [repository sorgente](https://github.com/2008hitch-afk/centrochange_core). `MVP-MAP` rinvia alla [mappa delle capability](https://github.com/2008hitch-afk/centrochange_core/blob/05020e1ee5c23c58f2906afa490ff50be109eb93/docs/MVP-IMPLEMENTATION-CAPABILITY-MAP-v0.1.yaml).

## Riferimenti delle prove precedenti

- Premium e archivi — [18 confronti sintetici](evidence/collaudo-owner-222), [review](https://github.com/2008hitch-afk/centrochange_core/pull/223#issuecomment-7661889118), [documenti e stampe](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48854787458).
- Multisede — [collaudo](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952984015), [schermate](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952984015/artifacts/16607629598), [primo incontro](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48952988332), [PR #212](https://github.com/2008hitch-afk/centrochange_core/pull/212).
- Finance — [suite e rollback](https://github.com/2008hitch-afk/centrochange_core/actions/runs/48984477751/job/150664757482), [review](https://github.com/2008hitch-afk/centrochange_core/pull/216#issuecomment-7653129614), [schermate](https://github.com/2008hitch-afk/centrochange_core/tree/05020e1ee5c23c58f2906afa490ff50be109eb93/docs/evidence/finance-215), [stampa](https://github.com/2008hitch-afk/centrochange_core/issues/215#issuecomment-7655955726), [incassi](https://github.com/2008hitch-afk/centrochange_core/actions/runs/49041265013), [ricevuta storica](https://github.com/2008hitch-afk/centrochange_core/issues/222#issuecomment-7662316912).
- GOAL-02 — [prove RC1](https://github.com/2008hitch-afk/centrochange_core/blob/a5cd7982506f5ed557a88603b26763ec0af5b16c/docs/uat/UAT-EVIDENCE-PACKAGE.md), [regressioni](https://github.com/2008hitch-afk/centrochange_core/blob/a5cd7982506f5ed557a88603b26763ec0af5b16c/docs/evidence/GOAL-02-BACKLOG-2026-10-07.md), [accettazione UX](https://github.com/2008hitch-afk/centrochange_core/issues/75#issuecomment-6604801073).
