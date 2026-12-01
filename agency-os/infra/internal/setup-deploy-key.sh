#!/bin/sh
# Creates (or rotates) the SSH key GitHub Actions uses to deploy to stage 0. Run it yourself,
# from a machine where `gh` is signed in and `ssh tnd@68.183.176.150` works:
#
#   sh agency-os/infra/internal/setup-deploy-key.sh
#
# It generates a new ed25519 key in a temporary directory, stores the private key as the
# `production` environment secret DEPLOY_SSH_KEY, installs the public key on the server limited to
# the deploy script (restrict + forced command), removes any older deploy key there, and deletes
# the private key from this machine. Nobody, including this conversation, sees the private key.
set -eu
umask 077

REPO=portnd/maketing
HOST=tnd@68.183.176.150
COMMENT=agency-os-deploy

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM

ssh-keygen -q -t ed25519 -N '' -C "$COMMENT" -f "$work/key"
gh secret set DEPLOY_SSH_KEY --env production --repo "$REPO" < "$work/key"
echo 'stored DEPLOY_SSH_KEY in the production environment'

# Replace any previous deploy key; allow the new one to run nothing but the deploy script.
# shellcheck disable=SC2029 # $COMMENT is meant to expand here, the rest on the server
ssh "$HOST" "umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys
  read -r pub
  grep -v ' $COMMENT\$' ~/.ssh/authorized_keys > ~/.ssh/authorized_keys.new || true
  printf 'restrict,command=\"/home/tnd/agency-os/bin/ci-deploy\" %s\n' \"\$pub\" >> ~/.ssh/authorized_keys.new
  mv ~/.ssh/authorized_keys.new ~/.ssh/authorized_keys" < "$work/key.pub"
echo "installed the public key on the server ($(ssh-keygen -lf "$work/key.pub" | cut -d' ' -f2))"
echo 'done: the private key exists only in GitHub now'
