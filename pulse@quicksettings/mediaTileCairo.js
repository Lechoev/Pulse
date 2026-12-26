// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    ART_RADIUS,
    contrastForeground,
    extractDominantColor,
    paintCoverRounded,
    pixbufFromBytes,
    pruneArtCache,
    rgbaCss,
    scalePixbufToMax,
    ART_CACHE_MAX_SIDE,
} from './mediaColor.js';
import {TILE_RADIUS} from './roundedClip.js';
import {WAVY_SEEK_HEIGHT, WavySeekBar} from './seekWaveSmooth.js';

const DRAG_THRESHOLD = 4;
const DOT = 8;
const HANDLE = 18;
const FALLBACK_ICON = 'audio-x-generic-symbolic';
const THEME_ALPHA = 0.34;

function makeEdgeHandle(edge) {
    const dot = new St.Widget({
        style_class: 'pulse-edge-dot',
        reactive: false,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    dot.set_size(DOT, DOT);
    dot.set_style(
        `width: ${DOT}px; height: ${DOT}px; border-radius: ${DOT / 2}px;` +
        'background-color: #ffffff; border: 1px solid rgba(0,0,0,0.35);');

    const handle = new St.Button({
        style_class: `pulse-edge-handle pulse-edge-${edge}`,
        child: dot,
        visible: false,
        reactive: true,
        can_focus: false,
        track_hover: true,
    });
    handle.set_size(HANDLE, HANDLE);
    handle._pulseEdge = edge;
    return handle;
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
        'request-hide': {},
    },
}, class PulseMediaTile extends St.Widget {
    _init({id, adapter, editMode = false, colSpan = 2, rowSpan = 2}) {
        super._init({
            style_class: 'pulse-tile pulse-media-tile',
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            clip_to_allocation: true,
        });

        this.tileId = id;
        this.kind = 'media';
        this._adapter = adapter;
        this._editMode = false;
        this._colSpan = colSpan;
        this._rowSpan = rowSpan;
        this._mode = null;
        this._state = null;
        this._artSerial = 0;
        this._artUrl = null;
        this._artSize = 40;
        this._artSurface = null;
        this._seeking = false;
        this._seekHoldId = 0;
        this._applyingSeek = false;
        this._themeColor = null;
        this._fgLight = true;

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

        // Rounded Material You tint (Cairo). Base glass fill comes from CSS like other tiles.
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
            reactive: false,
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

        this._controls = new St.BoxLayout({
            style_class: 'pulse-media-controls',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_align: Clutter.ActorAlign.CENTER,
            reactive: true,
        });
        this._shell.add_child(this._controls);

        this._prev = makeControlButton(
            'media-skip-backward-symbolic', 'pulse-media-btn pulse-media-btn-side');
        this._play = makeControlButton(
            'media-playback-start-symbolic', 'pulse-media-btn pulse-media-btn-main');
        this._next = makeControlButton(
            'media-skip-forward-symbolic', 'pulse-media-btn pulse-media-btn-side');
        this._shuffle = makeControlButton(
            'media-playlist-shuffle-symbolic', 'pulse-media-btn pulse-media-btn-tiny');
        this._loop = makeControlButton(
            'media-playlist-repeat-symbolic', 'pulse-media-btn pulse-media-btn-tiny');

        this._controls.add_child(this._shuffle);
        this._controls.add_child(this._prev);
        this._controls.add_child(this._play);
        this._controls.add_child(this._next);
        this._controls.add_child(this._loop);

        this._seek = new WavySeekBar();
        this._seek.visible = false;
        this._shell.add_child(this._seek);

        this._hideButton = new St.Button({
            style_class: 'pulse-tile-hide',
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 10,
            }),
            visible: false,
            reactive: true,
            can_focus: true,
        });
        this.add_child(this._hideButton);

        this._handles = {};
        for (const edge of ['n', 'e', 's', 'w']) {
            const handle = makeEdgeHandle(edge);
            this.add_child(handle);
            this._handles[edge] = handle;
            handle.connect('button-press-event', (_a, event) =>
                this._onResizePress(edge, event));
            handle.connect('touch-event', (_a, event) =>
                this._onHandleTouch(edge, event));
        }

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
        this._shuffle.connect('clicked', () => {
            if (this._editMode)
                return;
            const state = this._state;
            if (state?.shuffle === null || state?.shuffle === undefined)
                return;
            this._adapter?.setShuffle(!state.shuffle);
        });
        this._loop.connect('clicked', () => {
            if (!this._editMode)
                this._adapter?.cycleLoop();
        });
        this._hideButton.connect('clicked', () => this.emit('request-hide'));

        this._seek.connect('seek-changed', (_a, value) => {
            if (this._editMode || !this._state)
                return;
            const length = this._state.length || 0;
            if (length <= 0 || !this._state.canSeek)
                return;
            this._armSeekHold();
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

    setSpan(colSpan, rowSpan) {
        this._colSpan = Math.max(1, colSpan || 1);
        this._rowSpan = Math.max(1, rowSpan || 1);
        this._layoutChrome();
    }

    /**
     * compact: 1×2  (art + play)
     * row:     1×3/1×4 (art + prev/play/next)
     * card:    2×2+
     * wide:    4×2
     */
    _resolveMode() {
        if (this._rowSpan <= 1)
            return this._colSpan <= 2 ? 'compact' : 'row';
        if (this._colSpan >= 4)
            return 'wide';
        return 'card';
    }

    _placeArt(size, x, y) {
        const s = Math.max(24, Math.round(size));
        this._artSize = s;
        this._art.set_size(s, s);
        this._art.set_position(Math.round(x), Math.round(y));
        this._artIcon.set_position(0, 0);
        this._artIcon.set_size(s, s);
        this._artIcon.icon_size = s;
        if (this._artImage) {
            this._artImage.set_position(0, 0);
            this._artImage.set_size(s, s);
            this._artImage.queue_repaint();
        }
    }

    setEditMode(editMode) {
        this._editMode = !!editMode;
        this._hideButton.visible = this._editMode;
        const reactive = !this._editMode;
        this._play.reactive = reactive;
        this._prev.reactive = reactive;
        this._next.reactive = reactive;
        this._shuffle.reactive = reactive;
        this._loop.reactive = reactive;
        this._seek.reactive = reactive && !this._editMode;

        for (const edge of Object.keys(this._handles))
            this._handles[edge].visible = this._editMode;

        if (this._editMode)
            this.add_style_class_name('pulse-tile-edit');
        else
            this.remove_style_class_name('pulse-tile-edit');

        if (!this._editMode)
            this._cancelGestures();
        this._layoutChrome();
    }

    applyState(state) {
        if (!state)
            return;
        this._state = state;
        this.visible = state.available !== false;

        if (state.playing)
            this.add_style_class_name('pulse-media-playing');
        else
            this.remove_style_class_name('pulse-media-playing');

        this._title.text = state.title || 'No media';
        this._subtitle.text = state.subtitle || '';
        this._subtitle.visible = !!(state.subtitle);

        const playIcon = state.playing
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        this._play.child.icon_name = playIcon;

        this._prev.reactive = !this._editMode && !!state.canGoPrevious;
        this._next.reactive = !this._editMode && !!state.canGoNext;
        this._play.reactive = !this._editMode &&
            !!(state.hasPlayer && state.canControl !== false);
        this._prev.opacity = state.canGoPrevious ? 255 : 120;
        this._next.opacity = state.canGoNext ? 255 : 120;

        const shuffleOn = state.shuffle === true;
        this._shuffle.visible = state.shuffle !== null && state.shuffle !== undefined;
        if (shuffleOn)
            this._shuffle.add_style_class_name('pulse-media-btn-active');
        else
            this._shuffle.remove_style_class_name('pulse-media-btn-active');

        this._loop.visible = !!state.loopStatus;
        if (state.loopStatus && state.loopStatus !== 'None')
            this._loop.add_style_class_name('pulse-media-btn-active');
        else
            this._loop.remove_style_class_name('pulse-media-btn-active');
        if (state.loopStatus === 'Track')
            this._loop.child.icon_name = 'media-playlist-repeat-song-symbolic';
        else
            this._loop.child.icon_name = 'media-playlist-repeat-symbolic';

        if (!this._seeking) {
            const length = state.length || 0;
            const position = state.position || 0;
            this._applyingSeek = true;
            this._seek.value = length > 0 ? Math.min(1, Math.max(0, position / length)) : 0;
            this._applyingSeek = false;
            this._seek.reactive = !this._editMode && !!state.canSeek && length > 0;
        }
        this._seek.playing = !!state.playing;

        this._setArt(state.artUrl, state.hasPlayer);
        this._layoutChrome();
    }

    _applyTheme(color) {
        this._themeColor = color;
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
            this._seek.setColors({
                fg: {r: 255, g: 255, b: 255},
                accent: {r: 255, g: 255, b: 255},
                dim: {r: 255, g: 255, b: 255, a: 0.28},
            });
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

        this._seek.setColors({
            fg: {r: fg.r, g: fg.g, b: fg.b},
            accent: {r: fg.r, g: fg.g, b: fg.b},
            dim: {r: fg.r, g: fg.g, b: fg.b, a: 0.30},
        });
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
        if (this._themeColor && w >= 2 && h >= 2) {
            const radius = Math.min(TILE_RADIUS, Math.min(w, h) / 2);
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

    _layoutChrome() {
        const w = Math.max(0, this.width);
        const h = Math.max(0, this.height);
        if (w < 1 || h < 1)
            return;

        this._tint.set_position(0, 0);
        this._tint.set_size(w, h);
        this._shell.set_position(0, 0);
        this._shell.set_size(w, h);
        this.set_child_below_sibling(this._tint, this._shell);
        this._tint.queue_repaint();

        const mode = this._resolveMode();
        this._mode = mode;
        for (const name of [
            'pulse-media-mode-compact',
            'pulse-media-mode-row',
            'pulse-media-mode-card',
            'pulse-media-mode-wide',
        ])
            this.remove_style_class_name(name);
        this.add_style_class_name(`pulse-media-mode-${mode}`);

        const pad = 10;
        const showText = mode === 'card' || mode === 'wide';
        const showSide = mode === 'row' || mode === 'card' || mode === 'wide';
        const showExtra = mode === 'wide';
        const showSeek = mode === 'wide';
        const hasSubtitle = showText && !!this._subtitle.text;

        this._title.visible = showText;
        this._subtitle.visible = hasSubtitle;
        this._prev.visible = showSide;
        this._next.visible = showSide;
        this._play.visible = true;
        this._shuffle.visible = showExtra && this._state?.shuffle !== null &&
            this._state?.shuffle !== undefined;
        this._loop.visible = showExtra && !!this._state?.loopStatus;
        this._seek.visible = showSeek;

        if (mode === 'compact') {
            // 1×2: big art + play only
            const playSize = 40;
            const gap = 10;
            const artSize = Math.min(h - 16, w - playSize - gap - pad * 2);
            const blockW = artSize + gap + playSize;
            const artX = Math.max(pad, (w - blockW) / 2);
            const artY = (h - artSize) / 2;
            this._placeArt(artSize, artX, artY);

            this._controls.set_size(playSize, playSize);
            this._controls.set_position(
                Math.round(artX + artSize + gap),
                Math.round((h - playSize) / 2));
            this._play.child.icon_size = 18;
        } else if (mode === 'row') {
            // 1×3 / 1×4: art + prev/play/next, no text
            const controlsW = 118;
            const gap = 12;
            const artSize = Math.min(h - 16, w - controlsW - gap - pad * 2);
            const blockW = artSize + gap + controlsW;
            const artX = Math.max(pad, (w - blockW) / 2);
            const artY = (h - artSize) / 2;
            this._placeArt(artSize, artX, artY);

            this._controls.set_size(controlsW, 36);
            this._controls.set_position(
                Math.round(artX + artSize + gap),
                Math.round((h - 36) / 2));
            this._play.child.icon_size = 17;
            this._prev.child.icon_size = 15;
            this._next.child.icon_size = 15;
        } else if (mode === 'card') {
            const artSize = Math.min(72, w - 28, Math.floor(h * 0.34));
            const textH = hasSubtitle ? 38 : 20;
            const controlsH = 36;
            const gap = 8;
            const blockH = artSize + gap + textH + gap + controlsH;
            let y = Math.max(8, (h - blockH) / 2);

            this._placeArt(artSize, (w - artSize) / 2, y);
            y += artSize + gap;

            this._title.set_position(14, Math.round(y));
            this._title.set_size(w - 28, 20);
            this._title.clutter_text?.set_line_alignment(Pango.Alignment.CENTER);
            this._title.x_align = Clutter.ActorAlign.CENTER;
            y += 20;

            if (hasSubtitle) {
                this._subtitle.set_position(14, Math.round(y));
                this._subtitle.set_size(w - 28, 18);
                this._subtitle.clutter_text?.set_line_alignment(Pango.Alignment.CENTER);
                this._subtitle.x_align = Clutter.ActorAlign.CENTER;
                y += 18;
            }
            y += gap;

            this._controls.set_size(w - 20, controlsH);
            this._controls.set_position(10, Math.round(y));
            this._play.child.icon_size = 18;
            this._prev.child.icon_size = 15;
            this._next.child.icon_size = 15;
        } else {
            // wide 4×2: centered content block
            const artSize = Math.min(100, h - 24);
            const colGap = 16;
            const rightW = Math.max(160, w - artSize - colGap - 32);
            const titleH = 22;
            const subH = hasSubtitle ? 18 : 0;
            const seekH = Math.max(WAVY_SEEK_HEIGHT, 40);
            const controlsH = 36;
            const innerGap = 6;
            const rightH = titleH + (subH ? subH + 4 : 0) + innerGap + seekH +
                innerGap + controlsH;
            const blockW = artSize + colGap + rightW;
            const blockH = Math.max(artSize, rightH);
            const blockX = Math.max(16, (w - blockW) / 2);
            const blockY = Math.max(8, (h - blockH) / 2);

            this._placeArt(artSize, blockX, blockY + (blockH - artSize) / 2);

            const rightX = blockX + artSize + colGap;
            let y = blockY + Math.max(0, (blockH - rightH) / 2);

            this._title.set_position(Math.round(rightX), Math.round(y));
            this._title.set_size(Math.round(rightW), titleH);
            this._title.clutter_text?.set_line_alignment(Pango.Alignment.LEFT);
            this._title.x_align = Clutter.ActorAlign.START;
            y += titleH;

            if (hasSubtitle) {
                y += 4;
                this._subtitle.set_position(Math.round(rightX), Math.round(y));
                this._subtitle.set_size(Math.round(rightW), subH);
                this._subtitle.clutter_text?.set_line_alignment(Pango.Alignment.LEFT);
                this._subtitle.x_align = Clutter.ActorAlign.START;
                y += subH;
            }
            y += innerGap;

            this._seek.set_position(Math.round(rightX), Math.round(y));
            this._seek.set_size(Math.round(rightW), seekH);
            this._seek.playing = !!this._state?.playing;
            y += seekH + innerGap;

            this._controls.set_size(Math.round(rightW), controlsH);
            this._controls.set_position(Math.round(rightX), Math.round(y));
            this._play.child.icon_size = 18;
            this._prev.child.icon_size = 15;
            this._next.child.icon_size = 15;
            this._shuffle.child.icon_size = 14;
            this._loop.child.icon_size = 14;
        }

        const hideSize = 16;
        this._hideButton.set_position(w - hideSize - 6, 6);
        this._hideButton.set_size(hideSize, hideSize);

        const midX = Math.round((w - HANDLE) / 2);
        const midY = Math.round((h - HANDLE) / 2);
        const inset = Math.round((HANDLE - DOT) / 2);
        this._handles.n.set_position(midX, -inset);
        this._handles.s.set_position(midX, h - HANDLE + inset);
        this._handles.e.set_position(w - HANDLE + inset, midY);
        this._handles.w.set_position(-inset, midY);

        for (const edge of Object.keys(this._handles))
            this.set_child_above_sibling(this._handles[edge], null);
        if (this._hideButton.visible)
            this.set_child_above_sibling(this._hideButton, null);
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
        return this._held || this._dragging || this._dragArmed ||
            this._resizing || this._resizeArmed;
    }

    _grabStage() {
        this._ungrabStage();
        try {
            this._grab = global.stage.grab(this);
        } catch (_e) {
            this._grab = null;
        }
        if (!this._stageCaptureId) {
            this._stageCaptureId = global.stage.connect(
                'captured-event',
                (_stage, event) => this._onStageCaptured(event));
        }
    }

    _ungrabStage() {
        try {
            this._grab?.dismiss();
        } catch (_e) {
            // already dismissed
        }
        this._grab = null;
        if (this._stageCaptureId) {
            global.stage.disconnect(this._stageCaptureId);
            this._stageCaptureId = 0;
        }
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
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return true;
        if (type === Clutter.EventType.BUTTON_PRESS)
            return event.get_button() === Clutter.BUTTON_PRIMARY;
        return false;
    }

    _isReleaseEvent(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL)
            return true;
        if (type === Clutter.EventType.BUTTON_RELEASE)
            return event.get_button() === Clutter.BUTTON_PRIMARY;
        return false;
    }

    _isStillHolding(event) {
        if (!this._held)
            return false;
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_UPDATE ||
            type === Clutter.EventType.TOUCH_BEGIN)
            return true;
        if (this._heldViaTouch)
            return true;
        try {
            return (event.get_state() & Clutter.ModifierType.BUTTON1_MASK) !== 0;
        } catch (_e) {
            return this._held;
        }
    }

    _onStageCaptured(event) {
        if (!this._gestureActive())
            return Clutter.EVENT_PROPAGATE;
        if (this._isReleaseEvent(event))
            return this._finishHoldGesture();
        const type = event.type();
        if (type === Clutter.EventType.MOTION ||
            type === Clutter.EventType.TOUCH_UPDATE)
            return this._onMotion(event);
        return Clutter.EVENT_PROPAGATE;
    }

    _onHandleTouch(edge, event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return this._onResizePress(edge, event);
        if (type === Clutter.EventType.TOUCH_UPDATE)
            return this._onMotion(event);
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL)
            return this._finishHoldGesture();
        return Clutter.EVENT_PROPAGATE;
    }

    _onPress(event) {
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        this._held = true;
        this._heldViaTouch = event.type() === Clutter.EventType.TOUCH_BEGIN;
        this._dragArmed = true;
        this._dragging = false;
        this._resizeArmed = false;
        this._resizing = false;
        this._resizeEdge = null;
        this._pressX = x;
        this._pressY = y;
        this._grabStage();
        return Clutter.EVENT_STOP;
    }

    _onResizePress(edge, event) {
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        this._held = true;
        this._heldViaTouch = event.type() === Clutter.EventType.TOUCH_BEGIN;
        this._dragArmed = false;
        this._dragging = false;
        this._resizeArmed = true;
        this._resizing = false;
        this._resizeEdge = edge;
        this._pressX = x;
        this._pressY = y;
        this._grabStage();
        return Clutter.EVENT_STOP;
    }

    _finishHoldGesture() {
        if (!this._gestureActive())
            return Clutter.EVENT_PROPAGATE;
        const wasResizing = this._resizing;
        const wasDragging = this._dragging;
        const [x, y] = global.get_pointer();
        this._held = false;
        this._heldViaTouch = false;
        this._dragArmed = false;
        this._dragging = false;
        this._resizeArmed = false;
        this._resizing = false;
        this._resizeEdge = null;
        this.remove_style_class_name('pulse-tile-dragging');
        this.remove_style_class_name('pulse-tile-resizing');
        this._ungrabStage();
        if (wasResizing)
            this.emit('resize-end');
        if (wasDragging)
            this.emit('drag-end', Math.round(x), Math.round(y));
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        if (event && !this._isReleaseEvent(event))
            return Clutter.EVENT_PROPAGATE;
        return this._finishHoldGesture();
    }

    _onMotion(event) {
        if (!this._editMode || !this._gestureActive())
            return Clutter.EVENT_PROPAGATE;
        if (!this._isStillHolding(event))
            return this._finishHoldGesture();

        const [x, y] = event.get_coords();
        const dist = Math.hypot(x - this._pressX, y - this._pressY);

        if (this._resizeArmed && !this._resizing) {
            if (dist < DRAG_THRESHOLD)
                return Clutter.EVENT_STOP;
            this._resizing = true;
            this.add_style_class_name('pulse-tile-resizing');
            this.emit('resize-begin', this._resizeEdge);
        }
        if (this._resizing && this._resizeEdge) {
            this.emit('resize-update',
                this._resizeEdge,
                Math.round(x - this._pressX),
                Math.round(y - this._pressY));
            return Clutter.EVENT_STOP;
        }

        if (this._dragArmed && !this._dragging) {
            if (dist < DRAG_THRESHOLD)
                return Clutter.EVENT_STOP;
            this._dragging = true;
            this.add_style_class_name('pulse-tile-dragging');
            this.emit('drag-begin', this);
        }
        if (this._dragging) {
            this.emit('drag-update', Math.round(x), Math.round(y));
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_STOP;
    }

    _onTouch(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return this._onPress(event);
        if (type === Clutter.EventType.TOUCH_UPDATE)
            return this._onMotion(event);
        if (type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL)
            return this._finishHoldGesture();
        return Clutter.EVENT_PROPAGATE;
    }
});
