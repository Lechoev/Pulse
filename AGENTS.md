# Pulse

GNOME Shell extension, uuid `pulse@quicksettings`. It replaces the stock Quick Settings menu with a floating panel: a 4-column grid, glass blur, editable tiles, volume and brightness sliders, and a media player with a wavy progress bar.

Target shell: **GNOME Shell 51** (`metadata.json`, `shell-version`). Code lives in `pulse@quicksettings/`. Install with `install.sh` (copies the extension to `~/.local/share/gnome-shell/extensions/` and compiles the schema in the extension `schemas/` directory). On Wayland, log out and back in.

## Where to go

Start with the live chain. Copies with other suffixes are not loaded until `extension.js` changes its import.

| Task | Files |
| --- | --- |
| Wave, knob, scrubbing, sine animation | `seekWaveSmooth.js`. The same contract lives in `seekWaveLive.js`, `seekWaveSeg.js`, and `seekTadpole.js` (byte-identical today). The wave is visible only in `wide` mode. |
| When the wave shows, player layout, play/prev/next | `mediaTileFill.js`: `_resolveMode`, `_layoutChrome`, the `seek-changed` handler. Styles: `stylesheet.css`, classes `.pulse-media-*` and `.pulse-media-tadpole-*`. |
| Track, position, MPRIS, play/pause, bus seek | `tiles/mediaLive.js` (`MediaAdapter`, class `MprisPlayer`). The registry loads it from `registryLive.js`. `tiles/media.js` is a copy and is not imported. |
| Tile color from album art | `mediaColor.js` (`extractDominantColor`, `contrastForeground`) and `_applyTheme` in `mediaTileFill.js`. |
| Drag, merge into a group, resize | Gestures on the tile: `tile.js`, `mediaTileFill.js`, `sliderTile.js`, `groupTile.js`. Shared hold, grab, and threshold: `tileGesture.js`. Placement: `panelSmooth.js` (`_beginDrag`, `_onDragUpdate`, `_onDragEnd`, `_findMergeTarget`, `_onResizeUpdate`). Span limits: `resizeLimits.js`. Geometry: `grid.js`. Persist the layout: `layoutStore.js`. |
| New tile | Adapter in `tiles/`, a `DEFINITIONS` entry in `registryLive.js`, and a row in `DEFAULT_LAYOUT` (`layoutStore.js`). `panelSmooth.js` → `_createTile` picks the widget from `kind`. |
| Active tile colors | `tileColors.js` (`tile-colors` JSON, including `sharedOff` and `tilesOff`). Colors page widgets: `panelColors.js`. Edit tab Colors in `panelSmooth.js` has On and Off modes. In Colors the board hides remove, resize, and drag. On shows toggle tiles on; Off shows them off. Off color can be set on every tile, including tiles with no On state. Without a stored Off color they keep the current glass fill. Small Default and One color for all buttons sit on the right of the color wheel. Default on the Off tab clears the stored Off color and restores that glass. A click selects the tile for the picker. A group keeps the Off color of the merge-target tile as its background. An on member paints its own circle with the On color. If that On color is too close to the group Off background, the circle uses white or dark ink so the active button stays visible. Header Edit, Cancel, and Power use Off colors under ids `header-edit`, `header-cancel`, and `header-power`. In Colors those buttons stop their normal action: a click on the Off tab selects the button for the picker, and Power does not open its menu. Picker: `colorWheel.js`. Applied on `tile.js`, `sliderTile.js`, `groupTile.js`, `mediaTileFill.js`, and the header buttons in `panelSmooth.js`. |
| Tile menu (Wi-Fi and other hybrid tiles) | `tileMenu.js` opens the same floating `PopupMenu` as the header Power button, with the same dark fill. The popup is as wide as the Control Center, from its left edge to its right edge. Its top sits about 18% below the Control Center top, as a fraction of the painted card height, for every tile menu. The popup stays hidden until that placement is ready. Height follows the content, with extra padding at the top and bottom. Stock `QuickToggleMenu` stays the data source: its box is hosted in that popup, and the stock header stays hidden. `restoreStockMenu()` undoes the old card restyle so Wi-Fi, Bluetooth, and Power rows share one native list layout. System empty-state hints such as Bluetooth “No available or connected devices” stay hidden. Keyboard layout rows use `PopupImageMenuItem`. |
| Blur, menu width, max size, show and hide the panel | `hostGlass.js`. Stock Quick Settings: `utils.js` → `getQuickSettings()`. Rounded clip: `roundedClip.js` (`Clutter.ShaderEffect`). Settings stores `panel-radius`: 0 is square, 1 is a 60px corner that still leaves both glass cards rectangular. The radius follows the display scale and the board scale. Both cards use the same radius. Edit window alignment uses the painted Control Center card, not the uncapped preferred height. Opacity and blur apply to the Control Center. The edit card is solid while `SETTINGS_USE_GLASS` is false. |
| Animations (press, airplane, sheet) | `animation.js`. Called from `tile.js` and `detailOverlay.js`. |

