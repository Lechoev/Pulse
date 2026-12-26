// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';

const TOGGLE_SCALE = 0.92;
const TOGGLE_MS = 140;
const AIRPLANE_MS = 420;
export const FADE_MS = 220;
export const SLIDE_MS = 260;
export const POP_MS = 280;

export function pulsePress(actor) {
    if (!actor)
        return;

    actor.remove_all_transitions();
    actor.set_pivot_point(0.5, 0.5);
    actor.ease({
        scale_x: TOGGLE_SCALE,
        scale_y: TOGGLE_SCALE,
        duration: TOGGLE_MS,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => {
            actor.ease({
                scale_x: 1,
                scale_y: 1,
                duration: TOGGLE_MS + 20,
                mode: Clutter.AnimationMode.EASE_OUT_BACK,
            });
        },
    });
}

/**
 * Airplane icon flies up when airplane mode turns on, and lands when it turns off.
 */
export function animateAirplaneIcon(icon, enabled) {
    if (!icon)
        return;

    icon.remove_all_transitions();
    icon.set_pivot_point(0.5, 0.5);

    if (enabled) {
        icon.opacity = 255;
        icon.translation_y = 0;
        icon.rotation_angle_z = 0;
        icon.ease({
            translation_y: -42,
            opacity: 0,
            rotation_angle_z: -18,
            duration: AIRPLANE_MS,
            mode: Clutter.AnimationMode.EASE_IN_CUBIC,
            onComplete: () => {
                icon.translation_y = 0;
                icon.rotation_angle_z = 0;
                icon.opacity = 255;
            },
        });
        return;
    }

    icon.opacity = 0;
    icon.translation_y = -42;
    icon.rotation_angle_z = 18;
    icon.ease({
        translation_y: 0,
        opacity: 255,
        rotation_angle_z: 0,
        duration: AIRPLANE_MS,
        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
}

/** Soft fade in. Keeps actor visible. */
export function fadeIn(actor, {duration = FADE_MS, from = 0, delay = 0} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.visible = true;
    actor.opacity = from;
    actor.ease({
        opacity: 255,
        duration,
        delay,
        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
}

/** Soft fade out, then optional hide. */
export function fadeOut(actor, {
    duration = FADE_MS,
    hide = true,
    onComplete = null,
} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.ease({
        opacity: 0,
        duration,
        mode: Clutter.AnimationMode.EASE_IN_CUBIC,
        onComplete: () => {
            if (hide)
                actor.visible = false;
            actor.opacity = 255;
            onComplete?.();
        },
    });
}

/** Fade + slight rise for overlay sheets. */
export function presentSheet(actor, {duration = SLIDE_MS} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.visible = true;
    actor.opacity = 0;
    actor.translation_y = 16;
    actor.set_pivot_point(0.5, 0);
    actor.ease({
        opacity: 255,
        translation_y: 0,
        duration,
        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
}

export function dismissSheet(actor, {duration = 180, onComplete = null} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.ease({
        opacity: 0,
        translation_y: 10,
        duration,
        mode: Clutter.AnimationMode.EASE_IN_CUBIC,
        onComplete: () => {
            actor.visible = false;
            actor.opacity = 255;
            actor.translation_y = 0;
            onComplete?.();
        },
    });
}

/** Soft pop used when tiles merge into a group. */
export function softPop(actor, {duration = POP_MS} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.set_pivot_point(0.5, 0.5);
    actor.scale_x = 0.92;
    actor.scale_y = 0.92;
    actor.opacity = 200;
    actor.ease({
        scale_x: 1,
        scale_y: 1,
        opacity: 255,
        duration,
        mode: Clutter.AnimationMode.EASE_OUT_BACK,
    });
}

/** Group tile fades and settles in as soon as a merge lands. */
export function appearTile(actor, {duration = POP_MS} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.set_pivot_point(0.5, 0.5);
    actor.visible = true;
    actor.opacity = 0;
    actor.scale_x = 0.94;
    actor.scale_y = 0.94;
    actor.ease({
        opacity: 255,
        scale_x: 1,
        scale_y: 1,
        duration,
        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
}

export function fadeActorTo(actor, opacity, {duration = FADE_MS} = {}) {
    if (!actor)
        return;
    actor.remove_all_transitions();
    actor.ease({
        opacity,
        duration,
        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
    });
}
