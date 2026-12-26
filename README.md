# Pulse

Version 0.1.0

Pulse replaces the stock GNOME Quick Settings menu with a floating Control Center: a 4-column tile grid, glass blur, editable layout, volume and brightness sliders, and a media player with a wavy progress bar.

<p align="center">
  <img src="screenshots/panel-media.png" alt="Pulse Control Center with vertical sliders, grouped tiles, and a playing media card" width="360">
</p>

## What you get

- A glass panel that sits in place of Quick Settings, with battery, Edit, and Power in the header.
- Tiles you can drag, resize, hide, group, and restore from the catalog.
- Volume and brightness as horizontal bars or tall vertical sliders.
- A media tile that tints itself from album art and, when stretched full width, shows a wavy seek bar.
- An Edit window beside the panel: size, radius, opacity, blur, tile catalog, and colors.

<p align="center">
  <img src="screenshots/panel-default.png" alt="Default Pulse layout with glass tiles and a 2×2 media card" width="280">
  &nbsp;&nbsp;
  <img src="screenshots/panel-media-card.png" alt="Custom Pulse layout with a compact 2×2 media tile and a 2×2 group" width="280">
</p>

<p align="center">
  <em>Default board on the left. A rearranged board with a compact media card and a tile group on the right.</em>
</p>

## Screenshots

### Control Center

The default board is a 4-column grid. Hybrid tiles such as Wi-Fi and Bluetooth open a floating menu. Volume and brightness sit as sliders. The media tile shows art, title, and playback controls.

When a track is playing and the media tile is four columns wide, progress is a sine wave with a round knob. You can drag the knob to seek.

<p align="center">
  <img src="screenshots/panel-media-wave.png" alt="Pulse media player with a wavy seek bar mid-track" width="360">
</p>

### Edit

Press **Edit**. The Control Center stays put, and a second window opens beside it with the same height. **Settings** covers size, tile radius, panel radius, opacity, blur, and presets such as Compact, Default, Clear, Frosted, and Solid.

<p align="center">
  <img src="screenshots/edit-settings.png" alt="Pulse Edit window on the Settings page, next to the Control Center" width="820">
</p>

On the board itself you can drag tiles, resize from the corner, merge tiles into a group, and switch a slider between horizontal and vertical. Empty cells show as slot hints. When a page is full, later tiles go to the next page.

<p align="center">
  <img src="screenshots/edit-layout.png" alt="Pulse Edit mode with vertical sliders, a group, and empty slot hints" width="820">
</p>

**Buttons** is the catalog of hidden tiles. **Colors** paints On and Off fills, header buttons, and the Control Center scrim. Pick a hue on the wheel, then brightness and RGB.

<p align="center">
  <img src="screenshots/edit-colors.png" alt="Pulse Colors page with a color wheel and On, Off, and Control Center modes" width="820">
</p>

## Requirements

- GNOME Shell 51
- Wayland session with extensions enabled

## Install

From the repository root:

```bash
./install.sh
```

The script compiles the schema in `pulse@quicksettings/schemas/` and copies the extension to `~/.local/share/gnome-shell/extensions/pulse@quicksettings`. GNOME Shell loads that schema from the extension directory. Leave `~/.local/share/glib-2.0/schemas` alone.

On Wayland the running session loads a newly installed extension after you log out and back in.

## Test without logging out

On Wayland, `Alt+F2` then `r` cannot restart GNOME Shell. Use a nested shell instead. It opens a separate desktop in a window and leaves the current session alone.

```bash
dbus-run-session -- bash
```

Inside that shell:

```bash
gnome-shell --devkit --wayland
```

From another terminal attached to the same `dbus-run-session`:

```bash
gnome-extensions enable pulse@quicksettings
```

The nested shell reads extensions from `~/.local/share/gnome-shell/extensions/`. After a code change, disable and enable Pulse, or close the nested window and start it again. When the nested session looks right, log out and back in once so the real desktop loads the same build.

`disable` / `enable` often reloads JavaScript. The first install, a `metadata.json` change, and some stylesheet updates still need a fresh shell.

## Uninstall

```bash
gnome-extensions disable pulse@quicksettings
rm -rf ~/.local/share/gnome-shell/extensions/pulse@quicksettings
```

## Layout

The tile layout is stored in GSettings key `org.gnome.shell.extensions.pulse layout` as JSON. Open the panel, press **Edit**, then drag tiles, resize from the corner handle, hide, or restore from **Buttons**.

## License

Pulse is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 2 of the License, or (at your option) any later version. The full text is in [`LICENSE`](LICENSE).

SPDX-License-Identifier: `GPL-2.0-or-later`

Pulse runs inside GNOME Shell and uses platform libraries through GObject Introspection. Those components keep their own licenses. GNOME Shell is `GPL-2.0-or-later`.