"Fix the wave in the media player" means this order:

1. `seekWaveSmooth.js`: constants `WAVE_AMP`, `WAVE_LEN`, `STROKE`, `JOIN_FADE`, `KNOB`, drawing in `_onRepaint` and `_yAt`, layout in `_layoutWave`, phase tick in `_ensureTick`.
2. `mediaTileFill.js`: the wave is `new WavySeekBar()`, height `WAVY_SEEK_HEIGHT` (40). The `seek-changed` signal calls `adapter.setPosition(value * length)`. The tile writes progress back through `seek.value` and `seek.playing`.
3. The wave is drawn only in `wide` mode: `rowSpan >= 2` and `colSpan >= 4`. The default tile is 2×2, which is `card`, so it has no wave. If the wave is missing, check `_resolveMode` and `showSeek` before the seek bar itself.
4. If position jumps or seek never reaches the player, that is `tiles/mediaLive.js`: `estimatedPosition`, `setPosition`, and the MPRIS `Seeked` signal.
5. After changing the tile or the `WavySeekBar` contract (`value`, `playing`, `setColors`, the `seek-changed` signal, `WAVY_SEEK_HEIGHT`), compare every `seekWave*.js` and `seekTadpole.js`. They must stay the same widget. Editing only `seekTadpole.js` or `seekWaveSeg.js` will not show up on screen.

## Architecture

```
extension.js
  └── hostGlass.js                  Quick Settings menu, blur, width 460
        ├── layoutStore.js          layout JSON in GSettings
        ├── registryLive.js         tile id → adapter
        └── panelSmooth.js          header, grid, Edit mode, drag
              ├── grid.js           4×N, snap, preview
              ├── tile.js           ordinary tiles
              ├── sliderTile.js     volume, brightness
              ├── groupTile.js      groups, 2×1 and 2×2
              ├── panelEditor.js    Edit window chrome
              ├── panelColors.js    Colors page widgets
              ├── resizeLimits.js   Edit resize spans
              ├── tileGesture.js    shared tile hold and grab
              ├── mediaTileFill.js
              │     ├── seekWaveSmooth.js
              │     └── mediaColor.js
              ├── tileMenu.js
              ├── battery.js
              ├── powerMenu.js
              └── animation.js
stylesheet.css                      pulse-* classes
```

`PulseHost.enable()` hides the stock grid `menu._grid`, adds `PulsePanel` to `menu.box`, and attaches `Shell.BlurEffect` to the menu pointer bin. `disable()` puts the stock grid back. For the first seconds after login the panel calls `reload()` several times, because stock indicators appear asynchronously.

The panel width is capped at 90% of `Main.layoutManager.primaryMonitor`. Its height is a hard cap at 78% of the monitor, and never past the space below the top bar. Adding or resizing a tile cannot grow the Control Center past that cap, and tiles plus edit-mode slot hints stay fully inside the board. When a page is full, later tiles go onto the next page. A horizontal swipe slides between pages, like a phone home screen. The tile grid stays 4 columns wide, stays top-aligned under the header, and has no scrollbar. Edit mode calls `toggleEditMode()`: the Control Center stays in place, and a split-pane editor opens beside it, with the same height, the same top edge, and the same bottom edge as the Control Center, and a small gap between the two. The left column holds Search and the sections Settings and Buttons. The right pane shows the selected section. After a change, small Cancel and Done buttons fade in at the top-right of that pane, on the same row as the section title: Cancel restores the snapshot taken when Edit opened, and Done keeps the changes and leaves Edit. Changes write through to the Control Center and GSettings immediately. If a tile is taller than one page, the catalog leaves that tile hidden. Otherwise a full page sends the new tile to the next page. In Edit, empty 1×1 cells are drawn as `pulse-slot-hint` shapes that follow the current tile radius, including extra rows that still fit under the height cap. During a drag those hints fade and scale instead of disappearing at once.

