// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

/** Shared frosted-glass math for the live host and the edit sidebar. */

export const PANEL_OPACITY_DEFAULT = 0.88;
export const PANEL_BLUR_DEFAULT = 0.55;
export const PANEL_AUTO_SCRIM_DEFAULT = true;
/** Corner radius in design pixels. 0 is square. The max stays a rounded card. */
export const PANEL_RADIUS_PX_DEFAULT = 34;
export const PANEL_RADIUS_PX_MAX = 60;
export const PANEL_RADIUS_FRAC_DEFAULT = PANEL_RADIUS_PX_DEFAULT / PANEL_RADIUS_PX_MAX;
export const BLUR_RADIUS_MAX = 80;

const SCRIM_FLOOR_DARK = 0.28;
const LUM_BOOST_DARK = 0.14;

export function clamp01(value, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(0, Math.min(1, n));
}

/**
 * Opacity is the requested scrim. Blur is independent.
 * Auto-scrim raises the fill floor and the rim/text contrast when the
 * requested fill is too thin for readable chrome. Opacity 1 stays solid.
 *
 * @param {{
 *   opacity?: number,
 *   blur?: number,
 *   autoScrim?: boolean,
 *   luminance?: number,
 * }} input
 */
export function resolveGlass({
    opacity = PANEL_OPACITY_DEFAULT,
    blur = PANEL_BLUR_DEFAULT,
    autoScrim = PANEL_AUTO_SCRIM_DEFAULT,
    luminance = 0.18,
} = {}) {
    const userOpacity = clamp01(opacity, PANEL_OPACITY_DEFAULT);
    const blurT = clamp01(blur, PANEL_BLUR_DEFAULT);
    const lum = clamp01(luminance, 0.18);
    const floor = SCRIM_FLOOR_DARK + LUM_BOOST_DARK * lum;
    const scrim = autoScrim ? Math.max(userOpacity, floor) : userOpacity;
    const thin = Math.max(0, 1 - scrim);
    const contrast = autoScrim ? thin : thin * 0.55;

    return {
        userOpacity,
        blur: blurT,
        autoScrim: !!autoScrim,
        scrim,
        blurRadius: Math.round(blurT * BLUR_RADIUS_MAX),
        thin: scrim < 0.58,
        contrast,
        borderAlpha: 0.22 + contrast * 0.22,
    };
}

export function panelCornerRadius(width, height, frac = PANEL_RADIUS_FRAC_DEFAULT, scale = 1) {
    const w = Math.max(0, Number(width) || 0);
    const h = Math.max(0, Number(height) || 0);
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const radius = clamp01(frac, PANEL_RADIUS_FRAC_DEFAULT) * PANEL_RADIUS_PX_MAX * factor;
    if (w < 1 || h < 1)
        return radius;
    return Math.min(radius, Math.min(w, h) / 2);
}

export function readGlassSettings(settings) {
    let opacity = PANEL_OPACITY_DEFAULT;
    let blur = PANEL_BLUR_DEFAULT;
    let autoScrim = PANEL_AUTO_SCRIM_DEFAULT;
    let radius = PANEL_RADIUS_FRAC_DEFAULT;
    try {
        opacity = settings?.get_double('panel-opacity') ?? opacity;
    } catch (_e) {
        opacity = PANEL_OPACITY_DEFAULT;
    }
    try {
        blur = settings?.get_double('panel-blur') ?? blur;
    } catch (_e) {
        blur = PANEL_BLUR_DEFAULT;
    }
    try {
        autoScrim = settings?.get_boolean('panel-auto-scrim') ?? autoScrim;
    } catch (_e) {
        autoScrim = PANEL_AUTO_SCRIM_DEFAULT;
    }
    try {
        radius = settings?.get_double('panel-radius') ?? radius;
    } catch (_e) {
        radius = PANEL_RADIUS_FRAC_DEFAULT;
    }
    return {
        opacity: clamp01(opacity, PANEL_OPACITY_DEFAULT),
        blur: clamp01(blur, PANEL_BLUR_DEFAULT),
        autoScrim: !!autoScrim,
        radius: clamp01(radius, PANEL_RADIUS_FRAC_DEFAULT),
    };
}
