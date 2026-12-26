// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {placeHideButton, syncEditChrome} from './editChrome.js';
import {tileRadius} from './grid.js';
import {
    TILE_DRAG_THRESHOLD,
    armTileDrag,
    armTileResize,
    eventHitsActor,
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
import {contrastInk, hasTogglePreview, hexToRgb, hexToRgba} from './tileColors.js';

const DRAG_THRESHOLD = TILE_DRAG_THRESHOLD;
const EXTRACT_THRESHOLD = 18;
const LAYOUT_MS = 260;

/**
 * Groups are only 2×1 (2 icons in a row) or 2×2 (up to 4 in a square grid).
 */
function chooseGrid(count, _colSpan, rowSpan) {
    if (rowSpan <= 1)
        return {cols: Math.max(1, Math.min(2, count)), rows: 1};
    return {cols: 2, rows: 2};
}

/**
 * Combined tile that hosts several member toggles as evenly spaced icons.
 */
export const PulseGroupTile = GObject.registerClass({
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
        'request-activate-member': {param_types: [GObject.TYPE_STRING]},
        'request-extract-member': {param_types: [GObject.TYPE_STRING]},
        'request-menu': {param_types: [GObject.TYPE_STRING]},
        'color-hover': {param_types: [GObject.TYPE_STRING]},
        'color-pick': {param_types: [GObject.TYPE_STRING]},
    },
}, class PulseGroupTile extends St.Widget {
    _init({id, members = [], adapters = new Map(), editMode = false, colSpan = 2, rowSpan = 1}) {
        super._init({
            style_class: 'pulse-tile pulse-tile-group',
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            clip_to_allocation: false,
        });

        this.tileId = id;
        this.kind = 'group';
        this._members = [...members];
        this._adapters = adapters;
        this._editMode = false;
        this._colSpan = colSpan;
        this._rowSpan = rowSpan;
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
        this._extractArmed = null;
        this._mergeHover = false;
        this._memberButtons = new Map();
        this._memberColors = new Map();
        this._colorTargetMember = null;
        this._colorTargetHex = null;
        this._colorTargetAll = false;
        this._colorHoverMember = null;
        this._colorPickMode = false;
        this._colorPickState = 'on';
        this._offColor = null;
        this._chromeHadFill = false;
        this._chromeStyle = null;
        this._groupColorTargeted = false;
        this._groupHoverPreview = false;
        this._adapterHandlers = [];

        this._button = new St.Button({
            style_class: 'pulse-tile-button',
            can_focus: true,
            reactive: true,
            track_hover: true,
            accessible_role: Atk.Role.PANEL,
        });
        this.add_child(this._button);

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

        this.connect('notify::hover', () => {
            this._syncEditChrome();
            this._applyGroupChrome();
        });
        this.connect('leave-event', () => {
            this._syncEditChrome();
            return Clutter.EVENT_PROPAGATE;
        });

        this._hideButton.connect('button-press-event', (_a, event) =>
            this._onHidePress(event));
        this._hideButton.connect('touch-event', (_a, event) =>
            this._onHidePress(event));
        this._button.connect('clicked', () => {
            if (this._editMode || this._gestureActive() || this._extractArmed)
                return;
            const first = this._members[0];
            if (first)
                this.emit('request-activate-member', first);
        });

        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('touch-event', (_a, event) => this._onTouch(event));
        this.connect('notify::width', () => this._layoutChrome({animate: false}));
        this.connect('notify::height', () => this._layoutChrome({animate: false}));
        this.connect('notify::mapped', () => {
            if (this.mapped)
                this._refreshMemberIcons();
        });

        this._syncMembers(this._members, {animate: false, adapters});
        this.setEditMode(editMode);
        this.setSpan(colSpan, rowSpan);
        this._layoutChrome({animate: false});
    }

    get members() {
        return [...this._members];
    }

    setMembers(members, adapters = null) {
        this._syncMembers(members, {
            animate: this.mapped,
            adapters: adapters ?? this._adapters,
        });
        this._layoutChrome({animate: this.mapped});
    }

    getMemberRect(memberId) {
        const button = this._memberButtons.get(memberId);
        if (!button)
            return null;
        return {
            x: button.x,
            y: button.y,
            width: button.width,
            height: button.height,
        };
    }

    playAppear() {
        this.set_pivot_point(0.5, 0.5);
        for (const button of this._memberButtons.values()) {
            button.remove_all_transitions();
            button.set_pivot_point(0.5, 0.5);
            button.opacity = 0;
            button.scale_x = 0.72;
            button.scale_y = 0.72;
            button.ease({
                opacity: 255,
                scale_x: 1,
                scale_y: 1,
                duration: 320,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }
    }

    setSpan(colSpan, rowSpan) {
        this._colSpan = Math.max(1, colSpan || 1);
        this._rowSpan = Math.max(1, rowSpan || 1);
        this._layoutChrome({animate: this.mapped});
    }

    setMetrics() {
        this._applyTileRadius();
        this._layoutChrome({animate: false});
    }

    setMemberColor(memberId, hex) {
        if (hex)
            this._memberColors.set(memberId, hex);
        else
            this._memberColors.delete(memberId);
        const button = this._memberButtons.get(memberId);
        this._applyMemberChrome(button);
    }

    setGroupOffColor(hex) {
        this._offColor = hex || null;
        this._applyGroupChrome();
    }

    hostMemberId() {
        return this._members[0] ?? null;
    }

    _memberShownChecked(memberId) {
        if (this._colorPickMode && this._colorPickState === 'off' &&
            hasTogglePreview(memberId))
            return false;
        if (this._colorPickMode && this._colorPickState === 'on' &&
            hasTogglePreview(memberId))
            return true;
        const state = this._adapters.get(memberId)?.getState?.() ?? {};
        return !!state.checked;
    }

    _groupShowsOffFill() {
        return !!this._offColor && this._members.length > 0;
    }

    _applyGroupChrome() {
        const radius = tileRadius();
        let style = `border-radius: ${radius}px;`;
        if (this._groupShowsOffFill())
            style += ` background-color: ${hexToRgba(this._offColor, 0.92)};`;
        if (this._groupColorTargeted)
            style += ' border: 2px solid rgba(255, 255, 255, 0.96);';
        const hasFill = this._groupShowsOffFill();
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

    _colorsClose(a, b) {
        if (!a || !b)
            return false;
        const left = hexToRgb(a);
        const right = hexToRgb(b);
        const dr = left.r - right.r;
        const dg = left.g - right.g;
        const db = left.b - right.b;
        return (dr * dr + dg * dg + db * db) < 48 * 48;
    }

    _memberGlowHex(memberId) {
        const hex = this._memberColors.get(memberId) || null;
        if (!hex)
            return null;
        if (this._groupShowsOffFill() && this._colorsClose(hex, this._offColor))
            return contrastInk(this._offColor).startsWith('rgba(255')
                ? '#ffffff'
                : '#121216';
        return hex;
    }

    _applyMemberChrome(button) {
        if (!button || !this.get_stage())
            return;
        const hex = this._memberGlowHex(button._pulseMemberId);
        const glow = button._pulseGlow;
        if (glow) {
            const radius = Math.round(Math.max(button.width, button.height, 22) / 2);
            glow.set_style(hex
                ? `border-radius: ${radius}px; background-color: ${hexToRgba(hex, 1)};`
                : null);
        }
        const targeted = this._colorTargetAll
            ? !!button._pulseChecked && hasTogglePreview(button._pulseMemberId)
            : this._colorTargetMember === button._pulseMemberId;
        const preview = this._colorHoverMember === button._pulseMemberId;
        const lifted = targeted || preview;
        const wasLifted = !!button._pulseColorLifted;
        button._pulseColorLifted = lifted;
        if (targeted) {
            button.set_style('border: 2px solid rgba(255, 255, 255, 0.96);');
            button.add_style_class_name('pulse-tile-color-target');
        } else {
            button.set_style(null);
            button.remove_style_class_name('pulse-tile-color-target');
        }
        if (wasLifted !== lifted) {
            button.remove_all_transitions();
            button.set_pivot_point(0.5, 0.5);
            const scale = lifted ? 1.08 : 1;
            button.ease({
                scale_x: scale,
                scale_y: scale,
                duration: 160,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }
        const icon = button._pulseIcon;
        if (!icon)
            return;
        const size = icon.icon_size || 28;
        let style = `icon-size: ${size}px; width: ${size}px; height: ${size}px;`;
        if (hex && button._pulseChecked)
            style += ` color: ${contrastInk(hex)};`;
        else if (this._groupShowsOffFill())
            style += ` color: ${contrastInk(this._offColor)};`;
        icon.set_style(style);
    }

    setColorTarget(memberId, hex = null) {
        this._colorTargetAll = false;
        this._colorTargetMember = memberId || null;
        this._colorTargetHex = memberId ? (hex || this._memberColors.get(memberId) || '#ffffff') : null;
        for (const button of this._memberButtons.values())
            this._applyMemberChrome(button);
    }

    setColorTargetAll(active) {
        this._colorTargetAll = !!active;
        this._colorTargetMember = null;
        this._colorTargetHex = null;
        for (const button of this._memberButtons.values())
            this._applyMemberChrome(button);
    }

    setColorHoverPreview(memberId) {
        const next = memberId || null;
        if (this._colorHoverMember === next)
            return;
        this._colorHoverMember = next;
        for (const button of this._memberButtons.values())
            this._applyMemberChrome(button);
    }

    _applyTileRadius() {
        this._applyGroupChrome();
    }

    setEditMode(editMode) {
        this._editMode = !!editMode;
        this._button.reactive = !this._editMode;
        this._syncEditChrome();

        for (const button of this._memberButtons.values())
            button.reactive = true;

        if (this._editMode)
            this.add_style_class_name('pulse-tile-edit');
        else
            this.remove_style_class_name('pulse-tile-edit');

        this._layoutChrome({animate: false});
        if (!this._editMode) {
            this.setMergeHover(false);
            this._cancelGestures();
        }
        this._refreshMemberIcons();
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
        if (!next) {
            this.setColorHoverPreview(null);
            this.setGroupHoverPreview(false);
            this.setGroupColorTarget(false);
        }
        this._syncEditChrome();
        this._refreshMemberIcons();
    }

    setGroupColorTarget(active) {
        const next = !!active;
        const changed = this._groupColorTargeted !== next;
        this._groupColorTargeted = next;
        if (next)
            this.add_style_class_name('pulse-tile-color-target');
        else
            this.remove_style_class_name('pulse-tile-color-target');
        if (changed)
            this._syncGroupColorScale();
        this._applyGroupChrome();
    }

    setGroupHoverPreview(active) {
        const next = !!active;
        if (this._groupHoverPreview === next)
            return;
        this._groupHoverPreview = next;
        this._syncGroupColorScale();
        this._applyGroupChrome();
    }

    _syncGroupColorScale() {
        this.remove_all_transitions();
        this.set_pivot_point(0.5, 0.5);
        const scale = this._groupColorTargeted || this._groupHoverPreview ? 1.04 : 1;
        this.ease({
            scale_x: scale,
            scale_y: scale,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
        if (this._groupColorTargeted || this._groupHoverPreview)
            this.get_parent()?.set_child_above_sibling(this, null);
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

    applyState(_state) {
        this._refreshMemberIcons();
    }

    refresh() {
        this._refreshMemberIcons();
    }

    destroy() {
        this._disconnectAdapters();
        this._cancelGestures();
        super.destroy();
    }

    _sameMembers(a, b) {
        if (a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i])
                return false;
        }
        return true;
    }

    _syncMembers(members, {animate = false, adapters = null} = {}) {
        const next = [...members];
        if (adapters)
            this._adapters = adapters;

        const prev = this._members;
        const unchanged = this._sameMembers(prev, next) &&
            next.every(id => this._memberButtons.has(id));
        this._members = next;

        if (unchanged) {
            this._reconnectAdapters();
            this._refreshMemberIcons();
            return;
        }

        this._disconnectAdapters();

        const keep = new Set(next);
        for (const [id, button] of this._memberButtons) {
            if (keep.has(id))
                continue;
            this._memberButtons.delete(id);
            if (animate && button.mapped) {
                button.remove_all_transitions();
                button.ease({
                    opacity: 0,
                    scale_x: 0.7,
                    scale_y: 0.7,
                    duration: 160,
                    mode: Clutter.AnimationMode.EASE_IN_CUBIC,
                    onComplete: () => button.destroy(),
                });
            } else {
                button.destroy();
            }
        }

        for (const memberId of next) {
            if (this._memberButtons.has(memberId))
                continue;
            const button = this._createMemberButton(memberId);
            this.add_child(button);
            this._memberButtons.set(memberId, button);
            if (animate) {
                button.opacity = 0;
                button.scale_x = 0.7;
                button.scale_y = 0.7;
                button.set_pivot_point(0.5, 0.5);
            }
        }

        this._reconnectAdapters();
        this._button.accessible_name = this._members.join(', ');
        this._refreshMemberIcons();
    }

    _createMemberButton(memberId) {
        const adapter = this._adapters.get(memberId);
        const state = adapter?.getState?.() ?? {};

        const shell = new St.Widget({
            style_class: 'pulse-tile-group-member-shell',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
            reactive: false,
        });

        const glow = new St.Widget({
            style_class: `pulse-tile-group-glow pulse-tile-group-glow-${memberId}`,
            x_expand: true,
            y_expand: true,
            opacity: 0,
            reactive: false,
        });
        shell.add_child(glow);

        const icon = new St.Icon({
            style_class: 'pulse-tile-group-icon',
            icon_name: state.iconName || 'applications-system-symbolic',
            icon_size: 28,
            reactive: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        shell.add_child(icon);

        const button = new St.Button({
            style_class: 'pulse-tile-group-member',
            child: shell,
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_name: state.title || memberId,
        });
        button._pulseMemberId = memberId;
        button._pulseIcon = icon;
        button._pulseGlow = glow;
        button._pulseChecked = false;
        button.connect('clicked', () => {
            if (this._colorPickMode) {
                this.emit('color-pick', memberId);
                return;
            }
            if (this._editMode)
                return;
            this.emit('request-activate-member', memberId);
        });
        button.connect('notify::hover', () => {
            this.emit('color-hover', memberId);
        });
        button.connect('button-press-event', (_a, event) =>
            this._onMemberPress(memberId, event));
        button.connect('popup-menu', () => this._onMemberPopupMenu(memberId));
        button.connect('touch-event', (_a, event) => {
            const type = event.type();
            if (type === Clutter.EventType.TOUCH_BEGIN)
                return this._onMemberPress(memberId, event);
            if (type === Clutter.EventType.TOUCH_UPDATE)
                return this._onMotion(event);
            if (type === Clutter.EventType.TOUCH_END ||
                type === Clutter.EventType.TOUCH_CANCEL)
                return this._finishHoldGesture();
            return Clutter.EVENT_PROPAGATE;
        });
        return button;
    }

    _reconnectAdapters() {
        this._disconnectAdapters();
        for (const memberId of this._members) {
            const adapter = this._adapters.get(memberId);
            if (!adapter?.connect)
                continue;
            const handler = () => this._refreshMemberIcons();
            adapter.connect(handler);
            this._adapterHandlers.push([adapter, handler]);
        }
    }

    _disconnectAdapters() {
        for (const [adapter, handler] of this._adapterHandlers) {
            try {
                adapter.disconnect?.(handler);
            } catch (_e) {
                // gone
            }
        }
        this._adapterHandlers = [];
    }

    _refreshMemberIcons() {
        // Group chrome stays neutral; only member glows reflect active state.
        this.remove_style_class_name('pulse-tile-on');

        for (const memberId of this._members) {
            const button = this._memberButtons.get(memberId);
            if (!button)
                continue;
            const adapter = this._adapters.get(memberId);
            const state = adapter?.getState?.() ?? {};
            if (button._pulseIcon && state.iconName)
                button._pulseIcon.icon_name = state.iconName;
            button.accessible_name = state.title || memberId;

            const checked = this._memberShownChecked(memberId);
            if (checked)
                button.add_style_class_name('pulse-tile-group-member-on');
            else
                button.remove_style_class_name('pulse-tile-group-member-on');

            this._setMemberGlow(button, checked, this.mapped);
            this._applyMemberChrome(button);
        }
        this._applyGroupChrome();
    }

    _setMemberGlow(button, checked, animate = true) {
        const glow = button?._pulseGlow;
        if (!glow)
            return;

        const was = !!button._pulseChecked;
        button._pulseChecked = checked;
        const target = checked ? 255 : 0;

        if (!animate || !glow.mapped || was === checked) {
            glow.remove_all_transitions();
            glow.opacity = target;
            return;
        }

        glow.remove_all_transitions();
        glow.ease({
            opacity: target,
            duration: 220,
            mode: checked
                ? Clutter.AnimationMode.EASE_OUT_CUBIC
                : Clutter.AnimationMode.EASE_IN_CUBIC,
        });
    }

    _layoutChrome({animate = false} = {}) {
        const w = Math.max(0, this.width);
        const h = Math.max(0, this.height);
        if (w < 1 || h < 1)
            return;

        this._applyTileRadius();
        this._button.set_position(0, 0);
        this._button.set_size(w, h);

        const pad = Math.max(6, Math.round(Math.min(12, Math.min(w, h) * 0.12)));
        const areaW = Math.max(0, w - pad * 2);
        const areaH = Math.max(0, h - pad * 2);
        const count = this._members.length;
        const {cols, rows} = chooseGrid(count, this._colSpan, this._rowSpan);

        const cellW = areaW / Math.max(1, cols);
        const cellH = areaH / Math.max(1, rows);
        let circleSize = Math.floor(Math.min(cellW, cellH) * 0.78);
        circleSize = Math.max(22, Math.min(52, circleSize));
        let iconSize = Math.floor(circleSize * 0.62);
        iconSize = Math.max(Math.min(22, circleSize - 6), iconSize);

        for (let i = 0; i < count; i++) {
            const memberId = this._members[i];
            const button = this._memberButtons.get(memberId);
            if (!button)
                continue;

            const c = i % cols;
            const r = Math.floor(i / cols);
            const x = pad + c * cellW + (cellW - circleSize) / 2;
            const y = pad + r * cellH + (cellH - circleSize) / 2;

            if (button._pulseGlow)
                button._pulseGlow.set_size(circleSize, circleSize);
            if (button._pulseIcon) {
                button._pulseIcon.icon_size = iconSize;
                this._applyMemberChrome(button);
            }

            button.set_pivot_point(0.5, 0.5);
            const appearing = button.opacity < 250 || button.scale_x < 0.99;
            if (animate && button.mapped) {
                button.ease({
                    x: Math.round(x),
                    y: Math.round(y),
                    width: circleSize,
                    height: circleSize,
                    opacity: 255,
                    scale_x: 1,
                    scale_y: 1,
                    duration: LAYOUT_MS,
                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                });
            } else {
                // Keep an in-flight appear fade. Width notifies fire while the
                // group tile itself is easing, and a hard opacity reset would
                // make the new icons pop in.
                if (!appearing)
                    button.remove_all_transitions();
                button.set_position(Math.round(x), Math.round(y));
                button.set_size(circleSize, circleSize);
                if (!appearing) {
                    button.opacity = 255;
                    button.scale_x = 1;
                    button.scale_y = 1;
                }
            }

            this._setMemberGlow(button, !!button._pulseChecked, false);
            this.set_child_above_sibling(button, null);
        }

        placeHideButton(this._hideButton, w);
        this._syncEditChrome();
        if (this._hideButton.visible)
            this.set_child_above_sibling(this._hideButton, null);
    }

    _syncEditChrome() {
        syncEditChrome(this, {showResize: false});
    }

    _memberHasMenu(memberId) {
        const adapter = this._adapters.get(memberId);
        if (!adapter)
            return false;
        if (adapter.getMenuToggle?.()?.menu)
            return true;
        return !!adapter.getMenuItems?.()?.length;
    }

    _isSecondaryPress(event) {
        return isSecondaryPress(event);
    }

    _onMemberPopupMenu(memberId) {
        if (this._editMode || !this._memberHasMenu(memberId))
            return Clutter.EVENT_PROPAGATE;
        this.emit('request-menu', memberId);
        return Clutter.EVENT_STOP;
    }

    _onMemberPress(memberId, event) {
        if (this._colorPickMode) {
            if (this._isPrimaryPress(event))
                this.emit('color-pick', memberId);
            return Clutter.EVENT_STOP;
        }
        if (!this._editMode && this._isSecondaryPress(event)) {
            if (!this._memberHasMenu(memberId))
                return Clutter.EVENT_PROPAGATE;
            this.emit('request-menu', memberId);
            return Clutter.EVENT_STOP;
        }
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;

        const [x, y] = event.get_coords();
        this._held = true;
        this._heldViaTouch = event.type() === Clutter.EventType.TOUCH_BEGIN;
        this._extractArmed = memberId;
        this._dragArmed = false;
        this._dragging = false;
        this._pressX = x;
        this._pressY = y;
        this._grabStage();
        return Clutter.EVENT_STOP;
    }

    _eventHitsHide(event) {
        return eventHitsActor(event, this._hideButton);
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
        this._extractArmed = null;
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
        if (this._colorPickMode)
            return Clutter.EVENT_PROPAGATE;
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;
        if (this._eventHitsHide(event))
            return Clutter.EVENT_STOP;

        return armTileDrag(this, event);
    }

    _onResizePress(edge, event) {
        if (!this._editMode || !this._isPrimaryPress(event))
            return Clutter.EVENT_PROPAGATE;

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
        return handleHoldMotion(this, event, {
            threshold: DRAG_THRESHOLD,
            syncChromeOnResizeStart: false,
            extractThreshold: EXTRACT_THRESHOLD,
        });
    }

    _onTouch(event) {
        return handleTouchHold(this, event);
    }
});