Data and widgets are split. An adapter in `tiles/` returns `getState()` and accepts actions (`activate`, `playPause`, `setPosition`). The widget only draws state and emits signals. The panel creates an adapter lazily in `_ensureAdapter` and subscribes to it.

The layout is stored in the GSettings key `org.gnome.shell.extensions.pulse layout` (schema `schemas/org.gnome.shell.extensions.pulse.gschema.xml`). An empty string means `DEFAULT_LAYOUT`. An entry is `{id, colSpan, rowSpan, hidden}` or a group `{type:'group', id:'group:…', members:[…], colSpan, rowSpan, hidden}`. A slider entry also stores `orientation`: `horizontal` or `vertical`. A group is only 2×1 (up to two members) or 2×2 (up to four). Sliders and media cannot join a group (`layoutStore._canGroupId`).

Grid: `COLUMNS = 4`. `CELL` starts at 96 and is the maximum. The live cell shrinks to fit the monitor, and the edit sidebar size slider can shrink it further. `GAP` follows the cell. Pixel positions are computed in `grid.js`. During a drag the panel does not write GSettings every frame: it moves actors through `applyPreviewLayout`, then calls `layoutStore.mergeEntries` or a reorder at the end. Horizontal sliders stay one row tall and can be 2, 3, or 4 columns wide. Vertical sliders stay one column wide and can be 2, 3, or 4 rows tall. Each slider keeps its own orientation. The chosen scale is stored in GSettings key `tile-scale`.

Media tile modes (`mediaTileFill.js`, `_resolveMode`):

- `compact`: one row and 1–2 columns. Art and play.
- `row`: one row and 3–4 columns. Art and prev/play/next.
- `card`: two rows and fewer than 4 columns. Text and buttons, no wave. This is the default tile (2×2).
- `wide`: two rows and 4 columns. Shuffle, loop, and `WavySeekBar`.

Tile kinds in the registry (`kind`): `toggle`, `hybrid` (button plus menu), `navigate`, `slider`, `media`. `_createTile` uses that field to pick `PulseTile`, `PulseSliderTile`, or `PulseMediaTile`.

### Live chain and copies

Only the Glass stack is wired. `extension.js` imports `PulseHost` from `hostGlass.js`. Imports from there:

- `hostGlass.js` → `panelSmooth.js` + `registryLive.js` + `roundedClip.js`
- `panelSmooth.js` → `mediaTileFill.js` + `panelEditor.js` + `panelColors.js` + `resizeLimits.js`
- `mediaTileFill.js` → `seekWaveSmooth.js`
- `registryLive.js` → `tiles/mediaLive.js`

Spare stacks sit beside it. They are older hosts, panels, and media tiles. They are not byte copies of Glass. The 187-line spare hosts differ only by which panel they import. All of them import `registryLive.js`. `hostRound.js` and `hostMask.js` are the same 249-line host with a rounded clip. `hostSmooth.js` and `hostClip.js` are the same 187-line host as `host.js`, pointed at `panelSmooth.js`.

| Host | Panel | Media tile | Wave | Registry |
| --- | --- | --- | --- | --- |
| `hostGlass.js` (live) | `panelSmooth.js` | `mediaTileFill.js` | `seekWaveSmooth.js` | `registryLive.js` |
| `hostSeg.js` | `panelSeg.js` | `mediaTileSeg.js` | `seekWaveSeg.js` | `registryLive.js` |
| `hostLive.js` | `panelLive.js` | `mediaTileSeg.js` | `seekWaveSeg.js` | `registryLive.js` |
| `host.js` | `panel.js` | `mediaTile.js` | `seekTadpole.js` | `registryLive.js` |

