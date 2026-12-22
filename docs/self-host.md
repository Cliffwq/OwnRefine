# Self-hosting operations

Before upgrading, set COMPOSE_PROJECT_NAME in .env to the previous project name (formerly paper-proof-studio) to reuse existing volumes.

Use the root compose.yaml. No external database or production configuration is required. Prefer [Docker Engine 28 or newer](https://docs.docker.com/engine/network/port-publishing/). Restrict the server to trusted networks and bind the app to loopback. The first image build downloads TeX Live. Runtime compilation needs no external TeX service. Exclude private files from build contexts and images.

## Operations

- Check startup with `docker compose logs --tail=80 app tex`. Compilation errors appear in the app. Keep papers and PDFs out of logs.
- Let writes finish before running `docker compose stop`. This preserves the data. Rebuild and restart with `docker compose up -d --build`.
- Check `docker compose ps`. Only app publishes a loopback port. The tex service publishes none.
- Run one production app instance. Never share a writable local SQLite volume across hosts or instances. Reserve disk space for source history and offline backups. Storage and compilation speed depend on the host and manuscripts.

## Consistent backups

Run locally during a short maintenance window. Keep backups out of GitHub.

~~~sh
(
  set -eu
  umask 077
  mkdir -p backups
  dest="backups/proof-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  docker compose stop app
  trap 'docker compose start app' EXIT
  docker compose run --rm --no-deps -T --entrypoint tar app \
    -C /var/lib/ownrefine -czf - . > "$dest"
  tar -tzf "$dest" > /dev/null
  printf 'Backup: %s\n' "$dest"
)
~~~

Back up the database and files together. Copying SQLite alone during writes can lose data. Store regular offline copies encrypted or on access-controlled media. Store or regenerate the password separately.

Restore into a fresh volume under a separate Compose project name and keep the original intact.

~~~sh
docker compose -p proof-restore run --rm --no-deps -T --entrypoint sh app \
  -ec 'cd /var/lib/ownrefine; test ! -e proof.sqlite3; tar -xzf -' \
  < backups/your-backup.tar.gz
PROOF_PORT=8092 PROOF_ORIGIN=http://127.0.0.1:8092 docker compose -p proof-restore up -d
~~~

Use only verified backups you created. Inspect the restored instance on loopback before switching over. Check files, annotations, reading position and historical proofs. The restore command refuses to overwrite an existing database. TeX versions affect cold recompilation, so use retained PDFs as the layout reference.

## Verification

Node regression tests cover conditional writes, annotation transactions, version retention, revision navigation and authorization. With Node and TeX Live installed, run `npm run build:selfhost` and `npm run test:integration`. The synthetic multi-file manuscript exercises images, BibTeX, authentication, compilation, annotation submission and archival, historical reads and persistence across restarts.

On the target Linux Docker host, follow the README. Sign in, upload a synthetic main.tex, view the PDF, add an annotation, restart app and verify persistence. Test the containers, HTTPS reverse proxy and disk backups on that host.
