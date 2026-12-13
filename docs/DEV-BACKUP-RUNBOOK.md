# Synthetic DEV backup

CC-CAP-035 uses native `bench backup --with-files --compress` for database, public/private files and configuration. GOAL-01 is DEV-only; this is not a production custody, retention or disaster-recovery policy.

```sh
sg docker -c 'python3 infra/dev_backup.py --destination /tmp/centrochange-dev-backups'
```

The script refuses repository destinations and requires the private synthetic DEV bootstrap guard. It invokes the fixed `centrochange-dev-backend-1`/`centrochange.local` target, checks four native components, records only size/hash inventory, encrypts with GnuPG AES256, verifies authenticated decryption through a pipe and removes plaintext archive and exact invocation-specific native/raw files. Output directory is 0700; encrypted backup and local DEV-only key are 0600 and remain outside Git. Keep both to decrypt the DEV archive; losing the key makes it unusable.

A failure is explicit. The cleanup removes plaintext even on a failed component/encryption verification. No broad runtime volume removal occurs. Backup failure is not success merely because some files exist.

Evidence: [verifica iniziale dei componenti](https://github.com/2008hitch-afk/centrochange_core/blob/05020e1ee5c23c58f2906afa490ff50be109eb93/docs/evidence/WAVE-04-2026-10-05.md). This test proves component coverage, encryption/integrity and no raw artifact in Git. It does **not** prove restore/DR, production key separation or production retention; CC-CAP-036 full DR remains deferred and production preparation requires its own authorized goal.

## Ripristino del checkpoint UAT a sei componenti

Usare l’inventario privato del checkpoint corrente, la sua chiave separata e gli ID immutabili delle immagini. Eseguire sull’host Docker UAT con la chiave e il checkpoint fuori da Git. Esempio con variabili locali già impostate dall’operatore:

```sh
python3 infra/verify_isolated_restore.py --inventory "$CC_INVENTORY" --key "$CC_CHECKPOINT_KEY" \
  --backend-image "$CC_BACKEND_IMAGE_ID" --database-image "$CC_DATABASE_IMAGE_ID"
```

La prova usa tmpfs e tre container temporanei che condividono soltanto il loopback di una rete Docker scollegata. Il Site ripristinato viene confrontato per nomi, hash, proprietari, permessi e collegamenti. MariaDB importa il dump e lo riesporta. Il confronto include le istruzioni SQL del dump esclusi commenti descrittivi e righe vuote. Dopo il confronto, il clone usa credenziali temporanee per leggere con Frappe le app installate e il DocType Patient Appointment. I provider restano irraggiungibili. Il comando pubblica solo conteggi aggregati.

Il risultato atteso è `PASS_RESTORED_FRAPPE_READ_AND_PARITY`. Un'interruzione forzata dell'host richiede di verificare le risorse con etichetta `org.centrochange.restore`. Conservare checkpoint e immagini fino al collaudo del ritorno di versione. Il passaggio dalla candidata alla versione precedente dopo una migrazione richiede una prova separata sul clone.
