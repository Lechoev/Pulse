// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {
    attachResizeHandles,
    placeHideButton,
    placeResizeHandles,
    raiseResizeHandles,
    syncEditChrome,
} from './editChrome.js';
import {getCell, tileRadius} from './grid.js';
import {
    SLIDER_DRAG_THRESHOLD,
    armTileDrag,
    armTileResize,
    eventHitsActor,
    eventHitsResize,
    finishHoldGesture,
    gestureActive,
    grabStage,
    handleHidePress,
    handleHoldMotion,
    handleTouchResize,
    isPrimaryPress,
    isReleaseEvent,
    isStillHolding,
    stageCapturedHold,
    ungrabStage,
} from './tileGesture.js';
import {contrastInk, hexToRgba} from './tileColors.js';

const DRAG_THRESHOLD = SLIDER_DRAG_THRESHOLD;
const FOLLOW_MS = 16;
const FOLLOW_DRAG_TAU = 28;
const FOLLOW_IDLE_TAU = 90;
const SCROLL_STEP = 0.05;

export const PulseSliderTile = GObject.registerClass({
    Signals: {
        'request-hide': {},
        'drag-begin': {param_types: [GObject.TYPE_OBJECT]},
        'drag-update': {param_types: [GObject.TYPE_INT, GObject.TYPE_INT]},
        'drag-end': {param_types: [GObject.TYPE_INT, GObject.TYPE_INT]},
        'resize-begin': {param_types: [GObject.TYPE_STRING]},
        'resize-update': {
            param_types: [GObject.TYPE_STRING, GObject.TYPE_INT, GObject.TYPE_INT],
        },
        'resize-end': {},
        'request-orientation': {},
        'color-pick': {},
    },
}, class PulseSliderTile extends St.Widget {
    _init({id, adapter, editMode = false, colSpan = 4, rowSpan = 1, orientation = 'horizontal'}) {
        super._init({
            style_class: 'pulse-slider-tile',
            layout_manager: new Clutter.FixedLayout(),
            x_expand: true,
            reactive: true,
            track_hover: true,
            clip_to_allocation: false,
        });

        this.tileId = id;
        this.kind = 'slider';
        this._adapter = adapter;
        this._fillColor = null;
        this._offColor = null;
        this._colorTargeted = false;
        this._colorTargetHex = null;
        this._colorHoverPreview = false;
        this._colorPickMode = false;
        this._colorPickState = 'on';
        this._chromeHadFill = false;
        this._chromeStyle = null;
        this._editMode = false;
        this._held = false;
        this._heldViaTouch = false;
        this._dragging = false;
        this._dragArmed = false;
        this._resizing = false;
        this._resizeArmed = false;
        this._resizeEdge = null;
        this._sliding = false;
        this._slideFromIcon = false;
        this._slideMoved = false;
        this._slidePressX = 0;
        this._slidePressY = 0;
        this._writing = false;
        this._orientation = orientation === 'vertical' ? 'vertical' : 'horizontal';
        this._colSpan = this._orientation === 'vertical'
            ? 1
            : Math.max(2, Math.min(4, colSpan || 4));
        this._rowSpan = this._orientation === 'vertical'
            ? Math.max(2, Math.min(4, rowSpan || 4))
            : 1;
        this._value = 0;
        this._shown = 0;
        this._followId = 0;
        this._followAt = 0;
        this._laidWidth = 0;
        this._laidHeight = 0;
        this._fillRadius = 0;
        this._grab = null;
        this._stageCaptureId = 0;
        this._pressX = 0;
        this._pressY = 0;

        this._fill = new St.Widget({
            style_class: 'pulse-slider-fill',
            reactive: false,
        });
        this.add_child(this._fill);

        this._iconButton = new St.Button({
            style_class: 'pulse-slider-icon-button',
            child: new St.Icon({
                style_class: 'pulse-slider-icon',
                icon_name: 'audio-volume-high-symbolic',
                icon_size: 22,
            }),
            reactive: false,
            can_focus: false,
            track_hover: false,
        });
        this._icon = this._iconButton.child;
        this._icon.reactive = false;
        this.add_child(this._iconButton);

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
            y_align: Clutter.ActorAlign.START,
        });
        this.add_child(this._hideButton);

        this._orientButton = new St.Button({
            style_class: 'pulse-slider-orient',
            child: new St.Label({
                style_class: 'pulse-slider-orient-label',
                text: '↕',
            }),
            visible: false,
            reactive: true,
            can_focus: true,
            accessible_name: 'Switch orientation',
        });
        this.add_child(this._orientButton);
        this._orientLabel = this._orientButton.child;
        attachResizeHandles(this);

        this.connect('notify::width', () => this._onSizeChanged());
        this.connect('notify::height', () => this._onSizeChanged());
        this.connect('notify::mapped', () => {
            if (this.mapped)
                this._paintFill();
            else
                this._stopFollow();
        });

        this._iconButton.connect('clicked', () => this._activateIcon());

        this._hideButton.connect('button-press-event', (_a, event) =>
            this._onHidePress(event));
        this._hideButton.connect('touch-event', (_a, event) =>
            this._onHidePress(event));
        this._orientButton.connect('button-press-event', (_a, event) =>
            this._onOrientPress(event));
        this._orientButton.connect('touch-event', (_a, event) =>
            this._onOrientPress(event));
        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('touch-event', (_a, event) => this._onTouch(event));
        this.connect('scroll-event', (_a, event) => this._onScroll(event));
        this.connect('notify::hover', () => this._syncEditChrome());
        this.connect('leave-event', () => {
            this._syncEditChrome();
            return Clutter.EVENT_PROPAGATE;
        });

        this._onAdapterState = state => this.applyState(state);
        this._adapter?.connect(this._onAdapterState);
        this.setEditMode(editMode);
        this.setMetrics();
        this._syncOrientIcon();
    }

    _cornerRadius(thickness = null) {
        const size = Number.isFinite(thickness) && thickness > 0
            ? thickness
            : Math.min(
                Math.max(1, this.width || getCell()),
                Math.max(1, this.height || getCell()));
        return Math.min(tileRadius(), Math.round(size / 2));
    }

    _applySliderRadius(thickness = null) {
        const radius = this._cornerRadius(thickness);
        const cell = getCell();
        if (this._appliedRadius !== radius || this._appliedRadiusCell !== cell ||
            this._appliedRadiusOrientation !== this._orientation ||
            this._appliedColorTarget !== this._colorTargeted ||
            this._appliedOffColor !== this._offColor) {
            this._appliedRadius = radius;
            this._appliedRadiusCell = cell;
            this._appliedRadiusOrientation = this._orientation;
            this._appliedColorTarget = this._colorTargeted;
            this._appliedOffColor = this._offColor;
            let style = this._orientation === 'vertical'
                ? `min-width: ${cell}px; min-height: ${cell}px; border-radius: ${radius}px;`
                : `min-height: ${cell}px; border-radius: ${radius}px;`;
            if (this._offColor)
                style += ` background-color: ${hexToRgba(this._offColor, 0.92)};`;
            if (this._colorTargeted)
                style += ' border: 2px solid rgba(255, 255, 255, 0.96);';
            const hasFill = !!this._offColor;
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
        if (this._fillRadius !== radius) {
            this._fillRadius = radius;
            this._applyFillChrome();
        }
        return radius;
    }

    setActiveColor(hex) {
        this._fillColor = hex || null;
        this._applyFillChrome();
        if (this._colorTargeted)
            this._colorTargetHex = hex || this._fillColor || '#ffffff';
        if (this._icon) {
            if (this._fillColor)
                this._icon.set_style(
                    `${this._iconStyleBase()} color: ${contrastInk(this._fillColor)};`);
            else
                this._icon.set_style(this._iconStyleBase());
        }
        if (this._colorTargeted) {
            this._appliedColorTarget = null;
            this._applySliderRadius();
        }
    }

    setOffColor(hex) {
        this._offColor = hex || null;
        this._appliedOffColor = null;
        this._appliedColorTarget = null;
        this._applySliderRadius();
    }

    setColorTarget(active, hex = null) {
        const next = !!active;
        const changed = this._colorTargeted !== next;
        this._colorTargeted = next;
        this._colorTargetHex = next ? (hex || this._fillColor || '#ffffff') : null;
        if (this._colorTargeted)
            this.add_style_class_name('pulse-tile-color-target');
        else
            this.remove_style_class_name('pulse-tile-color-target');
        this._appliedColorTarget = null;
        this._applySliderRadius();
        if (changed)
            this._syncColorTargetScale();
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

    _iconStyleBase() {
        const size = this._icon?.icon_size || 22;
        return `icon-size: ${size}px; width: ${size}px; height: ${size}px;`;
    }

    _applyFillChrome() {
        const radius = this._fillRadius || this._cornerRadius();
        let style = `border-radius: ${radius}px;`;
        if (this._fillColor)
            style += ` background-color: ${hexToRgba(this._fillColor, 1)};`;
        this._fill.set_style(style);
    }

    setMetrics() {
        const cell = getCell();
        this._applySliderRadius(cell);
        const button = Math.max(28, cell);
        if (this._icon) {
            const iconSize = Math.max(18, Math.round(button * 0.38));
            this._icon.icon_size = iconSize;
            let iconStyle =
                `icon-size: ${iconSize}px; width: ${iconSize}px; height: ${iconSize}px;`;
            if (this._fillColor)
                iconStyle += ` color: ${contrastInk(this._fillColor)};`;
            this._icon.set_style(iconStyle);
        }
        this._iconButton?.set_style(
            `width: ${button}px; height: ${button}px; border-radius: ${Math.round(button / 2)}px;`);
        this._paintFill();
        this._syncEditChrome();
    }

    setSpan(colSpan, rowSpan) {
        if ((colSpan || 1) <= 1 && (rowSpan || 1) >= 2)
            this._orientation = 'vertical';
        else if ((rowSpan || 1) <= 1)
            this._orientation = 'horizontal';
        if (this._orientation === 'vertical') {
            this._colSpan = 1;
            this._rowSpan = Math.max(2, Math.min(4, rowSpan || 2));
        } else {
            this._colSpan = Math.max(2, Math.min(4, colSpan || 4));
            this._rowSpan = 1;
        }
        this._syncOrientIcon();
        this._paintFill();
    }

    setOrientation(orientation) {
        this._orientation = orientation === 'vertical' ? 'vertical' : 'horizontal';
        this._syncOrientIcon();
        this.setMetrics();
    }

    _syncOrientIcon() {
        if (this._orientLabel)
            this._orientLabel.text = this._orientation === 'vertical' ? '↔' : '↕';
    }

    _syncEditChrome() {
        syncEditChrome(this);
        const show = !!this._editMode && !this._colorPickMode &&
            this.has_style_class_name('pulse-tile-chrome');
        if (this._orientButton) {
            this._orientButton.visible = show;
            this._orientButton.opacity = show ? 255 : 0;
            this._orientButton.reactive = show;
        }
    }

    setEditMode(editMode) {
        const next = !!editMode;
        if (this._sliding)
            this._endSlide();
        this._editMode = next;
        this._iconButton.reactive = false;
        this._icon.reactive = false;
        this._syncOrientIcon();
        this._syncEditChrome();
        if (this._editMode)
            this.add_style_class_name('pulse-tile-edit');
        else
            this.remove_style_class_name('pulse-tile-edit');
        if (!this._editMode)
            this._cancelGestures();
        else
            this._ungrabStage();
    }

    setColorPickMode(active, state = 'on') {
        const next = !!active;
        const nextState = state === 'off' ? 'off' : (state === 'live' ? 'live' : 'on');
        if (this._colorPickMode === next && this._colorPickState === nextState)
            return;
        this._colorPickMode = next;
        this._colorPickState = nextState;
        if (next)
            this._cancelGestures();
        if (!next)
            this.setColorHoverPreview(false);
        this._syncSliderOffPreview();
        this._syncEditChrome();
    }

    _syncSliderOffPreview() {
        const hideFill = this._colorPickMode && this._colorPickState === 'off';
        this._fill.opacity = hideFill ? 0 : 255;
    }

    applyState(state) {
        if (!state)
            return;

        this.visible = state.available !== false;
        if (state.iconName)
            this._icon.icon_name = state.iconName;

        if (typeof state.value === 'number' && !this._sliding && !this._writing)
            this._setValue(state.value, {notify: false, snap: !this.mapped});
    }

    _setValue(value, {notify = true, snap = false} = {}) {
        const next = Math.max(0, Math.min(1, value));
        const changed = Math.abs(next - this._value) > 0.0005;
        this._value = next;
        if (snap || this._sliding || !this.mapped) {
            this._shown = next;
            this._stopFollow();
            this._paintFill();
        } else if (changed || Math.abs(this._shown - this._value) > 0.0005) {
            this._ensureFollow();
        }
        if (!notify || !changed || this._editMode || this._writing)
            return;
        this._writing = true;
        try {
            this._adapter?.setValue(next);
        } finally {
            this._writing = false;
        }
    }

    _localPoint(event) {
        let x;
        let y;
        try {
            [x, y] = event.get_coords();
        } catch (_e) {
            [x, y] = global.get_pointer();
        }
        if (!Number.isFinite(x) || !Number.isFinite(y))
            [x, y] = global.get_pointer();
        try {
            const point = this.transform_stage_point(x, y);
            if (point && point.length >= 3 && Number.isFinite(point[1]) && Number.isFinite(point[2]))
                return point[0] === false ? null : [point[1], point[2]];
            if (point && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
                return [point[0], point[1]];
        } catch (_e) {
            // Fall through to the actor origin.
        }
        try {
            const [ax, ay] = this.get_transformed_position();
            if (Number.isFinite(ax) && Number.isFinite(ay))
                return [x - ax, y - ay];
        } catch (_e2) {
            // Pointer position is unavailable.
        }
        return null;
    }

    _valueFromEvent(event) {
        const local = this._localPoint(event);
        if (!local)
            return this._value;
        const [lx, ly] = local;
        const width = Math.max(1, this.width);
        const height = Math.max(1, this.height);
        const vertical = this._orientation === 'vertical' || height > width;
        if (vertical) {
            // The icon overlays the track and does not shorten it.
            // The top edge is 1, the bottom edge is 0.
            return Math.max(0, Math.min(1, 1 - ly / height));
        }
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
        const t = Math.max(0, Math.min(1, lx / width));
        return rtl ? 1 - t : t;
    }

    _pointInIcon(event) {
        const local = this._localPoint(event);
        if (!local || !this._iconButton)
            return false;
        const [lx, ly] = local;
        const x = this._iconButton.x;
        const y = this._iconButton.y;
        return lx >= x && lx <= x + this._iconButton.width &&
            ly >= y && ly <= y + this._iconButton.height;
    }

    _activateIcon() {
        if (this._editMode)
            return;
        if (typeof this._adapter?.toggleMute === 'function')
            this._adapter.toggleMute();
        else
            this._adapter?.openSettings?.();
    }

    _slideStillHeld(event) {
        const type = event?.type?.();
        if (type === Clutter.EventType.TOUCH_UPDATE ||
            type === Clutter.EventType.TOUCH_BEGIN)
            return true;
        // A motion event during an active slide still belongs to the drag.
        // Some pointer events arrive without BUTTON1_MASK, and ending the
        // slide there leaves the white fill short of the bottom.
        if (this._sliding)
            return true;
        try {
            return (event.get_state() & Clutter.ModifierType.BUTTON1_MASK) !== 0;
        } catch (_e) {
            return this._sliding;
        }
    }

    _onSizeChanged() {
        if (this.width === this._laidWidth && this.height === this._laidHeight)
            return;
        this._paintFill();
    }

    _ensureFollow() {
        if (this._followId || !this.mapped)
            return;
        this._followAt = GLib.get_monotonic_time();
        this._followId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOLLOW_MS, () => {
            if (!this.mapped) {
                this._followId = 0;
                return GLib.SOURCE_REMOVE;
            }
            const now = GLib.get_monotonic_time();
            const dt = Math.max(1, (now - this._followAt) / 1000);
            this._followAt = now;
            const tau = this._sliding ? FOLLOW_DRAG_TAU : FOLLOW_IDLE_TAU;
            const t = 1 - Math.exp(-dt / tau);
            this._shown += (this._value - this._shown) * t;
            if (Math.abs(this._value - this._shown) < 0.0015) {
                this._shown = this._value;
                this._paintFill();
                this._followId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._paintFill();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopFollow() {
        if (!this._followId)
            return;
        GLib.source_remove(this._followId);
        this._followId = 0;
    }

    _paintFill() {
        const width = this.width;
        const height = this.height;
        if (width < 2 || height < 2)
            return;

        this._laidWidth = width;
        this._laidHeight = height;

        const vertical = height > width ||
            (Math.abs(height - width) < 1 && this._orientation === 'vertical');
        const thickness = vertical ? width : height;
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
        this._applySliderRadius(thickness);

        const shown = this._shown >= 0.995 ? 1 : (this._shown <= 0.005 ? 0 : this._shown);
        this._iconButton.reactive = false;
        this._icon.reactive = false;
        // Keep the fill the size of the pill so its rounded ends stay inside
        // the track. A shorter rectangle squares off and spills past the curve.
        this._fill.set_position(0, 0);
        this._fill.set_size(width, height);
        this._fill.visible = shown > 0;
        if (shown <= 0 || shown >= 1) {
            this._fill.remove_clip();
        } else if (vertical) {
            const fillH = shown * height;
            this._fill.set_clip(0, height - fillH, width, fillH);
        } else {
            const fillW = shown * width;
            const fillX = rtl ? width - fillW : 0;
            this._fill.set_clip(fillX, 0, fillW, height);
        }
        if (vertical) {
            this._iconButton.set_position(0, height - thickness);
            this._iconButton.set_size(thickness, thickness);
        } else {
            const iconX = rtl ? width - thickness : 0;
            this._iconButton.set_position(iconX, 0);
            this._iconButton.set_size(thickness, thickness);
        }

        placeHideButton(this._hideButton, width);
        if (this._orientButton) {
            this._orientButton.set_size(18, 18);
            this._orientButton.set_position(-4, -9);
        }
        placeResizeHandles(this, width, height);
        this.set_child_above_sibling(this._iconButton, this._fill);
        raiseResizeHandles(this);
        if (this._orientButton)
            this.set_child_above_sibling(this._orientButton, null);
        if (this._hideButton)
            this.set_child_above_sibling(this._hideButton, null);
    }

    _watchSlide(enable) {
        if (enable) {
            if (this._stageCaptureId)
                return;
            this._stageCaptureId = global.stage.connect(
                'captured-event',
                (_stage, event) => this._onStageCaptured(event));
            return;
        }
        if (this._grab || this._gestureActive())
            return;
        if (this._stageCaptureId) {
            global.stage.disconnect(this._stageCaptureId);
            this._stageCaptureId = 0;
        }
    }

    _onSlidePress(event) {
        if (this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        this._sliding = true;
        this._slideFromIcon = this._pointInIcon(event);
        this._slideMoved = !this._slideFromIcon;
        const [x, y] = event.get_coords();
        this._slidePressX = x;
        this._slidePressY = y;
        this._watchSlide(true);
        if (this._slideMoved)
            this._setValue(this._valueFromEvent(event), {notify: true});
        return Clutter.EVENT_STOP;
    }

    _onSlideMotion(event) {
        if (!this._sliding)
            return Clutter.EVENT_PROPAGATE;
        if (!this._slideStillHeld(event) && event.type() === Clutter.EventType.MOTION) {
            this._endSlide();
            return Clutter.EVENT_STOP;
        }
        if (this._slideFromIcon && !this._slideMoved) {
            const [x, y] = event.get_coords();
            if (Math.hypot(x - this._slidePressX, y - this._slidePressY) < DRAG_THRESHOLD)
                return Clutter.EVENT_STOP;
            this._slideMoved = true;
        }
        this._setValue(this._valueFromEvent(event), {notify: true});
        return Clutter.EVENT_STOP;
    }

    _onSlideRelease(event) {
        if (event && !this._isReleaseEvent(event))
            return Clutter.EVENT_PROPAGATE;
        if (!this._sliding)
            return Clutter.EVENT_PROPAGATE;
        this._endSlide();
        return Clutter.EVENT_STOP;
    }

    _endSlide() {
        if (!this._sliding)
            return;
        const activateIcon = this._slideFromIcon && !this._slideMoved;
        this._sliding = false;
        this._slideFromIcon = false;
        this._slideMoved = false;
        this._watchSlide(false);
        if (activateIcon)
            this._activateIcon();
        this._shown = this._value;
        this._stopFollow();
        this._paintFill();
    }

    destroy() {
        this._stopFollow();
        this._cancelGestures();
        if (this._adapter && this._onAdapterState)
            this._adapter.disconnect(this._onAdapterState);
        this._onAdapterState = null;
        this._adapter = null;
        super.destroy();
    }

    _gestureActive() {
        return gestureActive(this);
    }

    _sliderGrabOptions() {
        return {
            keepCapture: this._sliding,
            syncPointer: 'if-grabbed',
        };
    }

    _grabStage() {
        grabStage(this, this._sliderGrabOptions());
    }

    _ungrabStage() {
        ungrabStage(this, this._sliderGrabOptions());
    }

    _cancelGestures() {
        this._held = false;
        this._heldViaTouch = false;
        this._dragging = false;
        this._dragArmed = false;
        this._resizing = false;
        this._resizeArmed = false;
        this._resizeEdge = null;
        this._sliding = false;
        this._slideFromIcon = false;
        this._slideMoved = false;
        this.remove_style_class_name('pulse-tile-dragging');
        this.remove_style_class_name('pulse-tile-resizing');
        this._ungrabStage();
        this._watchSlide(false);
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
        if (this._sliding) {
            if (this._isReleaseEvent(event))
                return this._onSlideRelease(event);
            const type = event.type();
            if (type === Clutter.EventType.MOTION ||
                type === Clutter.EventType.TOUCH_UPDATE)
                return this._onSlideMotion(event);
            if (this._isPrimaryPress(event))
                return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        }
        return stageCapturedHold(this, event);
    }

    _onHidePress(event) {
        return handleHidePress(this, event);
    }

    _onOrientPress(event) {
        if (!this._editMode || this._colorPickMode || !event)
            return Clutter.EVENT_PROPAGATE;
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL ||
            type === Clutter.EventType.TOUCH_UPDATE)
            return Clutter.EVENT_STOP;
        if (type === Clutter.EventType.BUTTON_PRESS &&
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        if (type !== Clutter.EventType.BUTTON_PRESS &&
            type !== Clutter.EventType.TOUCH_BEGIN)
            return Clutter.EVENT_PROPAGATE;
        this.emit('request-orientation');
        return Clutter.EVENT_STOP;
    }

    _eventHitsHide(event) {
        return eventHitsActor(event, this._hideButton);
    }

    _eventHitsOrient(event) {
        return eventHitsActor(event, this._orientButton);
    }

    _eventHitsResize(event) {
        return eventHitsResize(this, event);
    }

    _onHandleTouch(edge, event) {
        return handleTouchResize(this, edge, event);
    }

    _onResizePress(edge, event) {
        if (!this._editMode || this._colorPickMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        return armTileResize(this, edge, event);
    }

    _eventHitsIcon(event) {
        let actor = event?.get_source?.() ?? null;
        while (actor) {
            if (actor === this._iconButton)
                return true;
            actor = actor.get_parent?.() ?? null;
        }
        return false;
    }

    _onScroll(event) {
        if (this._editMode || !event)
            return Clutter.EVENT_PROPAGATE;
        let delta = 0;
        const dir = event.get_scroll_direction();
        if (dir === Clutter.ScrollDirection.UP)
            delta = SCROLL_STEP;
        else if (dir === Clutter.ScrollDirection.DOWN)
            delta = -SCROLL_STEP;
        else if (dir === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            delta = -dy * SCROLL_STEP;
        }
        if (!delta)
            return Clutter.EVENT_PROPAGATE;
        this._setValue(this._value + delta, {notify: true});
        return Clutter.EVENT_STOP;
    }

    _onPress(event) {
        if (this._colorPickMode) {
            if (this._isPrimaryPress(event))
                this.emit('color-pick');
            return Clutter.EVENT_STOP;
        }
        if (!this._editMode) {
            if (this._eventHitsHide(event) || this._eventHitsOrient(event))
                return Clutter.EVENT_PROPAGATE;
            return this._onSlidePress(event);
        }
        if (!this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._eventHitsHide(event) || this._eventHitsResize(event) ||
            this._eventHitsOrient(event))
            return Clutter.EVENT_STOP;
        return armTileDrag(this, event);
    }

    _finishHoldGesture() {
        return finishHoldGesture(this);
    }

    _onRelease(event) {
        if (event && !this._isReleaseEvent(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._sliding) {
            this._endSlide();
            return Clutter.EVENT_STOP;
        }
        return this._finishHoldGesture();
    }

    _onMotion(event) {
        if (this._sliding)
            return this._onSlideMotion(event);
        return handleHoldMotion(this, event, {threshold: DRAG_THRESHOLD});
    }

    _onTouch(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return this._onPress(event);
        if (type === Clutter.EventType.TOUCH_UPDATE) {
            if (this._sliding)
                return this._onSlideMotion(event);
            return this._onMotion(event);
        }
        if (type === Clutter.EventType.TOUCH_END || type === Clutter.EventType.TOUCH_CANCEL) {
            if (this._sliding) {
                this._endSlide();
                return Clutter.EVENT_STOP;
            }
            return this._finishHoldGesture();
        }
        return Clutter.EVENT_PROPAGATE;
    }
});
