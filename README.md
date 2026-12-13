# Centro Change V1

Gestionale per agenda, pazienti, professionisti, sedi, incassi e fatturazione del centro. Il personale usa la webapp Premium React. Frappe gestisce sessioni e permessi, Marley Healthcare le anagrafiche sanitarie e gli appuntamenti, ERPNext i documenti economici. Le personalizzazioni sono nell’app Python `centrochange_core`. Questo nome tecnico è usato da Frappe per installare l’app, eseguire le migrazioni e risolvere hook e API.

**Accesso UAT** · [Area operativa](https://centro-uat.empv.it/premium) · [Primo incontro pubblico](https://centro-uat.empv.it/primo-incontro)

## Installazione e avvio

Per configurare uno stack isolato, costruire l’immagine completa e inizializzare un Site vuoto, seguire il [runbook di installazione](infra/README.md). La [configurazione di esempio](infra/runtime.env.example) va copiata fuori dal checkout e completata con valori propri. Il [manifest](infra/full-single-stack-manifest.json) fissa le versioni upstream e le impronte del codice applicativo. I dati dei Site, gli allegati e le credenziali sono conservati separatamente.

## Sviluppo e verifica

Il codice del frontend è in [frontend/premium](frontend/premium). Gli asset compilati sono inclusi nell’app Frappe. Con Node.js 22.22.1 e npm, dalla directory del frontend:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run build
```

Dalla radice del checkout:

```sh
python3 infra/verify_full_single_stack.py --source
python3 -m unittest discover -s tests
python3 scripts/goal_factory.py validate-project --root .
```

Per le prove browser consultare il [ciclo di sviluppo](docs/DEVELOPMENT-FEEDBACK-LOOP.md). I test che creano sedute, utenti o documenti economici richiedono un ambiente di collaudo isolato con dati sintetici.

| Per trovare | Consultare |
|---|---|
| Architettura, dipendenze e responsabilità | [Architettura](ARCHITECTURE.md) e [app Frappe](app/centrochange_core) |
| Permessi, sicurezza e manutenzione | [Sicurezza](SECURITY.md), [backup e ripristino](docs/DEV-BACKUP-RUNBOOK.md) |
| UAT, dominio, porte e versione servita | [Runtime e HTTPS](docs/RUNTIME-BASELINE.md) |
| Requisiti, prove e attività da completare | [Decisioni](docs/DECISIONS.md), [stato](docs/STATUS.md), [matrice dei requisiti](docs/qa/FUNCTIONAL-COVERAGE-DETAIL.csv), [roadmap](docs/ROADMAP.md) |
| Metodo di lavoro e interfaccia | [AGENTS.md](AGENTS.md), [SOP](SOP-v1.1.md), [componenti Premium](docs/ui/premium-react/COMPONENT-CATALOG.md) |
