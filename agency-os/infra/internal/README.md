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
deploy/   this folder: compose.yaml, roles.sql, postgres-init/, .env (mode 600),
          keycloak/themes/ (the sign-in look, ADR 0059, from infra/keycloak/ in the bundle)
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
No Anthropic key is needed: the team drafts profiles and analyses data in Claude chat over the MCP
connector (ADR 0030).
To use real models, create `deploy/models.env` (mode 600) on the server yourself with
`ANTHROPIC_API_KEY=…` and/or `VOYAGE_API_KEY=…` lines, then `docker compose up -d`.

The same file may hold `GOOGLE_API_KEY=…` for the website launch performance baseline (ADR 0044):
a Google Cloud API key restricted to the PageSpeed Insights API and the Chrome UX Report API (and,
in Cloud Console, to the server's IP). Only the worker reads it, and it travels in a request header,
never in a URL or a log. Without it the worker calls PageSpeed keyless (Google's shared, low quota,
retried with backoff) and takes field data from PageSpeed's own CrUX section; the CrUX API is
skipped. `generate-env.sh` does not create it.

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

## Google service account (Search Console and GA4)

The worker syncs Search Console and GA4 as one agency-wide service account (ADR 0028 §3):

- **Account:** `agency-os-sync@agency-os-516418.iam.gserviceaccount.com` in Google Cloud project
  `agency-os-516418`. It has no roles in that project. It can read only what clients grant
  it: "Restricted" in Search Console, "Viewer" in GA4.
- **Key:** an RSA key pair generated on this server. Only the public certificate was uploaded
  to Google (key id `7842c18b…`, expires 2027-12-01), so the private key has never left the
  server.
- **Key file:** `~/agency-os/deploy/secrets/google-service-account.json`.
  - The directory `secrets/` is mode 700 and the file is mode 444.
  - Compose mounts it into the worker as the secret `google-service-account`, at
    `/run/secrets/google-service-account`.
  - Deploys never ship or replace anything in `secrets/`.
- **Startup:** the worker refuses to start if the file is set but unreadable or invalid.

To issue a new key, for rotation before expiry or after a suspected leak:

```sh
cd ~/agency-os/deploy/secrets && umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=agency-os-sync \
  -keyout new-key.pem -out new-cert.pem
cat new-cert.pem   # public: paste into Cloud console > IAM > Service accounts > Keys > Upload
```

Then:

1. Write the new key and the key id Google shows into a new JSON file. Use the same fields as
   the current file.
2. Swap the new file in, set it to mode 444, and delete `new-key.pem` and `new-cert.pem`.
3. Run `docker compose up -d worker`.
4. Delete the old key in the Cloud console. The full steps are in
   `docs/runbooks/credential-revocation.md`.

## Credential vault (Meta tokens)

Clients' Meta System User tokens are stored envelope-encrypted in `vault.credentials` (ADR 0028
§4). `generate-env.sh` creates the vault's RSA-3072 key pair once, on the server, and writes it
to `.env` (mode 600):

- `VAULT_PUBLIC_KEYS` and `VAULT_ACTIVE_KEY_ID` go to the API, which can seal but not open;
- `VAULT_PRIVATE_KEYS` goes to the worker only, which opens a token for each sync window. Every
  open is audited.

The private key never leaves the server. Losing it makes every stored token unreadable: clients
would have to issue new tokens. Copy it into the founder's password manager when the off-server
backup is set up. To rotate, add a key with `pnpm --filter @agency-os/vault keygen <id> <file>`,
make it active, then re-wrap the stored credentials. Never replace a key in place.

## Booking customer data

Booking customers' names, phone numbers, LINE IDs and home addresses are encrypted by the API
before they reach the database (ADR 0032 §5). `generate-env.sh` creates the keys once, on the
server, and writes them to `.env` (mode 600); only the API gets them:

- `BOOKING_DATA_KEYS` (`id:base64`, AES-256-GCM, comma-separated during a rotation) and
  `BOOKING_DATA_ACTIVE_KEY_ID`, the key new data is sealed with;
- `BOOKING_LOOKUP_KEY`, the HMAC key for finding a customer by phone or LINE ID.

Losing a data key makes the customers sealed with it unreadable; copy the keys into the founder's
password manager with the vault key. To rotate a data key, add the new one to `BOOKING_DATA_KEYS`,
make it active, re-seal the rows, then remove the old one. Never replace a key in place, and never
change `BOOKING_LOOKUP_KEY` without re-hashing every customer.

## Media library (ADR 0053)

