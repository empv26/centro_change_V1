# Configurazione e passaggio operativo

La [demo UAT](../RUNTIME-BASELINE.md) contiene il caso amministrativo della prima sede. La [demo integrata](DEMO-INTEGRATA-V1.md) documenta le prove su clone. Usare la [matrice dei requisiti](FUNCTIONAL-COVERAGE-DETAIL.csv) per le singole attività. Usare il registro riservato per valori, persone e documenti. Le condizioni dei collaboratori, le aperture e il calendario unico dei direttori già raccolti nella [ricevuta UAT](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756) vanno riutilizzati. I numeri del [mese di prova](MESE-V1.md) hanno il solo scopo di verificare le quadrature.

## Cosa riutilizzare

- **Personale.** Sono disponibili 23 anagrafiche di collaboratori, due di direttori e i dati della segreteria. In UAT sono stati verificati 26 accessi sintetici. Le identità reali rimangono nel registro. Il profilo del commercialista è di prova.
- **Agenda.** Sono noti sedi, recapiti, aperture e calendario unico dei direttori. Per il colloquio gratuito di 20 minuti il pubblico sceglie fra sede principale e online. I due collegamenti fissi sono già stati consegnati. Verificarne privatamente l'abbinamento in fase di configurazione. Non richiedere nuovi link o una nuova agenda.
- **Amministrazione.** Riutilizzare facsimile attivo, dati societari, consensi ricevuti e referente contabile già identificato. Conservare il servizio ordinario e il secondo listino di prova. Il bonifico è disponibile. Importazione e riconciliazione bancaria sono escluse.
- **Compensi.** La percentuale dei collaboratori è disponibile per tutti. Ogni seduta svolta concorre al maturato anche se il paziente non ha pagato. Le condizioni di prova dei direttori non sono condizioni concordate.

