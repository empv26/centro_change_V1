# Installazione e rilascio di Centro Change V1

La ricetta di rilascio è `Dockerfile.single-stack-full`. `compose.single-stack-full.yaml` avvia nove servizi e riutilizza quattro volumi e una rete. Il gestionale usa il Site interno `centrochange.local`, un database MariaDB e il frontend Premium. Il reverse proxy dell'ambiente inoltra il traffico alla porta HTTP su loopback.

## Preparare la versione

Servono Git, Docker con Compose v2 o successivo e spazio per le immagini. La build recupera l’immagine base, Builder, Healthcare e i pacchetti npm dalle fonti fissate dalla ricetta. Il manifesto controlla i file applicativi, il lockfile e le versioni upstream. I comandi si eseguono dalla radice di un checkout pulito della revisione approvata.

```bash
revision=$(git rev-parse HEAD)
test -z "$(git status --porcelain --untracked-files=normal)"
python3 infra/verify_full_single_stack.py --source
image_ref="centro-change-v1:$revision"
docker build --build-arg SINGLE_STACK_SOURCE_SHA="$revision" \
  -f infra/Dockerfile.single-stack-full -t "$image_ref" .
image_id=$(docker image inspect --format '{{.Id}}' "$image_ref")
python3 infra/deploy_candidate_dev.py --verify-only --image "$image_ref" \
  --expected-source-sha "$revision" --expected-digest "$image_id"
```

Per un pacchetto trasferito dal runner privato, importare l’immagine e confrontare SHA e digest con i valori registrati nel collaudo, usando lo stesso comando di verifica. Conservare il riferimento all’immagine precedente e il relativo digest nel registro privato di rilascio.

Copiare `infra/runtime.env.example` in un file privato con permessi 0600. Impostare `CC_SINGLE_FULL_IMAGE` all’immagine locale verificata o al riferimento privato già scaricato per digest. `CC_STACK_NAME` determina i nomi delle risorse Docker. `HTTP_PORT` pubblica soltanto su `127.0.0.1`. Inserire password distinte e generate localmente per MariaDB e per l’utente Administrator del nuovo Site. Docker Compose deve poter leggere il file.

```bash
private_env="$HOME/.config/centrochange-v1/runtime.env"
runtime=(docker compose --env-file "$private_env" -f infra/compose.single-stack-full.yaml)
"${runtime[@]}" config --quiet
```

## Prima installazione su storage vuoto

Scegliere un nome di stack inequivocabile e verificare che la porta sia disponibile. Controllare i nomi dei volumi e delle reti prima di avviare i servizi su un host condiviso. `compose.first-install.yaml` serve soltanto per creare le risorse e inizializzare il Site. L’avvio quotidiano usa il solo file runtime.

```bash
first=("${runtime[@]}" -f infra/compose.first-install.yaml --profile first-install)
"${first[@]}" config --quiet
"${first[@]}" up -d --wait db redis-cache redis-queue
"${first[@]}" run --rm --no-deps site-init
"${runtime[@]}" up -d --wait
"${runtime[@]}" exec -T backend bench --site centrochange.local list-apps
"${runtime[@]}" exec -T backend bench doctor
curl --fail --silent --show-error --output /dev/null http://127.0.0.1:8082/login
```

Adattare l’ultima porta al valore privato di `HTTP_PORT`. Il programma di inizializzazione verifica l’esclusività dell’esecuzione, l’assenza di un Site nello storage e l’assenza di schemi applicativi nel database. Installa ERPNext, Builder, Healthcare e Centro Change, migra il Site e abilita lo scheduler. In caso di interruzione, conservare le risorse e diagnosticare l’errore prima di riprovare. Un Site già presente viene rifiutato.

