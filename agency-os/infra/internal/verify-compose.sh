#!/bin/sh
# CI check for the stage 0 deployment files (no server involved):
#   1. compose.yaml renders with every variable set (dummy values, a dummy secret file);
#   2. every host the deploy health check calls in ci-deploy.sh is an alias of a service on the
#      `internal` network, where the check runs. The first CI deploy rolled back because the
#      check called `agency-os-api`, which only existed on the shared `edge` network.
# Usage: infra/internal/verify-compose.sh   (from agency-os/; needs docker and python3)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM

cp "$here/compose.yaml" "$work/"
mkdir "$work/secrets"
printf '{}\n' > "$work/secrets/google-service-account.json"
# shellcheck disable=SC2016 # matching a literal `${NAME` in the file, not expanding it
grep -o '\${[A-Z_]*' "$here/compose.yaml" | tr -d '${' | sort -u | sed 's/$/=ci-dummy/' > "$work/.env"

docker compose --project-directory "$work" -f "$work/compose.yaml" config --format json > "$work/config.json"

hosts=$(sed -n '/^healthy()/,/^}/p' "$here/ci-deploy.sh" | grep -o 'http://[a-z0-9-]*' | sed 's#http://##' | sort -u)
[ -n "$hosts" ] || { echo "no health-check hosts found in ci-deploy.sh" >&2; exit 1; }

# shellcheck disable=SC2086 # one argument per host
python3 - "$work/config.json" $hosts <<'PY'
import json, sys
config = json.load(open(sys.argv[1]))
internal = set()
for name, service in config["services"].items():
    networks = service.get("networks") or {}
    if "internal" in networks:
        internal.add(name)
        internal.update((networks["internal"] or {}).get("aliases") or [])
missing = [host for host in sys.argv[2:] if host not in internal]
if missing:
    print("health-check hosts not reachable on the internal network: " + ", ".join(missing), file=sys.stderr)
    sys.exit(1)
print("health-check hosts on the internal network: " + ", ".join(sys.argv[2:]))
PY
