#!/bin/sh
# Creates .env with fresh random secrets, or adds the ones a newer release needs to an existing
# file. Never changes a value that is already there. Run on the server; the values never leave it.
set -eu
cd "$(dirname "$0")"
umask 077
secret() { openssl rand -base64 36 | tr -d '/+=\n' | cut -c1-40; }
# 32 random bytes, base64url without padding (the console's login-state key).
key32() { openssl rand 32 | openssl base64 -A | tr '+/' '-_' | tr -d '='; }

touch .env
chmod 600 .env
add() {
  if ! grep -q "^$1=" .env; then
    printf '%s=%s\n' "$1" "$2" >> .env
    echo "added $1"
  fi
}
add AGENCY_OS_VERSION "${AGENCY_OS_VERSION:-dev}"
add POSTGRES_OWNER_PASSWORD "$(secret)"
add APP_DB_PASSWORD "$(secret)"
add RELAY_DB_PASSWORD "$(secret)"
# Provisioning (ADR 0048): the API's agency_provisioner login and the Keycloak service account.
add PROVISIONER_DB_PASSWORD "$(secret)"
add PROVISIONER_CLIENT_SECRET "$(secret)"
add KEYCLOAK_DB_PASSWORD "$(secret)"
add VALKEY_PASSWORD "$(secret)"
add KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD "$(secret)"
# Ops Console (ADR 0027).
add CONSOLE_CLIENT_SECRET "$(secret)"
add CONSOLE_VALKEY_PASSWORD "$(secret)"
add CONSOLE_LOGIN_STATE_KEY "$(key32)"
# Credential vault (ADR 0028 §4): an RSA-3072 key pair, base64 DER. The API gets only the public
# key (it seals); the worker gets the private key (it opens). Made once; rotation adds a key with
# `pnpm --filter @agency-os/vault keygen` and re-wraps, it never replaces one here.
if ! grep -q '^VAULT_ACTIVE_KEY_ID=' .env; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$work/key.pem" 2>/dev/null
  key_id="s0-$(date -u +%Y%m%d)"
  public=$(openssl pkey -in "$work/key.pem" -pubout -outform DER | openssl base64 -A)
  private=$(openssl pkcs8 -topk8 -nocrypt -in "$work/key.pem" -outform DER | openssl base64 -A)
  rm -rf "$work"
  add VAULT_PUBLIC_KEYS "$key_id:$public"
  add VAULT_PRIVATE_KEYS "$key_id:$private"
  add VAULT_ACTIVE_KEY_ID "$key_id"
fi
# Booking customer data (ADR 0032 §5): an AES-256-GCM data key and an HMAC lookup key, 32 random
# bytes each, base64. Only the API holds them (it seals and opens customer data). Made once;
# rotation adds a data key (BOOKING_DATA_KEYS=old,new + BOOKING_DATA_ACTIVE_KEY_ID=new) and
# re-seals rows before the old one goes. The lookup key never rotates without re-hashing.
if ! grep -q '^BOOKING_DATA_ACTIVE_KEY_ID=' .env; then
  booking_key_id="bk-$(date -u +%Y%m%d)"
  add BOOKING_DATA_KEYS "$booking_key_id:$(openssl rand -base64 32 | tr -d '\n')"
  add BOOKING_DATA_ACTIVE_KEY_ID "$booking_key_id"
fi
add BOOKING_LOOKUP_KEY "$(openssl rand -base64 32 | tr -d '\n')"
# Signed links to approved images for Instagram (ADR 0053 §4), shared by the API and the worker.
# Links last an hour, so it can be replaced at any time.
add MEDIA_LINK_KEY "$(openssl rand -base64 32 | tr -d '\n')"
echo "$(pwd)/.env is complete (mode 600)"
