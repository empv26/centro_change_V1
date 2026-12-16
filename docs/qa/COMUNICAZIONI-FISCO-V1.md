# Comunicazioni e controlli locali

La direzione apre **Notifiche → Gestisci modelli email**. Il testo è provvisorio. Ogni variabile indicata va usata esattamente una volta. Controllare l'anteprima, motivare la modifica e salvare. Un secondo editor deve ricaricare in caso di conflitto. Lo storico mostra le ultime 20 operazioni. L'audit conserva motivazione e impronte delle versioni. Non inserire dati personali, credenziali o URL.

I primi incontri usano il modello della modalità scelta. Il servizio conferme mantiene separati importo, sede o collegamento e istruzioni. Il retry usa la conferma registrata. Gli altri sei modelli sono disponibili per preparazione, anteprima e collaudo con valori sintetici. Nessun automatismo pianifica invii, genera chiavi di accesso o inoltra notifiche ai pazienti. Le procedure native di accesso restano indipendenti.

La simulazione esplicita richiede un Site sintetico senza Email Account e con invio conferme spento. Registra una Communication nativa con destinatario di esempio e un evento per revisione sotto lock. Non chiama il trasporto. Le conferme conservano la coda esistente. Prima della futura attivazione convalidare testi, eventi, destinatari e tempi, quindi provare errori e retry su canale di test autorizzato.

In **Finanza → Fatture emesse** selezionare un documento contabilizzato. La direzione può aprire **Controlli SdI e TS**. I messaggi dipendono da anagrafiche attuali, indirizzi, prestazioni, opposizioni, rettifiche e presenza di allegati XML privati. Non certificano il contenuto del file o la trasmissibilità. La scelta sulla singola spesa e la classificazione richiedono convalida. Il commercialista non riceve le preferenze TS.

Le simulazioni di trasporto restano interne a Site di test con allow_tests e cc_fiscal_simulation_test attivi, profilo sintetico e simulation_only. Una rettifica accettata risolve il bisogno di intervento sul precedente senza cambiarne lo stato originale.

## Riproduzione

- Su clone Frappe/MariaDB vuoto, sintetico, isolato e con email disabilitata, eseguire come Administrator la funzione run di infra/v1_template_acceptance.py. Attesi otto modelli, coda invariata, rollback. Ripetere con centrochange_core.finance.ts_acceptance.run per la catena contabile e le simulazioni (161 verifiche).
- Eseguire typecheck e build in frontend/premium e i test premium.spec.ts per modelli email e controlli fiscali con playwright.feedback.config.ts su 5183. Verificare anche la parità del manifest e unittest discover -s tests.
- Nessuna migrazione o modifica di permessi. I modelli CC-V1-* vengono creati su Email Template al primo salvataggio. Per il ritorno ripristinare insieme sorgenti e asset precedenti e conservare modelli, Communication, eventi e conferme pregresse. Mantenere spenti i canali esterni.
