# Runbook: revoking a credential

**When:** a credential may have leaked, an employee or contractor who could reach it leaves,
a client ends the engagement, or a key nears expiry.

**Goal:** the credential stops working at the provider _first_, then everywhere we store it.

Decision: ADR 0028 §3 (vault, service account) and §4 (connections).

## 1. The agency's Google service account key

- **Account:** `agency-os-sync@agency-os-516418.iam.gserviceaccount.com`
- **Key file:** `deploy/secrets/` on the stage 0 server

### Suspected leak

1. **Stop the key at Google.**
   - Go to Cloud console > IAM & Admin > Service accounts > `agency-os-sync` > Keys.
   - Delete the key whose id matches `private_key_id` in the key file. Read only that one
     field, never the whole file:

     ```sh
     python3 -c 'import json;print(json.load(open("google-service-account.json"))["private_key_id"])'
     ```

   - Deletion is immediate. Tokens already issued expire within an hour.
2. **Issue a new key.** Follow `infra/internal/README.md`, section "Google service account".
   Syncs fail with `CONFIG_INVALID` or `UNAUTHENTICATED` until the worker has the new key, then
   resume on the next hourly run.
3. **Check for misuse.**
   - Cloud console > Logging, filter on
     `protoPayload.authenticationInfo.principalEmail="agency-os-sync@agency-os-516418.iam.gserviceaccount.com"`.
   - Search Console and GA4 have no per-request logs for viewers. Record the exposure window in
     the incident.

### Planned rotation

Follow step 2 first, then step 1, so syncs never stop.

**Rule:** keys expire after one year (the certificate's validity). Rotate at least 30 days
before expiry.

## 2. A client withdraws access to their data

The client removes `agency-os-sync@…` from Search Console (Settings > Users and permissions)
or from GA4 (Admin > Property access management). The next sync fails with a permission error,
and the connection is marked `needs_attention`.

In the Ops Console, pause the connection: Brand > Data > Pause. It stops being scheduled.

Data already synced stays until the client asks for deletion.

- Deleting the row in `analytics.connections` cascades to its warehouse rows.
- There is no UI for this yet. Run it as a reviewed one-off SQL statement, and record it in the
  incident or the client file.

## 3. A credential stored in the vault (per-tenant provider tokens)

1. **Revoke at the provider.** Examples:
   - Meta: Business Settings > System users > revoke token.
   - Google OAuth: the account's Security > Third-party access.
2. **Revoke in the vault.** Set `vault.credentials.revoked_at = now()`. The vault then refuses
   to decrypt, and every later use fails closed and is audited.
3. **Find recent decrypts** in the audit log (`credential.decrypted` with that credential id),
   to see which workflows used it during the exposure window.

## 4. Afterwards

- Write the incident note: what leaked, the exposure window, what was revoked, and when.
- If a credential leaked through a code path, add a test or a scanner rule that would have
  caught it.