`panelLive.js` and `panelSeg.js` are the same file. `mediaTileLive.js` and `mediaTileSeg.js` are the same file. `mediaTileSmooth.js`, `mediaTileCairo.js`, `mediaTileMask.js`, and `mediaTileRound.js` are the same file. Nothing imports `seekWaveLive.js`. `registry.js` is an unused catalog copy: it still imports `tiles/mediaLive.js`, and it has no Timer tile. `tiles/media.js` matches `mediaLive.js` and is not imported. Spare media tiles keep their own Edit gesture path. They do not import `tileGesture.js`, and they do not share the live media color-pick, hide-hit, `sync_pointer`, or `resize-toggle` contract.

Edit the live files. If a behavior must survive a host switch, apply the same change to the copies at that level. Do not fix only `mediaTile.js` or `seekTadpole.js` and treat the task as done. Do not rewrite a spare stack into Glass as a quality pass.

## File roles

Repository root:

- `README.md`: what this is and how to enable the extension by hand.
- `LICENSE`: GNU General Public License, version 2. Pulse is `GPL-2.0-or-later`.
- `install.sh`: compile the schema and copy `pulse@quicksettings` into the extensions directory.
- `AGENTS.md`: this map.

`pulse@quicksettings/`:

- `LICENSE`: the same GPL text, copied with the extension.
- `metadata.json`: uuid, name, version, `shell-version: ["51"]`, settings schema.
- `extension.js`: `enable` / `disable`. The only place that chooses the host.
- `hostGlass.js`: live host. Removes the stock grid, inserts the panel, sets menu width and the 90% max size, `Shell.BlurEffect` (`radius`, `brightness`), and `RoundedClipEffect`. The panel chrome is dark only. In edit mode it places a larger window beside the Control Center, with the same top edge, the same bottom edge, and the same painted height as the Control Center card. `SETTINGS_USE_GLASS` is off: the edit card stays opaque and unblurred. The settings blur plate and fill path stay in the file.
- `host.js`, `hostLive.js`, `hostSeg.js`, `hostSmooth.js`, `hostClip.js`: older 187-line hosts. They differ only by the panel import. Blur is `Shell.BlurMode.BACKGROUND` on `menu.box`.
- `hostRound.js`, `hostMask.js`: the same older 249-line host. They add a rounded clip on top of the 187-line host.
- `panelSmooth.js`: live panel. Header (Edit, battery, power), 4-column grid, `toggleEditMode()`, drag, resize, merge, opening `PulseDetailOverlay`. Edit sections: Settings, Buttons, Colors. In Colors, hovering an eligible tile only enlarges it. A click selects it for the picker, and the selected tile keeps a white outline. One color for all sits at the bottom of the Colors page and outlines every eligible tile. A second press turns that mode off. On/off tiles are shown on as a preview, and tile edit chrome is hidden. On the Off tab the header Edit, Cancel, and Power buttons are selectable the same way.
- `panelEditor.js`: Edit window chrome. Search, section nav, Settings sliders and presets, Buttons catalog, Cancel and Done.
- `panelColors.js`: Colors page widgets, swatches, and On/Off/Control Center mode buttons. Pick logic stays in `panelSmooth.js`.
- `resizeLimits.js`: span bounds for Edit resize of groups, media, sliders, and ordinary tiles.
- `tileGesture.js`: shared Edit hold, stage grab, drag threshold, and hide-button press. Slider keeps threshold 8 px and its own slide path. Group extract and media handle-click stay on those tiles.
- `panel.js`, `panelLive.js`, `panelSeg.js`: panel copies.
- `grid.js`: packing (`packLayout`), neighbor displacement (`placeWithDisplacement`), snap with hysteresis (`snapToCellHysteresis`), hit testing, `PulseGrid`, slot animation, and edit-mode empty-cell hints (`emptyCells`, `setSlotHints`). The board stays 4 columns wide. In Edit the pager does not clip, so the hanging minus badge stays visible and the tiles keep their place. Page swipes clip again while the board slides.
- `layoutStore.js`: read and write JSON, normalization, `mergeEntries`, `extractMember`, `groupSizeForMembers`.
- `tileColors.js`: default active colors, parse and write the `tile-colors` GSettings JSON, shared and per-tile colors for On and Off, and up to 15 saved palette colors. Off colors cover every tile id and the header buttons `header-edit`, `header-cancel`, and `header-power`. An unset Off color stays null so the tile or header button keeps its glass fill. Colors tab selection is a click on the live tiles.
- `colorWheel.js`: Colors tab picker. Hue and saturation sit on a wheel, brightness on a bar, then R, G, and B sliders. GTK ColorChooser stays out of the shell.
- `registryLive.js`: live catalog of 20 tiles. `Registry.createAdapter(id)`.
- `registry.js`: unused catalog copy. It has no Timer tile.
- `tile.js`: `PulseTile` for toggle, hybrid, and navigate. Icon, title, subtitle, menu chevron, resize handles, drag signals. Pointer capture via `global.stage.grab`. Shared gesture helpers live in `tileGesture.js`.
- `sliderTile.js`: `PulseSliderTile` on the stock `Slider` from `resource:///org/gnome/shell/ui/slider.js`. Volume and brightness. Its own drag threshold is 8 px. On color paints the fill. Off color paints the tile background; without a stored Off color the background stays the current glass.
- `groupTile.js`: `PulseGroupTile`. Icon grid, 2×1 or 2×2, member activation, extract on a strong pull (`EXTRACT_THRESHOLD`).
- `mediaTileFill.js`: live player. Art, title, buttons, `WavySeekBar`, color from art, compact/row/card/wide modes, drag and resize in Edit. A stored Off color paints the tile background; without it the album tint and glass stay as they are.
- `mediaTile.js`, `mediaTileLive.js`, `mediaTileSeg.js`, `mediaTileSmooth.js`: player copies with a different wave import.
- `seekWaveSmooth.js`: live wave. `WavySeekBar` on `St.Widget`: Cairo sine of the played part (`St.DrawingArea`), flat future, round knob. Signal `seek-changed` (0…1). Its `_dragging` flag is scrubbing, not tile reordering.
- `seekWaveLive.js`, `seekWaveSeg.js`, `seekTadpole.js`: the same widget. A contract change belongs in all four. On screen, only `seekWaveSmooth.js` runs.
- `mediaColor.js`: decode art bytes (`GdkPixbuf`) and pick a dominant color.
- `tiles/mediaLive.js`: live MPRIS. Watches names `org.mpris.MediaPlayer2.*`, picks the active player, interpolates position, calls PlayPause, Next, Previous, SetPosition, Shuffle, LoopStatus.
- `tiles/media.js`: unused copy of the MPRIS adapter.
- `tiles/base.js`: `BaseAdapter`. `connect` / `disconnect`, lazy `_attach`, `getState`, `activate`, optional menu. Shared toggle state, slider bind, and `_isBound` live here.
- `tiles/wifi.js`, `bluetooth.js`, `vpn.js`, `power.js`, `keyboard.js`: hybrid, stock Quick Settings items plus a menu. Keyboard uses the stock backlight toggle while GNOME shows it. When that toggle is hidden, the tile switches input layouts and opens a layout menu.
- `tiles/airplane.js`, `nightLight.js`, `darkMode.js`, `doNotDisturb.js`, `screenRecord.js`: toggle.
- `tiles/settings.js`, `screenshot.js`, `calculator.js`, `clocks.js`, `timer.js`, `stopwatch.js`, `lock.js`: navigate, launch an app or a system action.
- `tiles/volume.js`, `brightness.js`: slider, value 0…1 for `PulseSliderTile`.
- `tileMenu.js`: floating tile menu. Same `PopupMenu` as the Power button, with the same dark `#36363a` fill. The popup matches the Control Center width. Its top sits about 18% below the Control Center top, measured from the painted card. The popup stays hidden until that placement is ready. Height follows the rows, with extra padding above and below. Hosts the stock `QuickToggleMenu` box, or a custom `PopupImageMenuItem` list. Before opening, `restoreStockMenu()` in `detailStock.js` puts stock rows back to their native layout and hides system empty-state hints.
- `detailOverlay.js`, `detailChrome.js`, `detailRows.js`, `detailStock.js`: earlier sheet host and card restyle. Live menus use `restoreStockMenu()` and do not open the sheet.
- `battery.js`: battery indicator in the header, read from stock Quick Settings.
- `powerMenu.js`: power button and `SystemActions` items.
- `animation.js`: `actor.ease`, durations `FADE_MS` 220, `SLIDE_MS` 260, `POP_MS` 280, airplane-mode icon flight.
- `utils.js`: `getQuickSettings`, opening Settings, finding stock toggles, `bindToggleSignals`, `disconnectSignal`, `setStyleClass`.
- `stylesheet.css`: every `pulse-*` class. Wave: `.pulse-media-wavy-seek`, `.pulse-media-tadpole-seek`, `.pulse-media-tadpole-future`, `.pulse-media-tadpole-knob`.
- `icons/`: `check-symbolic.svg`, `edit-symbolic.svg`.
- `schemas/org.gnome.shell.extensions.pulse.gschema.xml`: `layout`, `tile-scale`, `tile-radius`, `panel-radius`, `panel-opacity`, `panel-blur`, `panel-auto-scrim`, and `tile-colors`.

