#!/usr/bin/env bash
# Builds the public app (Scinco) .ehpk: GLASS_EDITION=public vite build into plugin/dist-public,
# an app.json made from edition.json (its own package id and name, network whitelist = the
# relay origin + the quick-tunnel origin), then `evenhub pack`.
# The Even app tells builds apart only by app.json `version` (x.y.z, compared as semver, same
# package_id; no build code, no signing of ours): every build must carry a new, higher version, and
# plugin/app.json, plugin/package.json and bridge/package.json must agree. The SDK floor
# (min_app_version) is pinned to the installed SDK, not npm `latest`.
# The store icon lives in the listing, not in the .ehpk. The package carries two 24x24 icons from
# scripts/evenhub-icon.mjs (in public/: the Widget's status icon widget/icon.png, and icon.png at the root);
# the pack stops if either is missing from the build.
#   scripts/pack.sh [out.ehpk]
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root/plugin"
out="${1:-$root/plugin/scinco.ehpk}"
ver=$(node -p 'require("./app.json").version')
for f in package.json ../bridge/package.json; do
  v=$(node -p "require('./$f').version")
  [ "$v" = "$ver" ] || { echo "pack: $f has version $v, app.json has $ver" >&2; exit 1; }
done
[[ "$ver" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "pack: version $ver is not x.y.z" >&2; exit 1; }
top=$(git -C "$root" tag -l 'v*.*.*' --sort=-v:refname | head -1)
if [ -n "$top" ] && [ "${PACK_ANY_VERSION:-}" != 1 ] && ! git -C "$root" merge-base --is-ancestor "v$ver" HEAD 2>/dev/null; then
  [ "$(printf '%s\n%s\n' "${top#v}" "$ver" | sort -V | tail -1)" = "$ver" ] && [ "v$ver" != "$top" ] \
    || { echo "pack: version $ver is not above the last release $top; bump it (or PACK_ANY_VERSION=1)" >&2; exit 1; }
fi
sdk=$(node -p 'require("./node_modules/@evenrealities/even_hub_sdk/package.json").version')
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
// The Widget and the notifications ask the relay of this edition (one fixed address for all users).
const wf = "dist-public/widget/manifest.json"
const w = JSON.parse(fs.readFileSync(wf, "utf8"))
w.data.endpoint = w.data.request.url = e.relayOrigin + "/even/widget"
w.notify.endpoint = e.relayOrigin + "/even/notify"
fs.writeFileSync(wf, JSON.stringify(w, null, 2) + "\n")
// The icons ride in the package as Vite copied them from public/.
for (const f of ["dist-public/widget/" + w.icon, "dist-public/icon.png"])
  if (!w.icon || !fs.existsSync(f)) { console.error("pack: " + f + " is missing (node ../scripts/evenhub-icon.mjs)"); process.exit(1) }
' "$root/edition.json"
npx evenhub pack dist-public/app.json dist-public -o "$out" --sdk-ver "$sdk" >/dev/null
echo "$out ($(node -p 'const a=require("./dist-public/app.json"); a.package_id+" "+a.version'), SDK $sdk)"
