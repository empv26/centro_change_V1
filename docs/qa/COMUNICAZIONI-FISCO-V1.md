# Comunicazioni e controlli locali

La direzione apre **Notifiche → Gestisci modelli email**. Il testo è provvisorio. Ogni variabile indicata va usata esattamente una volta. Controllare l'anteprima, motivare la modifica e salvare. Un secondo editor deve ricaricare in caso di conflitto. Lo storico mostra le ultime 20 operazioni. L'audit conserva motivazione e impronte delle versioni. Non inserire dati personali, credenziali o URL.

La [versione in collaudo isolato](CC-V1-READY.md) prevede otto modelli. Per sapere quali funzioni sono già online consultare la [versione installata](../RUNTIME-BASELINE.md).

| Quando | Che cosa si può provare |
|---|---|
| Primo incontro, in sede o online | Conferma della modalità scelta. Il servizio mantiene separati importo, sede o collegamento e istruzioni. Una ripetizione riusa la conferma registrata. |
| Appuntamento futuro | Il controllo periodico prepara una sola simulazione entro le 24 ore precedenti. In **Promemoria appuntamento** la direzione può scegliere 24, 48 o 72 ore oppure disattivarla. Il termine di disdetta resta di 48 ore. |
| Spostamento o cancellazione | Simulazione per l’appuntamento interessato. Un appuntamento annullato non produce altri promemoria. |
| Creazione account o rigenerazione del collegamento | Prova di attivazione o recupero con collegamento fittizio. La gestione delle credenziali rimane separata. |
| Fattura emessa | Solo chi è abilitato apre il numero della fattura e sceglie **Simula email sulla fattura**. Nessun allegato. Se la prova è già stata fatta, il sistema lo segnala. Nessun messaggio automatico per emissione, pagamento o ritardo. |

Il comando **Registra simulazione** prova una revisione del modello. Per le prove dei sei eventi e del testo servono un Site sintetico, email silenziate, nessun account email e invio delle conferme spento. Il sistema registra il messaggio di esempio e l’evento nel registro senza contattare un destinatario. Prima di attivare un canale verificare testi, destinatari, mittente, errori e ripetizioni su un ambiente autorizzato.

In **Amministrazione → Fatture emesse** aprire il numero di una fattura confermata. La direzione può scegliere **Verifica dati fiscali**. I messaggi dipendono da anagrafiche attuali, indirizzi, prestazioni, opposizioni, rettifiche e presenza di allegati XML privati. Non certificano il contenuto del file o la trasmissibilità. La scelta sulla singola spesa e la classificazione richiedono convalida. Il commercialista non riceve le preferenze TS.

Le simulazioni di trasporto restano interne a Site di test con allow_tests e cc_fiscal_simulation_test attivi, profilo sintetico e simulation_only. Una rettifica accettata risolve il bisogno di intervento sul precedente senza cambiarne lo stato originale.

## Riproduzione

- Su clone Frappe/MariaDB vuoto, sintetico, isolato e con email disabilitata, eseguire come Administrator la funzione run di infra/v1_template_acceptance.py. Attesi otto modelli, coda invariata, rollback. Per i sei eventi usare mail_workday di infra/v1_ready_acceptance.py nel mese sintetico. Ripetere su un clone vuoto con centrochange_core.finance.ts_acceptance.run per la catena contabile e le simulazioni (161 verifiche).
- Eseguire typecheck e build in frontend/premium e i test premium.spec.ts per modelli email e controlli fiscali con playwright.feedback.config.ts su 5183. Verificare anche la parità del manifest e unittest discover -s tests.
- Nessuna migrazione o modifica di permessi. I modelli CC-V1-* vengono creati su Email Template al primo salvataggio. Per il ritorno ripristinare insieme sorgenti e asset precedenti e conservare modelli, Communication, eventi e conferme pregresse. Mantenere spenti i canali esterni.
