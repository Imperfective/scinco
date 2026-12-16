#!/bin/sh
# Scinco installer (macOS, Linux; Windows: install.ps1):
#   curl -fsSL https://scinco.dev/install.sh | sh
#   (the same file: https://raw.githubusercontent.com/Imperfective/scinco/main/install.sh)
# Options are passed to `scinco setup`, e.g. `| sh -s -- --no-voice`.
# Installs into ~/.local/share/scinco (no sudo), puts `scinco` in ~/.local/bin, runs setup.
set -eu

REPO="${SCINCO_REPO:-Imperfective/scinco}"
REF="${SCINCO_REF:-main}"
DATA="${SCINCO_DATA:-$HOME/.local/share/scinco}"
BIN="$HOME/.local/bin"

say() { printf '%s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
  Linux|Darwin) ;;
  MINGW*|MSYS*|CYGWIN*) fail 'This is the installer for macOS and Linux. On Windows, paste this into PowerShell or the Command Prompt:
  powershell -ExecutionPolicy Bypass -Command "irm https://scinco.dev/install.ps1 | iex"' ;;
  *) fail "Scinco supports macOS, Linux and Windows." ;;
esac

# Node 22.18+ runs the bridge's TypeScript directly. Orca ships its own Node: use it if the system has none.
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?0:1)' 2>/dev/null; }
NODE=""
if command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then
  NODE="$(command -v node)"
else
  for shim in "$(command -v orca 2>/dev/null || true)" "$HOME/.orca/cli/bin/orca"; do
    [ -n "$shim" ] && [ -f "$shim" ] || continue
    cand=$(sed -n "s/^exec '\([^']*node\)'.*/\1/p" "$shim" | head -n1)
    if [ -n "$cand" ] && [ -x "$cand" ] && node_ok "$cand"; then NODE="$cand"; break; fi
  done
fi
[ -n "$NODE" ] || fail "Node.js 22.18 or newer is needed (https://nodejs.org). If Orca is not installed yet, install it from https://orca.dev (it brings its own Node), then run this again."
say "Node: $NODE"

command -v tar >/dev/null 2>&1 || fail "tar is needed"
command -v curl >/dev/null 2>&1 || fail "curl is needed"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [ -n "${SCINCO_TARBALL:-}" ]; then
  # A local copy (tests, offline installs): a .tar.gz of the repository.
  tar -xzf "$SCINCO_TARBALL" -C "$tmp"
else
  say "Downloading $REPO ($REF)…"
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$tmp"
fi
src=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n1)
[ -f "$src/cli/scinco.mjs" ] || fail "download looks wrong (no cli/scinco.mjs)"

mkdir -p "$DATA" "$BIN"
rm -rf "$DATA/app.new"
mv "$src" "$DATA/app.new"
rm -rf "$DATA/app"
mv "$DATA/app.new" "$DATA/app"

cat > "$BIN/scinco" <<EOF
#!/bin/sh
exec "$NODE" "$DATA/app/cli/scinco.mjs" "\$@"
EOF
chmod +x "$BIN/scinco"
say "Installed: $BIN/scinco"
case ":$PATH:" in *":$BIN:"*) ;; *) say "(add $BIN to your PATH to run scinco from anywhere)";; esac

exec "$BIN/scinco" setup "$@"
