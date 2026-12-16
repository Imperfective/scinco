#!/usr/bin/env bash
# Downloads the free (SIL OFL 1.1) fonts the brand kit uses and the build tools (playwright + opentype.js)
# into ~/.cache/glassbot-tools. usage: brand/tools/fetch-fonts.sh
set -euo pipefail
T=${GLASSBOT_TOOLS:-$HOME/.cache/glassbot-tools}
mkdir -p "$T/fonts" && cd "$T"
[ -f package.json ] || npm init -y >/dev/null
npm i playwright opentype.js >/dev/null && npx playwright install chromium >/dev/null
cd fonts
get() { [ -d "$1" ] || { curl -sL -o "$1.zip" "$2" && python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$1.zip" "$1"; }; }
get pretendard https://github.com/orioncactus/pretendard/releases/download/v1.3.9/Pretendard-1.3.9.zip
get jbm https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip
get inter https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
get suit https://github.com/sun-typeface/SUIT/releases/download/v2.0.5/SUIT-ttf.zip
get galmuri https://github.com/quiple/galmuri/releases/download/v2.40.3/Galmuri-v2.40.3.zip
echo "fonts in $T/fonts"
[ -f jua/Jua-Regular.ttf ] || { mkdir -p jua && curl -sfL -o jua/Jua-Regular.ttf https://github.com/google/fonts/raw/main/ofl/jua/Jua-Regular.ttf && curl -sfL -o jua/OFL.txt https://github.com/google/fonts/raw/main/ofl/jua/OFL.txt; }
