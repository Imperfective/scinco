#!/usr/bin/env bash
# Secret and private-data scan of a tree (default: this repository's working tree), before every push.
#   scripts/scan.sh [dir]
# 1. gitleaks on the files (no history: --no-git). GITLEAKS=/path/to/gitleaks, else gitleaks on PATH.
# 2. Generic token shapes (GitHub, Anthropic, Scinco device tokens, filled-in BRIDGE_TOKEN=...).
# 3. Your own private patterns, one extended regex per line, from a file OUTSIDE the repository:
#    $SCINCO_PRIVATE_PATTERNS (default ~/.config/scinco/private-patterns.txt): your domain, server IP,
#    home path, name, email... They are matched on the raw text and on the Unicode-normalized text
#    (NFC/NFKC), so decomposed Hangul is caught too. The file itself never goes into the repo.
# Exit 1 on any hit. Use it as a hook: git config core.hooksPath .githooks
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
dir="${1:-$root}"
gl="${GITLEAKS:-$(command -v gitleaks || true)}"
fail=0
if [ -n "$gl" ] && [ -x "$gl" ]; then
  rep=$(mktemp)
  if "$gl" dir "$dir" --no-banner --redact -v >"$rep" 2>&1; then echo "gitleaks: no leaks"
  else echo "gitleaks: FOUND"; cat "$rep"; fail=1; fi
  rm -f "$rep"
else
  echo "gitleaks: not installed (https://github.com/gitleaks/gitleaks, or GITLEAKS=...)"; fail=1
fi
generic='g2d_[A-Za-z0-9_-]{20,}|BRIDGE_TOKEN=[0-9a-f]{16,}|gh[opsu]_[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY'
pfile="${SCINCO_PRIVATE_PATTERNS:-$HOME/.config/scinco/private-patterns.txt}"
pat="$generic"
if [ -f "$pfile" ]; then
  own=$(grep -vE '^\s*(#|$)' "$pfile" | paste -sd'|')
  [ -n "$own" ] && pat="$pat|$own"
  echo "private patterns: $(grep -cvE '^\s*(#|$)' "$pfile") from $pfile"
else
  echo "private patterns: none ($pfile missing; only generic token shapes are checked)"
fi
if python3 - "$dir" "$pat" <<'PY'
import os, re, sys, unicodedata
root, pat = sys.argv[1], re.compile(sys.argv[2])
hit = False
for d, dirs, files in os.walk(root):
    dirs[:] = [x for x in dirs if x not in ('node_modules', '.git', 'dist', 'dist-public')]
    for f in files:
        if f == '.git':
            continue  # a git worktree's pointer file (its own path), never pushed
        p = os.path.join(d, f)
        try:
            t = open(p, encoding='utf-8').read()
        except Exception:
            continue
        for form in (None, 'NFC', 'NFKC'):
            m = pat.search(t if form is None else unicodedata.normalize(form, t))
            if m:
                # Print where, not the match itself (it may be the secret).
                line = (t if form is None else unicodedata.normalize(form, t))[:m.start()].count('\n') + 1
                print(f'{os.path.relpath(p, root)}:{line}: private pattern hit')
                hit = True
                break
sys.exit(1 if hit else 0)
PY
then echo "patterns: no hits"; else echo "patterns: FOUND (above)"; fail=1; fi
# Long hex blobs that look like keys.
if grep -rlIE '\b[0-9a-f]{40,}\b' "$dir" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=dist-public --exclude=package-lock.json; then
  echo "long hex strings in the files above: check them"; fail=1
fi
exit $fail
