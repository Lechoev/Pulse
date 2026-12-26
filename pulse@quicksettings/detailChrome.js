// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {cellScale} from './grid.js';
import {
    BLUR_RADIUS_MAX,
    panelCornerRadius,
} from './glassChrome.js';
import {
    GLASS_BORDER,
    RoundedClipEffect,
} from './roundedClip.js';

const BLUR_NAME = 'pulse-detail-blur';
const ROUND_NAME = 'pulse-detail-round-clip';
const LIGHT_LUMA = 0.55;
const SCRIM_DARK = [22, 22, 26];
const SCRIM_LIGHT = [244, 244, 247];

/**
 * Dark glass by default. A light wallpaper with Auto contrast switches
 * the sheet to dark ink so labels stay readable on a bright scrim.
 */
export function resolveDetailTone({
    luminance = 0.18,
    autoScrim = true,
    thin = false,
} = {}) {
    const lum = Number.isFinite(luminance) ? Math.max(0, Math.min(1, luminance)) : 0.18;
    const light = !!autoScrim && lum >= LIGHT_LUMA;
    const scrimAlpha = light
        ? (thin ? 0.90 : 0.94)
        : (thin ? 0.88 : 0.94);
    const [r, g, b] = light ? SCRIM_LIGHT : SCRIM_DARK;
    return {
        light,
        ink: light ? 'rgba(18, 18, 22, 0.92)' : 'rgba(255, 255, 255, 0.92)',
        icon: light ? 'rgba(18, 18, 22, 0.80)' : 'rgba(255, 255, 255, 0.80)',
        muted: light ? 'rgba(18, 18, 22, 0.62)' : 'rgba(255, 255, 255, 0.68)',
        card: light ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.06)',
        cardHover: light ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.12)',
        cardOn: light ? 'rgba(10, 90, 200, 0.12)' : 'rgba(59, 158, 255, 0.16)',
        cardBorder: 'transparent',
        pill: light ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.12)',
        pillOn: light ? 'rgba(10, 90, 200, 0.16)' : 'rgba(90, 170, 255, 0.28)',
        well: light ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.10)',
        divider: light ? 'rgba(0, 0, 0, 0.10)' : 'rgba(255, 255, 255, 0.12)',
        border: light ? [0, 0, 0, 0.10] : [1, 1, 1, 0.12],
        scrim: `rgba(${r}, ${g}, ${b}, ${scrimAlpha})`,
        statusOn: '#3b9eff',
    };
}

export function detailCornerScale() {
    let theme = 1;
    try {
        theme = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
    } catch (_e) {
        theme = 1;
    }
    const board = cellScale();
    const panel = Number.isFinite(board) && board > 0 ? board : 1;
    return theme * panel;
}

export function attachDetailChrome(actor) {
    if (!actor)
        return {blur: null, round: null};

    actor.clip_to_allocation = true;
    try {
        if (Clutter.OffscreenRedirect !== undefined)
            actor.offscreen_redirect = Clutter.OffscreenRedirect.ALWAYS;
    } catch (_e) {
        // ignore
    }

    let blur = null;
    try {
        blur = new Shell.BlurEffect({
            mode: Shell.BlurMode.BACKGROUND,
            radius: 28,
            brightness: 0.88,
        });
        actor.add_effect_with_name(BLUR_NAME, blur);
    } catch (e) {
        console.warn(`Pulse: detail blur unavailable: ${e.message}`);
        blur = null;
    }

    let round = null;
    try {
        round = new RoundedClipEffect();
        actor.add_effect_with_name(ROUND_NAME, round);
    } catch (e) {
        console.warn(`Pulse: detail rounded clip unavailable: ${e.message}`);
        round = null;
    }

    return {blur, round};
}

export function syncDetailChrome(actor, chrome, {
    tone,
    radiusFrac = 0.566667,
    blur = 0.55,
} = {}) {
    if (!actor || !tone)
        return;

    const maxHeight = actor._pulseMaxHeight;
    actor.set_style(
        `background-color: ${tone.scrim};` +
        'border: none; box-shadow: none;' +
        (maxHeight ? ` max-height: ${maxHeight}px;` : ''));

    const radiusPx = Math.max(0, Math.round((Number(blur) || 0) * BLUR_RADIUS_MAX));
    if (chrome?.blur) {
        try {
            if (chrome.blur.enabled !== undefined)
                chrome.blur.enabled = radiusPx > 0;
            if (typeof chrome.blur.set_radius === 'function')
                chrome.blur.set_radius(radiusPx);
            else if (chrome.blur.radius !== undefined)
                chrome.blur.radius = radiusPx;
        } catch (e) {
            console.warn(`Pulse: detail blur sync failed: ${e.message}`);
        }
    }

    const width = actor.width;
    const height = actor.height;
    if (!chrome?.round || width < 2 || height < 2)
        return;

    const scale = detailCornerScale();
    try {
        chrome.round.update(
            width,
            height,
            panelCornerRadius(width, height, radiusFrac, scale),
            GLASS_BORDER * Math.max(1, scale / Math.max(cellScale(), 0.01)),
            tone.border,
            1.0);
    } catch (e) {
        console.warn(`Pulse: detail round clip update: ${e.message}`);
    }
}

/** Keep the sheet inside the primary monitor and the panel content box. */
export function clipDetailToMonitor(actor, host = null) {
    if (!actor)
        return;

    const monitor = Main.layoutManager.primaryMonitor;
    if (!monitor)
        return;

    const hostH = host?.height > 8 ? host.height : monitor.height;
    const maxH = Math.max(160, Math.min(
        Math.floor(monitor.height * 0.72),
        Math.floor(hostH)));
    actor._pulseMaxHeight = maxH;
}
