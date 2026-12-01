#!/bin/sh
# Docker dev stack (compose profile `app`), one-shot: installs Linux dependencies into the
# containers' own node_modules volumes, so the host's macOS node_modules are never touched, then
# builds the few workspace packages Next.js loads from dist/.
set -eu
cd /repo

# Every workspace package needs its own node_modules volume (compose.yaml, x-dev-volumes);
# otherwise the install would write into the host's checkout.
missing=''
for dir in . apps/* modules/* platform/*; do
  [ -f "$dir/package.json" ] || continue
  target="/repo/${dir#./}/node_modules"
  [ "$dir" = . ] && target=/repo/node_modules
  awk '{ print $2 }' /proc/mounts | grep -qx "$target" || missing="$missing $target"
done
if [ -n "$missing" ]; then
  echo "No volume for:$missing" >&2
  echo "Add each one to x-dev-volumes and volumes in compose.yaml." >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm turbo run build --filter='@agency-os/console^...'
echo 'dependencies ready'
