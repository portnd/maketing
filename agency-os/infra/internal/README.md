# Stage 0: internal test deployment

The founder chose to test Agency OS internally on an existing shared DigitalOcean server
before building the stage 1 platform (ADR 0026, amendment of 2026-12-01). This folder is that
deployment: one Docker Compose project, next to other systems, behind the server's existing
Caddy.

| Host                             | Service                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `https://login.agency.how.co.th` | Keycloak (realm `agency-os`). The admin console and the `master` realm are not public. |
| `https://api.agency.how.co.th`   | Agency OS API                                                                          |
| `https://app.agency.how.co.th`   | Ops Console (sign in with the Keycloak account)                                        |
| internal only                    | PostgreSQL 17 + pgvector, Valkey, Temporal dev server, worker                          |

## Not for real client personal data

This deployment shares a host with systems that expose databases to the internet, the OS is
past its security support, and there is no off-server backup yet. **Use fictional or
non-personal data only** until every item below is done and recorded in ADR 0026:

- [ ] DigitalOcean account 2FA on
- [x] DigitalOcean Cloud Firewall: only 22, 80 and 443 reach the server (`shared-server-web-and-ssh-only`, 2026-12-01; outbound unrestricted)
- [ ] SSH: keys only, no password login, no root login
- [ ] OS upgraded to a supported Debian release
- [ ] Nightly encrypted `pg_dump` copied off the server, restore tested
- [ ] Keycloak realm hardened and exported to Git (see below)

## Sharing a Docker network with other projects

`api` and `keycloak` join the shared Caddy's network, where other projects' containers already
answer to generic names such as `postgres`, `redis` and `backend`. A container on two networks
may resolve a bare name on either of them, so a bare `postgres` could reach another project's
database with our credentials. Therefore:

- every connection uses an `agency-os-*` alias (`agency-os-postgres`, `agency-os-valkey`,
  `agency-os-temporal`, `agency-os-keycloak`, `agency-os-api`), never a bare service name;
- Caddy proxies to `agency-os-keycloak` and `agency-os-api`;
- Keycloak runs with `KC_CACHE=local`, so it opens no cluster port (7800) on the shared network.

## Layout on the server (`/home/tnd/agency-os`)

```
src/      the agency-os source the images are built from (rsync, no secrets)
deploy/   this folder: compose.yaml, roles.sql, postgres-init/, .env (mode 600)
```

## Releasing (CI/CD)

Releases are continuous: move the `production` branch to a commit that is already on `main`.

```sh
git push origin main:production
```

The `deploy` workflow (`.github/workflows/deploy.yml`) then:

1. runs every CI gate again on that exact commit (`ci.yml` as a reusable workflow, LLM evals
   included);
2. builds the api, worker and console images, scans each with Trivy and pushes them to
   `ghcr.io/portnd/maketing/agency-os-*:<commit>`;
3. deploys over SSH with the key in the `production` environment. On the server that key can only
   run `~/agency-os/bin/ci-deploy` (`ci-deploy.sh`): it pulls the images with the job's
   short-lived token, updates the deploy files (never `.env` or `models.env`), runs
   `docker compose up` and `keycloak-setup.sh`, checks the API and console, and **rolls back by
   itself** to the previous version if they are unhealthy;
4. checks the public URLs.

Each deploy is appended to `~/agency-os/deploys.log`. To roll back by hand, push an older commit
to `production` (`git push origin <commit>:production --force-with-lease`).

One-time setup (done 2026-12-01):

- the gatekeeper is installed with `install -m 755 ci-deploy.sh ~/agency-os/bin/ci-deploy`, by
  hand, so a commit cannot rewrite it;
