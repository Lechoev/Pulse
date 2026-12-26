// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {
    hexToHsv,
    hexToRgb,
    hsvToHex,
    hsvToRgb,
    rgbToHex,
} from './tileColors.js';

const WHEEL_SIZE = 168;
const VALUE_HEIGHT = 18;
const MARKER = 12;

/**
 * GNOME-style color editor for the shell: hue/saturation wheel,
 * brightness bar, and RGB sliders. GTK ColorChooser cannot live in Shell.
 */
export const PulseColorPicker = GObject.registerClass({
    Signals: {
        'color-changed': {param_types: [GObject.TYPE_STRING]},
    },
}, class PulseColorPicker extends St.BoxLayout {
    _init() {
        super._init({
            style_class: 'pulse-color-picker',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            reactive: true,
        });

        this._hex = '#0a84ff';
        this._h = 0.58;
        this._s = 0.96;
        this._v = 1;
        this._updating = false;
        this._drag = null;
        this._grab = null;

        const top = new St.BoxLayout({
            style_class: 'pulse-color-picker-top',
            x_expand: true,
        });
        this.add_child(top);

        this._wheel = new St.DrawingArea({
            style_class: 'pulse-color-wheel',
            reactive: true,
            can_focus: true,
        });
        this._wheel.set_size(WHEEL_SIZE, WHEEL_SIZE);
        this._wheel.connect('repaint', area => this._paintWheel(area));
        top.add_child(this._wheel);

        this.sideBox = new St.BoxLayout({
            style_class: 'pulse-color-side-actions',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.START,
            x_align: Clutter.ActorAlign.END,
        });
        top.add_child(this.sideBox);

        this._preview = new St.Widget({
            style_class: 'pulse-color-preview',
            x_expand: false,
            y_expand: false,
            x_align: Clutter.ActorAlign.END,
        });
        this.sideBox.add_child(this._preview);

        this._valueBar = new St.DrawingArea({
            style_class: 'pulse-color-value',
            reactive: true,
            can_focus: true,
            x_expand: true,
        });
        this._valueBar.set_height(VALUE_HEIGHT);
        this._valueBar.connect('repaint', area => this._paintValue(area));
        this.add_child(this._valueBar);

        this._rSlider = this._makeChannelRow('R');
        this._gSlider = this._makeChannelRow('G');
        this._bSlider = this._makeChannelRow('B');

        this._bindPointer(this._wheel, 'wheel');
        this._bindPointer(this._valueBar, 'value');
        this.connect('destroy', () => this._ungrab());
        this.setColor(this._hex);
    }

    setColor(hex) {
        const next = hex || this._hex;
        const rgb = hexToRgb(next);
        const hsv = hexToHsv(next);
        this._hex = rgbToHex(rgb.r, rgb.g, rgb.b);
        this._h = hsv.h;
        this._s = hsv.s;
        this._v = hsv.v;
        this._syncControls();
        this._redraw();
    }

    _makeChannelRow(label) {
        const row = new St.BoxLayout({
            style_class: 'pulse-color-rgb-row',
            x_expand: true,
        });
        row.add_child(new St.Label({
            text: label,
            style_class: 'pulse-color-rgb-label',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const slider = new Slider(0);
        slider.add_style_class_name('pulse-size-slider');
        slider.x_expand = true;
        slider.connect('notify::value', () => {
            if (this._updating)
                return;
            this._setRgb(
                Math.round(this._rSlider.value * 255),
                Math.round(this._gSlider.value * 255),
                Math.round(this._bSlider.value * 255));
        });
        row.add_child(slider);
        this.add_child(row);
        return slider;
    }

    _bindPointer(actor, kind) {
        actor.connect('button-press-event', (_a, event) =>
            this._onPress(kind, event));
        actor.connect('button-release-event', (_a, event) =>
            this._onRelease(event));
        actor.connect('motion-event', (_a, event) =>
            this._onMotion(event));
        actor.connect('touch-event', (_a, event) =>
            this._onTouch(kind, event));
    }

    _onPress(kind, event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._drag = kind;
        this._grabStage(kind === 'wheel' ? this._wheel : this._valueBar);
        this._pickFromEvent(event);
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;
        this._pickFromEvent(event);
        this._drag = null;
        this._ungrab();
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;
        this._pickFromEvent(event);
        return Clutter.EVENT_STOP;
    }

    _onTouch(kind, event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN) {
            this._drag = kind;
            this._grabStage(kind === 'wheel' ? this._wheel : this._valueBar);
            this._pickFromEvent(event);
            return Clutter.EVENT_STOP;
        }
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;
        if (type === Clutter.EventType.TOUCH_UPDATE) {
            this._pickFromEvent(event);
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL) {
            this._pickFromEvent(event);
            this._drag = null;
            this._ungrab();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _pickFromEvent(event) {
        const [x, y] = event.get_coords();
        if (this._drag === 'wheel')
            this._pickWheel(x, y);
        else if (this._drag === 'value')
            this._pickValue(x);
    }

    _pickWheel(stageX, stageY) {
        const [ax, ay] = this._wheel.get_transformed_position();
        const [aw, ah] = this._wheel.get_transformed_size();
        const cx = ax + aw / 2;
        const cy = ay + ah / 2;
        const radius = Math.max(1, Math.min(aw, ah) / 2 - 2);
        const dx = stageX - cx;
        const dy = stageY - cy;
        const dist = Math.hypot(dx, dy);
        let hue = Math.atan2(dy, dx) / (Math.PI * 2);
        if (hue < 0)
            hue += 1;
        this._h = hue;
        this._s = Math.max(0, Math.min(1, dist / radius));
        this._commitHsv();
    }

    _pickValue(stageX) {
        const [ax] = this._valueBar.get_transformed_position();
        const [aw] = this._valueBar.get_transformed_size();
        this._v = Math.max(0, Math.min(1, (stageX - ax) / Math.max(1, aw)));
        this._commitHsv();
    }

    _setRgb(r, g, b) {
        const hex = rgbToHex(r, g, b);
        const hsv = hexToHsv(hex);
        this._hex = hex;
        this._h = hsv.h;
        this._s = hsv.s;
        this._v = hsv.v;
        this._syncControls({rgb: false});
        this._redraw();
        this.emit('color-changed', this._hex);
    }

    _commitHsv() {
        this._hex = hsvToHex(this._h, this._s, this._v);
        this._syncControls();
        this._redraw();
        this.emit('color-changed', this._hex);
    }

    _syncControls({rgb = true} = {}) {
        this._updating = true;
        if (rgb) {
            const {r, g, b} = hexToRgb(this._hex);
            this._rSlider.value = r / 255;
            this._gSlider.value = g / 255;
            this._bSlider.value = b / 255;
        }
        this._preview.set_style(`background-color: ${this._hex};`);
        this._updating = false;
    }

    _redraw() {
        this._wheel.queue_repaint();
        this._valueBar.queue_repaint();
    }

    _paintWheel(area) {
        let cr;
        try {
            cr = area.get_context();
        } catch (_e) {
            return;
        }
        const [w, h] = area.get_surface_size();
        const size = Math.max(1, Math.min(w, h));
        const cx = w / 2;
        const cy = h / 2;
        const radius = size / 2 - 2;

        for (let i = 0; i < 360; i++) {
            const a0 = (i / 360) * Math.PI * 2;
            const a1 = ((i + 1.4) / 360) * Math.PI * 2;
            const {r, g, b} = hsvToRgb(i / 360, 1, this._v);
            cr.setSourceRGB(r / 255, g / 255, b / 255);
            cr.moveTo(cx, cy);
            cr.arc(cx, cy, radius, a0, a1);
            cr.closePath();
            cr.fill();
        }

        const fade = new Cairo.RadialGradient(cx, cy, 0, cx, cy, radius);
        fade.addColorStopRGBA(0, this._v, this._v, this._v, 1);
        fade.addColorStopRGBA(1, 1, 1, 1, 0);
        cr.setSource(fade);
        cr.arc(cx, cy, radius, 0, Math.PI * 2);
        cr.fill();
        const angle = this._h * Math.PI * 2;
        const mx = cx + Math.cos(angle) * this._s * radius;
        const my = cy + Math.sin(angle) * this._s * radius;
        cr.setLineWidth(2);
        cr.setSourceRGBA(1, 1, 1, 0.95);
        cr.arc(mx, my, MARKER / 2, 0, Math.PI * 2);
        cr.stroke();
        cr.setSourceRGBA(0, 0, 0, 0.55);
        cr.arc(mx, my, MARKER / 2 + 1.5, 0, Math.PI * 2);
        cr.stroke();
        cr.$dispose();
    }

    _paintValue(area) {
        let cr;
        try {
            cr = area.get_context();
        } catch (_e) {
            return;
        }
        const [w, h] = area.get_surface_size();
        const gradient = new Cairo.LinearGradient(0, 0, w, 0);
        const dark = hsvToRgb(this._h, this._s, 0);
        const bright = hsvToRgb(this._h, this._s, 1);
        gradient.addColorStopRGB(0, dark.r / 255, dark.g / 255, dark.b / 255);
        gradient.addColorStopRGB(1, bright.r / 255, bright.g / 255, bright.b / 255);
        cr.setSource(gradient);
        cr.rectangle(0, 0, w, h);
        cr.fill();

        const x = this._v * w;
        cr.setSourceRGBA(1, 1, 1, 0.95);
        cr.setLineWidth(2);
        cr.moveTo(x, 0);
        cr.lineTo(x, h);
        cr.stroke();
        cr.$dispose();
    }

    _grabStage(actor) {
        this._ungrab();
        try {
            this._grab = global.stage.grab(actor);
        } catch (_e) {
            this._grab = null;
        }
    }

    _ungrab() {
        try {
            this._grab?.dismiss();
        } catch (_e) {
            // already gone
        }
        this._grab = null;
    }
});