## Rules for edits

### GNOME Shell 51

Write against the Shell 51 API. Do not bring back the pre-45 importer.

Keep the patterns already used in this project:

- ESM modules: `import Foo from 'gi://Foo'` and `import * as Main from 'resource:///org/gnome/shell/ui/main.js'`.
- Extension class: `import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js'`, default export. Settings through `this.getSettings()`. The schema is compiled in the extension `schemas/` directory. Do not copy it into `~/.local/share/glib-2.0/schemas`. Extension path through `this.path` on the `Extension` instance.
- Shell widgets: `St` and `Clutter`, registered with `GObject.registerClass`. Layout is `Clutter.FixedLayout` or `St.BoxLayout`. `St.BoxLayout` uses `orientation: Clutter.Orientation.VERTICAL` or `HORIZONTAL`. Children go through `add_child` and `remove_child`.
- Animation: `actor.ease({...})` and `Clutter.AnimationMode`.
- Pointer during drag: `global.stage.grab(actor)` and `grab.dismiss()`.
- Events: `button-press-event`, `button-release-event`, `motion-event`, `touch-event`, `leave-event`. Return `Clutter.EVENT_STOP` or `Clutter.EVENT_PROPAGATE`.
- Blur: `Shell.BlurEffect`, mode `Shell.BlurMode.BACKGROUND`, properties `radius` and `brightness`.
- Rounded clip: `Clutter.ShaderEffect` in `roundedClip.js`, snippet via `vfunc_get_static_snippet()`, uniforms via `set_uniform_float(name, nComponents, values)`. The snippet is a fragment **post** hook (`Cogl.Snippet.new(..., CODE)`), so Cogl still samples the painted panel. A replace snippet skips that sample and the menu paints as a solid white card. Fragment texcoord is `cogl_tex_coord0_in`.
- Quick Settings: `Main.panel.statusArea.quickSettings`. Menu: `qs.menu`. On this version the stock grid is the private `menu._grid`.

