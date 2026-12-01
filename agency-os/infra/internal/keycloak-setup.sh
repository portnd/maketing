#!/bin/sh
# Configures the `agency-os` realm on the stage 0 Keycloak. Idempotent: creates what is missing,
# re-applies the security settings, never prints a secret.
#
# Run on the server from deploy/:   ./keycloak-setup.sh
# It writes the founder's one-time password to deploy/founder-initial-password (mode 600).
set -eu
cd "$(dirname "$0")"
umask 077

kc() { docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh "$@"; }

# Log in as the bootstrap admin; the password stays inside the container's environment.
docker compose exec -T keycloak sh -c \
  '/opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"' >/dev/null

if ! kc get realms/agency-os >/dev/null 2>&1; then
  kc create realms -s realm=agency-os -s enabled=true >/dev/null
  echo "created realm agency-os"
fi

# Security baseline (ASVS-aligned): no self sign-up, brute-force lockout, strong passwords,
# short tokens and sessions.
kc update realms/agency-os \
  -s registrationAllowed=false \
  -s resetPasswordAllowed=false \
  -s rememberMe=false \
  -s loginWithEmailAllowed=true \
  -s duplicateEmailsAllowed=false \
  -s bruteForceProtected=true \
  -s permanentLockout=false \
  -s failureFactor=5 \
  -s maxFailureWaitSeconds=900 \
  -s waitIncrementSeconds=60 \
  -s 'passwordPolicy=length(12) and notUsername and notEmail and passwordHistory(3)' \
  -s accessTokenLifespan=300 \
  -s ssoSessionIdleTimeout=1800 \
  -s ssoSessionMaxLifespan=36000 \
  -s revokeRefreshToken=true \
  -s refreshTokenMaxReuse=0 \
  -s sslRequired=external >/dev/null

# Every account must set up an authenticator app before first use; after that the browser
# flow asks for the OTP on every sign-in.
kc update authentication/required-actions/CONFIGURE_TOTP -r agency-os \
  -s enabled=true -s defaultAction=true >/dev/null

# The web client: public, authorization code + PKCE only.
if [ -z "$(kc get clients -r agency-os -q clientId=agency-os-web --fields id --format csv --noquotes)" ]; then
  kc create clients -r agency-os \
    -s clientId=agency-os-web \
    -s publicClient=true \
    -s standardFlowEnabled=true \
    -s directAccessGrantsEnabled=false \
    -s implicitFlowEnabled=false \
    -s serviceAccountsEnabled=false \
    -s 'redirectUris=["https://app.agency.how.co.th/*","http://localhost:3000/*"]' \
    -s 'webOrigins=["https://app.agency.how.co.th","http://localhost:3000"]' \
    -s 'attributes."pkce.code.challenge.method"=S256' \
    -s 'attributes."post.logout.redirect.uris"=https://app.agency.how.co.th/*##http://localhost:3000/*' >/dev/null
  echo "created client agency-os-web"
fi
WEB_ID=$(kc get clients -r agency-os -q clientId=agency-os-web --fields id --format csv --noquotes)

# Tokens for the web client carry the API as audience (the API checks `aud`).
if ! kc get "clients/$WEB_ID/protocol-mappers/models" -r agency-os --fields name --format csv --noquotes | grep -qx 'agency-os-api audience'; then
  kc create "clients/$WEB_ID/protocol-mappers/models" -r agency-os \
    -s 'name=agency-os-api audience' \
    -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper \
    -s 'config."included.custom.audience"=agency-os-api' \
    -s 'config."access.token.claim"=true' \
    -s 'config."id.token.claim"=false' >/dev/null
  echo "added audience mapper"
fi

# The founder's account, with a one-time password that must be replaced at first sign-in.
if [ -z "$(kc get users -r agency-os -q username=founder --fields id --format csv --noquotes)" ]; then
  kc create users -r agency-os -s username=founder -s enabled=true \
    -s 'requiredActions=["UPDATE_PASSWORD","CONFIGURE_TOTP"]' >/dev/null
  PASSWORD=$(openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-20)
  printf '%s\n' "$PASSWORD" > founder-initial-password
  chmod 600 founder-initial-password
  docker compose exec -T -e NEW_PASSWORD="$PASSWORD" keycloak sh -c \
    '/opt/keycloak/bin/kcadm.sh set-password -r agency-os --username founder --new-password "$NEW_PASSWORD" --temporary' >/dev/null
  unset PASSWORD
  echo "created user founder (one-time password in $(pwd)/founder-initial-password)"
fi
kc get users -r agency-os -q username=founder --fields id --format csv --noquotes
