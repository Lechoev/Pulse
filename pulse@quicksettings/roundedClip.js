// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';

/** Panel shell radius (matches former .pulse-shell intent). */
export const GLASS_RADIUS = 34;
export const GLASS_BORDER = 1.0;
/** Tile / media-player radius (matches former .pulse-tile). */
export const TILE_RADIUS = 28;
export const TILE_BORDER = 1.0;
/** Backdrop saturation. CSS saturate() is not available in St. */
export const GLASS_SATURATION = 1.4;

const DECLARATIONS = `
uniform vec4 bounds;
uniform float clipRadius;
uniform float borderWidth;
uniform vec4 borderColor;
uniform vec2 paintOrigin;
uniform vec2 paintSize;
uniform float pixelAA;
uniform float saturation;

float boxDistance(vec2 p, vec4 b, float radius) {
    vec2 halfSize = 0.5 * (b.zw - b.xy);
    vec2 center = 0.5 * (b.xy + b.zw);
    float limit = min(halfSize.x, halfSize.y);
    float r = clamp(radius, 0.0, limit);
    vec2 q = abs(p - center) - halfSize + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float coverage(float dist, float aa) {
    float width = max(aa, 0.5);
    return 1.0 - smoothstep(-width, width, dist);
}
`;

const CODE = `
if (saturation > 0.01 && abs(saturation - 1.0) > 0.001 && cogl_color_out.a > 0.001) {
    vec3 rgb = cogl_color_out.rgb / cogl_color_out.a;
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = clamp(mix(vec3(luma), rgb, saturation), 0.0, 1.0);
    cogl_color_out.rgb = rgb * cogl_color_out.a;
}

vec2 p = paintOrigin + cogl_tex_coord0_in.xy * paintSize;
float aa = max(pixelAA, 0.5);
float outerAlpha = coverage(boxDistance(p, bounds, clipRadius), aa);
cogl_color_out *= outerAlpha;

if (borderWidth > 0.5) {
    vec4 innerBounds = vec4(
        bounds.x + borderWidth,
        bounds.y + borderWidth,
        bounds.z - borderWidth,
        bounds.w - borderWidth);
    float innerRadius = max(clipRadius - borderWidth, 0.0);
    float innerAlpha = coverage(boxDistance(p, innerBounds, innerRadius), aa);
    float borderAlpha = clamp(outerAlpha - innerAlpha, 0.0, 1.0);
    cogl_color_out = mix(
        cogl_color_out,
        vec4(borderColor.rgb, 1.0),
        borderAlpha * borderColor.a);
}
`;

/**
 * Soft-masks an actor (and BlurEffect) to one rounded rect and draws the border.
 * CSS border-radius must NOT be used on the same actor: two rounders create a double rim.
 */
export const RoundedClipEffect = GObject.registerClass(
class RoundedClipEffect extends Clutter.ShaderEffect {
    vfunc_get_static_snippet() {
        // Post hook: keep Cogl's texture sample, then mask the painted panel.
        // Replace would drop that sample and leave a solid vertex color.
        return Cogl.Snippet.new(
            Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE);
    }

    _init(params = {}) {
        super._init(params);
        this._actorW = 1;
        this._actorH = 1;
        this._setPaintSpace(0, 0, 1, 1, 1);
    }

    /**
     * @param {number} width actor width in the same px space as allocation
     * @param {number} height actor height
     * @param {number} radius corner radius in the same px space
     * @param {number} [borderWidth]
     * @param {number[]} [borderColor] RGBA 0..1
     * @param {number} [saturation]
     */
    update(width, height, radius, borderWidth = GLASS_BORDER, borderColor = [1, 1, 1, 0.14],
        saturation = GLASS_SATURATION) {
        if (!Number.isFinite(width) || !Number.isFinite(height))
            return;
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
        const sat = Number.isFinite(saturation) ? saturation : GLASS_SATURATION;
        this._actorW = w;
        this._actorH = h;
        this.set_uniform_float('bounds', 4, [0, 0, w, h]);
        this.set_uniform_float('clipRadius', 1, [r]);
        this.set_uniform_float('borderWidth', 1, [borderWidth]);
        this.set_uniform_float('borderColor', 4, borderColor);
        this.set_uniform_float('saturation', 1, [sat]);
        this._setPaintSpace(0, 0, w, h, 1);
        this.queue_repaint();
    }

    vfunc_paint_target(node, paintContext) {
        try {
            this._syncPaintSpace();
        } catch (_e) {
            // The allocation-sized map from update() still clips the card.
        }
        return super.vfunc_paint_target(node, paintContext);
    }

    _syncPaintSpace() {
        const actor = this.get_actor?.();
        const w = Math.max(1, actor?.width || this._actorW);
        const h = Math.max(1, actor?.height || this._actorH);
        let scale = 1;
        try {
            scale = actor?.get_resource_scale?.() || 1;
        } catch (_e) {
            scale = 1;
        }
        if (!Number.isFinite(scale) || scale < 1)
            scale = 1;

        let stageW = w;
        let stageH = h;
        try {
            const target = this.get_target_size();
            const ok = Array.isArray(target) ? target[0] : target;
            const tw = Array.isArray(target) ? target[1] : 0;
            const th = Array.isArray(target) ? target[2] : 0;
            if (ok && tw > 1 && th > 1) {
                stageW = tw / scale;
                stageH = th / scale;
            }
        } catch (_e) {
            // Target size exists only while the offscreen buffer is painted.
        }

        // The offscreen buffer can be larger than the actor. Keep the rounded
        // rect locked to the actor, otherwise the corner arc is stretched.
        const originX = (w - stageW) / 2;
        const originY = (h - stageH) / 2;
        this._setPaintSpace(originX, originY, stageW, stageH, 1 / scale);
    }

    _setPaintSpace(originX, originY, width, height, aa) {
        this.set_uniform_float('paintOrigin', 2, [originX, originY]);
        this.set_uniform_float('paintSize', 2, [Math.max(1, width), Math.max(1, height)]);
        this.set_uniform_float('pixelAA', 1, [aa]);
    }
});
