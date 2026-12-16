#!/bin/sh
# Every start is a fresh demo: conversations and bots are dropped, the address and paired phones stay.
cd /state || exit 1
rm -rf turns*.json dismissed*.json bots.json session-* pcs*.json
export BRIDGE_TOKEN="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')"
exec node /app/src/main.ts
