// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    ART_CACHE_MAX_SIDE,
    ART_RADIUS,
    contrastForeground,
    extractDominantColor,
    paintCoverRounded,
    pixbufFromBytes,
    pruneArtCache,
    scalePixbufToMax,
} from './mediaColor.js';
import {
    attachResizeHandles,
    placeHideButton,
    placeResizeHandles,
    raiseResizeHandles,
    syncEditChrome,
} from './editChrome.js';
import {gridSize, tileRadius} from './grid.js';
import {
    TILE_DRAG_THRESHOLD,
    armTileDrag,
    armTileResize,
    eventHitsActor,
    eventHitsResize,
    finishHoldGesture,
    gestureActive,
    grabStage,
    handleHidePress,
    handleHoldMotion,
    handleTouchHold,
    handleTouchResize,
    isPrimaryPress,
    isReleaseEvent,
    isStillHolding,
    stageCapturedHold,
    ungrabStage,
} from './tileGesture.js';
import {contrastInk, hexToRgb, hexToRgba} from './tileColors.js';
import {WAVY_SEEK_HEIGHT, WavySeekBar} from './seekWaveSmooth.js';

const DRAG_THRESHOLD = TILE_DRAG_THRESHOLD;
const FALLBACK_ICON = 'audio-x-generic-symbolic';
const THEME_ALPHA = 0.34;

function extensionDir() {
    return Gio.File.new_for_uri(import.meta.url).get_parent();
}

function airplayGicon() {
    const file = extensionDir().get_child('icons').get_child('airplay-symbolic.svg');
    return Gio.FileIcon.new(file);
}