Do not use retired APIs:

- `imports.gi`, `imports.ui`, `imports.misc`, `imports.lang`.
- `ExtensionUtils.getCurrentExtension()`, `Me`, `Lang.bind`, `Lang.Class`.
- `Tweener`.
- `actor.add()` and `actor.remove()` for children.
- `global.screen` (the display is `global.display`).
- `St.BoxLayout` property `vertical` (removed; use `orientation`).
- `Shell.GLSLEffect` (removed; use `Clutter.ShaderEffect`).
- `Shell.BlurEffect` property `sigma` (use `radius`).
- GTK and libadwaita inside the shell UI. `GdkPixbuf` in `mediaColor.js` is fine: it only decodes an image and does not build widgets.
- Touch the existing `St.DrawingArea` only if the Cairo path in `seekWaveSmooth.js` is already failing: that file has a fallback.

Code style in the tree: ESM, single quotes, semicolons, 4-space indent, private methods prefixed with `_`, widgets as `GObject.registerClass` on `St.Widget` or `St.BoxLayout`. Signals are declared in `Signals` with `param_types`.

### Drag and drop

Tiles move only in Edit mode. Keep the chain intact.

1. The tile (`tile.js`, `mediaTileFill.js`, `sliderTile.js`, `groupTile.js`) decides when a gesture starts. Threshold is 4 px (`DRAG_THRESHOLD`), 8 px on the slider. Below the threshold it is a click, not a drag.
2. Past the threshold the tile adds the class `pulse-tile-dragging` and emits `drag-begin`, `drag-update` (stage coordinates), and `drag-end`.
3. The panel's `_beginDrag` stores the original geometry, the pointer offset, and a snapshot of `grid.getPlaced()`. `_onDragUpdate` moves the actor and builds a preview with `placeWithDisplacement` and `snapToCellHysteresis`. `_onDragEnd` either merges tiles (`mergeEntries`) or writes the new layout.
4. Merge: the center of the dragged tile must land inside the target, inset by 8 px. The target is not a slider and not media. Combined member count stays within `GROUP_MAX_MEMBERS` (4). Target highlight: class `pulse-tile-merge-target`.
5. Stage grabs come in pairs: `_grabStage` at the start of the gesture, `_ungrabStage` at the end, on cancel, and in `destroy`. A second `grab` without `dismiss` leaves the panel unable to receive clicks.
6. On the media tile, the Edit gesture and wave scrubbing are different. Outside Edit, buttons and `WavySeekBar` are reactive, and a tile drag does not start from them. In Edit, buttons and the wave have `reactive = false`. Edge handles and dragging the whole tile take over. Do not start a tile drag from `seek-changed`, and do not swallow the wave's `button-press-event` outside Edit.
7. `WavySeekBar._dragging` means the user is pulling the progress knob. That is not the panel's `_dragId`. Do not fold them into one flag.
8. Sliders (`volume`, `brightness`) default to horizontal. Horizontal size is `colSpan` 2, 3, or 4 and `rowSpan` 1. Vertical size is `colSpan` 1 and `rowSpan` 2, 3, or 4. Edit mode shows a per-slider orientation button. Their drag in Edit belongs to the tile.
9. The same drag methods exist in the copies `panel.js`, `panelLive.js`, `panelSeg.js` and in the tile copies. Change the live `panelSmooth.js` and the live widgets. If you change the gesture algorithm in `tile.js` (it is shared), check that `mediaTileFill.js`, `sliderTile.js`, and `groupTile.js` still emit the same three signals with the same argument types. The panel depends on them. Spare media tiles keep a separate gesture path and do not import `tileGesture.js`.

