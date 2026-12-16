#!/usr/bin/env bash
# Fetch the EvenHub simulator's runtime deps (WebKitGTK 4.1, libsoup3, Xvfb) WITHOUT sudo:
# apt-get download + dpkg-deb -x into $G2_SIM_DEPS, then patch two hardcoded paths.
# Ubuntu 24.04 (noble) only. Nothing is installed system-wide.
set -euo pipefail
G2_SIM_DEPS="${G2_SIM_DEPS:-$HOME/projects/g2-sim-deps}"
mkdir -p "$G2_SIM_DEPS/debs" "$G2_SIM_DEPS/root"
cd "$G2_SIM_DEPS/debs"
base="libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 libsoup-3.0-0 xvfb"
pkgs=$(apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts --no-breaks \
  --no-replaces --no-enhances $base 2>/dev/null | grep -v '^ ' | grep -v '<' | sort -u)
need=""
for p in $pkgs; do
  case $p in lib*|xserver-common|xkb-data|x11-xkb-utils|glib-networking*|gstreamer1.0-plugins-base|xauth)
    dpkg -s "$p" >/dev/null 2>&1 || need="$need $p";; esac
done
# Mesa userspace must match the libEGL_mesa we pull in, so take the whole set locally.
apt-get download $base $need libgl1-mesa-dri libgbm1 libglx-mesa0 mesa-libgallium xkb-data x11-xkb-utils
cd "$G2_SIM_DEPS"
for d in debs/*.deb; do dpkg-deb -x "$d" root; done
python3 - <<'PY'
import glob, os
# 1) Xvfb runs xkbcomp from a compiled-in /usr/bin; point it at /tmp/xkb (same length).
p = 'root/usr/bin/Xvfb'; b = open(p, 'rb').read()
open('root/usr/bin/Xvfb-g2', 'wb').write(b.replace(b'/usr/bin\x00', b'/tmp/xkb\x00'))
# 2) WebKit spawns its helper processes from a compiled-in libexec dir; same-length redirect.
old = b'/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1'
new = b'/tmp/g2wk/' + b'x' * (len(old) - 10)
for p in glob.glob('root/usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.*'):
    if not os.path.islink(p):
        b = open(p, 'rb').read(); open(p, 'wb').write(b.replace(old, new))
PY
chmod +x root/usr/bin/Xvfb-g2
echo "deps ready in $G2_SIM_DEPS; scripts/sim.sh creates the /tmp symlinks at start"
