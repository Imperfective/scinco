#!/usr/bin/env bash
# One-command deploy of the relay (Cloudflare Worker on a custom domain).
#   relay/deploy.sh                 # RELAY_HOST defaults to the relay origin in edition.json
# Credentials: CLOUDFLARE_API_TOKEN (Workers edit on the account, zone of the relay's domain) from
# $CLOUDFLARE_ENV (default ~/.config/scinco/cloudflare.env, mode 600), or `npx wrangler login`.
# The token is only passed to wrangler through the environment; it is never printed or written.
set -euo pipefail
cd "$(dirname "$0")"
edition="$( [ -f ../edition.json ] && echo ../edition.json || echo ../public/edition.json )"
origin=$(node -p 'require(require("path").resolve(process.argv[1])).relayOrigin' "$edition")
host="${RELAY_HOST:-${origin#https://}}"
envf="${CLOUDFLARE_ENV:-$HOME/.config/scinco/cloudflare.env}"
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && [ -f "$envf" ]; then
  [ "$(stat -c %a "$envf" 2>/dev/null || stat -f %Lp "$envf")" = "600" ] || { echo "$envf must be mode 600" >&2; exit 1; }
  # Only a bare KEY=value line is accepted (never sourced as shell: a pasted command must not run).
  tok=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' "$envf" | head -n1 | tr -d "\"' \r")
  if ! printf '%s' "$tok" | grep -Eq '^[A-Za-z0-9_-]{30,}$'; then
    echo "$envf: CLOUDFLARE_API_TOKEN= must be followed by the token itself (letters, digits, - and _), nothing else" >&2
    exit 1
  fi
  export CLOUDFLARE_API_TOKEN="$tok"
fi
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  # The account the token belongs to (the token is sent only to api.cloudflare.com, never echoed).
  CLOUDFLARE_ACCOUNT_ID=$(curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/accounts \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.success||!j.result.length)process.exit(1);process.stdout.write(j.result[0].id)})') \
    || { echo "could not read the Cloudflare account with that token" >&2; exit 1; }
  export CLOUDFLARE_ACCOUNT_ID
fi
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
w="npx --yes wrangler@4"
$w whoami >/dev/null 2>&1 || { echo "no Cloudflare credentials: put CLOUDFLARE_API_TOKEN in $envf (600) or run npx wrangler login" >&2; exit 1; }
sed -i.bak "s/^pattern = .*/pattern = \"$host\"/" wrangler.toml && rm -f wrangler.toml.bak
# The KV namespace id stays out of the repository: kept next to the token ($kvf), made once.
kvf="${RELAY_KV_FILE:-$(dirname "$envf")/relay-kv-id}"
id=$(cat "$kvf" 2>/dev/null || true)
if ! printf '%s' "$id" | grep -Eq '^[0-9a-f]{32}$'; then
  id=$($w kv namespace create BRIDGES 2>&1 | grep -oE '[0-9a-f]{32}' | head -1)
  [ -n "$id" ] || { echo "could not create the KV namespace" >&2; exit 1; }
  mkdir -p "$(dirname "$kvf")"; printf '%s\n' "$id" > "$kvf"; chmod 600 "$kvf"
fi
cfg=$(mktemp ./wrangler.deploy.XXXX.toml)
trap 'rm -f "$cfg"' EXIT
sed "s/REPLACE_WITH_KV_ID/$id/" wrangler.toml > "$cfg"
node test.mjs
$w deploy --config "$cfg"
for i in $(seq 1 30); do curl -fsS "https://$host/healthz" >/dev/null 2>&1 && break; sleep 2; done
curl -fsS "https://$host/healthz" && echo " relay up at https://$host"