function formatClock(microseconds, lengthMicroseconds = microseconds) {
    const total = Math.max(0, Math.floor((Number(microseconds) || 0) / 1e6));
    const lengthSec = Math.max(0, Math.floor((Number(lengthMicroseconds) || 0) / 1e6));
    const hours = Math.floor(total / 3600);
    const mm = Math.floor((total % 3600) / 60);
    const ss = total % 60;
    if (lengthSec >= 3600 || hours > 0) {
        return `${hours}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    }
    return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function timeLabelWidth(lengthMicroseconds) {
    const lengthSec = Math.max(0, Math.floor((Number(lengthMicroseconds) || 0) / 1e6));
    return lengthSec >= 3600 ? 58 : 40;
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function lerpRound(a, b, t) {
    return Math.round(lerp(a, b, t));
}

function makeControlButton(iconName, styleClass) {
    return new St.Button({
        style_class: styleClass,
        child: new St.Icon({
            icon_name: iconName,
            icon_size: 16,
            style_class: 'pulse-media-control-icon',
        }),
        reactive: true,
        can_focus: true,
        track_hover: true,
    });
}

/** A readable tint of the tile color: dark on a light fill, light on a dark fill. */
function readableInk(hex) {
    const {r, g, b} = hexToRgb(hex);
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const toward = lum > 0.48 ? 18 : 255;
    const mix = lum > 0.48 ? 0.78 : 0.82;
    const channel = value => Math.round(value + (toward - value) * mix);
    return {r: channel(r), g: channel(g), b: channel(b)};
}

function inkCss(ink, alpha) {
    return `rgba(${ink.r}, ${ink.g}, ${ink.b}, ${alpha})`;
}

function _roundedRectPath(cr, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
    cr.newPath();
    cr.moveTo(x + r, y);
    cr.lineTo(x + w - r, y);
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.lineTo(x + w, y + h - r);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.lineTo(x + r, y + h);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.lineTo(x, y + r);
    cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
    cr.closePath();
}

function desktopAppIcon(desktopEntry) {
    if (!desktopEntry || typeof desktopEntry !== 'string')
        return null;
    const names = desktopEntry.endsWith('.desktop')
        ? [desktopEntry]
        : [`${desktopEntry}.desktop`, desktopEntry];
    for (const name of names) {
        try {
            const app = GioUnix.DesktopAppInfo.new(name);
            const icon = app?.get_icon?.();
            if (icon)
                return icon;
        } catch (_e) {
            // try the next candidate
        }
    }
    return null;
}

export const PulseMediaTile = GObject.registerClass({
    Signals: {
        'drag-begin': {param_types: [GObject.TYPE_OBJECT]},
        'drag-update': {param_types: [GObject.TYPE_INT, GObject.TYPE_INT]},
        'drag-end': {param_types: [GObject.TYPE_INT, GObject.TYPE_INT]},
        'resize-begin': {param_types: [GObject.TYPE_STRING]},
        'resize-update': {
            param_types: [GObject.TYPE_STRING, GObject.TYPE_INT, GObject.TYPE_INT],
        },
        'resize-end': {},
        'resize-toggle': {},
        'request-hide': {},
        'color-pick': {},
    },
}, class PulseMediaTile extends St.Widget {
    _init({id, adapter, editMode = false, colSpan = 2, rowSpan = 2}) {
        super._init({
            style_class: 'pulse-tile pulse-media-tile',
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            clip_to_allocation: false,
        });

        this.tileId = id;
        this.kind = 'media';
        this._adapter = adapter;
        this._editMode = false;
        this._colorPickMode = false;
        this._offColor = null;
        this._mediaArtColor = true;
        this._fgInk = null;
        this._fgColor = '';
        this._fgMuted = '';
        this._chromeHadFill = false;
        this._chromeStyle = null;
        this._colorTargeted = false;
        this._colorHoverPreview = false;
        this._colSpan = (colSpan || 2) >= 3 ? 4 : 2;
        this._rowSpan = 2;
        this._mode = null;
        this._state = null;
        this._artSerial = 0;
        this._artUrl = null;
        this._artSize = 40;
        this._artSurface = null;
        this._seeking = false;
        this._seekHoldId = 0;
        this._chromeKey = '';
        this._themeColor = null;
        this._fgLight = true;
        this._panelLight = false;
        this._airplayIcon = airplayGicon();
        this._layoutKey = '';
        this._sourceIconKey = '';

        this._held = false;
        this._heldViaTouch = false;
        this._dragging = false;
        this._dragArmed = false;
        this._resizing = false;
        this._resizeArmed = false;
        this._resizeEdge = null;
        this._pressX = 0;
        this._pressY = 0;
        this._grab = null;
        this._stageCaptureId = 0;

        this._tint = new St.DrawingArea({
            style_class: 'pulse-media-tint',
            reactive: false,
            opacity: 0,
        });
        this._tint.connect('repaint', area => this._onTintRepaint(area));
        this.add_child(this._tint);

        this._shell = new St.Widget({
            style_class: 'pulse-media-shell',
            layout_manager: new Clutter.FixedLayout(),
            x_expand: true,
            y_expand: true,
            reactive: true,
            clip_to_allocation: true,
        });
        this.add_child(this._shell);

        this._art = new St.Widget({
            style_class: 'pulse-media-art',
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            clip_to_allocation: true,
        });
        this._artIcon = new St.Icon({
            style_class: 'pulse-media-art-icon',
            icon_name: FALLBACK_ICON,
            icon_size: 40,
            reactive: false,
        });
        this._art.add_child(this._artIcon);
        this._artImage = null;
        try {
            this._artImage = new St.DrawingArea({
                style_class: 'pulse-media-art-image',
                reactive: false,
                visible: false,
            });
            this._artImage.connect('repaint', area => this._onArtRepaint(area));
            this._art.add_child(this._artImage);
        } catch (e) {
            console.warn(`Pulse art DrawingArea unavailable: ${e.message}`);
            this._artImage = null;
        }
        this._shell.add_child(this._art);

        this._title = new St.Label({
            style_class: 'pulse-media-title',
            reactive: false,
        });
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._title.clutter_text.single_line_mode = true;
        this._shell.add_child(this._title);

        this._subtitle = new St.Label({
            style_class: 'pulse-media-subtitle',
            reactive: false,
        });
        this._subtitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._subtitle.clutter_text.single_line_mode = true;
        this._shell.add_child(this._subtitle);

        this._source = new St.Button({
            style_class: 'pulse-media-source',
            child: new St.Icon({
                style_class: 'pulse-media-source-icon',
                gicon: this._airplayIcon,
                icon_size: 18,
            }),
            reactive: true,
            can_focus: true,
            track_hover: true,
            clip_to_allocation: true,
        });
        this._shell.add_child(this._source);

        this._seek = new WavySeekBar();
        this._seek.visible = false;
        this._shell.add_child(this._seek);

        this._elapsed = new St.Label({
            style_class: 'pulse-media-time',
            text: '00:00',
            reactive: false,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._duration = new St.Label({
            style_class: 'pulse-media-time pulse-media-time-end',
            text: '00:00',
            reactive: false,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._duration.clutter_text.set_line_alignment(Pango.Alignment.RIGHT);
        this._shell.add_child(this._elapsed);
        this._shell.add_child(this._duration);

        this._prev = makeControlButton(
            'media-skip-backward-symbolic', 'pulse-media-btn pulse-media-btn-side');
        this._play = makeControlButton(
            'media-playback-start-symbolic', 'pulse-media-btn pulse-media-btn-main');
        this._next = makeControlButton(
            'media-skip-forward-symbolic', 'pulse-media-btn pulse-media-btn-side');
        this._shell.add_child(this._prev);
        this._shell.add_child(this._play);
        this._shell.add_child(this._next);

        this._hideButton = new St.Button({
            style_class: 'pulse-tile-hide',
            child: new St.Icon({
                icon_name: 'list-remove-symbolic',
                icon_size: 12,
            }),
            visible: false,
            reactive: true,
            can_focus: true,
            accessible_name: 'Remove',
        });
        this.add_child(this._hideButton);

        attachResizeHandles(this);
        this.connect('notify::hover', () => this._syncEditChrome());
        this.connect('leave-event', () => {
            this._syncEditChrome();
            return Clutter.EVENT_PROPAGATE;
        });

        this._play.connect('clicked', () => {
            if (!this._editMode)
                this._adapter?.playPause();
        });
        this._prev.connect('clicked', () => {
            if (!this._editMode)
                this._adapter?.previous();
        });
        this._next.connect('clicked', () => {
            if (!this._editMode)
                this._adapter?.next();
        });
        this._source.connect('clicked', () => {
            if (!this._editMode)
                this._adapter?.raise();
        });
        this._hideButton.connect('button-press-event', (_a, event) =>
            this._onHidePress(event));
        this._hideButton.connect('touch-event', (_a, event) =>
            this._onHidePress(event));

        this._seek.connect('seek-changed', (_a, value) => {
            if (this._editMode || !this._state)
                return;
            const length = this._state.length || 0;
            if (length <= 0)
                return;
            this._armSeekHold();
            this._elapsed.text = formatClock(value * length, length);
            this._adapter?.setPosition(value * length);
        });

        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('touch-event', (_a, event) => this._onTouch(event));
        this.connect('notify::width', () => this._layoutChrome());
        this.connect('notify::height', () => this._layoutChrome());

        this._onAdapterState = state => this.applyState(state);
        this._adapter?.connect(this._onAdapterState);
        this.setEditMode(editMode);
        this.setSpan(colSpan, rowSpan);
        this._layoutChrome();
    }

    setSpan(colSpan, _rowSpan) {
        this._colSpan = (colSpan || 2) >= 3 ? 4 : 2;
        this._rowSpan = 2;
        this._layoutChrome();
    }

    setMetrics() {
        this._applyTileRadius();
        const {width, height} = gridSize(this._colSpan, this._rowSpan);
        this._layoutChrome(width, height);
    }

    _mediaThemeActive() {
        return !!this._mediaArtColor &&
            !!this._state?.hasPlayer &&
            !!this._themeColor &&
            !this._colorPickMode;
    }

    _applyTileRadius() {
        let style = `border-radius: ${tileRadius()}px;`;
        const album = this._mediaThemeActive();
        if (this._offColor && !album)
            style += ` background-color: ${hexToRgba(this._offColor, 0.92)};`;
        if (this._colorTargeted)
            style += ' border: 2px solid rgba(255, 255, 255, 0.96);';
        const hasFill = !!this._offColor && !album;
        if (!hasFill && this._chromeHadFill) {
            this.set_style(null);
            this._chromeStyle = null;
        }
        this._chromeHadFill = hasFill;
        if (this._chromeStyle !== style) {
            this._chromeStyle = style;
            this.set_style(style);
        }
    }

    setOffColor(hex) {
        this._offColor = hex || null;
        this._applyTileRadius();
        this._syncMediaChrome();
    }

    setMediaArtColor(enabled) {
        this._mediaArtColor = !!enabled;
        this._syncMediaChrome();
    }

    setColorTarget(active) {
        const next = !!active;
        const changed = this._colorTargeted !== next;
        this._colorTargeted = next;
        if (next)
            this.add_style_class_name('pulse-tile-color-target');
        else
            this.remove_style_class_name('pulse-tile-color-target');
        if (changed)
            this._syncColorTargetScale();
        this._applyTileRadius();
    }

    setColorHoverPreview(active) {
        const next = !!active;
        if (this._colorHoverPreview === next)
            return;
        this._colorHoverPreview = next;
        this._syncColorTargetScale();
    }

    _syncColorTargetScale() {
        this.remove_all_transitions();
        this.set_pivot_point(0.5, 0.5);
        const scale = this._colorTargeted || this._colorHoverPreview ? 1.04 : 1;
        this.ease({
            scale_x: scale,
            scale_y: scale,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        if (this._colorTargeted || this._colorHoverPreview)
            this.get_parent()?.set_child_above_sibling(this, null);
    }

    /** 0 at 2×2 width, 1 at 4×2 width. Follows the live size while resizing. */
    _layoutProgress(liveW = this.width) {
        const cardW = gridSize(2, 2).width;
        const wideW = gridSize(4, 2).width;
        const w = liveW || 0;
        if (w <= 1)
            return this._colSpan >= 4 ? 1 : 0;
        if (wideW <= cardW + 1)
            return this._colSpan >= 4 ? 1 : 0;
        return Math.max(0, Math.min(1, (w - cardW) / (wideW - cardW)));
    }

    /** card: 2×2    wide: 4×2. During resize/ease follow the live width. */
    _resolveMode(liveW = this.width) {
        return this._layoutProgress(liveW) >= 0.5 ? 'wide' : 'card';
    }

    _placeArt(size, x, y, boundsW = this.width, boundsH = this.height) {
        const maxSide = Math.max(16, Math.min(
            Math.round(size),
            Math.max(16, Math.round(boundsW) - 4),
            Math.max(16, Math.round(boundsH) - 4)));
        const s = maxSide;
        const px = Math.max(2, Math.min(Math.round(x), Math.round(boundsW) - s - 2));
        const py = Math.max(2, Math.min(Math.round(y), Math.round(boundsH) - s - 2));
        this._artSize = s;
        this._art.set_size(s, s);
        this._art.set_position(px, py);
        this._art.set_style(`border-radius: ${Math.max(6, Math.round(s * 0.16))}px;`);
        this._artIcon.set_position(0, 0);
        this._artIcon.set_size(s, s);
        this._artIcon.icon_size = Math.round(s * 0.58);
        if (this._artImage) {
            this._artImage.set_position(0, 0);
            this._artImage.set_size(s, s);
            this._artImage.queue_repaint();
        }
    }

    setEditMode(editMode) {
        this._editMode = !!editMode;
        const reactive = !this._editMode;
        this._play.reactive = reactive;
        this._prev.reactive = reactive;
        this._next.reactive = reactive;
        this._source.reactive = reactive;
        this._seek.reactive = reactive;
        this._syncEditChrome();

        if (this._editMode)
            this.add_style_class_name('pulse-tile-edit');
        else
            this.remove_style_class_name('pulse-tile-edit');

        if (!this._editMode)
            this._cancelGestures();
        this._layoutChrome();
    }

    setColorPickMode(active) {
        const next = !!active;
        if (this._colorPickMode === next)
            return;
        this._colorPickMode = next;
        if (next)
            this._cancelGestures();
        this._syncEditChrome();
        this._syncMediaChrome();
    }

    applyState(state) {
        if (!state)
            return;
        this._state = state;
        this.visible = state.available !== false;
        if (!this.mapped) {
            if (this._seek)
                this._seek.playing = false;
            return;
        }

        const hasPlayer = !!state.hasPlayer;
        const length = state.length || 0;
        const position = state.position || 0;
        const chromeKey = [
            state.title || '',
            state.subtitle || '',
            state.playing ? '1' : '0',
            hasPlayer ? '1' : '0',
            state.canControl === false ? '0' : '1',
            state.canGoPrevious ? '1' : '0',
            state.canGoNext ? '1' : '0',
            state.artUrl || '',
            state.desktopEntry || '',
            String(length),
            this._editMode ? '1' : '0',
        ].join('|');
        const chromeChanged = chromeKey !== this._chromeKey;
        this._chromeKey = chromeKey;

        if (chromeChanged) {
            if (state.playing)
                this.add_style_class_name('pulse-media-playing');
            else
                this.remove_style_class_name('pulse-media-playing');

            this._title.text = state.title || 'No media';
            this._subtitle.text = state.subtitle || (hasPlayer ? '' : 'Play something');
            this._subtitle.visible = !!this._subtitle.text;

            const playIcon = state.playing
                ? 'media-playback-pause-symbolic'
                : 'media-playback-start-symbolic';
            this._setPlayIcon(playIcon);

            const canControl = hasPlayer && state.canControl !== false;
            this._prev.reactive = !this._editMode && canControl;
            this._next.reactive = !this._editMode && canControl;
            this._play.reactive = !this._editMode && canControl;
            this._prev.opacity = state.canGoPrevious ? 255 : 110;
            this._next.opacity = state.canGoNext ? 255 : 110;
            this._play.opacity = canControl ? 255 : 140;
            this._duration.text = formatClock(length, length);
            this._setSourceIcon(state);
            this._setArt(state.artUrl, hasPlayer);
            this._syncMediaChrome();
        }

        const canControl = hasPlayer && state.canControl !== false;
        if (!this._seeking) {
            this._seek.value = length > 0 ? Math.min(1, Math.max(0, position / length)) : 0;
            this._seek.reactive = !this._editMode && canControl && length > 0;
            this._elapsed.text = formatClock(position, length);
        }
        this._seek.playing = !!state.playing;

        const layoutKey = [
            state.title || '',
            state.subtitle || '',
            state.artUrl || '',
            hasPlayer ? '1' : '0',
            String(length),
            state.desktopEntry || '',
            this._subtitle.visible ? '1' : '0',
        ].join('|');
        if (layoutKey !== this._layoutKey) {
            this._layoutKey = layoutKey;
            this._layoutChrome();
        } else {
            this._updateTimes(position, length);
        }
    }

    _armSeekHold() {
        this._clearSeekHold();
        this._seeking = true;
        this._seekHoldId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._seekHoldId = 0;
            this._seeking = false;
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearSeekHold() {
        if (!this._seekHoldId)
            return;
        GLib.source_remove(this._seekHoldId);
        this._seekHoldId = 0;
    }

    _setSourceIcon(state, liveW = this.width) {
        try {
            const wide = this._resolveMode(liveW) === 'wide';
            const key = `${wide ? 'wide' : 'card'}|${state?.desktopEntry || ''}`;
            if (key === this._sourceIconKey)
                return;
            this._sourceIconKey = key;
            const appIcon = wide ? desktopAppIcon(state?.desktopEntry) : null;
            const icon = this._source.child;
            if (appIcon) {
                icon.icon_name = null;
                icon.gicon = appIcon;
                this._source.add_style_class_name('pulse-media-source-app');
            } else {
                icon.gicon = this._airplayIcon;
                icon.icon_name = null;
                this._source.remove_style_class_name('pulse-media-source-app');
            }
        } catch (_e) {
            this._sourceIconKey = '';
            this._source.child.gicon = this._airplayIcon;
        }
    }

    setPanelChrome(_light) {
        if (!this._panelLight && !this._themeColor)
            return;
        this._panelLight = false;
        if (!this._themeColor)
            this._applyTheme(null);
    }

    _applyTheme(color) {
        this._themeColor = color;
        this._syncMediaChrome();
    }

    _syncMediaChrome() {
        if (this._mediaThemeActive()) {
            this._paintAlbumTheme(this._themeColor);
            return;
        }
        if (this._offColor) {
            this._tint.remove_all_transitions();
            this._tint.ease({
                opacity: 0,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            this._tint.queue_repaint();
            this.add_style_class_name('pulse-media-themed');
            this.remove_style_class_name('pulse-media-fg-dark');
            this.remove_style_class_name('pulse-media-fg-light');
            const fg = readableInk(this._offColor);
            const lightInk = contrastInk(this._offColor).startsWith('rgba(255');
            this._fgLight = lightInk;
            this.add_style_class_name(lightInk
                ? 'pulse-media-fg-light'
                : 'pulse-media-fg-dark');
            this._setForeground(fg);
            this._seek.setColors({
                fg,
                accent: fg,
                dim: {...fg, a: 0.30},
            });
            this._applyTileRadius();
            return;
        }
        this._paintAlbumTheme(null);
    }

    _paintAlbumTheme(color) {
        if (!color) {
            this._tint.remove_all_transitions();
            this._tint.ease({
                opacity: 0,
                duration: 220,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            this._tint.queue_repaint();
            this.remove_style_class_name('pulse-media-themed');
            this.remove_style_class_name('pulse-media-fg-dark');
            this.remove_style_class_name('pulse-media-fg-light');
            this._fgLight = true;
            this._setForeground(null);
            const ink = {r: 255, g: 255, b: 255};
            this._seek.setColors({
                fg: ink,
                accent: ink,
                dim: {...ink, a: 0.28},
            });
            this._applyTileRadius();
            return;
        }

        const fg = contrastForeground(color, THEME_ALPHA);
        this._fgLight = !fg.lightBg;
        this._tint.queue_repaint();
        this._tint.remove_all_transitions();
        this._tint.ease({
            opacity: Math.round(255 * THEME_ALPHA),
            duration: 280,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        this.add_style_class_name('pulse-media-themed');
        this.remove_style_class_name('pulse-media-fg-dark');
        this.remove_style_class_name('pulse-media-fg-light');
        this.add_style_class_name(fg.lightBg
            ? 'pulse-media-fg-dark'
            : 'pulse-media-fg-light');
        this._setForeground({r: fg.r, g: fg.g, b: fg.b});

        this._seek.setColors({
            fg: {r: fg.r, g: fg.g, b: fg.b},
            accent: {r: fg.r, g: fg.g, b: fg.b},
            dim: {r: fg.r, g: fg.g, b: fg.b, a: 0.30},
        });
        this._applyTileRadius();
    }

    _setForeground(ink) {
        this._fgInk = ink;
        this._fgColor = ink ? inkCss(ink, 0.96) : '';
        this._fgMuted = ink ? inkCss(ink, 0.68) : '';
        this._paintForeground();
    }

    _withInk(style, muted = false) {
        const color = muted ? this._fgMuted : this._fgColor;
        return color ? `${style} color: ${color};` : style;
    }

    _paintForeground() {
        const iconStyle = this._fgColor ? `color: ${this._fgColor};` : null;
        this._artIcon?.set_style(iconStyle);
        if (this._source?.child)
            this._source.child.set_style(iconStyle);
        const timeStyle = this._fgMuted ? `color: ${this._fgMuted};` : null;
        this._elapsed?.set_style(timeStyle);
        this._duration?.set_style(timeStyle);
        for (const button of [this._prev, this._play, this._next]) {
            if (!button?.child)
                continue;
            const size = button.child._pulseIconStyle || '';
            button.child.set_style(this._withInk(size));
        }
        if (this._titleFont)
            this._title?.set_style(this._withInk(`font-size: ${this._titleFont}px;`));
        if (this._subFont)
            this._subtitle?.set_style(this._withInk(`font-size: ${this._subFont}px;`, true));
    }

    _onTintRepaint(area) {
        let cr;
        try {
            cr = area.get_context();
        } catch (e) {
            console.warn(`Pulse media tint Cairo: ${e.message}`);
            return;
        }
        const [w, h] = area.get_surface_size();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.setOperator(Cairo.Operator.OVER);
        if (this._mediaThemeActive() && w >= 2 && h >= 2) {
            const radius = Math.min(tileRadius(), Math.min(w, h) / 2);
            const c = this._themeColor;
            cr.setSourceRGBA(c.r / 255, c.g / 255, c.b / 255, 1);
            _roundedRectPath(cr, 0.5, 0.5, w - 1, h - 1, Math.max(0, radius - 0.5));
            cr.fill();
        }
        cr.$dispose();
    }

    _setArtFallback(iconName) {
        this._artSurface = null;
        this._art.remove_style_class_name('pulse-media-art-photo');
        if (this._artImage) {
            this._artImage.visible = false;
            this._artImage.queue_repaint();
        }
        this._artIcon.visible = true;
        this._artIcon.gicon = null;
        this._artIcon.icon_name = iconName;
    }

    _showArtSurface(surface, file) {
        if (this._artImage && surface) {
            this._artSurface = surface;
            this._artIcon.visible = false;
            this._artIcon.gicon = null;
            this._artIcon.icon_name = null;
            this._artImage.visible = true;
            this._art.add_style_class_name('pulse-media-art-photo');
            if (this._artSize) {
                this._artImage.set_position(0, 0);
                this._artImage.set_size(this._artSize, this._artSize);
            }
            this._artImage.queue_repaint();
            return;
        }

        this._artSurface = null;
        if (this._artImage)
            this._artImage.visible = false;
        this._art.remove_style_class_name('pulse-media-art-photo');
        this._artIcon.visible = true;
        this._artIcon.icon_name = null;
        this._artIcon.gicon = Gio.FileIcon.new(file);
    }

    _onArtRepaint(area) {
        let cr;
        try {
            cr = area.get_context();
        } catch (e) {
            console.warn(`Pulse art Cairo: ${e.message}`);
            return;
        }
        const [w, h] = area.get_surface_size();
        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.setOperator(Cairo.Operator.OVER);
        if (this._artSurface && w >= 2 && h >= 2) {
            const css = this._artSize || w;
            const radius = ART_RADIUS * (w / css);
            paintCoverRounded(cr, this._artSurface, w, h, radius);
        }
        cr.$dispose();
    }

    _setArt(artUrl, hasPlayer) {
        if (artUrl === this._artUrl)
            return;
        this._artUrl = artUrl || null;
        this._artSerial += 1;
        const serial = this._artSerial;

        if (!artUrl) {
            this._setArtFallback(hasPlayer
                ? 'audio-x-generic-symbolic'
                : FALLBACK_ICON);
            this._applyTheme(null);
            return;
        }

        let uri = artUrl;
        if (uri.startsWith('/') && !uri.startsWith('file:'))
            uri = `file://${uri}`;

        try {
            const file = Gio.File.new_for_uri(uri);
            file.load_contents_async(null, (f, res) => {
                if (serial !== this._artSerial)
                    return;
                try {
                    const [, contents] = f.load_contents_finish(res);
                    const pixbuf = pixbufFromBytes(contents);
                    if (!pixbuf)
                        throw new Error('art decode failed');
                    const dominant = extractDominantColor(pixbuf);
                    const scaled = scalePixbufToMax(pixbuf, ART_CACHE_MAX_SIDE) ?? pixbuf;
                    const cachePath = `${GLib.get_user_cache_dir()}/pulse-media`;
                    const dir = Gio.File.new_for_path(cachePath);
                    try {
                        dir.make_directory_with_parents(null);
                    } catch (_e) {
                        // exists
                    }
                    const digest = GLib.compute_checksum_for_data(
                        GLib.ChecksumType.SHA1, contents);
                    const out = dir.get_child(`${digest}.png`);
                    if (!out.query_exists(null))
                        scaled.savev(out.get_path(), 'png', [], []);
                    pruneArtCache(cachePath);
                    if (serial !== this._artSerial)
                        return;
                    const surface = Cairo.ImageSurface.createFromPNG(out.get_path());
                    this._showArtSurface(surface, out);
                    this._applyTheme(dominant);
                } catch (_e) {
                    this._setArtFallback(FALLBACK_ICON);
                    this._applyTheme(null);
                }
            });
        } catch (_e) {
            this._setArtFallback(FALLBACK_ICON);
            this._applyTheme(null);
        }
    }

    _setPlayIcon(iconName) {
        if (!this._play)
            return;
        if (!this._play.child) {
            this._play.child = new St.Icon({
                icon_name: iconName,
                icon_size: 16,
                style_class: 'pulse-media-control-icon',
            });
            return;
        }
        this._play.child.icon_name = iconName;
    }

    _sizeButton(button, size, iconScale = 0.52) {
        button.set_size(size, size);
        button.set_style(
            `width: ${size}px; height: ${size}px;` +
            'background-color: transparent; border: none; box-shadow: none; padding: 0;');
        if (button.child) {
            const iconSize = Math.max(12, Math.round(size * iconScale));
            button.child.icon_size = iconSize;
            const iconStyle =
                `icon-size: ${iconSize}px; width: ${iconSize}px; height: ${iconSize}px;`;
            button.child._pulseIconStyle = iconStyle;
            button.child.set_style(this._withInk(iconStyle));
        }
    }

    /** Center prev / play / next as one group on the tile's bottom edge. */
    _placeControls(w, h, pad, play, side, playIconScale = 0.72, sideIconScale = 0.62) {
        const gap = Math.max(18, Math.round(Math.min(w, h) * 0.10));
        const groupW = side + gap + play + gap + side;
        const x0 = Math.round((w - groupW) / 2);
        const yPlay = h - pad - play;
        const ySide = yPlay + Math.round((play - side) / 2);
        this._sizeButton(this._prev, side, sideIconScale);
        this._sizeButton(this._play, play, playIconScale);
        this._sizeButton(this._next, side, sideIconScale);
        this._prev.set_position(x0, ySide);
        this._play.set_position(x0 + side + gap, yPlay);
        this._next.set_position(x0 + side + gap + play + gap, ySide);
    }

    _updateTimes(position, length) {
        if (!this._seeking)
            this._elapsed.text = formatClock(position, length);
        this._duration.text = formatClock(length, length);
    }

    _layoutChrome(forcedW = 0, forcedH = 0) {
        const w = Math.max(0, forcedW || this.width);
        const h = Math.max(0, forcedH || this.height);
        if (w < 1 || h < 1)
            return;

        this._applyTileRadius();
        this._tint.set_position(0, 0);
        this._tint.set_size(w, h);
        this._shell.set_position(0, 0);
        this._shell.set_size(w, h);
        this.set_child_below_sibling(this._tint, this._shell);
        this._tint.queue_repaint();

        const t = this._layoutProgress(w);
        const mode = t >= 0.5 ? 'wide' : 'card';
        this._mode = mode;
        this.remove_style_class_name('pulse-media-mode-compact');
        this.remove_style_class_name('pulse-media-mode-row');
        this.remove_style_class_name('pulse-media-mode-card');
        this.remove_style_class_name('pulse-media-mode-wide');
        this.add_style_class_name(`pulse-media-mode-${mode}`);
        this._setSourceIcon(this._state, w);

        const pad = Math.max(10, Math.min(16, Math.round(Math.min(w, h) * 0.07)));
        const seekOpacity = Math.round(t * 255);
        const showSeek = t > 0.02;
        this._title.visible = true;
        this._subtitle.visible = !!this._subtitle.text;
        this._prev.visible = true;
        this._next.visible = true;
        this._play.visible = true;
        this._seek.visible = showSeek;
        this._elapsed.visible = showSeek;
        this._duration.visible = showSeek;
        this._seek.opacity = seekOpacity;
        this._elapsed.opacity = seekOpacity;
        this._duration.opacity = seekOpacity;
        this._source.visible = true;

        const innerW = Math.max(24, w - pad * 2);
        const sourceSize = Math.max(20, Math.min(28, Math.round(h * 0.13)));
        this._source.set_size(sourceSize, sourceSize);
        this._source.set_style(
            `width: ${sourceSize}px; height: ${sourceSize}px;` +
            `border-radius: ${Math.round(sourceSize * 0.28)}px;`);
        if (this._source.child) {
            const iconSize = Math.max(14, Math.round(sourceSize * 0.72));
            this._source.child.icon_size = iconSize;
        }

        this._layoutMorph(w, h, pad, innerW, sourceSize, t);

        placeHideButton(this._hideButton, w);
        placeResizeHandles(this, w, h);
        this._syncEditChrome();

        raiseResizeHandles(this);
        if (this._hideButton.visible)
            this.set_child_above_sibling(this._hideButton, null);
    }

    _syncEditChrome() {
        syncEditChrome(this);
    }

    _cardMetrics(w, h, pad, innerW) {
        const side = Math.max(22, Math.min(30, Math.round(h * 0.14)));
        const play = side + 6;
        const reserved = pad + play + 8;
        const artSize = Math.max(32, Math.min(
            68, Math.round(Math.min(w, h) * 0.30), h - pad - reserved - 36));
        const titleH = Math.max(16, Math.round(h * 0.11));
        const subH = this._subtitle.visible ? Math.max(13, Math.round(h * 0.09)) : 0;
        const playY = h - pad - play;
        let titleY = pad + artSize + Math.max(6, Math.round(h * 0.05));
        const maxTitleY = playY - titleH - subH - 4;
        if (titleY > maxTitleY)
            titleY = Math.max(pad + artSize + 2, maxTitleY);
        return {
            artSize,
            titleX: pad,
            titleY,
            titleW: innerW,
            titleH,
            titleFont: Math.max(13, Math.round(h * 0.085)),
            subH,
            subFont: Math.max(11, Math.round(h * 0.068)),
            play,
            side,
            playIconScale: 0.74,
            sideIconScale: 0.60,
        };
    }

    _wideMetrics(w, h, pad, innerW, sourceSize) {
        const play = Math.max(28, Math.min(46, Math.round(h * 0.22)));
        const seekH = WAVY_SEEK_HEIGHT;
        const reserved = pad + play + seekH + 10;
        const artSize = Math.max(32, Math.min(78, Math.round(h * 0.36), h - pad - reserved));
        const textX = pad + artSize + Math.max(10, Math.round(w * 0.025));
        const textW = Math.max(40, w - pad - sourceSize - 8 - textX);
        const titleH = Math.max(16, Math.round(h * 0.12));
        const subH = this._subtitle.visible ? Math.max(13, Math.round(h * 0.09)) : 0;
        const textBlock = titleH + (subH ? subH + 2 : 0);
        const textY = pad + Math.max(0, Math.round((artSize - textBlock) / 2));
        return {
            artSize,
            titleX: textX,
            titleY: textY,
            titleW: textW,
            titleH,
            titleFont: Math.max(13, Math.round(h * 0.095)),
            subH,
            subFont: Math.max(11, Math.round(h * 0.07)),
            play,
            side: Math.max(22, Math.min(32, play - 4)),
            playIconScale: 0.70,
            sideIconScale: 0.64,
            seekH,
        };
    }

    _layoutMorph(w, h, pad, innerW, sourceSize, t) {
        const card = this._cardMetrics(w, h, pad, innerW);
        const wide = this._wideMetrics(w, h, pad, innerW, sourceSize);
        const artSize = lerpRound(card.artSize, wide.artSize, t);
        this._placeArt(artSize, pad, pad, w, h);
        this._source.set_position(w - pad - sourceSize, pad);

        const titleX = lerpRound(card.titleX, wide.titleX, t);
        const titleY = lerpRound(card.titleY, wide.titleY, t);
        const titleW = Math.max(24, lerpRound(card.titleW, wide.titleW, t));
        const titleH = Math.max(12, lerpRound(card.titleH, wide.titleH, t));
        const titleFont = lerpRound(card.titleFont, wide.titleFont, t);
        this._title.set_position(titleX, titleY);
        this._title.set_size(titleW, titleH);
        this._title.clutter_text?.set_line_alignment(Pango.Alignment.LEFT);
        this._title.x_align = Clutter.ActorAlign.START;
        this._titleFont = titleFont;
        this._title.set_style(this._withInk(`font-size: ${titleFont}px;`));

        if (this._subtitle.visible) {
            const subH = Math.max(10, lerpRound(card.subH, wide.subH, t));
            const subFont = lerpRound(card.subFont, wide.subFont, t);
            this._subtitle.set_position(titleX, titleY + titleH + lerpRound(0, 2, t));
            this._subtitle.set_size(titleW, subH);
            this._subtitle.clutter_text?.set_line_alignment(Pango.Alignment.LEFT);
            this._subtitle.x_align = Clutter.ActorAlign.START;
            this._subFont = subFont;
            this._subtitle.set_style(this._withInk(`font-size: ${subFont}px;`, true));
        }

        const play = Math.max(18, lerpRound(card.play, wide.play, t));
        const controlsY = h - pad - play;
        const headerBottom = pad + artSize;
        const timeW = timeLabelWidth(this._state?.length || 0);
        const timeGap = 6;
        const seekH = WAVY_SEEK_HEIGHT;
        const waveY = Math.max(headerBottom + 6, controlsY - seekH - 10);
        const labelH = 16;
        const labelY = waveY + Math.round((seekH - labelH) / 2);
        this._elapsed.set_position(pad, labelY);
        this._elapsed.set_size(timeW, labelH);
        this._duration.set_position(w - pad - timeW, labelY);
        this._duration.set_size(timeW, labelH);
        this._seek.set_position(pad + timeW + timeGap, waveY);
        this._seek.set_size(Math.max(48, innerW - timeW * 2 - timeGap * 2), seekH);
        this._seek.playing = !!this._state?.playing && t > 0.5;
        this._updateTimes(this._state?.position || 0, this._state?.length || 0);

        const side = Math.max(16, lerpRound(card.side, wide.side, t));
        const playIconScale = lerp(card.playIconScale, wide.playIconScale, t);
        const sideIconScale = lerp(card.sideIconScale, wide.sideIconScale, t);
        this._placeControls(w, h, pad, play, side, playIconScale, sideIconScale);
        this._shell.set_child_above_sibling(this._seek, null);
        this._shell.set_child_above_sibling(this._prev, null);
        this._shell.set_child_above_sibling(this._play, null);
        this._shell.set_child_above_sibling(this._next, null);
    }

    vfunc_map() {
        super.vfunc_map();
        if (this._state)
            this.applyState(this._state);
    }

    destroy() {
        this._clearSeekHold();
        this._cancelGestures();
        this._artSerial += 1;
        this._artSurface = null;
        this._applyTheme(null);
        if (this._adapter && this._onAdapterState)
            this._adapter.disconnect(this._onAdapterState);
        this._onAdapterState = null;
        this._adapter = null;
        super.destroy();
    }

    _gestureActive() {
        return gestureActive(this);
    }

    _eventHitsHide(event) {
        return eventHitsActor(event, this._hideButton);
    }

    _eventHitsResize(event) {
        return eventHitsResize(this, event);
    }

    _grabStage() {
        grabStage(this);
    }

    _ungrabStage() {
        ungrabStage(this);
    }

    _cancelGestures() {
        this._held = false;
        this._heldViaTouch = false;
        this._dragging = false;
        this._dragArmed = false;
        this._resizing = false;
        this._resizeArmed = false;
        this._resizeEdge = null;
        this.remove_style_class_name('pulse-tile-dragging');
        this.remove_style_class_name('pulse-tile-resizing');
        this._ungrabStage();
    }

    _isPrimaryPress(event) {
        return isPrimaryPress(event);
    }

    _isReleaseEvent(event) {
        return isReleaseEvent(event);
    }

    _isStillHolding(event) {
        return isStillHolding(this, event);
    }

    _onStageCaptured(event) {
        return stageCapturedHold(this, event);
    }

    _onHandleTouch(edge, event) {
        return handleTouchResize(this, edge, event);
    }

    _onHidePress(event) {
        return handleHidePress(this, event);
    }

    _onPress(event) {
        if (this._colorPickMode) {
            if (this._isPrimaryPress(event))
                this.emit('color-pick');
            return Clutter.EVENT_STOP;
        }
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._eventHitsHide(event) || this._eventHitsResize(event))
            return Clutter.EVENT_STOP;
        return armTileDrag(this, event);
    }

    _onResizePress(edge, event) {
        if (!this._editMode || this._colorPickMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        return armTileResize(this, edge, event);
    }

    _finishHoldGesture() {
        return finishHoldGesture(this, {emitResizeToggle: true});
    }

    _onRelease(event) {
        if (event && !this._isReleaseEvent(event))
            return Clutter.EVENT_PROPAGATE;
        return this._finishHoldGesture();
    }

    _onMotion(event) {
        return handleHoldMotion(this, event, {threshold: DRAG_THRESHOLD});
    }

    _onTouch(event) {
        return handleTouchHold(this, event);
    }
});