- the `production` environment holds the variables `DEPLOY_HOST`, `DEPLOY_USER` and
  `DEPLOY_KNOWN_HOSTS` (the server's ed25519 host key, checked against the server itself);
- the secret `DEPLOY_SSH_KEY` is created by the founder with `sh infra/internal/setup-deploy-key.sh`.
  Run the same script to rotate the key.

Changes to `Caddyfile.snippet` are not applied automatically: the shared Caddy belongs to another
project. The deploy prints a warning when the snippet differs from what Caddy runs.

## First deploy (by hand, before CI/CD)

```sh
# from agency-os/ on a developer machine
rsync -az --delete --exclude node_modules --exclude '.env*' --exclude reports \
  --exclude coverage --exclude dist --exclude .turbo --exclude .stryker-tmp \
  --exclude infra/terraform ./ tnd@68.183.176.150:agency-os/src/
rsync -az infra/internal/ tnd@68.183.176.150:agency-os/deploy/

# on the server
cd ~/agency-os/deploy && AGENCY_OS_VERSION=<git sha> ./generate-env.sh   # adds missing secrets only
cd ~/agency-os/src
docker build --target api     -t agency-os-api:<git sha> .
docker build --target worker  -t agency-os-worker:<git sha> .
docker build --target console -t agency-os-console:<git sha> .
cd ~/agency-os/deploy && docker compose up -d
```

`temporal-init`, `migrate` and `db-roles` run once per `up` and exit. Model keys are not set by
default: without them, search, embedding and AI profile jobs fail closed with `CONFIG_INVALID`.
To use real models, create `deploy/models.env` (mode 600) on the server yourself with
`ANTHROPIC_API_KEY=…` and/or `VOYAGE_API_KEY=…` lines, then `docker compose up -d`.

## DNS and HTTPS

The `how.co.th` zone is on DigitalOcean DNS. Two A records point at the server:

| Type | Hostname       | Value            |
| ---- | -------------- | ---------------- |
| A    | `login.agency` | `68.183.176.150` |
| A    | `api.agency`   | `68.183.176.150` |
| A    | `app.agency`   | `68.183.176.150` |

The shared Caddy (`/home/tnd/kg/Caddyfile`, container `sentinel_caddy`) terminates TLS. Its
site blocks for this deployment are `Caddyfile.snippet`. Add
`Caddyfile.snippet` to it **after** the records resolve, so Let's Encrypt is not asked to
validate names that do not exist yet. The Caddyfile is bind-mounted as a single file, so change
it in place (append or `>` redirect), never with `sed -i` or an editor that replaces the file,
or the container keeps the old inode. Back up the file first, then reload without a restart:

```sh
cp ~/kg/Caddyfile ~/kg/Caddyfile.bak-$(date +%Y%m%d%H%M%S)
cat ~/agency-os/deploy/Caddyfile.snippet >> ~/kg/Caddyfile
docker exec sentinel_caddy caddy validate --config /etc/caddy/Caddyfile
docker exec sentinel_caddy caddy reload --config /etc/caddy/Caddyfile
```

## Ops Console

The console (ADR 0027) signs users in through the Keycloak client `agency-os-console`
(confidential, PKCE). `./keycloak-setup.sh` creates the client from `CONSOLE_CLIENT_SECRET` in
`.env` and re-applies its settings on every run. Sessions live in Valkey under the ACL user
`console`, which may only touch `console:*` keys. To end every console session at once:

```sh
docker compose exec valkey sh -c 'valkey-cli --no-auth-warning -a "$VALKEY_PASSWORD" --scan --pattern "console:session:*" | xargs -r valkey-cli --no-auth-warning -a "$VALKEY_PASSWORD" del'
```

## Keycloak admin console

Only on the server's loopback interface. From a developer machine:

```sh
ssh -L 18080:127.0.0.1:18080 tnd@68.183.176.150
# then open http://localhost:18080/admin
```

The bootstrap admin password is `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` in `deploy/.env` on the
server. Replace the bootstrap account with a named admin with MFA, then delete it.

## Rollback

`docker compose down` stops this project only; its data stays in the `agency-os-internal_*`
volumes. Remove the two site blocks from the Caddyfile (or restore the backup) and reload.
Nothing in this deployment touches the other projects on the server.
