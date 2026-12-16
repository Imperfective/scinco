#!/usr/bin/env bash
# Subsets the brand kit's fonts to the characters both sites use and writes site/public/fonts/*.woff2 (+ licenses).
# Full Pretendard is ~780 KB per weight; the subsets are a few tens of KB. Characters a subset lacks fall back to
# the system font. Re-run after changing the copy (site/content.mjs, store/*.md, docs/src/content) or the kit.
# Needs fonttools + brotli: python3 -m venv /tmp/ftv && /tmp/ftv/bin/pip install fonttools brotli
#   PYFTSUBSET=/tmp/ftv/bin/pyftsubset site/tools/subset-fonts.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"; root="$(cd "$here/.." && pwd)"
kit="$root/brand/fonts"
out="$here/public/fonts"
sub="${PYFTSUBSET:-pyftsubset}"
mkdir -p "$out"
text="$(mktemp)"; trap 'rm -f "$text"' EXIT
{
  cat "$here/content.mjs" "$here/build.mjs" "$root/brand/tokens.json"
  cat "$root"/store/{privacy,terms}.*.md
  find "$root/docs/src/content" -type f \( -name '*.md' -o -name '*.mdx' \) -exec cat {} +
  cat "$root/docs/node_modules/@astrojs/starlight/translations/ko.json" "$root/docs/node_modules/@astrojs/starlight/translations/en.json" 2>/dev/null || true
  printf '%s' '“”‘’·…–—→←✓●○■□▲▼◀▶⇄₩'
} > "$text"
ascii="U+0020-007E,U+00A0-00FF"
s() {
  "$sub" "$kit/$1" --output-file="$out/$2" --flavor=woff2 --layout-features='*' --text-file="$text" --unicodes="$ascii" --no-hinting
  echo "$2 $(wc -c < "$out/$2") bytes"
}
s pretendard/Pretendard-Regular.woff2 Pretendard-Regular.woff2
s pretendard/Pretendard-SemiBold.woff2 Pretendard-SemiBold.woff2
s pretendard/Pretendard-Bold.woff2 Pretendard-Bold.woff2
"$sub" "$kit/jetbrains-mono/JetBrainsMono-Regular.woff2" --output-file="$out/JetBrainsMono-Regular.woff2" --flavor=woff2 \
  --unicodes="U+0020-007E,U+2500-257F,U+2190-21FF,U+2713" --layout-features='*' --no-hinting
echo "JetBrainsMono-Regular.woff2 $(wc -c < "$out/JetBrainsMono-Regular.woff2") bytes"
cp "$kit/pretendard/LICENSE.txt" "$out/Pretendard-LICENSE.txt"
cp "$kit/jetbrains-mono/OFL.txt" "$out/JetBrainsMono-OFL.txt"
