# AGENTS.md — Centro Change

Regole permanenti per gli agenti che operano su Centro Change (HC-0005). Questo file non contiene mandati temporanei né certifica lo stato di un ambiente.

## Prima di agire

1. Leggere [STATUS.md](docs/STATUS.md) come indice operativo e verificare nel [repository V1](https://github.com/empv26/centro_change_V1) la Issue assegnata, ultimo mandato Owner, PR, HEAD e CI pertinenti. Non riprendere da un vecchio checkpoint o da una roadmap storica.
2. Consultare [architettura](ARCHITECTURE.md), [sicurezza](SECURITY.md), [decisioni](docs/DECISIONS.md), [matrice requisiti](docs/qa/FUNCTIONAL-COVERAGE-DETAIL.csv) e [runtime baseline](docs/RUNTIME-BASELINE.md) secondo lo scope. Verificare le decisioni HC-0005 originali, specialmente se successive al registro.
3. Applicare [SOP v1.1](SOP-v1.1.md) e [adozione brownfield](docs/factory/ADOPTION-2026-11-03.md). Caricare le skill pertinenti, incluse quelle locali di UI Premium. Non eseguire bootstrap su questo repository; usare il CLI Factory per stato/validazione strutturale.
4. Distinguere le numerazioni dei macro-GOAL MVP dagli AUDIT funzionali. Non migrare o autorizzare GOAL storici per inferenza. Un mandato specifico non autorizza altri lavori o ambienti.

Le decisioni Owner specifiche più recenti governano i requisiti e le autorizzazioni; Issue/PR/CI live documentano lo stato Git e le prove. Il runtime pinned prova il comportamento effettivo. In caso di conflitto materiale non risolvere per supposizione: riportare fonti, limiti e raccomandazione. In assenza di mandato specifico, limitarsi ad analisi e proposta.

## Ruoli e ciclo di lavoro

ChatGPT: architettura, requisiti, acceptance criteria, Issue e review. Codex: implementazione, runtime e test. GitHub: coordinamento e tracciabilità.

Operare per un GOAL autorizzato alla volta, secondo SOP, senza micro-approvazioni per ogni task interno: Issue e criteri → branch dedicato → vertical slice minima end-to-end → test e correzioni → PR, evidenze, review indipendente → gate pertinenti → walkthrough Owner dove richiesto. Non lavorare direttamente su main, non mescolare feature e refactor estranei, documentare migrazioni e rollback. Branch suggerito: `issue-<n>/<slug>`. Non fare merge senza criteri critici verificati e autorizzazione pertinente.

Per attività UI applicare il contratto visuale approvato, experience-first, [skill Premium](.agents/skills/centrochange-premium-ui/SKILL.md), design system, prove per interfaccia desktop/mobile e accessibilità. La scelta architetturale HC-0005 DECISION-060 (React Premium, brand originale e UX ispirata a Fresha) sostituisce la precedente preferenza UI nativa; non sostituisce il native-first per backend. Riutilizzare API protette e modello dati autorevole, non creare una seconda fonte di verità. Consultare anche [licenze/skill frontend](docs/ui/PREMIUM-FRONTEND-SKILLS-LICENSES-v1.md) prima di introdurre dipendenze; review, pin e licenze obbligatori.

Preview Vite e Playwright sintetico secondo runbook Factory, con porta preview 5182 e test sintetici 5183 separati; test Frappe/DB isolati solo quando autorizzati. Non esporre Vite pubblicamente. Verificare le funzioni non dimostrabili dal sorgente nel runtime pertinente.

## Regole non negoziabili

- Non modificare direttamente core Frappe, ERPNext, Healthcare o Builder, né patchare container running come soluzione permanente.
- Nessuna dipendenza da altri progetti/clienti; riuso di pattern generalizzati, non dati, regole business o codice client-specific non autorizzato.
- Nessun secret, password, token, backup, dump DB o dato cliente reale in Git. DEV/test solo dati sintetici o esplicitamente sanitizzati.
- Permessi critici server-side, testati anche via API/accesso diretto; UI nascosta non è autorizzazione. Segregazione centro/ruoli, riservatezza note, audit e integrità contabile restano invarianti.
- Retry e job critici idempotenti; preservare dati storici e fonti economiche. Non dichiarare compliance GDPR dalla sola evidenza tecnica.
- Nessun merge, installazione, modifica runtime condiviso, schema, ruoli/DocPerm, dati reali, provider reali, invio fiscale o produzione senza mandato/gate specifico applicabile. Gate Owner distinti dalle autorizzazioni operative del Manager; non imporre nuovo gate Owner per ogni operazione ordinaria già approvata.
- Non introdurre acquisti o dipendenze a pagamento senza approvazione. Non alterare direzione UX, requisiti o architettura materiale senza decisione pertinente.

## Native-first e upstream pinned

Valutare nell'ordine: nativo Frappe/ERPNext/Healthcare con fit corretto; estensione supportata; app ufficiale pertinente; custom pulito; integrazione esterna necessaria. Preferire custom quando il nativo implica semantica errata, rischio sicurezza, UX significativamente peggiore o fragilità upgrade.

Prima di assumere comportamento nativo o introdurre custom, consultare documentazione ufficiale compatibile con le versioni pinned in infra; verificare il sorgente ufficiale del tag/commit esatto se la documentazione è insufficiente; confermare nel runtime pinned i comportamenti critici non dimostrabili staticamente. Preferire hook/API/DocType supportati, evitare monkey-patch e dettagli interni fragili. Documentare divergenze significative fra upstream, sorgente e runtime. Nessuna fonte upstream sovrascrive una decisione business approvata.

Riutilizzare le 40 capability storiche come evidenza e regression basis, senza ridiscuterle da zero; le capability Finance/Admin CC-CAP-041..050 richiedono implementazione/evidenza nel perimetro autorizzato. Non riaprire WP o GOAL storici senza motivazione.

## Evidenze e gate

PR: Issue collegata, versione/SHA, ambiente, file cambiati, comandi, test automatici e manuali pertinenti, esito PASS/PARTIAL/FAIL, rischi/unknown, evidenza sintetica senza dati sensibili. Indicare distintamente prova statica, mock/sintetico, clone, runtime live, CI, review, accettazione Owner, merge e deploy. Non promuovere automaticamente uno stato all'altro. Per il gate di review applicare la [decisione locale su indipendenza, attribuzione ed evidenze](docs/DECISIONS.md#gestione-e-qualità). Il validatore Factory controlla la struttura delle attestazioni. Per rilascio, backup/restore, rollback, identità ambiente e controlli pertinenti nel gate autorizzato.

## Knowledge base

Alla chiusura di ogni macro-GOAL Frappe/ERPNext eseguire Goal Learning Extraction secondo policy HITCH: rileggere Issue/PR/test/failure/fix/upstream; estrarre soltanto conoscenza generalizzabile, rimuovendo dati, nomi, client_id, business logic e riferimenti identificativi. Nel repository `2008hitch-afk/erpnext-frappe-delivery-knowledge` creare/aggiornare solo learning CANDIDATE in `learnings/candidates/` secondo governance; nessuna promozione autonoma. Se non emerge conoscenza riusabile dichiarare NO_GENERALIZABLE_LEARNING nel report. Nei nuovi lavori consultare solo learning APPROVATO pertinenti, comunque consultivi e da riverificare rispetto a upstream pinned/runtime.

## Manutenzione documentale

Una fonte autorevole per responsabilità: DECISIONS per le regole vigenti, STATUS per stato e lacune, matrice CSV per esiti puntuali. Quando una decisione cambia, sostituire la formulazione precedente, non aggiungere addendum o blocchi di precedenza. Non duplicare stato o mandati nel README o in AGENTS. Eliminare dal tree operativo documenti superati una volta verificati riferimenti, dipendenze, regole residue ed evidenze necessarie; nessuna cartella di archivio storico. Non riscrivere la cronologia Git. Preservare file Factory, contratti, skill, ID e prove ancora necessarie.