Le [decisioni della Issue #18](https://github.com/empv26/centro_change_V1/issues/18#issuecomment-7810225656) sono incluse nella [versione installata](../RUNTIME-BASELINE.md). Il promemoria parte da 24 ore di anticipo, le comunicazioni amministrative si preparano solo su richiesta e i gestori possono cambiare intestatario dopo il solo colloquio gratuito, indicando il motivo. Per verificare quale versione è online consultare la [scheda dell’ambiente](../RUNTIME-BASELINE.md).

La [versione della Issue #21](CC-V1-FINAL.md) aggiunge il completamento dei dati per la prima fattura. Nella demo i valori sono generati dal sistema. Le 14 configurazioni e le 13 conferme del registro descrivono passaggi di avvio, spesso legati alla stessa decisione. Per ciascuna voce `Esito_demo` indica la prova già disponibile.

## Informazioni ancora necessarie

Questi temi riguardano l’avvio reale. Le impostazioni di prova si possono già usare e modificare. Raccogliere le risposte nel registro riservato. Non inserire recapiti, codici identificativi, credenziali o dati individuali in Git.

| Referente | Decisione o informazione residua | Conseguenza fino alla risposta |
|---|---|---|
| Direzione | Rivedere i turni effettivi prima dell’avvio, le variazioni di gennaio, le eccezioni, lo sportello aggiuntivo e le abilitazioni per sede | Sette turni conservati. I 16 provvisori seguono l’apertura, lunedì–sabato 08:00–21:00. Sono modificabili in Disponibilità |
| Direzione e commercialista | Validare trattamento fiscale, emittente definitivo della privata, decorrenze ed eventuali accordi individuali | Agevolata e privata durano 45 minuti. La privata è interna per i due direttori con la società come emittente provvisorio |
| Direzione e commercialista | Validare base delle percentuali, trattamento di contributi e bollo, condizioni dei direttori e decorrenze | Il calcolo di prova usa il prezzo intero. Il margine non è determinabile se mancano regole |
| Amministrazione e commercialista | Validare dati societari e coordinate già ricevuti, modello, numerazione, classificazioni, profilo fiscale e casi di rettifica | Emissione e adempimenti reali esclusi |
| Amministrazione | Indicare conti per metodo e sede, categorie di costo e abbinamenti tra professionisti e fornitori. Chiarire gli importi non attribuiti. Se disponibile, fornire un XML passivo anonimizzato | Il ciclo passivo e i prospetti usano dati fittizi |
| Commercialista | Definire destinatario e accesso contabile, software, versione, tracciato, periodicità, rettifiche, scarti ed esempio anonimizzato | Disponibili CSV standard e file autorizzati. Tracciato dedicato rinviato |
| Direzione | Approvare i testi, il mittente, l’indirizzo di risposta e i destinatari autorizzati | Testi provvisori e invii spenti. Resta autonomo il promemoria interno di chiusura |
| Direzione e referente privacy | Risolvere la formulazione discordante sulle 48 ore. Convalidare informativa pubblica, conservazione, opposizione TS e polizze per eventuali consensi precompilati | Resta la regola gestionale vigente. Nessuna raccolta reale o firma digitale nel collaudo |
| Responsabile della migrazione | Definire fonti autorizzate, identificativi stabili e profondità dello storico. Pianificare export protetti per pazienti, assegnazioni, appuntamenti, pacchetti e saldi residui applicabili | Nessun trasferimento reale nel mandato attuale |
| Gestore infrastruttura e direzione | Destinazione cifrata fuori host, custodia delle chiavi, conservazione, perdita dati e tempi di ripristino tollerati. Concordare referenti, formazione e finestra di passaggio | Ripristino sullo stesso host verificato. Copia fuori VPS da definire prima della produzione |

## Collaudo operativo Owner

Per la [versione installata](../RUNTIME-BASELINE.md) seguire la [guida alle fatture per mese](CC-V1-AMMINISTRAZIONE-UX.md). Usare dicembre 2026 per ritrovare gli esempi della demo. I documenti di gennaio nelle schermate sono dati del test automatico.

Usare solo dati sintetici e gli accessi demo esistenti. Se la pagina era già aperta, ricaricarla. I percorsi seguenti permettono di orientarsi senza creare dati. Per l’accettazione finale considerare tutte le interfacce interessate e indicare quelle ancora da esaminare.

| Percorso | Cosa osservare |
|---|---|
| [Primo incontro](https://centro-uat.empv.it/primo-incontro) | Scegliere modalità e direttore, cercare un orario e proseguire fino al modulo. Per una prova senza registrazione fermarsi prima dell’invio. |
| [Gestionale](https://centro-uat.empv.it/premium) · direzione e segreteria | In Giorno e Settimana fare clic su uno spazio libero per aprire la nuova prenotazione. Controllare ora e professionista. Chiudere e selezionare una seduta esistente per leggerne i dettagli. In Nuovo paziente verificare i campi dell’intestatario. Chiudere senza salvare. |
| Professionista | Verificare il proprio calendario, gli assistiti assegnati, lo storico e i compensi personali. Controllare che le note riservate siano visibili solo all’autore. |
| Amministrazione → Fatture emesse | Dicembre 2026, due fatture saldate da 44 €. Aprire un numero, controllare sedute e pagamenti. Scaricare il PDF di entrambe e l’elenco Excel. |
| Amministrazione → Fatture ricevute | Nello stesso mese selezionare Parziali. Su 26,40 € restano 16,40 € da pagare. Passando a Spese il mese resta dicembre. |
| Direzione · Amministrazione → Pagamenti pazienti | Partire da una delle due sedi. Aprire Mario Rossi e scegliere Visualizza PDF oppure Scarica PDF. Le due fatture da 44 € sono già saldate. Per una seduta pagata ancora da fatturare, scegliere Crea fattura senza ripetere il pagamento. |
| Direzione · Amministrazione → Compensi professionisti | Aprire Ada → dicembre 2026 → Apri prospetto. Dei 26,40 € dovuti sono stati pagati 10 €. Restano 16,40 €. Modifica compenso permette di cambiare la percentuale con decorrenza futura. |
| Direzione · Notifiche | In Gestisci modelli email scegliere una comunicazione e aprire l’anteprima. Controllare il testo e la sostituzione delle variabili senza salvare né inviare. |

In Servizi → Configura servizi → Seduta privata → Modifica servizio si possono rivedere durata, prezzo, sedi e professionisti. La società emittente è unica per le due sedi. Per la privata si usa provvisoriamente la stessa società.

Aggiungere alla prova [prima fattura, cambio intestatario e impostazioni](CC-V1-FINAL.md#prova-guidata). Riportare sulla [Issue #21](https://github.com/empv26/centro_change_V1/issues/21) o sulla [Issue #1](https://github.com/empv26/centro_change_V1/issues/1) le osservazioni secondo lo [schema di ripresa](../STATUS.md#come-riprendere). L’accesso contabile di laboratorio e le scritture del mese sintetico sono documentati nelle [prove isolate](MESE-V1.md).

## Checklist di preparazione

- [x] [Sette criteri isolati e CAP-038](CC-V1-PRELIVE.md), review e [accettazione Owner del perimetro PRELIVE](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7788659462).
- [x] [CI sulla revisione finale della PR #11](https://github.com/empv26/centro_change_V1/pull/11/checks) e [merge](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7789008083).
- [x] [Installazione UAT e controlli mirati](../RUNTIME-BASELINE.md), inclusi ripristino isolato sullo stesso host, ritorno sul clone, accessi, modelli e fattura PDF.
- [x] [Prima fattura, copia di consultazione, promemoria e aggiornamento della demo](CC-V1-FINAL.md).
- [ ] Raccogliere il riscontro operativo dell’Owner e verificare le eventuali correzioni.

### Configurazione definitiva nel relativo mandato

- [ ] Convalidare il profilo italiano con i parametri definitivi autorizzati in ambiente separato. Controllare società predefinita, EUR, singole sedi, centri di costo distinti, intestatari, conti di pagamento e categorie. Usare i [prerequisiti contabili](CONTABILITA-LOCALE.md).
- [ ] Configurare da fonte riservata orari, sedi, servizi, listini, incontri gratuiti di 20 minuti e disponibilità. Verificare che entrambe le modalità pubbliche occupino la stessa agenda del direttore.
- [ ] Controllare gli account personali, l'assegnazione della sede, il primo accesso e la disattivazione. Provare storico e note con utenti distinti e accesso contabile in sola lettura.
- [ ] Applicare le regole per decorrenza e verificare sedute svolte e insolute senza sospensione del maturato. Riconciliare prospetti, fatture ricevute, pagamenti parziali e residui.
- [ ] Validare PDF e campioni XML applicabili. Controllare natura e classificazione di ogni prestazione e distinguere la preferenza in anagrafica dalla scelta sulla singola spesa.
- [ ] Verificare su Site separato i testi definitivi dei [modelli](COMUNICAZIONI-FISCO-V1.md) con variabili di prova. Confermare che non siano configurati recapiti di produzione né code da spedire.

## Migrazione e Go-Live

- [ ] Definire mapping e chiavi sorgente. Adattare il [replay sintetico](../../infra/prelive_rehearsal.py) di AC-6 ai tracciati concordati e verificare scarti e ritorno. Distinguere paziente e intestatario, collegare appuntamenti, pacchetti e residui senza duplicare movimenti già contabilizzati.
- [ ] Prima di un passaggio autorizzato, congelare le scritture nel periodo concordato, rilevare conteggi e saldi, registrare il checkpoint protetto e provarne il ripristino fuori host. Non importare dati reali senza mandato.
- [ ] Confrontare prima e dopo per sede e periodo. Verificare saldi di apertura, partite ancora aperte, documenti, allegati privati, numerazione, scritture dare/avere, audit e isolamento tra ruoli.
- [ ] In caso di discordanza sospendere la riapertura, conservare le scritture successive al checkpoint e riconciliarle. Tornare al pacchetto precedente solo dopo verifica di compatibilità. Ripristinare un backup solo nel gate autorizzato.
- [ ] Allineare backend, frontend, socket, scheduler e worker alla stessa immagine. Provare login, accesso revocato, slot concorrenti, salvataggio, chiusura, incasso e download. Confermare monitoraggio, assistenza e responsabile del ritorno.
- [ ] Acquisire separatamente accettazione Owner, validazione fiscale e autorizzazione al rilascio. Coordinare il collegamento del sito pubblico e la comunicazione agli operatori solo nella finestra autorizzata.

## Integrazioni successive

| Canale | Prima dell'attivazione | Prova di uscita |
|---|---|---|
| Email | Configurazione privata del mittente, testi e destinatari. Verificare il passaggio dalle simulazioni alla coda nativa su un canale di prova autorizzato. Mantenere manuali le comunicazioni amministrative | Esiti, mancata consegna, retry sulla stessa registrazione e nessuna duplicazione |
| PEC | Autorizzazione alla casella, contratto del gestore, verifica firme e conservazione degli originali | Duplicati, messaggi estranei, allegati illeggibili e confronto con acquisizione manuale |
| SdI | Classificazione validata, instradamento, autorizzazioni e provider di prova | File locale, scarti, protocolli, riconsegna e rettifica riferita all'originale |
| Sistema TS | Soggetto, trasmittente, codice e importo della spesa, opposizione documentale | Esclusioni, esiti parziali, annullamento e correzione tracciata |
| Commercialista | Contratto del tracciato e versione di destinazione | Import di esempio, scarti e somme di controllo per registri e partite |

Tutte le attivazioni richiedono un passaggio separato. Nessun acquisto, invio o collegamento esterno è previsto dal collaudo sintetico.


### Checklist tecnica di cutover produzione (#25)

- [ ] Ambiente produzione separato senza `centrochange-demo.conf` e senza `sub_filter` demo in Nginx.
- [ ] `site_config.json` di produzione verificato: `cc_synthetic_dev`, `cc_presentation_intake` e `mute_emails` disattivati secondo mandato.
- [ ] Header HTTPS verificati (`curl -sI`): cookie con flag `Secure`, singolo `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` senza violazioni console.
- [ ] `scheduler` con `mem_limit: 320m`, `healthcheck` Docker `healthy` su tutti i container e swap host `2 GB` attivo.
- [ ] Backup giornaliero cifrato off-host attivo (`/etc/cron.d/centrochange-backup`) e almeno un restore isolato verificato con esito `PASS`.
