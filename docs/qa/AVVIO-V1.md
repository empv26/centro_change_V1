# Configurazione e passaggio operativo

Usare la [matrice dei requisiti](FUNCTIONAL-COVERAGE-DETAIL.csv) per le singole attività. Usare il registro riservato per valori, persone e documenti. Le condizioni dei collaboratori, le aperture e il calendario unico dei direttori già raccolti nella [ricevuta UAT](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756) vanno riutilizzati. I numeri del [mese di prova](MESE-V1.md) hanno il solo scopo di verificare le quadrature.

## Informazioni ancora necessarie

| Chi decide | Informazione residua | Effetto fino alla conferma |
|---|---|---|
| Direzione | Turni individuali mancanti, eccezioni, condizioni della tariffa privata e decorrenze da completare nel registro | Le disponibilità individuali e le condizioni incomplete restano di prova |
| Direzione e commercialista | Base delle percentuali, condizioni dei direttori, trattamento di contributi e bollo, modello fiscale definitivo e numerazione | Margini incompleti se mancano regole. Il facsimile e le scritture richiedono validazione |
| Direzione e commercialista | Ammissibilità del cambio di intestatario dopo il colloquio gratuito | Il blocco attuale resta attivo dopo la prima prenotazione |
| Direzione | Testi definitivi, eventi e tempi di comunicazione, eventuale sollecito non bloccante | Invii disattivati. Il promemoria interno di chiusura rimane autonomo |
| Direzione e referente privacy | Testo sulle 48 ore, assicurazioni, trattamento e conservazione dei documenti già ricevuti | Nessuna raccolta reale o firma digitale nel collaudo |
| Commercialista | Software ricevente, versione, campi, codifiche, frequenza, esempi anonimizzati e regole sugli scarti | Disponibili CSV standard e file autorizzati. Tracciato dedicato rinviato |
| Responsabile della migrazione | Fonti autorizzate, identificativi stabili, profondità dello storico, appuntamenti futuri e saldi iniziali | Nessun trasferimento reale |
| Gestore infrastruttura e direzione | Custodia separata, retention, obiettivi di ripristino, finestra e responsabili del passaggio | Nessun passaggio in produzione |

## Checklist di preparazione

- [ ] Chiudere le attività rosse, registrare SHA e digest definitivi e ripetere review indipendente, CI, percorsi desktop/mobile e prove per ruolo sullo stesso pacchetto.
- [ ] Riprodurre il profilo italiano su clone vuoto. Controllare società predefinita, EUR, singole sedi, centri di costo distinti, intestatari, conti di pagamento e categorie. Usare i [prerequisiti contabili](CONTABILITA-LOCALE.md).
- [ ] Configurare da fonte riservata orari, sedi, servizi, listini, incontri gratuiti di 20 minuti e disponibilità. Verificare che entrambe le modalità pubbliche occupino la stessa agenda del direttore.
- [ ] Controllare gli account personali, l'assegnazione della sede, il primo accesso e la disattivazione. Provare storico e note con utenti distinti e accesso contabile in sola lettura.
- [ ] Applicare le regole per decorrenza e verificare sedute svolte e insolute senza sospensione del maturato. Riconciliare prospetti, fatture ricevute, pagamenti parziali e residui.
- [ ] Validare PDF e campioni XML applicabili. Controllare natura e classificazione di ogni prestazione e distinguere la preferenza in anagrafica dalla scelta sulla singola spesa.
- [ ] Verificare su Site separato i [modelli](COMUNICAZIONI-FISCO-V1.md) con variabili di prova. Confermare che non siano configurati recapiti di produzione né code da spedire.

## Migrazione e Go-Live

- [ ] Definire mapping e chiavi sorgente. Provare il [replay sintetico](../../infra/prelive_rehearsal.py), gli scarti e il ritorno. Distinguere paziente e intestatario, collegare appuntamenti, pacchetti e residui senza duplicare movimenti già contabilizzati.
- [ ] Prima di un passaggio autorizzato, congelare le scritture nel periodo concordato, rilevare conteggi e saldi, registrare il checkpoint protetto e provarne il ripristino fuori host. Non importare dati reali senza mandato.
- [ ] Confrontare prima e dopo per sede e periodo. Verificare saldi di apertura, partite ancora aperte, documenti, allegati privati, numerazione, scritture dare/avere, audit e isolamento tra ruoli.
- [ ] In caso di discordanza sospendere la riapertura, conservare le scritture successive al checkpoint e riconciliarle. Tornare al pacchetto precedente solo dopo verifica di compatibilità. Ripristinare un backup solo nel gate autorizzato.
- [ ] Allineare backend, frontend, socket, scheduler e worker alla stessa immagine. Provare login, accesso revocato, slot concorrenti, salvataggio, chiusura, incasso e download. Confermare monitoraggio, assistenza e responsabile del ritorno.
- [ ] Acquisire separatamente accettazione Owner, validazione fiscale e autorizzazione al rilascio. Coordinare il collegamento del sito pubblico e la comunicazione agli operatori solo nella finestra autorizzata.

## Integrazioni successive

| Canale | Prima dell'attivazione | Prova di uscita |
|---|---|---|
| Email | Configurazione privata del mittente, testi e destinatari. Collegare i sei modelli ancora senza evento e riusare Email Queue | Esiti, mancata consegna, retry sulla stessa registrazione e nessuna duplicazione |
| PEC | Autorizzazione alla casella, contratto del gestore, verifica firme e conservazione degli originali | Duplicati, messaggi estranei, allegati illeggibili e confronto con acquisizione manuale |
| SdI | Classificazione validata, instradamento, autorizzazioni e provider di prova | File locale, scarti, protocolli, riconsegna e rettifica riferita all'originale |
| Sistema TS | Soggetto, trasmittente, codice e importo della spesa, opposizione documentale | Esclusioni, esiti parziali, annullamento e correzione tracciata |
| Commercialista | Contratto del tracciato e versione di destinazione | Import di esempio, scarti e somme di controllo per registri e partite |

Tutte le attivazioni richiedono un passaggio separato. Nessun acquisto, invio o collegamento esterno è previsto dal collaudo sintetico.
