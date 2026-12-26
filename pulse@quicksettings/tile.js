// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {
    animateAirplaneIcon,
    pulsePress,
} from './animation.js';
import {
    attachResizeHandles,
    placeHideButton,
    placeResizeHandles,
    raiseResizeHandles,
    syncEditChrome,
} from './editChrome.js';
import {getCell, getGap, tileRadius} from './grid.js';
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
    isSecondaryPress,
    isStillHolding,
    stageCapturedHold,
    ungrabStage,
} from './tileGesture.js';
import {contrastInk, hasTogglePreview, hexToRgba, lightenHex} from './tileColors.js';

const DRAG_THRESHOLD = TILE_DRAG_THRESHOLD;
const LONG_PRESS_MS = 520;
const CONTENT_ANIM_MS = 260;

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function clamp01(v) {
    return Math.max(0, Math.min(1, v));
}

export const PulseTile = GObject.registerClass({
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
        'request-menu': {},
        'color-pick': {},
    },
}, class PulseTile extends St.Widget {
    _init({id, kind, adapter, editMode = false, colSpan = 1, rowSpan = 1}) {
        super._init({
            style_class: `pulse-tile pulse-tile-${id}`,
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            x_expand: false,
            y_expand: false,
            clip_to_allocation: false,
        });

        this.tileId = id;
        this.kind = kind;
        this._adapter = adapter;
        this._editMode = false;
        this._colSpan = colSpan;
        this._rowSpan = rowSpan;
        this._checked = false;
        this._activeColor = null;
        this._offColor = null;
        this._colorTargeted = false;
        this._colorTargetHex = null;
        this._colorHoverPreview = false;
        this._colorPickMode = false;
        this._colorPickState = 'on';
        this._chromeHadFill = false;
        this._chromeStyle = null;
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
        this._titleText = '';
        this._subtitleText = '';
        this._longPressId = 0;
        this._longPressFired = false;
        this._suppressClick = false;
        this._contentMode = null;
        this._mergeHover = false;

        this._button = new St.Button({
            style_class: 'pulse-tile-button',
            can_focus: true,
            reactive: true,
            track_hover: true,
            accessible_role: Atk.Role.TOGGLE_BUTTON,
        });
        this.add_child(this._button);

        // Absolute content: icon stays in its 1×1 home cell; text docks right/below.
        this._icon = new St.Icon({
            style_class: 'pulse-tile-icon',
            icon_size: 36,
            reactive: false,
        });
        this.add_child(this._icon);

        this._textCol = new St.BoxLayout({
            style_class: 'pulse-tile-text',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: false,
            visible: false,
            opacity: 0,
        });
        this.add_child(this._textCol);

        this._titleLabel = new St.Label({
            style_class: 'pulse-tile-title',
            reactive: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._titleLabel.clutter_text.single_line_mode = true;
        this._textCol.add_child(this._titleLabel);

        this._subtitleLabel = new St.Label({
            style_class: 'pulse-tile-subtitle',
            reactive: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            visible: false,
        });
        this._subtitleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._subtitleLabel.clutter_text.single_line_mode = true;
        this._textCol.add_child(this._subtitleLabel);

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
        this.connect('notify::hover', () => {
            this._syncEditChrome();
            this._applyTileChrome();
        });
        this.connect('leave-event', () => {
            this._syncEditChrome();
            this._applyTileChrome();
            return Clutter.EVENT_PROPAGATE;
        });

        this._hideButton.connect('button-press-event', (_a, event) =>
            this._onHidePress(event));
        this._hideButton.connect('touch-event', (_a, event) =>
            this._onHidePress(event));
        this._button.connect('clicked', () => this._onClicked());
        this._button.connect('button-press-event', (_a, event) =>
            this._onContentPress(event));
        this._button.connect('button-release-event', (_a, event) =>
            this._onContentRelease(event));
        // St.Button clicks go through ClickGesture. Release events may never
        // reach button-release-event, so also drop the menu timer when the
        // button is no longer pressed.
        this._button.connect('notify::pressed', () => {
            if (!this._button.pressed)
                this._cancelLongPress();
        });
        this._button.connect('touch-event', (_a, event) =>
            this._onContentTouch(event));
        // GNOME maps right click, Menu key, and touchpad two-finger tap to popup-menu.
        this._button.connect('popup-menu', () => this._onPopupMenu());
        this.connect('popup-menu', () => this._onPopupMenu());

        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('touch-event', (_a, event) => this._onTouch(event));
        this.connect('notify::width', () => this._layoutChrome({animate: false}));
        this.connect('notify::height', () => this._layoutChrome({animate: false}));

        this._onAdapterState = state => this.applyState(state);
        this._adapter?.connect(this._onAdapterState);
        this.setEditMode(editMode);
        this.setSpan(colSpan, rowSpan);
        this._layoutChrome({animate: false});
    }

    set checked(value) {
        this._button.checked = !!value;
    }

    get checked() {
        return this._button.checked;
    }

    setSpan(colSpan, rowSpan) {
        this._colSpan = Math.max(1, colSpan || 1);
        this._rowSpan = Math.max(1, rowSpan || 1);
        this._updateIconSize();
        this._updateChevronVisibility();
        if (this._titleLabel?.clutter_text)
            this._layoutChrome({animate: this.mapped});
    }

    _liveSize() {
        const cell = getCell();
        const gap = getGap();
        const fallbackW = this._colSpan * cell + Math.max(0, this._colSpan - 1) * gap;
        const fallbackH = this._rowSpan * cell + Math.max(0, this._rowSpan - 1) * gap;
        return {
            w: this.width > 1 ? this.width : fallbackW,
            h: this.height > 1 ? this.height : fallbackH,
            cell,
            gap,
        };
    }

    /** 0 at 1-col width, 1 at 2-col width. Follows the live pixel size while resizing. */
    _spanProgress(size, cell, gap) {
        const two = cell * 2 + gap;
        if (two <= cell + 1)
            return size >= two ? 1 : 0;
        return clamp01((size - cell) / (two - cell));
    }

    _textReveal() {
        const {w, cell, gap} = this._liveSize();
        return this._spanProgress(w, cell, gap);
    }

    _rowReveal() {
        const {h, cell, gap} = this._liveSize();
        return this._spanProgress(h, cell, gap);
    }

    /** icon | row (text right) | stack (text below). */
    _resolveContentMode() {
        if (this._textReveal() < 0.5)
            return 'icon';
        if (this._rowReveal() < 0.5)
            return 'row';
        return 'stack';
    }

    _hasText() {
        return this._textReveal() > 0.01;
    }

    _canOpenMenu() {
        return this.kind === 'hybrid' && !this._editMode;
    }

    setMergeHover(active) {
        const next = !!active;
        if (this._mergeHover === next)
            return;
        this._mergeHover = next;
        if (next) {
            this.add_style_class_name('pulse-tile-merge-target');
            this.remove_all_transitions();
            this.set_pivot_point(0.5, 0.5);
            this.ease({
                scale_x: 1.04,
                scale_y: 1.04,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        } else {
            this.remove_style_class_name('pulse-tile-merge-target');
            this.remove_all_transitions();
            this.set_pivot_point(0.5, 0.5);
            this.ease({
                scale_x: 1,
                scale_y: 1,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }
    }

    _syncTextLabels() {
        this._titleLabel.text = this._titleText || '';
        const subtitle = this._subtitleText || '';
        this._subtitleLabel.text = subtitle;
        this._subtitleLabel.visible = subtitle.length > 0;
    }

    _updateChevronVisibility() {
        this.remove_style_class_name('pulse-tile-has-chevron');
    }

    _updateIconSize() {
        const {w, h, cell} = this._liveSize();
        const side = Math.min(w, h);
        const t = this._textReveal();
        const rowT = this._rowReveal();
        // Glyphs fill about half of a square tile so Wi-Fi, Bluetooth, and the rest stay readable.
        const compactRatio = rowT >= 0.5 ? 0.42 : 0.50;
        const wideRatio = rowT >= 0.5 ? 0.28 : 0.44;
        const ratio = lerp(compactRatio, wideRatio, t);
        const room = Math.max(24, (rowT >= 0.5 && t >= 0.5 ? cell : side) - 16);
        const size = Math.max(28, Math.min(room, Math.round(side * ratio)));
        this._icon.icon_size = size;
        let style = `icon-size: ${size}px; width: ${size}px; height: ${size}px;`;
        const fill = this._shownFillColor();
        if (fill)
            style += ` color: ${contrastInk(fill)};`;
        this._icon.set_style(style);
    }

    setActiveColor(hex) {
        this._activeColor = hex || null;
        this._applyTileChrome();
    }

    setOffColor(hex) {
        this._offColor = hex || null;
        this._applyTileChrome();
    }

    _shownFillColor() {
        if (this._shownChecked())
            return this._activeColor;
        return this._offColor;
    }

    setColorTarget(active, hex = null) {
        const next = !!active;
        const changed = this._colorTargeted !== next;
        this._colorTargeted = next;
        this._colorTargetHex = next ? (hex || this._activeColor || '#ffffff') : null;
        if (this._colorTargeted)
            this.add_style_class_name('pulse-tile-color-target');
        else
            this.remove_style_class_name('pulse-tile-color-target');
        if (changed)
            this._syncColorTargetScale();
        this._applyTileChrome();
    }

    setColorHoverPreview(active) {
        const next = !!active;
        if (this._colorHoverPreview === next)
            return;
        this._colorHoverPreview = next;
        this._syncColorTargetScale();
        this._applyTileChrome();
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

    _applyTileRadius() {
        this._applyTileChrome();
    }

    _applyTileChrome() {
        const radius = tileRadius();
        let style = `border-radius: ${radius}px;`;
        const fillColor = this._shownFillColor();
        if (fillColor) {
            const fill = this.hover || this._colorTargeted || this._colorHoverPreview
                ? lightenHex(fillColor, 0.08)
                : fillColor;
            style += ` background-color: ${hexToRgba(fill, 0.92)};`;
            const ink = contrastInk(fillColor);
            this._updateIconSize();
            this._titleLabel?.set_style(`color: ${ink};`);
            this._subtitleLabel?.set_style(`color: ${ink};`);
        } else {
            this._updateIconSize();
            this._titleLabel?.set_style(null);
            this._subtitleLabel?.set_style(null);
        }
        if (this._colorTargeted)
            style += ' border: 2px solid rgba(255, 255, 255, 0.96);';
        const hasFill = !!fillColor;
        if (!hasFill && this._chromeHadFill) {
            this.set_style(null);
            this._chromeStyle = null;
        }
        this._chromeHadFill = hasFill;
        if (this._chromeStyle !== style) {
            this._chromeStyle = style;
            this.set_style(style);
        }
        this._button?.set_style(`border-radius: ${radius}px;`);
    }

    setMetrics() {
        this._updateIconSize();
        this._applyTileChrome();
        this._layoutChrome({animate: false});
    }

    _easeActorBox(actor, {x, y, width = null, height = null, opacity = null, animate}) {
        if (!actor)
            return;
        const props = {};
        if (Number.isFinite(x))
            props.x = Math.round(x);
        if (Number.isFinite(y))
            props.y = Math.round(y);
        if (Number.isFinite(width))
            props.width = Math.round(width);
        if (Number.isFinite(height))
            props.height = Math.round(height);
        if (Number.isFinite(opacity))
            props.opacity = opacity;

        if (animate && actor.mapped) {
            actor.ease({
                ...props,
                duration: CONTENT_ANIM_MS,
                mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
            });
        } else {
            actor.remove_all_transitions();
            if (Number.isFinite(props.x) && Number.isFinite(props.y))
                actor.set_position(props.x, props.y);
            if (Number.isFinite(props.width) && Number.isFinite(props.height))
                actor.set_size(props.width, props.height);
            else if (Number.isFinite(props.width))
                actor.width = props.width;
            else if (Number.isFinite(props.height))
                actor.height = props.height;
            if (Number.isFinite(props.opacity))
                actor.opacity = props.opacity;
        }
    }

    _layoutChrome({animate = false} = {}) {
        if (!this._titleLabel?.clutter_text || !this._subtitleLabel?.clutter_text)
            return;

        const w = Math.max(0, this.width);
        const h = Math.max(0, this.height);
        if (w < 1 || h < 1)
            return;

        this._applyTileRadius();
        this._button.set_position(0, 0);
        this._button.set_size(w, h);

        const contentW = w;
        this._updateIconSize();

        const textT = this._textReveal();
        const rowT = this._rowReveal();
        const mode = this._resolveContentMode();
        this._contentMode = mode;
        this._syncTextLabels();

        for (const name of ['pulse-tile-mode-icon', 'pulse-tile-mode-row', 'pulse-tile-mode-stack'])
            this.remove_style_class_name(name);
        this.add_style_class_name(`pulse-tile-mode-${mode}`);

        const iconSize = this._icon.icon_size;
        // Home 1×1 cell: left-top of the tile.
        const cell = getCell();
        const homeW = Math.min(cell, contentW);
        const homeIconX = (homeW - iconSize) / 2;

        const iconModeX = (w - iconSize) / 2;
        const iconModeY = (h - iconSize) / 2;

        const rowIconX = homeIconX;
        const rowIconY = (h - iconSize) / 2;
        const rowTextX = rowIconX + iconSize + 12;
        const rowTextH = this._subtitleLabel.visible ? 36 : 20;
        const rowTextY = Math.max(0, (h - rowTextH) / 2);
        // Same right inset on every 2-col tile so title and subtitle share one edge.
        const rowPadRight = 12;
        const rowTextW = Math.max(0, contentW - rowTextX - rowPadRight);

        const stackGap = 8;
        const stackTextH = this._subtitleLabel.visible ? 36 : 20;
        const stackBlockH = iconSize + stackGap + stackTextH;
        const stackIconX = (w - iconSize) / 2;
        const stackIconY = Math.max(6, (h - stackBlockH) / 2);
        const stackPadX = 12;
        const stackTextX = stackPadX;
        const stackTextY = stackIconY + iconSize + stackGap;
        const stackTextW = Math.max(0, w - stackPadX * 2);

        const wideIconX = lerp(rowIconX, stackIconX, rowT);
        const wideIconY = lerp(rowIconY, stackIconY, rowT);
        const iconX = lerp(iconModeX, wideIconX, textT);
        const iconY = lerp(iconModeY, wideIconY, textT);

        const textX = lerp(rowTextX, stackTextX, rowT);
        const textY = lerp(rowTextY, stackTextY, rowT);
        const textW = lerp(rowTextW, stackTextW, rowT);
        const textH = lerp(rowTextH, stackTextH, rowT);
        const textOpacity = Math.round(textT * 255);
        const showText = textT > 0.01;

        const align = mode === 'stack' ? Pango.Alignment.CENTER : Pango.Alignment.LEFT;
        this._titleLabel.clutter_text.set_line_alignment(align);
        this._subtitleLabel.clutter_text.set_line_alignment(align);
        // FILL keeps both labels on the same locked width. START/CENTER
        // lets ellipsize collapse each label to its own short preferred size.
        this._titleLabel.x_align = Clutter.ActorAlign.FILL;
        this._subtitleLabel.x_align = Clutter.ActorAlign.FILL;

        this._easeActorBox(this._icon, {
            x: iconX,
            y: iconY,
            width: iconSize,
            height: iconSize,
            animate: false,
        });

        if (showText) {
            this._textCol.remove_all_transitions();
            this._textCol.visible = true;
            this._textCol.opacity = textOpacity;
            const lockedTextW = Math.round(textW);
            const lockedTextH = Math.round(textH);
            this._textCol.set_position(Math.round(textX), Math.round(textY));
            this._textCol.set_size(lockedTextW, lockedTextH);
            this._titleLabel.set_width(lockedTextW);
            this._subtitleLabel.set_width(lockedTextW);
        } else {
            this._textCol.remove_all_transitions();
            this._textCol.visible = false;
            this._textCol.opacity = 0;
        }

        placeHideButton(this._hideButton, w);
        placeResizeHandles(this, w, h);
        this._syncEditChrome();

        this.set_child_above_sibling(this._icon, null);
        if (this._textCol.visible)
            this.set_child_above_sibling(this._textCol, null);
        raiseResizeHandles(this);
        if (this._hideButton.visible)
            this.set_child_above_sibling(this._hideButton, null);
    }

    _syncEditChrome() {
        syncEditChrome(this);
    }

    /** Continue a hold that started on a group member and became this tile. */
    beginHeldDrag() {
        if (!this._editMode)
            return;
        const [x, y] = global.get_pointer();
        this._held = true;
        this._heldViaTouch = false;
        this._dragArmed = false;
        this._dragging = true;
        this._resizeArmed = false;
        this._resizing = false;
        this._pressX = x;
        this._pressY = y;
        this.add_style_class_name('pulse-tile-dragging');
        this._grabStage();
    }

    setEditMode(editMode) {
        this._editMode = !!editMode;
        this._updateChevronVisibility();
        this._button.reactive = !this._editMode;
        this._syncEditChrome();

        if (this._editMode)
            this.add_style_class_name('pulse-tile-edit');
        else
            this.remove_style_class_name('pulse-tile-edit');

        this._layoutChrome({animate: false});

        if (!this._editMode) {
            this.setMergeHover(false);
            this._cancelGestures();
        }
        this._syncShownChecked();
    }

    _shownChecked() {
        if (this._colorPickMode && this._colorPickState !== 'live' &&
            hasTogglePreview(this.tileId))
            return this._colorPickState !== 'off';
        return !!this._checked;
    }

    _syncShownChecked() {
        const shown = this._shownChecked();
        this.checked = shown;
        if (shown)
            this.add_style_class_name('pulse-tile-on');
        else
            this.remove_style_class_name('pulse-tile-on');
        this._applyTileChrome();
    }

    setColorPickMode(active, state = 'on') {
        const next = !!active;
        const nextState = next && state === 'off'
            ? 'off'
            : (next && state === 'live' ? 'live' : 'on');
        if (this._colorPickMode === next && this._colorPickState === nextState)
            return;
        this._colorPickMode = next;
        this._colorPickState = nextState;
        if (next)
            this._cancelGestures();
        if (!next)
            this.setColorHoverPreview(false);
        this._syncEditChrome();
        this._syncShownChecked();
    }

    applyState(state) {
        if (!state)
            return;

        const wasChecked = this._checked;
        this._checked = !!state.checked;
        this.visible = state.available !== false;

        if (state.iconName)
            this._icon.icon_name = state.iconName;

        this._titleText = state.title || '';
        this._subtitleText = state.subtitle || '';
        this._button.accessible_name = this._subtitleText
            ? `${this._titleText}: ${this._subtitleText}`
            : this._titleText;
        this._syncTextLabels();
        this._syncShownChecked();

        if (this.tileId === 'airplane' && wasChecked !== this._checked && this.mapped)
            animateAirplaneIcon(this._icon, this._checked);
    }

    destroy() {
        this._cancelLongPress();
        this._cancelGestures();
        if (this._adapter && this._onAdapterState)
            this._adapter.disconnect(this._onAdapterState);
        this._onAdapterState = null;
        this._adapter = null;
        super.destroy();
    }

    _cancelLongPress() {
        if (this._longPressId) {
            GLib.source_remove(this._longPressId);
            this._longPressId = 0;
        }
    }

    _armLongPress() {
        this._cancelLongPress();
        this._longPressFired = false;
        // Long-press still opens the detail sheet on hybrid tiles.
        if (!this._canOpenMenu())
            return;
        this._longPressId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LONG_PRESS_MS, () => {
            this._longPressId = 0;
            this._longPressFired = true;
            this._suppressClick = true;
            this.emit('request-menu');
            return GLib.SOURCE_REMOVE;
        });
    }

    _onContentPress(event) {
        if (this._editMode)
            return Clutter.EVENT_PROPAGATE;
        if (this._isSecondaryPress(event))
            return this._openMenuFromPress();
        if (!this._isPrimaryPress(event) &&
            event.type() !== Clutter.EventType.BUTTON_PRESS &&
            event.type() !== Clutter.EventType.TOUCH_BEGIN)
            return Clutter.EVENT_PROPAGATE;
        if (event.type() === Clutter.EventType.BUTTON_PRESS &&
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        if (!this._longPressFired)
            this._suppressClick = false;
        this._armLongPress();
        return Clutter.EVENT_PROPAGATE;
    }

    _onContentRelease(_event) {
        this._cancelLongPress();
        return Clutter.EVENT_PROPAGATE;
    }

    _onContentTouch(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return this._onContentPress(event);
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL)
            return this._onContentRelease(event);
        return Clutter.EVENT_PROPAGATE;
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

    _gestureActive() {
        return gestureActive(this);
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

    _isSecondaryPress(event) {
        return isSecondaryPress(event);
    }

    _openMenuFromPress() {
        if (!this._canOpenMenu())
            return Clutter.EVENT_PROPAGATE;
        this._cancelLongPress();
        this._suppressClick = true;
        this.emit('request-menu');
        return Clutter.EVENT_STOP;
    }

    _onPopupMenu() {
        if (!this._canOpenMenu())
            return Clutter.EVENT_PROPAGATE;
        this._cancelLongPress();
        this._suppressClick = true;
        this.emit('request-menu');
        return Clutter.EVENT_STOP;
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

    _onClicked() {
        // A completed click must kill the pending menu timer. Otherwise a
        // missed release leaves the timeout armed, the tile toggles, and the
        // hybrid sheet jumps open afterwards.
        this._cancelLongPress();
        if (this._editMode || this._gestureActive())
            return;
        if (this._suppressClick || this._longPressFired) {
            this._suppressClick = false;
            this._longPressFired = false;
            return;
        }
        pulsePress(this);
        this._adapter?.activate();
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
        if (!this._editMode) {
            if (this._isSecondaryPress(event))
                return this._openMenuFromPress();
            return Clutter.EVENT_PROPAGATE;
        }
        if (!this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._eventHitsHide(event) || this._eventHitsResize(event))
            return Clutter.EVENT_STOP;

        return armTileDrag(this, event);
    }

    _onResizePress(edge, event) {
        if (!this._editMode || this._colorPickMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;

        // Only arm. Real resize starts after hold+move. Click does nothing.
        return armTileResize(this, edge, event);
    }

    _finishHoldGesture() {
        return finishHoldGesture(this);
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
