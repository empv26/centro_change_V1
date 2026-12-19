# Prima fattura e collaudo operativo della V1

[Issue #21](https://github.com/empv26/centro_change_V1/issues/21) · [PR #22](https://github.com/empv26/centro_change_V1/pull/22) · [Review tecniche](https://github.com/empv26/centro_change_V1/pull/22#issuecomment-7812103127) · [Controlli GitHub](https://github.com/empv26/centro_change_V1/pull/22/checks) · [Risultati delle prove](../evidence/final/prove.txt)

Versione installata `736d7fc797f29fbd2800373bb7d80a1d69654fc5` del 17 dicembre 2026, rispetto a `1e8d107`. Include le modifiche della [PR #19](CC-V1-READY.md). La [scheda dell’ambiente](../RUNTIME-BASELINE.md) identifica la revisione effettivamente online. I quattro criteri sono verificati. La demo è pronta per il collaudo dell’Owner.

## Prova guidata

Usare dati sintetici e il profilo Direzione. Nella demo condivisa gli esempi già registrati sono di dicembre 2026. Non ricrearli. Ricaricare le pagine già aperte.

| Dove | Cosa provare | Immagini della prova isolata |
|---|---|---|
| Pazienti → scheda attiva | Dopo il solo primo colloquio gratuito, scegliere **Modifica intestatario fiscale**, indicare il motivo, salvare e riaprire la scheda. Una prenotazione a pagamento o un documento economico impediscono di cambiare l’intestatario. | [Computer](../evidence/final/intestatario-desktop.png) · [Telefono](../evidence/final/intestatario-mobile.png) |
| Pazienti → Dati per la fattura | Se manca codice fiscale o indirizzo, scegliere **Completa con dati di prova**. Alla riapertura compare la conferma. Per un familiare condiviso occorre confermare i dati. Un indirizzo già esistente e incompleto va verificato nell’anagrafica di origine. | [Computer](../evidence/final/dati-desktop.png) · [Telefono](../evidence/final/dati-mobile.png) |
| Amministrazione → Pagamenti pazienti | Per una seduta già pagata e ancora da fatturare, scegliere **Crea fattura**. Per fare le due operazioni insieme scegliere **Registra pagamento e crea fattura**. Cercare poi il numero in Fatture emesse. | [Guida ai registri](CC-V1-AMMINISTRAZIONE-UX.md) |
| Amministrazione → Impostazioni | Controllare metodo predefinito e diciture. Nel profilo operativo, prima di salvare un nuovo modello imposte è possibile ripristinare il precedente. Un cambio salvato richiede una nuova verifica per registrare incassi, fatture e pagamenti ai fornitori. | [Computer](../evidence/final/fatture-desktop.png) · [Telefono](../evidence/final/fatture-mobile.png) |
| Notifiche → Gestisci modelli email | L’anticipo iniziale è 24 ore. Le disdette restano a 48 ore. Il messaggio amministrativo si prepara solo su richiesta. | [Simulazioni](COMUNICAZIONI-FISCO-V1.md) |

## Risultati

1. **Ciclo su due sedi · PASS.** Sullo stack Frappe, ERPNext e Marley fissato nell’immagine candidata, una società italiana fittizia in profilo locale ha gestito le due sedi. In novembre sintetico sono stati provati due primi colloqui, 23 sedute da 44 € e la verifica di fine mese. Su 1.012 € fatturati risultano 468 € incassati e 544 € residui. Compensi dei collaboratori al 60% anche sugli insoluti, pari a 607,20 €. Per la prova i direttori hanno regole esplicite a zero. Il costo fornitore è 100 €, di cui 40 € pagati. Il margine di prova è 304,80 €. Ogni documento risulta bilanciato. Sul mese demo separato sono stati verificati anche acconto, saldo, nota di credito e riemissione. La configurazione provvisoria riguarda solo il processo di prova e le scritture del profilo locale sono annullate a fine test.
2. **Stampa · PASS.** Il modello nativo comune usa gli importi del documento, le date delle prestazioni associate e i pagamenti leggibili. La copia di consultazione omette le coordinate bancarie fittizie e la ripartizione esemplificativa del contributo. Verificati anteprima da nuova scheda, PDF con saldo parziale, download mensile e controlli di accesso. I testi di prova restano nella demo. La validazione fiscale è indipendente.
3. **Configurazioni · PASS.** Il completamento aggiunge soltanto i dati mancanti di una persona attiva, verifica collegamento e versione, registra un evento distinto e gestisce i tentativi ripetuti. Due salvataggi contemporanei con chiavi diverse sullo stesso intestatario senza indirizzo hanno creato un solo indirizzo e un evento. I dati della demo vengono generati dal sistema. In modalità locale il controllo del codice fiscale verifica il formato di 16 caratteri e i duplicati, senza certificarne la validità. Il metodo di pagamento può essere predisposto mentre si attende la verifica delle imposte.
4. **Consegna · PASS.** Immagine verificata, sette controlli CI e due review tecniche superati. Il laboratorio ha superato ripristino cifrato, verifica di 26 file privati e prova di importazione con annullamento. Dopo il [mandato Owner](https://github.com/empv26/centro_change_V1/issues/21#issuecomment-7812386853) è stata acquisita una nuova copia cifrata della UAT. Verificati ripristino, passaggio alla candidata e ritorno sul clone. [Aggiornamento della demo](https://github.com/empv26/centro_change_V1/issues/21#issuecomment-7812506348) concluso con conservazione dei dati e dei 26 accessi. Nessun merge, avvio reale, invio fiscale o modifica ai permessi.

## Evidenze e limiti

Il coordinatore ha eseguito le prove del gestionale a 1440 e 390 px sul clone con il codice candidato e il modello aggiornato. Ha verificato salvataggio, risposta HTTP e persistenza alla riapertura. La conferma per il familiare e l’annullamento del cambio imposte sono stati provati in Playwright con risposte simulate, la verifica delle imposte anche tramite i servizi sul profilo locale fittizio. Nessun test su clienti reali.

Il revisore indipendente Codex `/root/review_auth` ha controllato le correzioni su concorrenza, dati fiscali in demo e tracciamento. Il revisore indipendente Codex `/root/review_final_ui` ha eseguito otto percorsi simulati, verificato le prove del clone e confrontato le due interfacce con il [contratto Premium](../ui/FINAL.json). [Confronti](../evidence/final/confronto.json). La review tecnica non costituisce accettazione Owner.

## Ripetibilità

Per ripetere l’intero scenario usare l’immagine verificata della candidata, i pacchetti frontend installati e il browser indicato in `infra/browser/Dockerfile`. Il comando crea risorse temporanee interne e richiede un ambiente di laboratorio. Utilizzarlo solo se cambiano gli elementi sotto test o se servono nuove prove.

```bash
revision=736d7fc797f29fbd2800373bb7d80a1d69654fc5
printf '%s\n' '{"percentage":60,"shifts":{}}' | python3 -Bu infra/v1_demo.py --image "centro-change-v1:$revision" --profile-stdin
```

La prova del 17 dicembre è stata ripresa dopo l’interruzione del processo di controllo durante la preparazione del sito. Sono stati verificati immagine, isolamento, avvio nativo e assenza di sedi prima di eseguire sul medesimo sito la sequenza di `infra/v1_demo.py` successiva alla preparazione. I turni del mese sintetico sono quelli dello scenario di prova. La demo online conserva i turni già impostati.

## Come riprendere

- Partire dal [riscontro dell’Owner](AVVIO-V1.md#collaudo-operativo-owner) sulla versione pubblicata. Verificare prima [stato](../STATUS.md) e [ambiente](../RUNTIME-BASELINE.md). Evitare di reinstallare la demo o di ricreare il caso di dicembre.
- In UAT sono stati verificati con Chromium a 1440 e 390 px i registri, i download, il comando di simulazione dalla fattura, l’anticipo del promemoria, la finestra dell’intestatario e le impostazioni. Le scritture sulle schede, le emissioni e i cambi d’imposta sono stati provati in isolamento.
- Per i valori definitivi usare il [registro](FUNCTIONAL-COVERAGE-DETAIL.csv) e la [checklist di avvio](AVVIO-V1.md). Per le integrazioni future fare riferimento a [comunicazioni e controlli locali](COMUNICAZIONI-FISCO-V1.md). Restano fuori perimetro contabilità generale e riconciliazione bancaria.