### Media tile and wave

Any edit to `mediaTileFill.js` that touches progress, the bottom-band height, colors, or `wide` mode is checked against the wave files:

- `seekWaveSmooth.js` (live)
- `seekWaveSeg.js`
- `seekWaveLive.js`
- `seekTadpole.js`

What to check:

- Import. The live tile takes `WAVY_SEEK_HEIGHT` and `WavySeekBar` from `seekWaveSmooth.js`. Tile copies import `seekTadpole.js` or `seekWaveSeg.js`.
- Height. `WAVY_SEEK_HEIGHT` is 40. The tile reserves that space in the wide layout. If you change the height, change the constant and the space the tile gives the bar.
- Signal. The bar emits `seek-changed` with `GObject.TYPE_DOUBLE` in the range 0…1. The tile multiplies by `state.length` and calls `setPosition`. The other way, the tile writes the fraction into `seek.value`.
- Colors. The tile calls `seek.setColors({fg, accent, dim})` after reading the art. The bar paints the sine, the knob, and the future line from those values.
- Playback. `seek.playing` starts the phase tick. While `playing === false`, the sine stays still.
- The bar's own drag. `_onPress`, `_onMotion`, `_onRelease`, `_onTouch`, and the reset on `leave-event` must still call `_emitSeek` once at the end of the gesture.
- Fallback. If `St.DrawingArea` is unavailable, the bar sets `_useCairo = false` and draws dots. Leave that path in place while the Cairo branch stays inside `try/catch`.
- Styles in `stylesheet.css` (the `.pulse-media-tadpole-*` block) are shared by every copy of the widget.

While the four wave files match, copy formula edits (`_yAt`, `_onRepaint`, constants) into all four. Otherwise a later import switch will split the wave. On the user's screen, judge the result from `seekWaveSmooth.js`.
