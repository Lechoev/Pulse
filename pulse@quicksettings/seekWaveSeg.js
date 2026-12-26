// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

/** Rhythmic tadpole wave: several clear cycles, strong amp, soft only near knob. */
const WAVE_AMP = 7.5;
const WAVE_LEN = 30; // px per full sine cycle (fixed rhythm along the past)
const STROKE = 2.7;
const JOIN_FADE = 10;
const KNOB = 11;
const KNOB_HIT = 30;
const FUTURE_H = 2;

export const WAVY_SEEK_HEIGHT = 40;

function rgba(color, alpha = 1) {
    return `rgba(${color.r|0}, ${color.g|0}, ${color.b|0}, ${alpha})`;
}

function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
}

function smoothstep(t) {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
}

/**
 * Tadpole seek: Cairo-smoothed wavy past, flat future, fat knob on the junction.
 */
export const WavySeekBar = GObject.registerClass({
    Signals: {
        'seek-changed': {param_types: [GObject.TYPE_DOUBLE]},
    },
}, class WavySeekBar extends St.Widget {
    _init() {
        super._init({
            style_class: 'pulse-media-wavy-seek pulse-media-tadpole-seek',
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            track_hover: true,
            can_focus: true,
            clip_to_allocation: false,
        });

        this._value = 0;
        this._playing = false;
        this._phase = 0;
        this._tickId = 0;
        this._dragging = false;
        this._fg = {r: 255, g: 255, b: 255};
        this._accent = {r: 255, g: 255, b: 255};
        this._dim = {r: 255, g: 255, b: 255, a: 0.40};
        this._fullWidth = 1;
        this._playWidth = 0;
        this._area = null;
        this._areaConnectId = 0;
        this._dots = [];
        this._dotStyle = '';
        this._useCairo = true;

        this._future = new St.Widget({
            style_class: 'pulse-media-tadpole-future',
            reactive: false,
        });
        this.add_child(this._future);

        try {
            this._area = new St.DrawingArea({
                style_class: 'pulse-media-tadpole-wave',
                reactive: false,
            });
            this._areaConnectId = this._area.connect('repaint',
                area => this._onRepaint(area));
            this.add_child(this._area);
        } catch (e) {
            console.warn(`Pulse seek DrawingArea unavailable: ${e.message}`);
            this._area = null;
            this._useCairo = false;
        }

        this._knobHit = new St.Widget({
            style_class: 'pulse-media-tadpole-knob-hit',
            reactive: false,
        });
        this._knobHit.set_size(KNOB_HIT, KNOB_HIT);
        this.add_child(this._knobHit);

        this._knob = new St.Widget({
            style_class: 'pulse-media-tadpole-knob',
            reactive: false,
        });
        this._knob.set_size(KNOB, KNOB);
        this.add_child(this._knob);

        this.connect('notify::allocation', () => this._layoutWave());
        this._raiseWaveChildren();

        this.connect('button-press-event', (_a, event) => this._onPress(event));
        this.connect('button-release-event', (_a, event) => this._onRelease(event));
        this.connect('motion-event', (_a, event) => this._onMotion(event));
        this.connect('touch-event', (_a, event) => this._onTouch(event));
        this.connect('leave-event', () => {
            if (!this._dragging)
                return Clutter.EVENT_PROPAGATE;
            this._dragging = false;
            this._emitSeek();
            return Clutter.EVENT_STOP;
        });

        this._applyColors();
        this._layoutWave();
    }

    get value() {
        return this._value;
    }

    set value(v) {
        const next = Math.max(0, Math.min(1, Number(v) || 0));
        if (Math.abs(next - this._value) < 0.0008)
            return;
        this._value = next;
        this._layoutWave();
    }

    get playing() {
        return this._playing;
    }

    set playing(v) {
        const next = !!v;
        if (this._playing === next)
            return;
        this._playing = next;
        this._ensureTick();
        this._layoutWave();
    }

    setColors({fg = null, accent = null, dim = null} = {}) {
        if (fg)
            this._fg = fg;
        if (accent)
            this._accent = accent;
        if (dim)
            this._dim = dim;
        this._applyColors();
        if (this._area)
            this._area.queue_repaint();
        else
            this._layoutWave();
    }

    destroy() {
        this._stopTick();
        if (this._area && this._areaConnectId) {
            this._area.disconnect(this._areaConnectId);
            this._areaConnectId = 0;
        }
        for (const dot of this._dots) {
            try {
                dot.destroy();
            } catch (_e) {
                // ignore
            }
        }
        this._dots = [];
        super.destroy();
    }

    _applyColors() {
        const DOT = 3.2;
        this._dotStyle =
            `background-color: ${rgba(this._accent, 1)};` +
            `border-radius: ${DOT}px;`;
        this._future.set_style(
            `background-color: ${rgba(this._dim, this._dim.a ?? 0.40)};` +
            `border-radius: ${FUTURE_H}px;`);
        this._knob.set_style(
            `background-color: ${rgba(this._fg, 1)};` +
            `border-radius: ${KNOB / 2}px;` +
            `box-shadow: 0 1px 3px rgba(0,0,0,0.40);`);
        this._knobHit.set_style('background-color: transparent;');
        for (const dot of this._dots)
            dot.set_style(this._dotStyle);
    }

    _ensureDots(count) {
        const DOT = 3.2;
        while (this._dots.length < count) {
            const dot = new St.Widget({
                style_class: 'pulse-media-tadpole-wave-seg',
                reactive: false,
            });
            dot.set_style(this._dotStyle);
            dot.set_size(DOT, DOT);
            this.insert_child_above(dot, this._future);
            this._dots.push(dot);
        }
        this._raiseWaveChildren();
    }

    _layoutDots(playX, width, height, midY, amp) {
        const DOT = 3.2;
        const STEP = 1;
        const count = playX < 2 ? 0 : Math.floor(playX / STEP) + 1;
        this._ensureDots(count);
        const half = DOT / 2;
        for (let i = 0; i < this._dots.length; i++) {
            const dot = this._dots[i];
            if (i >= count) {
                dot.visible = false;
                continue;
            }
            const x = Math.min(playX, i * STEP);
            const y = this._yAt(x, playX, width, midY, amp);
            dot.visible = true;
            dot.set_position(Math.round(x - half), Math.round(y - half));
        }
    }

    _yAt(x, playX, _fullW, midY, amp) {
        const dist = Math.max(0, playX - x);
        // Only the last few px settle onto the flat line; the rest stays a clear sine.
        const edge = smoothstep(dist / JOIN_FADE);
        const angle = (x / WAVE_LEN) * Math.PI * 2 + this._phase;
        return midY + Math.sin(angle) * amp * edge;
    }

    _onRepaint(area) {
        let cr;
        try {
            cr = area.get_context();
        } catch (e) {
            console.warn(`Pulse seek Cairo: ${e.message}`);
            this._useCairo = false;
            if (this._area)
                this._area.visible = false;
            this._layoutWave();
            return;
        }
        const [w, h] = area.get_surface_size();
        if (w < 2 || h < 2) {
            cr.$dispose();
            return;
        }

        const playX = this._playWidth;
        const fullW = this._fullWidth;
        const midY = h / 2;
        const amp = Math.min(WAVE_AMP, h * 0.36);
        const color = this._accent;

        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.setOperator(Cairo.Operator.OVER);

        cr.setLineWidth(STROKE);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.setSourceRGBA(color.r / 255, color.g / 255, color.b / 255, 1);

        const samples = Math.max(8, Math.ceil(playX));
        let started = false;
        for (let i = 0; i <= samples; i++) {
            const x = (i / samples) * playX;
            const y = this._yAt(x, playX, fullW, midY, amp);
            if (!started) {
                cr.moveTo(x, y);
                started = true;
            } else {
                cr.lineTo(x, y);
            }
        }
        cr.stroke();
        cr.$dispose();
    }

    _layoutWave() {
        const width = Math.max(1, Math.round(this.width));
        const height = Math.max(1, Math.round(this.height));
        if (width < 8 || height < 8)
            return;

        const midY = height / 2;
        const playX = Math.max(0, Math.min(width, this._value * width));
        this._fullWidth = width;
        this._playWidth = playX;

        this._future.set_size(Math.max(1, Math.round(width - playX)), FUTURE_H);
        this._future.set_position(Math.round(playX), Math.round(midY - FUTURE_H / 2));
        this._future.visible = playX < width - 0.5;

        const amp = Math.min(WAVE_AMP, height * 0.36);
        if (this._useCairo && this._area) {
            for (const dot of this._dots)
                dot.visible = false;
            if (playX < 3) {
                this._area.visible = false;
            } else {
                this._area.visible = true;
                this._area.set_position(0, 0);
                this._area.set_size(Math.round(playX), height);
                this._area.queue_repaint();
            }
        } else {
            this._layoutDots(playX, width, height, midY, amp);
        }

        // Knob stays on the flat centerline at the wave/future junction.
        const knobX = Math.max(0, Math.min(width - KNOB, playX - KNOB / 2));
        const knobY = midY - KNOB / 2;
        this._knob.set_position(Math.round(knobX), Math.round(knobY));

        const hitX = Math.max(0, Math.min(width - KNOB_HIT, playX - KNOB_HIT / 2));
        const hitY = midY - KNOB_HIT / 2;
        this._knobHit.set_position(Math.round(hitX), Math.round(hitY));
    }

    _raiseWaveChildren() {
        this.set_child_above_sibling(this._future, null);
        if (this._area)
            this.set_child_above_sibling(this._area, this._future);
        for (const dot of this._dots) {
            if (dot.visible)
                this.set_child_above_sibling(dot, this._future);
        }
        this.set_child_above_sibling(this._knobHit, null);
        this.set_child_above_sibling(this._knob, null);
    }

    _ensureTick() {
        if (this._playing && this.mapped) {
            if (this._tickId)
                return;
            this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 70, () => {
                if (!this._playing || !this.mapped) {
                    this._tickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._phase += 0.18;
                if (this._area)
                    this._area.queue_repaint();
                else
                    this._layoutWave();
                return GLib.SOURCE_CONTINUE;
            });
        } else {
            this._stopTick();
        }
    }

    _stopTick() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    vfunc_map() {
        super.vfunc_map();
        this._ensureTick();
        this._layoutWave();
    }

    vfunc_unmap() {
        this._stopTick();
        super.vfunc_unmap();
    }

    _valueFromEvent(event) {
        const [stageX] = event.get_coords();
        let localX = stageX;
        try {
            const result = this.transform_stage_point(stageX, 0);
            if (Array.isArray(result)) {
                if (result.length >= 3)
                    localX = result[1];
                else if (result.length >= 1)
                    localX = result[0];
            }
        } catch (_e) {
            try {
                const [ax] = this.get_transformed_position();
                localX = stageX - ax;
            } catch (_e2) {
                // keep
            }
        }
        const w = Math.max(1, this.width);
        return Math.max(0, Math.min(1, localX / w));
    }

    _emitSeek() {
        this.emit('seek-changed', this._value);
    }

    _onPress(event) {
        if (!this.reactive)
            return Clutter.EVENT_PROPAGATE;
        if (event.type() === Clutter.EventType.BUTTON_PRESS &&
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._dragging = true;
        this.value = this._valueFromEvent(event);
        return Clutter.EVENT_STOP;
    }

    _onRelease(event) {
        if (!this._dragging)
            return Clutter.EVENT_PROPAGATE;
        if (event && event.type() === Clutter.EventType.BUTTON_RELEASE &&
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._dragging = false;
        if (event)
            this.value = this._valueFromEvent(event);
        this._emitSeek();
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._dragging)
            return Clutter.EVENT_PROPAGATE;
        this.value = this._valueFromEvent(event);
        return Clutter.EVENT_STOP;
    }

    _onTouch(event) {
        const type = event.type();
        if (type === Clutter.EventType.TOUCH_BEGIN)
            return this._onPress(event);
        if (type === Clutter.EventType.TOUCH_UPDATE)
            return this._onMotion(event);
        if (type === Clutter.EventType.TOUCH_END ||
            type === Clutter.EventType.TOUCH_CANCEL)
            return this._onRelease(event);
        return Clutter.EVENT_PROPAGATE;
    }
});
