#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 a.lechoev
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SRC="$ROOT/pulse@quicksettings"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/pulse@quicksettings"

glib-compile-schemas "$SRC/schemas"
mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"
mkdir -p "$DEST"
cp -a "$SRC"/. "$DEST"/
glib-compile-schemas "$DEST/schemas"

# Drop the old user-wide schema copy. GNOME Shell loads the schema from
# the extension's schemas/ directory via metadata.json settings-schema.
USER_SCHEMAS="${XDG_DATA_HOME:-$HOME/.local/share}/glib-2.0/schemas"
if [[ -f "$USER_SCHEMAS/org.gnome.shell.extensions.pulse.gschema.xml" ]]; then
  rm -f "$USER_SCHEMAS/org.gnome.shell.extensions.pulse.gschema.xml"
  if compgen -G "$USER_SCHEMAS/*.xml" > /dev/null; then
    glib-compile-schemas "$USER_SCHEMAS"
  else
    rm -f "$USER_SCHEMAS/gschemas.compiled"
  fi
fi

gnome-extensions enable pulse@quicksettings 2>/dev/null || true
echo "Installed to $DEST"
echo "On Wayland, log out and back in to load the extension."
