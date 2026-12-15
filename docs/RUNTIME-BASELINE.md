# Runtime UAT V1 dopo la reinstallazione

La VPS reinstallata ospita un solo stack UAT V1. La verifica in sola lettura del **15 dicembre 2026 UTC** identifica l’installazione effettiva e il database dimostrativo. La ricevuta del controllo è nella Issue di preparazione al Go-Live. [Evidenza runtime](https://github.com/empv26/centro_change_V1/issues/1#issuecomment-7750606751)

| Tratto | Evidenza del 15 dicembre 2026 |
|---|---|
| Sorgente | I sei servizi applicativi riportano la label `centrochange.source=4da20bd11dee40d41fbc111e07de6bdcdb54079d` e condividono l’immagine Docker `sha256:87ee8b21790bc37ad7266bccc4d792cbe774155bdd1a4c79d6f69d0eebd35acf`. Il commit coincideva con il `main` ufficiale. |
| App e servizi | Frappe ed ERPNext 16.50.0, Builder 1.35.1, Healthcare 16.6.1 e `centrochange_core` 0.0.1. Nove container attivi, con frontend, backend, WebSocket, scheduler, due worker, MariaDB e due Redis. `bench doctor` ha rilevato due worker online. MariaDB e i Redis risultavano healthy. |
| Ingresso HTTPS | Il DNS pubblico risolve alla VPS. Nginx inoltra al frontend Docker pubblicato su loopback `127.0.0.1:8082`. HTTP reindirizza a HTTPS. Verificati nome del certificato e TLS 1.3. Il certificato Let's Encrypt osservato scade il 13 marzo 2027, con timer Certbot attivo. |
| Routing e smoke | [Premium](https://centro-uat.empv.it/premium) apre il login nativo. [Primo incontro](https://centro-uat.empv.it/primo-incontro) apre la pagina pubblica. Verificati ping API, JavaScript, CSS, logo e foglio font. WebSocket HTTPS con risposta `101` e frame di apertura Engine.IO. La vecchia anteprima statica restituisce `404`. |
| Persistenza | Un Site Frappe e un solo schema applicativo MariaDB 11.8.8. DB e Redis sono sulla rete Docker privata. Quattro volumi persistenti per Site, database e Redis. Il controllo aggregato ha rilevato 841 voci nel registro migrazioni. |
| Dati e modalità | Azienda dimostrativa, due sedi, due profili professionali e due pazienti sintetici. Una rotta pubblica abilitata. Zero appuntamenti, fatture attive o passive, pagamenti, movimenti di contabilità ed email in coda. Modalità sintetica attiva, invio email disabilitato e profilo fiscale in attesa di validazione. |
| Capacità osservata | Filesystem root al 18%, con circa 80 GiB disponibili al momento del controllo. |

Le evidenze provengono da `git ls-remote`, `docker ps` e `docker inspect`, `bench list-apps`, `bench doctor`, interrogazioni aggregate in sola lettura, controlli DNS, HTTP, TLS e WebSocket e stato delle unità systemd. Il collaudo di prima installazione del 14 dicembre ha già verificato login amministrativo, esecuzione dei job delle due code, rinnovo simulato del certificato e persistenza dopo riavvio dei servizi. Il controllo del 15 dicembre attesta identità e raggiungibilità della UAT. Restore isolato dell’installazione corrente, collaudo integrato di Go-Live e accettazione Owner restano aperti.

## Riferimento storico

Prima della reinstallazione, l’ambiente UAT eseguiva `e5a217903f54cfdbe6f973445d24c688005b72fa`, con albero sorgente corrispondente a `05020e1ee5c23c58f2906afa490ff50be109eb93` nel repository precedente. L’immagine osservata era `sha256:11ae43d7452f428a40402e18aa2dd944fa867727f38ff4863bca4330ef77fafa`. La ricevuta e la matrice conservano le prove di quella release, incluse le verifiche di parità dei file applicativi e degli asset. [Sorgente storica](https://github.com/2008hitch-afk/centrochange_core/commit/05020e1ee5c23c58f2906afa490ff50be109eb93) · [Ricevuta UAT storica](https://github.com/2008hitch-afk/centrochange_core/issues/222#issuecomment-7662316912) · [Matrice funzionale](qa/FUNCTIONAL-COVERAGE-DETAIL.csv)
