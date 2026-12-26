// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {LayoutStore} from './layoutStore.js';
import {PulsePanel} from './panelSmooth.js';
import {Registry} from './registryLive.js';
import {GLASS_BORDER, GLASS_RADIUS, RoundedClipEffect} from './roundedClip.js';
import {getQuickSettings} from './utils.js';

const BLUR_NAME = 'pulse-blur';
const ROUND_NAME = 'pulse-round-clip';
const MENU_WIDTH = 460;

export class PulseHost {
    constructor(extension) {
        this._extension = extension;
        this._settings = null;
        this._registry = null;
        this._store = null;
        this._panel = null;
        this._menu = null;
        this._stockGrid = null;
        this._stockGridWasChild = false;
        this._blurEffect = null;
        this._roundEffect = null;
        this._blurActor = null;
        this._allocId = 0;
        this._boxPointerBin = null;
        this._oldStyle = null;
        this._retryId = 0;
    }

    enable() {
        this._settings = this._extension.getSettings();
        this._registry = new Registry();
        this._store = new LayoutStore(this._settings, this._registry);

        const qs = getQuickSettings();
        this._menu = qs?.menu ?? null;
        if (!this._menu) {
            console.error('Pulse: Quick Settings menu not found');
            return;
        }

        this._stockGrid = this._menu._grid ?? null;
        if (this._stockGrid) {
            const parent = this._stockGrid.get_parent();
            if (parent) {
                parent.remove_child(this._stockGrid);
                this._stockGridWasChild = true;
            }
        }

        this._panel = new PulsePanel({
            registry: this._registry,
            layoutStore: this._store,
            extension: this._extension,
        });

        // One rounded silhouette only: GLSL mask (not CSS border-radius) + blur.
        this._menu.box.add_style_class_name('pulse-menu-box');
        this._menu.box.add_child(this._panel);
        this._blurActor = this._menu.box;
        this._prepareClip(this._blurActor);
        this._attachBlur(this._blurActor);
        this._attachRoundClip(this._blurActor);
        this._allocId = this._blurActor.connect('notify::allocation',
            () => this._updateRoundClip());
        this._updateRoundClip();

        this._boxPointerBin = this._menu._boxPointer?.bin ?? this._menu._boxPointer ?? null;
        if (this._boxPointerBin) {
            this._boxPointerBin.add_style_class_name('pulse-menu');
            this._oldStyle = this._boxPointerBin.get_style();
            this._boxPointerBin.set_style(
                `min-width: ${MENU_WIDTH}px; max-width: ${MENU_WIDTH}px;` +
                'background-color: transparent; border: none; box-shadow: none; padding: 0;');
        }

        let tries = 0;
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            tries += 1;
            this._panel?.reload();
            this._updateRoundClip();
            if (tries >= 5) {
                this._retryId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }

        if (this._panel) {
            this._panel.get_parent()?.remove_child(this._panel);
            this._panel.destroy();
            this._panel = null;
        }

        if (this._blurActor) {
            if (this._allocId) {
                this._blurActor.disconnect(this._allocId);
                this._allocId = 0;
            }
            this._detachRoundClip(this._blurActor);
            this._detachBlur(this._blurActor);
            this._clearClip(this._blurActor);
            this._blurActor = null;
        }

        if (this._boxPointerBin) {
            this._boxPointerBin.remove_style_class_name('pulse-menu');
            this._boxPointerBin.set_style(this._oldStyle);
            this._boxPointerBin = null;
            this._oldStyle = null;
        }

        if (this._stockGrid && this._stockGridWasChild && this._menu?.box)
            this._menu.box.insert_child_at_index(this._stockGrid, 0);

        this._menu?.box?.remove_style_class_name('pulse-menu-box');

        this._store?.destroy();
        this._store = null;
        this._registry = null;
        this._settings = null;
        this._stockGrid = null;
        this._stockGridWasChild = false;
        this._menu = null;

        try {
            Main.panel.closeQuickSettings();
        } catch (_e) {
            // Menu may already be closed.
        }
    }

    _scaleFactor() {
        try {
            return St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        } catch (_e) {
            return 1;
        }
    }

    _prepareClip(actor) {
        if (!actor)
            return;
        actor.clip_to_allocation = true;
        try {
            if (Clutter.OffscreenRedirect !== undefined)
                actor.offscreen_redirect = Clutter.OffscreenRedirect.ALWAYS;
        } catch (_e) {
            // ignore
        }
    }

    _clearClip(actor) {
        if (!actor)
            return;
        try {
            actor.clip_to_allocation = false;
            if (Clutter.OffscreenRedirect !== undefined)
                actor.offscreen_redirect = Clutter.OffscreenRedirect.AUTOMATIC;
        } catch (_e) {
            // ignore
        }
    }

    _attachBlur(actor) {
        this._detachBlur(actor);
        try {
            const effect = new Shell.BlurEffect({
                mode: Shell.BlurMode.BACKGROUND,
            });
            if (effect.radius !== undefined)
                effect.radius = 36;
            if (effect.brightness !== undefined)
                effect.brightness = 0.55;
            actor.add_effect_with_name(BLUR_NAME, effect);
            this._blurEffect = effect;
        } catch (e) {
            console.warn(`Pulse: blur unavailable: ${e.message}`);
            this._blurEffect = null;
        }
    }

    _detachBlur(actor) {
        if (!actor)
            return;
        try {
            if (actor.get_effect(BLUR_NAME))
                actor.remove_effect_by_name(BLUR_NAME);
        } catch (_e) {
            // ignore
        }
        this._blurEffect = null;
    }

    _attachRoundClip(actor) {
        this._detachRoundClip(actor);
        try {
            const effect = new RoundedClipEffect();
            // Outer effect: masks blur + St background to one rounded silhouette.
            actor.add_effect_with_name(ROUND_NAME, effect);
            this._roundEffect = effect;
        } catch (e) {
            console.warn(`Pulse: rounded clip unavailable: ${e.message}`);
            this._roundEffect = null;
        }
    }

    _detachRoundClip(actor) {
        if (!actor)
            return;
        try {
            if (actor.get_effect(ROUND_NAME))
                actor.remove_effect_by_name(ROUND_NAME);
        } catch (_e) {
            // ignore
        }
        this._roundEffect = null;
    }

    _updateRoundClip() {
        if (!this._roundEffect || !this._blurActor)
            return;
        const w = Math.max(1, this._blurActor.width);
        const h = Math.max(1, this._blurActor.height);
        // Allocation is already in stage pixels; scale CSS radius the same way St would.
        const scale = this._scaleFactor();
        const radius = GLASS_RADIUS * scale;
        const border = GLASS_BORDER * scale;
        try {
            this._roundEffect.update(w, h, radius, border, [1, 1, 1, 0.14]);
        } catch (e) {
            console.warn(`Pulse: round clip update: ${e.message}`);
        }
    }
}