La nuova installazione abilita l’interfaccia Premium e disabilita l’invio di e-mail. I flag per fixture, demo e connettori reali restano disattivati. L’amministratore completa l’impostazione iniziale di ERPNext, gli account individuali, le sedi e i servizi usando informazioni autorizzate. Per il collaudo commerciale occorre una configurazione sintetica esplicita. Le fixture complete della CI risiedono soltanto nel relativo ambiente isolato. [Comandi Frappe per la creazione del Site](https://docs.frappe.io/framework/user/en/bench/reference/new-site)

## Aggiornamento di un ambiente esistente

Verificare il nome esatto del progetto Compose, le associazioni DB/Site/volumi/rete, lo spazio disponibile e l’identità delle immagini correnti. Per un ambiente gestito da un orchestratore diverso, riusare i suoi parametri privati e la sua procedura di rilascio. Il valore predefinito del file runtime permette di risolvere la topologia precedente denominata `centrochange-dev`; un ambiente migrato può avere nomi diversi.

Registrare il digest e la configurazione precedente; acquisire un checkpoint coerente del database, dei file pubblici e privati e della configurazione privata del Site, inclusa la chiave di cifratura. Provare il ripristino in isolamento. Durante la finestra trasferire l’immagine verificata, applicare le eventuali migrazioni usando quella stessa immagine e ricreare i soli servizi applicativi. Sul Site già installato usare il file runtime e i volumi esistenti. [Comando Frappe per le migrazioni](https://docs.frappe.io/framework/user/en/bench/reference/migrate)

Verificare SHA e digest sui container applicativi, login HTTPS e Premium, asset, lettura agenda, WebSocket, worker, scheduler e Redis. Confrontare contatori e documenti campione concordati con il checkpoint. Se la versione precedente supporta i dati dopo migrazione, il rollback riattiva l'immagine precedente verificata. Se la migrazione è incompatibile, serve il ripristino coordinato del checkpoint; sospendere le scritture secondo il piano dell’ambiente.

## Collaudo della release

La CI esegue build da lockfile, controlli backend offline, regressioni Chromium e un Site Frappe/MariaDB isolato. Sul commit radice prova la prima installazione, il riavvio del pacchetto e la conservazione dei dati sintetici. Dai commit successivi ricostruisce anche la precedente revisione disponibile nel repository e verifica aggiornamento e ritorno al pacchetto precedente. Il ripristino dei dati di un ambiente effettivo richiede il suo checkpoint verificato.

I vecchi driver facoltativi per permessi, hook e parità sono riusabili su un laboratorio sintetico dedicato. Per questi driver configurare `CC_STACK_NAME=centrochange-m97-lab`, `SITE_NAME=centrochange.local` e `HTTP_PORT=8094` con i due file Compose V1. La creazione di fixture sintetiche si applica al solo laboratorio. Prima delle prove eseguire `python3 infra/mission97_lab.py verify-synthetic` e verificare che il laboratorio contenga il dataset richiesto dalla suite.

Per trattenere una release su GHCR serve un pacchetto privato preesistente `ghcr.io/empv26/centro-change-v1-uat` con i permessi espliciti del repository privato. Il workflow pubblica soltanto su `main` quando la variabile `CC_RETAIN_UAT_SHA` corrisponde alla SHA selezionata e supera la verifica di accesso privato. I test funzionano anche senza un registro privato configurato.

## Avviso per la sola demo sintetica

La configurazione del proxy UAT distingue gli orari simulati dalle disponibilità del centro. Mostra il dominio di prova sul percorso pubblico e mantiene leggibile il nome lungo della sede nella barra mobile. L’avviso è esterno al contenitore React. I controlli su indirizzi, invii e accessi restano sul server applicativo.

Nel solo virtual host UAT, includere [uat-demo-notice.conf](uat-demo-notice.conf) una volta nel contesto `http`. Servono il modulo Nginx `http_sub_module` e queste due direttive nella location HTTPS che inoltra le richieste a Frappe.

```nginx
proxy_set_header Accept-Encoding $cc_demo_encoding;
sub_filter '<div id="root"></div>' '${cc_demo_header}${cc_demo_notice}<div id="root"></div>';
```

Verificare con `nginx -t` prima del reload. Controllare le due pagine dopo ogni cambio di template, redirect o compressione. La sostituzione dipende dal markup esatto. Dalla radice del progetto con le dipendenze di frontend/premium già installate, usare il browser pinned della suite.

```bash
browser_image=$(awk 'NR==1 {print $2}' infra/browser/Dockerfile)
docker run --rm --shm-size=512m -w /qa \
  -v "$PWD/infra/browser/uat_demo_notice.cjs:/qa/notice.cjs:ro" \
  -v "$PWD/frontend/premium/node_modules:/qa/node_modules:ro" \
  "$browser_image" node notice.cjs
```

Il [controllo pubblico](browser/uat_demo_notice.cjs) usa solo GET sul dominio UAT e arriva al modulo vuoto. Nel gestionale verificare con un professionista monosede a 390 px che l’etichetta sia contenuta nell’intestazione. Confrontare anche gli asset con la versione installata.

Per annullare la configurazione rimuovere le due direttive e l’include, validare e ricaricare il virtual host. Tenere separata questa configurazione dal sito reale. Prima di un rollback applicativo fermare gli ingressi e i job, preservare le nuove scritture e verificare la compatibilità delle conferme e dei job pianificati con la versione di destinazione.
