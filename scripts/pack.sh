#!/usr/bin/env bash
# Builds the public app (Scinco) .ehpk: GLASS_EDITION=public vite build into plugin/dist-public,
# an app.json made from public/edition.json (its own package id and name, network whitelist = the
# relay origin + the quick-tunnel origin), then `evenhub pack`.
#   scripts/public/pack.sh [out.ehpk]
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root/plugin"
out="${1:-$root/plugin/scinco.ehpk}"
GLASS_EDITION=public npx tsc --noEmit
GLASS_EDITION=public npx vite build --outDir dist-public --emptyOutDir >/dev/null
node -e '
const fs = require("fs")
const e = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
const app = JSON.parse(fs.readFileSync("app.json", "utf8"))
const whitelist = [e.relayOrigin, ...(e.tunnelWhitelist ? [e.tunnelWhitelist] : [])].filter(Boolean)
const pub = {
  ...app,
  package_id: e.packageId,
  name: e.appName,
  permissions: [
    { name: "network", desc: "Connects only to your own PC (the bridge you install there), through the relay or your own tunnel, to run your bots and answer their questions.", whitelist },
    { name: "g2-microphone", desc: "Voice: what you say after a long press (or the wake word, if you turn it on) is sent to your own PC for speech-to-text. The wake word itself is detected on the phone." },
  ],
}
fs.writeFileSync("dist-public/app.json", JSON.stringify(pub, null, 2) + "\n")
' "$root/edition.json"
npx evenhub pack dist-public/app.json dist-public -o "$out" >/dev/null
echo "$out"
