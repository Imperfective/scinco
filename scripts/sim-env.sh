# Source me: puts locally extracted (no-sudo) webkit/Xvfb libs on the path for the EvenHub simulator.
# Deps live outside the repo in $G2_SIM_DEPS (default ~/projects/g2-sim-deps), built by scripts/fetch-sim-deps.sh.
G2_SIM_DEPS="${G2_SIM_DEPS:-$HOME/projects/g2-sim-deps}"
_L="$G2_SIM_DEPS/root/usr/lib/x86_64-linux-gnu"
export LD_LIBRARY_PATH="$_L:$_L/libproxy${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PATH="$G2_SIM_DEPS/root/usr/bin:$PATH"
export LIBGL_DRIVERS_PATH="$_L/dri"
export GALLIUM_DRIVER=llvmpipe LIBGL_ALWAYS_SOFTWARE=1
export WEBKIT_DISABLE_COMPOSITING_MODE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
export WEBKIT_EXEC_PATH="$_L/webkit2gtk-4.1"
export GIO_MODULE_DIR="$_L/gio/modules"
export XKB_CONFIG_ROOT="$G2_SIM_DEPS/root/usr/share/X11/xkb"
export __EGL_VENDOR_LIBRARY_FILENAMES="$G2_SIM_DEPS/root/usr/share/glvnd/egl_vendor.d/50_mesa.json"