Images and video of the content items live in the `media-data` volume, mounted by the API at
`/var/lib/agency-os/media` (private files, one folder per workspace and brand; `media-init` gives it
to the API's user). Each workspace may keep `MEDIA_QUOTA_BYTES` (5 GB). The database rows say what
each file is, so back up the volume **together with** PostgreSQL. There is no off-server backup yet:
until there is, keep the original of every photo and clip somewhere else. `docker compose down -v`
deletes the files.

### Posting to Facebook and Instagram

The worker posts approved items of brands that turned auto-posting on (every 5 minutes, schedule
`content-posting-every-5-minutes` in Temporal; pause it there to stop all posting at once). It
mounts the media volume read-only and opens the Pages' tokens with `VAULT_PRIVATE_KEYS`.

`MEDIA_LINK_KEY` in `.env` signs the links Instagram fetches photos from. `ci-deploy.sh` runs
`generate-env.sh`, which creates the key on the first deploy that needs it and never changes one
that exists. Without the key photos to Instagram wait, and everything else goes out.

The same key encrypts the 15-minute upload addresses a chat gets for files rendered on a computer
(ADR 0055). They start with the API's `PUBLIC_API_URL`, set in `compose.yaml`.

## MCP server (AI clients)

`mcp` serves `https://mcp.agency.how.co.th/mcp` (ADR 0029). It is read-only and calls the API
with each caller's own token, so it has no database credentials and no secrets of its own.

Once, before the first deploy that includes it:

1. **DNS:** add the record `A mcp.agency → 68.183.176.150` in DigitalOcean.
2. **Caddy:** append the `mcp.agency.how.co.th` block of `Caddyfile.snippet` to the shared
   Caddyfile. Keep a backup and edit in place, then validate and reload as in "DNS and HTTPS".

`keycloak-setup.sh` creates the public client `agency-os-mcp` on every deploy:

- PKCE S256 only;
- loopback redirect URIs and the claude.ai connector callback;
- the `agency-os-api` audience mapper.

## Tenant, member and budget provisioning (ADR 0048)

Platform operators create client workspaces in the console at `https://app.agency.how.co.th/admin`:
tenant, monthly AI budget, and a **one-time invite link** for the first person (stage 0 Keycloak
has no SMTP, so nothing is emailed). The link is shown once; send it privately (for example LINE).
The invitee opens it, types a display name and gets a sign-in name and a one-time password; at
first sign-in Keycloak makes them set a new password of their own (ADR 0061: no one-time code).

What the deploy does by itself (no manual step):

- `generate-env.sh` adds `PROVISIONER_DB_PASSWORD` and `PROVISIONER_CLIENT_SECRET` to `.env`;
- `db-roles` creates the login `agency_provisioner_login` (group role `agency_provisioner` comes
  from migration 0049: no BYPASSRLS, column grants only);
- `keycloak-setup.sh` creates the confidential client `agency-os-provisioner`: client credentials
  only, its service account holds realm-management `manage-users` and nothing else, scoped to the
  client, with the `kc-admin-api` scope (the audience Keycloak's admin API requires);
- the API gets `DATABASE_PROVISIONER_URL`, `KEYCLOAK_ADMIN_URL=http://agency-os-keycloak:8080`
  (internal network; `/admin` stays blocked at Caddy) and the client secret.

Once, after the first deploy that includes it, make the founder a platform operator (operators
are granted by SQL only, never through the API):

```sh
cd ~/agency-os/deploy
SUB=$(./keycloak-setup.sh | tail -1)   # prints the founder's Keycloak user id
docker compose exec -T postgres psql -U agency_owner -d agency_os -v sub="$SUB" -f - < provision-founder.sql
```

The last query prints `platform_operator = t`. Sign out and in again; the console shows
"ผู้ดูแลแพลตฟอร์ม" in the menu.

**Verified on the first deploy (2026-12-05):** with `KC_HOSTNAME_ADMIN` set to the loopback admin
URL, the admin API accepts the service account's token on the internal URL, and the account cannot
list clients (403). To check again from inside the API container (the secret never leaves it; the
distroless image has no `node` on its PATH), both lines must end in `200`:

```sh
docker compose exec -T api /nodejs/bin/node --input-type=module -e '
const base = process.env.KEYCLOAK_ADMIN_URL;
const token = await fetch(`${base}/realms/agency-os/protocol/openid-connect/token`, {
  method: "POST",
  body: new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "agency-os-provisioner",
    client_secret: process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET,
  }),
});
console.log("token", token.status);
const { access_token } = await token.json();
const users = await fetch(`${base}/admin/realms/agency-os/users?max=1`, {
  headers: { authorization: `Bearer ${access_token}` },
});
console.log("admin api", users.status);'
```

If the second line is `401`, accepting an invite fails with "บริการที่เกี่ยวข้องไม่พร้อมใช้งาน"
(nothing is half-created: the account is made before any database write, and a retry reuses it).
Record the result in ADR 0048.

To revoke an operator: `DELETE FROM core.platform_operators WHERE user_id = '<id>';` as the schema
owner. To rotate the client secret: change `PROVISIONER_CLIENT_SECRET` in `.env`, run
`./keycloak-setup.sh` and `docker compose up -d api`.

## Keycloak admin console

Only on the server's loopback interface. From a developer machine:

```sh
ssh -L 18080:127.0.0.1:18080 tnd@68.183.176.150
# then open http://localhost:18080/admin
```

The bootstrap admin password is `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` in `deploy/.env` on the
server. Replace the bootstrap account with a named admin with MFA, then delete it.

### Sign-in look (ADR 0059)

Each deploy brings `keycloak/themes/agency-os/`, mounted read-only into Keycloak. Keycloak reads a
theme once at start, so `keycloak-setup.sh` keeps a fingerprint of the files in
`deploy/.keycloak-theme.sum` and restarts Keycloak when they change: sign-in is unavailable for
about half a minute in that deploy only. If the files are missing, the realm falls back to
Keycloak's own `keycloak.v2` look and the script prints a warning.

## Rollback

`docker compose down` stops this project only; its data stays in the `agency-os-internal_*`
volumes. Remove the two site blocks from the Caddyfile (or restore the backup) and reload.
Nothing in this deployment touches the other projects on the server.
