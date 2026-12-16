# Collaudo V1 del 16 dicembre 2026

[Issue #1](https://github.com/empv26/centro_change_V1/issues/1) · [Contabilità locale](CONTABILITA-LOCALE.md) · [Comunicazioni](COMUNICAZIONI-FISCO-V1.md) · [Registro operativo](FUNCTIONAL-COVERAGE-DETAIL.csv)

Il collaudo usa due installazioni temporanee distinte su reti Docker interne, senza indirizzi reali né servizi di posta. L'immagine iniziale contiene lo stack di `ecae9dc`, con il codice della candidata montato in sola lettura. Il mese e la presentazione sono scenari diversi. Le prove sul clone non aggiornano lo stato dell'UAT, la validazione fiscale o il gate Owner.

## Novembre sintetico

[Scenario](../../infra/v1_month_acceptance.py) con 21 feriali, due sedi, due direttori, 23 professionisti, gestione, segreteria e contabilità in lettura. I valori economici arbitrari servono a rendere ripetibili i calcoli. Per la demo già configurata con le condizioni del registro vale la [ricevuta del 16 dicembre](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7770766756).

| Controllo | Risultato sul clone |
|---|---|
| Due primi incontri gratuiti di 20 minuti | Sede e online, errore simulato, conferma recuperata e replay. Due Communication, zero Email Queue |
| 23 sedute da 44 EUR | Chiusura giornaliera e fatturazione. 1.012 EUR fatturati, 468 incassati e 544 a credito |
| Compensi senza soglia di insoluto | Per i 23 collaboratori, 506 EUR maturati e autorizzati. Pubblicazione individuale e replay |
| Verifica di fine mese | Margine indeterminato per due regole mancanti. Con compensi di prova dei direttori impostati esplicitamente a zero e costi di 100 EUR, margine di 406 EUR |
| Fornitore | Acquisizione XML, duplicato riconosciuto, assegnazione e rinvio della verifica, ricomparsa e chiusura sulla risoluzione. 100 EUR di costo, 40 pagati e 60 a debito |
| Quadrature | 23 Sales Invoice, una Purchase Invoice, 16 Payment Entry e 80 righe GL. Dare uguale ad avere per ciascun documento. Registri delle due sedi, CSV gestionale, libro giornale e bilancio di verifica |
| Preferenze TS | Preferenza mancante e opposizione anagrafica, controllo riservato alla direzione |

La verifica di fine mese riconcilia la gestione. La chiusura del bilancio ufficiale è esclusa dalle decisioni vigenti. I pagamenti dei professionisti sono verificati nello scenario di presentazione.

### Ripetizione, persistenza e ritorno

1. In un processo dedicato sul solo bench temporaneo con MariaDB nuova eseguire il setup DEV, senza dati di presentazione. Richiesti Administrator, `cc_synthetic_dev=1`, `cc_uat_demo=1`, `mute_emails=1`, nessun account di posta, una Company e zero sedi. Disabilitare i worker e le integrazioni. I file in infra sono script di prova da caricare nel processo con Frappe connesso. Non sono API.
2. Eseguire `run()` di v1_month_acceptance.py. La funzione confronta i conteggi dopo rollback. Le date del 2026 e il calendario storico sono intenzionali. Ripetere v1_template_acceptance e v1_local_acceptance su Site vuoto, ciascuno in un processo nuovo.
3. Per la sola prova di persistenza, in un'altra connessione sul medesimo clone ancora vuoto, caricare le definizioni di v1_month_acceptance.py. La sequenza usata nel processo usa e getta è riportata sotto. Non eseguirla sull'UAT o su un Site da conservare.

```python
require_synthetic()
assert frappe.session.user == "Administrator" and frappe.conf.mute_emails == 1
assert not frappe.db.count("Branch") and frappe.db.count("Company") == 1
assert not frappe.db.count("Email Account") and not frappe.conf.get("cc_email_booking_confirmation_enabled")
frappe.in_test = True
data = _check()
assert not frappe.db.count("Email Queue")
frappe.db.commit()
```

4. Riconnettersi ed eseguire [v1_scope_acceptance.run](../../infra/v1_scope_acceptance.py). Due pazienti con lo stesso intestatario restituiscono lo stesso CSV. Una sola occorrenza della fattura cumulativa, totale di periodo 132 EUR, incasso 44 e residuo 88. Con due professionisti sullo stesso paziente il CC Manager vede due sedute, ciascun professionista ne vede una anche nel totale. Sei controlli su Error Log e logger con richiesta per percorso o comando. Rollback finale.
5. Sullo stesso dataset il test practitioner_center_acceptance ha usato i riferimenti di sede e utente del mese in luogo del manifest demo. Passati primo accesso, scadenza simulata, rotazione, revoca, riattivazione, cambio login, intestatari, replay, dinieghi e rollback. Questa prova non misura un timeout di sessione in tempo reale.
6. Sul clone eseguire `bench --site centrochange.local backup --with-files --ignore-backup-conf`. Ripristinare il file SQL con `bench new-site recovery.local --source-sql` e gli archivi dei file nelle sottocartelle public e private del nuovo Site. Verificare che i database siano distinti e ripristinare separatamente configurazione sintetica e chiave del Site senza sostituire le credenziali DB del nuovo Site. Nessun segreto o backup lascia il clone. Eseguire `bench --site recovery.local migrate` due volte.
7. Confrontati conteggi, totali, righe del CSV gestionale, hash dei 23 XML privati e contenuto dei 424 eventi originali. PASS. La prima migrazione ha registrato 22 eventi PRACTITIONER_HOME_CENTER per i profili sintetici senza sede principale. La ripetizione ha lasciato il totale a 446. Nessuna prova di custodia fuori host.
8. Al termine distruggere solo i container, le reti e i volumi temporanei creati per queste prove. Per il ritorno applicativo mantenere insieme frontend compilato e relativo backend. Non eliminare eventi, storico contabile, modelli o file privati. Nessuna modifica di schema, ruoli o DocPerm introdotta dalle PR.

## Presentazione e API

Sul secondo Site usa e getta, preparato con presentation_acceptance, provati 4 profili professionali, 18 pazienti, 17 intestatari e 35 appuntamenti iniziali. Le fixture successive aggiungono casi dedicati. Eseguiti director_clone_acceptance, service_settings_acceptance, client_adjustments_agenda_acceptance e client_adjustments_finance_acceptance. Chromium e Frappe reali hanno coperto direzione e professionista, agenda, prenotazione interna, catalogo, sede e Guest con indirizzo, oltre al ciclo Finance mobile e desktop.

- Incasso e fattura da 166 EUR su quattro sedute, anticipo, parziali, storico delle ricevute, rettifica, credito, tentativi ripetuti e segregazione per riga su due sedi.
- Venti sedute insolute, compenso teorico 500 EUR, autorizzato 85, rinviato 415, fattura ricevuta 100, pagata 40. Prospetto personale, rettifiche, scostamenti e isolamento fra colleghi.
- Quattro canali di acquisizione simulati, tre originali privati, fattura con pagamenti 40 e 60 e residuo nullo. Quadratura della dashboard e blocco delle azioni ritirate.
- [v1_http_acceptance.run](../../infra/v1_http_acceptance.py) va eseguito in un processo dedicato nel backend dopo il browser di presentazione. Crea e conferma utenti temporanei unicamente nel DB usa e getta. La prova verifica 60 richieste HTTP locali con direzione, commercialista della sede e di altra sede, professionista e Guest. Sono compresi sei CSV, PDF con firma di formato, anteprima, elenco allegati, accesso XML, controlli fiscali e modelli. La risposta XML può delegare il contenuto a nginx. Gli hash del ripristino verificano separatamente i file su disco.

## Limiti

La [matrice](FUNCTIONAL-COVERAGE-DETAIL.csv) identifica le prove mancanti per azione e profilo. Le suite sintetiche usano 5183 in container senza rete esterna. Il clone browser usa un proxy di loopback interno separato. Gli esiti CI e di review valgono sullo SHA indicato nelle rispettive PR. Non è stato attivato alcun canale esterno.
