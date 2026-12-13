# Runtime UAT e indirizzo pubblico

Verifica del 13 dicembre 2026 sull’ambiente pre-consegna. L’ingresso operativo è **[https://centro-uat.empv.it/premium](https://centro-uat.empv.it/premium)**. La prenotazione pubblica usa **[/primo-incontro](https://centro-uat.empv.it/primo-incontro)** sullo stesso dominio.

| Tratto | Configurazione osservata |
|---|---|
| DNS | Il record A di `centro-uat.empv.it` risolve all’indirizzo pubblico dell’host. Al momento del controllo il nome era privo di CNAME e AAAA. |
| Ingresso | Nginx dell’host reindirizza HTTP sulla porta 80 a HTTPS. Sulla porta 443 termina TLS e inoltra al frontend su `127.0.0.1:8082`. Certificato valido per il nome, emesso da Let’s Encrypt, scadenza osservata 7 marzo 2027. Handshake TLS 1.3 verificato. |
| Frontend | La pubblicazione Docker è limitata a `127.0.0.1:8082 → 8080/tcp`. Il frontend Nginx serve gli asset e instrada le richieste al Site Frappe. |
| Applicazione e realtime | Backend HTTP su `8000` e WebSocket su `9000` nella rete interna. Il proxy inoltra l’header del Site e supporta l’upgrade WebSocket. La prova HTTPS ha ottenuto `101 Switching Protocols`. |
| Dati e processi | Un Site e un database gestionale. MariaDB `3306` e i due Redis `6379` restano nella rete interna. Completano lo stack scheduler e worker per code brevi e lunghe. |
| Anteprima indipendente | Il proxy serve anche `/anteprima-prenotazione/` da una directory statica dell’host. Le pagine operative e il percorso di prenotazione collaudato sono serviti dall’app Frappe. |

Il confronto parte dal [main sorgente](https://github.com/2008hitch-afk/centrochange_core/commit/05020e1ee5c23c58f2906afa490ff50be109eb93) e dalla [ricevuta dell’ultima installazione UAT](https://github.com/2008hitch-afk/centrochange_core/issues/222#issuecomment-7662316912).

| Componente | Identità verificata |
|---|---|
| Sorgente installata | `e5a217903f54cfdbe6f973445d24c688005b72fa`, stesso albero del main sorgente `05020e1ee5c23c58f2906afa490ff50be109eb93` |
| Immagine applicativa | `sha256:11ae43d7452f428a40402e18aa2dd944fa867727f38ff4863bca4330ef77fafa`, condivisa dai sei servizi applicativi |
| Framework e app | Frappe 16.50.0, ERPNext 16.50.0, Marley Healthcare 16.6.1, Builder 1.35.1 |
| Frontend e runtime | React e React DOM 19.3.1, Vite 8.3.5 nel lockfile. Python 3.14.8 nel container. Nginx 1.28.3 sull’host e 1.26.3 nel frontend. |
| Persistenza | MariaDB 11.8.8 e Redis 8.6.5. I volumi del Site e i log sono esterni all’immagine. |
| Confronto applicativo | 332 file verificati in ciascuno dei sei container, sette asset via HTTPS e tre asset tipografici. Nessun bind mount di sorgenti. |

Queste impronte identificano l’installazione osservata e vengono confrontate con il relativo commit sorgente. Il manifest V1 identifica anche il foglio di stile Premium e la fixture di test DEV corretti durante il trasferimento. Le differenze sono descritte nello [stato operativo](STATUS.md). L’indirizzo pubblico, i dati e i servizi UAT sono rimasti sulla release sopra indicata durante il trasferimento in V1. Certificati privati, chiavi TLS, configurazione del database e configurazioni segrete del Site sono gestiti sull’host.
