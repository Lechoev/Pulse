// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {BackgroundTone} from './backgroundTone.js';
import {PulseBlurPlate} from './blurPlate.js';
import {
    PANEL_BLUR_DEFAULT,
    PANEL_OPACITY_DEFAULT,
    PANEL_RADIUS_FRAC_DEFAULT,
    panelCornerRadius,
    readGlassSettings,
    resolveGlass,
} from './glassChrome.js';
import {cellScale} from './grid.js';
import {LayoutStore} from './layoutStore.js';
import {PulsePanel} from './panelSmooth.js';
import {Registry} from './registryLive.js';
import {hexToRgb, readTileColors, resolvePanelColor} from './tileColors.js';
import {
    GLASS_BORDER,
    RoundedClipEffect,
} from './roundedClip.js';
import {disconnectSignal, getQuickSettings, setStyleClass} from './utils.js';

const BLUR_NAME = 'pulse-blur';
const ROUND_NAME = 'pulse-round-clip';
const SETTINGS_ROUND_NAME = 'pulse-settings-round-clip';
const SETTINGS_BLUR_NAME = 'pulse-settings-blur';
const SHELL_CHROME = 36;
const SETTINGS_WIDTH = 920;
const SETTINGS_HEIGHT = 700;
const SETTINGS_GAP_FRACTION = 0.02;
const SETTINGS_SHELL_PAD_X = 40;
const SETTINGS_SHELL_PAD_Y = 40;
const MAX_SCREEN_FRACTION = 0.9;
const MAX_PANEL_HEIGHT_FRACTION = 0.78;
const PANEL_FILL_DARK = [32, 32, 36];
const BLUR_BRIGHTNESS_DARK = 0.88;
/**
 * Edit window glass. The fill, blur plate, and sync path stay in place.
 * Flip this to true to put opacity and blur back on the settings card.
 */
const SETTINGS_USE_GLASS = false;

/**
 * Structure:
 *   uiGroup
 *     backdrop (rounded clip)  ← behind the menu
 *       paint (desktop copy + actor blur)
 *     BoxPointer (offscreen redirect ALWAYS)
 *       menu.box
 *         shell (GLSL round + tinted scrim)
 *           panel (tiles)
 *     settings shell (edit only, centered, top-aligned with the Control Center)
 *       search, size/blur on the left, catalog on the right
 *
 * BoxPointer paints into an offscreen buffer, so BACKGROUND blur inside the
 * menu samples that empty buffer instead of the desktop. The blur plate lives
 * outside the BoxPointer. Blur stays on the inner paint actor; the rounded
 * clip stays on the outer plate, otherwise the blur leaves a sharp corner.
 */
export class PulseHost {
    constructor(extension) {
        this._extension = extension;
        this._settings = null;
        this._registry = null;
        this._store = null;
        this._panel = null;
        this._shell = null;
        this._settingsShell = null;
        this._backdrop = null;
        this._settingsBackdrop = null;
        this._menu = null;
        this._menuActor = null;
        this._boxPointer = null;
        this._stockGrid = null;
        this._stockGridWasChild = false;
        this._roundEffect = null;
        this._settingsRound = null;
        this._backdropRound = null;
        this._settingsBackdropRound = null;
        this._backdropBlur = null;
        this._settingsBackdropBlur = null;
        this._blurActor = null;
        this._allocId = 0;
        this._settingsAllocId = 0;
        this._syncingBackdrop = false;
        this._menuMappedId = 0;
        this._shellMappedId = 0;
        this._menuVisibleId = 0;
        this._backdropSoonId = 0;
        this._menuTransformIds = [];
        this._boxPointerBin = null;
        this._oldStyle = null;
        this._retryId = 0;
        this._monitorsChangedId = 0;
        this._editModeId = 0;
        this._metricsId = 0;
        this._opacityId = 0;
        this._settingsOpacityId = 0;
        this._settingsBlurId = 0;
        this._settingsScrimId = 0;
        this._menuOpenId = 0;
        this._panelOpacity = PANEL_OPACITY_DEFAULT;
        this._panelBlur = PANEL_BLUR_DEFAULT;
        this._panelRadius = PANEL_RADIUS_FRAC_DEFAULT;
        this._settingsRadiusId = 0;
        this._settingsColorsId = 0;
        this._editWindowHeight = 0;
        this._autoScrim = true;
        this._glass = null;
        this._tone = null;
        this._toneListener = null;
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

        this._shell = new St.BoxLayout({
            style_class: 'pulse-shell',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_expand: false,
            clip_to_allocation: true,
        });
        this._shell.add_child(this._panel);

        this._menu.box.add_style_class_name('pulse-menu-box');
        this._menu.box.add_child(this._shell);

        this._menuActor = this._menu.actor ?? this._menu._boxPointer ?? null;
        this._boxPointer = this._menu._boxPointer ?? this._menuActor;
        this._mountSettingsWindow();
        this._backdrop = new PulseBlurPlate();
        this._settingsBackdrop = SETTINGS_USE_GLASS ? new PulseBlurPlate() : null;
        this._attachBackdrop();
        this._blurActor = this._backdrop.paintActor;
        this._attachBackdropBlur();
        this._attachBackdropRound();
        if (SETTINGS_USE_GLASS) {
            this._attachSettingsBackdropBlur();
            this._attachSettingsBackdropRound();
        }
        this._attachRoundClip(this._shell);
        this._attachSettingsRoundClip();
        this._allocId = this._shell.connect('notify::allocation',
            () => {
                this._updateRoundClip();
                this._syncBackdrop();
            });
        if (this._settingsShell) {
            this._settingsAllocId = this._settingsShell.connect('notify::allocation',
                () => {
                    this._updateSettingsRoundClip();
                    this._syncBackdrop();
                });
        }
        this._watchMenuTransform();
        this._updateRoundClip();

        this._boxPointerBin = this._menu._boxPointer?.bin ?? this._menu._boxPointer ?? null;
        if (this._boxPointerBin) {
            this._boxPointerBin.add_style_class_name('pulse-menu');
            this._oldStyle = this._boxPointerBin.get_style();
        }
        this._editModeId = this._panel.connect('edit-mode-changed',
            () => this._applyChrome());
        this._metricsId = this._panel.connect('metrics-changed',
            () => this._applyChrome());
        this._opacityId = this._panel.connect('panel-glass-changed',
            () => this._readGlass());
        this._settingsOpacityId = this._settings.connect('changed::panel-opacity',
            () => this._readGlass());
        this._settingsBlurId = this._connectSetting('panel-blur', () => this._readGlass());
        this._settingsScrimId = this._connectSetting(
            'panel-auto-scrim', () => this._readGlass());
        this._settingsRadiusId = this._connectSetting(
            'panel-radius', () => this._readGlass());
        this._settingsColorsId = this._connectSetting(
            'tile-colors', () => this._applyChrome());
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed',
            () => {
                this._applyChrome();
                this._refreshTone();
            });
        this._menuOpenId = this._menu.connect('open-state-changed',
            (_menu, isOpen) => {
                if (isOpen)
                    this._refreshTone();
                this._applyChrome();
                // PopupMenu sets isOpen before actor.show(), so the first
                // chrome pass still sees an unmapped panel. Sync again
                // before this frame paints, once the menu is on stage.
                if (isOpen)
                    this._syncBackdropSoon();
            });

        this._tone = new BackgroundTone();
        this._toneListener = () => this._applyChrome();
        this._tone.connect(this._toneListener);

        this._readGlass();
        this._refreshTone();
        this._applyChrome();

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
        this._monitorsChangedId = disconnectSignal(
            Main.layoutManager, this._monitorsChangedId);
        this._editModeId = disconnectSignal(this._panel, this._editModeId);
        this._metricsId = disconnectSignal(this._panel, this._metricsId);
        this._opacityId = disconnectSignal(this._panel, this._opacityId);
        this._settingsOpacityId = disconnectSignal(
            this._settings, this._settingsOpacityId);
        this._settingsBlurId = disconnectSignal(
            this._settings, this._settingsBlurId);
        this._settingsScrimId = disconnectSignal(
            this._settings, this._settingsScrimId);
        this._settingsRadiusId = disconnectSignal(
            this._settings, this._settingsRadiusId);
        this._settingsColorsId = disconnectSignal(
            this._settings, this._settingsColorsId);
        this._menuOpenId = disconnectSignal(this._menu, this._menuOpenId);
        this._clearBackdropSoon();

        if (this._tone) {
            if (this._toneListener)
                this._tone.disconnect(this._toneListener);
            this._tone.destroy();
            this._tone = null;
            this._toneListener = null;
        }

        this._unwatchMenuTransform();
        this._allocId = disconnectSignal(this._shell, this._allocId);
        this._settingsAllocId = disconnectSignal(
            this._settingsShell, this._settingsAllocId);
        if (this._shell)
            this._detachRoundClip(this._shell);
        this._detachSettingsRoundClip();
        if (this._backdrop) {
            this._detachBackdropRound();
            this._detachBackdropBlur();
        }
        this._detachSettingsBackdropRound();
        this._detachSettingsBackdropBlur();
        this._blurActor = null;
        if (this._backdrop) {
            this._backdrop.get_parent()?.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }
        if (this._settingsBackdrop) {
            this._settingsBackdrop.get_parent()?.remove_child(this._settingsBackdrop);
            this._settingsBackdrop.destroy();
            this._settingsBackdrop = null;
        }

        this._unmountSettingsWindow();

        if (this._shell) {
            this._shell.get_parent()?.remove_child(this._shell);
            if (this._panel) {
                try {
                    this._shell.remove_child(this._panel);
                } catch (_e) {
                    // ignore
                }
            }
            this._shell.destroy();
            this._shell = null;
        }

        if (this._panel) {
            this._panel.destroy();
            this._panel = null;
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
        this._menuActor = null;
        this._boxPointer = null;

        try {
            Main.panel.closeQuickSettings();
        } catch (_e) {
            // Menu may already be closed.
        }
    }

    _connectSetting(key, callback) {
        try {
            return this._settings.connect(`changed::${key}`, callback);
        } catch (_e) {
            return 0;
        }
    }

    _readGlass() {
        const stored = readGlassSettings(this._settings);
        this._panelOpacity = stored.opacity;
        this._panelBlur = stored.blur;
        this._autoScrim = stored.autoScrim;
        this._panelRadius = stored.radius;
        this._applyChrome();
    }

    _panelRect() {
        const actor = this._shell;
        if (actor && actor.width > 8 && actor.height > 8) {
            try {
                const [x, y] = actor.get_transformed_position();
                if (Number.isFinite(x) && Number.isFinite(y)) {
                    return {
                        x,
                        y,
                        width: actor.width,
                        height: actor.height,
                    };
                }
            } catch (_e) {
                // fall through to the estimated Quick Settings rect
            }
        }

        const monitor = Main.layoutManager.primaryMonitor;
        const width = Math.min(460, monitor?.width || 460);
        const height = Math.min(560, Math.floor((monitor?.height || 720) * 0.7));
        return {
            x: (monitor?.x || 0) + (monitor?.width || width) - width - 12,
            y: (monitor?.y || 0) + 36,
            width,
            height,
        };
    }

    _refreshTone() {
        if (!this._tone)
            return;
        this._tone.refresh(this._panelRect());
        this._applyChrome();
    }

    _monitorLimits() {
        const monitor = Main.layoutManager.primaryMonitor;
        const width = monitor?.width || 1280;
        const height = monitor?.height || 720;
        const top = (Main.layoutManager.primaryMonitor?.y || 0) +
            (Main.panel?.height || 32) + 8;
        const room = (Main.layoutManager.primaryMonitor?.y || 0) + height - top - 8;
        return {
            maxWidth: Math.max(280, Math.floor(width * MAX_SCREEN_FRACTION)),
            maxHeight: Math.max(240, Math.min(
                Math.floor(height * MAX_PANEL_HEIGHT_FRACTION),
                room)),
        };
    }

    /** Painted Control Center card. Preferred height ignores the live max-height cap. */
    _controlCenterRect() {
        const actor = this._shell;
        if (actor && actor.width > 8 && actor.height > 8) {
            try {
                const [x, y] = actor.get_transformed_position();
                const [width, height] = actor.get_transformed_size();
                if ([x, y, width, height].every(Number.isFinite) &&
                    width > 8 && height > 8) {
                    return {
                        x,
                        y,
                        width: Math.round(width),
                        height: Math.round(height),
                    };
                }
            } catch (_e) {
                // Transformed geometry is unavailable before the first map.
            }
        }
        return null;
    }

    _controlCenterHeight() {
        const rect = this._controlCenterRect();
        if (rect?.height > 8)
            return rect.height;
        const shellH = this._shell?.height ?? 0;
        return shellH > 8 ? Math.round(shellH) : 0;
    }

    _settingsCardSize() {
        const monitor = Main.layoutManager.primaryMonitor;
        const maxW = Math.floor((monitor?.width || 1280) * MAX_SCREEN_FRACTION);
        const maxH = Math.floor((monitor?.height || 720) * MAX_SCREEN_FRACTION);
        const height = this._settingsWindowHeight();
        return {
            width: Math.max(420, Math.min(SETTINGS_WIDTH, maxW)),
            height: height > 8
                ? height
                : Math.max(420, Math.min(SETTINGS_HEIGHT, maxH)),
        };
    }

    /**
     * The edit card keeps the tallest Control Center height seen in this
     * edit session. Tab switches and a shorter board never shrink it.
     */
    _settingsWindowHeight() {
        const liveH = this._controlCenterHeight();
        if (!this._panel?.editMode) {
            this._editWindowHeight = 0;
            return liveH;
        }
        if (liveH > 8)
            this._editWindowHeight = Math.max(this._editWindowHeight || 0, liveH);
        if (this._editWindowHeight > 8)
            return this._editWindowHeight;
        return liveH;
    }

    /** Control Center keeps its width. Edit settings open in a second card. */
    _applyChrome() {
        const {maxWidth, maxHeight} = this._monitorLimits();
        const board = this._panel?.boardWidth ?? 426;
        const width = Math.min(board + SHELL_CHROME, maxWidth);
        if (this._boxPointerBin) {
            this._boxPointerBin.set_style(
                `min-width: ${width}px; max-width: ${width}px; max-height: ${maxHeight}px;` +
                'background-color: transparent; border: none; box-shadow: none; padding: 0;');
        }
        this._glass = resolveGlass({
            opacity: this._panelOpacity,
            blur: this._panelBlur,
            autoScrim: this._autoScrim,
            luminance: this._tone?.luminance ?? 0.18,
        });

        const [r, g, b] = this._panelFillRgb();
        const alpha = this._glass.scrim;
        const fill = `background-color: rgba(${r}, ${g}, ${b}, ${alpha});`;

        if (this._shell) {
            this._shell.set_style(
                `max-width: ${width}px; max-height: ${maxHeight}px;` + fill);
            this._shell.opacity = 255;
            this._syncShellTheme(this._shell);
        }

        this._syncSettingsWindow(maxHeight, this._settingsCardFill(fill));
        this._panel?.setBackgroundLuminance?.(this._tone?.luminance ?? 0.18);
        this._panel?.setGlassLevel?.(this._glass);
        this._syncBlur();
        this._updateRoundClip();
        this._updateSettingsRoundClip();
        this._syncBackdrop();
    }

    _panelFillRgb() {
        const hex = resolvePanelColor(readTileColors(this._settings));
        const {r, g, b} = hexToRgb(hex);
        return [r, g, b];
    }

    _settingsCardFill(glassFill) {
        if (SETTINGS_USE_GLASS)
            return glassFill;
        const [r, g, b] = PANEL_FILL_DARK;
        return `background-color: rgba(${r}, ${g}, ${b}, 1);`;
    }

    _syncShellTheme(actor) {
        if (!actor)
            return;
        actor.remove_style_class_name('pulse-theme-light');
        const thin = !!this._glass?.thin &&
            (actor !== this._settingsShell || SETTINGS_USE_GLASS);
        setStyleClass(actor, 'pulse-glass-thin', thin);
    }

    _mountSettingsWindow() {
        if (this._settingsShell || !this._menuActor)
            return;

        this._settingsShell = new St.BoxLayout({
            style_class: 'pulse-shell pulse-settings-shell',
            orientation: Clutter.Orientation.VERTICAL,
            visible: false,
            reactive: true,
            clip_to_allocation: true,
            x_expand: false,
            y_expand: false,
        });

        const sidebar = this._panel?.sidebar;
        if (sidebar) {
            sidebar.get_parent()?.remove_child(sidebar);
            this._settingsShell.add_child(sidebar);
        }
        this._menuActor.add_child(this._settingsShell);
        try {
            this._menuActor.set_child_above_sibling(this._settingsShell, null);
        } catch (_e) {
            // Overlay sibling may not be ready yet.
        }
    }

    _unmountSettingsWindow() {
        const sidebar = this._panel?.sidebar;
        if (sidebar && sidebar.get_parent() === this._settingsShell) {
            try {
                this._settingsShell.remove_child(sidebar);
            } catch (_e) {
                // ignore
            }
        }
        if (this._settingsShell) {
            this._settingsShell.get_parent()?.remove_child(this._settingsShell);
            this._settingsShell.destroy();
            this._settingsShell = null;
        }
    }

    _syncSettingsWindow(maxHeight, fill) {
        if (!this._settingsShell)
            return;

        const edit = !!this._panel?.editMode && !!this._menu?.isOpen;
        const card = this._settingsCardSize();
        const width = card.width;
        const height = card.height;
        this._settingsFill = fill;
        this._applySettingsShellSize(width, height, fill);
        this._panel?.setEditWindowSize?.(
            width - SETTINGS_SHELL_PAD_X,
            height - SETTINGS_SHELL_PAD_Y);
        this._syncShellTheme(this._settingsShell);
        this._settingsShell.visible = edit;
        if (edit)
            this._positionSettingsWindow();
        else
            this._settingsBackdrop?.hide();
    }

    _applySettingsShellSize(width, height, fill = this._settingsFill) {
        if (!this._settingsShell)
            return;
        this._settingsShell.set_style(
            `width: ${width}px; height: ${height}px;` +
            `min-width: ${width}px; min-height: ${height}px;` +
            `max-width: ${width}px; max-height: ${height}px;` +
            (fill || ''));
        this._settingsShell.set_size(width, height);
    }

    _matchSettingsHeight() {
        if (!this._settingsShell?.visible)
            return;
        const height = this._settingsWindowHeight();
        if (height < 8 || Math.abs((this._settingsShell.height || 0) - height) < 1)
            return;
        const width = this._settingsShell.width || this._settingsCardSize().width;
        this._applySettingsShellSize(width, height);
        this._panel?.setEditWindowSize?.(
            width - SETTINGS_SHELL_PAD_X,
            height - SETTINGS_SHELL_PAD_Y);
    }

    _positionSettingsWindow() {
        if (!this._settingsShell?.visible || !this._menuActor)
            return;

        const rect = this._controlCenterRect();
        if (!rect)
            return;

        let wx = 0;
        let wy = 0;
        try {
            [wx, wy] = this._menuActor.get_transformed_position();
        } catch (_e) {
            return;
        }
        if (![rect.x, rect.y, rect.width, wx, wy].every(Number.isFinite) ||
            rect.width < 2)
            return;

        const monitor = Main.layoutManager.primaryMonitor;
        const monX = monitor?.x ?? 0;
        const monW = monitor?.width ?? 1280;
        const cardW = this._settingsShell.width || this._settingsCardSize().width;
        const gap = Math.max(12, Math.round(monW * SETTINGS_GAP_FRACTION));
        let x = rect.x - gap - cardW;
        if (x < monX + 8)
            x = rect.x + rect.width + gap;
        x = Math.max(monX + 8, Math.min(x, monX + monW - cardW - 8));
        // Keep the editor on the same top edge as the painted Control Center.
        const y = rect.y;
        this._settingsShell.set_position(Math.round(x - wx), Math.round(y - wy));

        const fade = this._boxPointer?.opacity ?? this._menuActor.opacity ?? 255;
        this._settingsShell.opacity = fade;
    }

    _attachBackdrop() {
        if (!this._backdrop)
            return;
        const parent = this._menuActor?.get_parent?.() ??
            Main.layoutManager.uiGroup;
        if (!parent)
            return;
        this._attachPlate(this._backdrop, parent);
        this._attachPlate(this._settingsBackdrop, parent);
    }

    _attachPlate(plate, parent) {
        if (!plate || !parent)
            return;
        if (plate.get_parent() !== parent) {
            plate.get_parent()?.remove_child(plate);
            parent.add_child(plate);
        }
        if (this._menuActor?.get_parent() === parent) {
            try {
                parent.set_child_below_sibling(plate, this._menuActor);
            } catch (_e) {
                // Menu may not be parented yet.
            }
        }
    }

    _watchMenuTransform() {
        this._unwatchMenuTransform();
        const actor = this._boxPointer ?? this._menuActor;
        if (!actor)
            return;
        const sync = () => {
            this._positionSettingsWindow();
            this._syncBackdrop();
        };
        for (const signal of [
            'notify::opacity',
            'notify::translation-x',
            'notify::translation-y',
            'notify::scale-x',
            'notify::scale-y',
            'notify::allocation',
            'notify::mapped',
            'notify::visible',
        ]) {
            try {
                this._menuTransformIds.push(actor.connect(signal, sync));
            } catch (_e) {
                // Signal may be unavailable on this actor.
            }
        }
        if (this._menuActor && this._menuActor !== actor) {
            try {
                this._menuMappedId = this._menuActor.connect('notify::mapped', sync);
            } catch (_e) {
                this._menuMappedId = 0;
            }
            try {
                this._menuVisibleId = this._menuActor.connect('notify::visible', sync);
            } catch (_e) {
                this._menuVisibleId = 0;
            }
        }
        if (this._shell) {
            try {
                this._shellMappedId = this._shell.connect('notify::mapped', sync);
            } catch (_e) {
                this._shellMappedId = 0;
            }
        }
    }

    _unwatchMenuTransform() {
        const actor = this._boxPointer ?? this._menuActor;
        if (actor) {
            for (const id of this._menuTransformIds ?? [])
                disconnectSignal(actor, id);
        }
        this._menuTransformIds = [];
        this._menuMappedId = disconnectSignal(this._menuActor, this._menuMappedId);
        this._menuVisibleId = disconnectSignal(this._menuActor, this._menuVisibleId);
        this._shellMappedId = disconnectSignal(this._shell, this._shellMappedId);
        this._clearBackdropSoon();
    }

    _syncBackdropSoon() {
        if (this._backdropSoonId)
            return;
        try {
            this._backdropSoonId = global.compositor.get_laters().add(
                Meta.LaterType.BEFORE_REDRAW, () => {
                    this._backdropSoonId = 0;
                    this._syncBackdrop();
                    this._backdrop?.paintActor?.queue_redraw();
                    return GLib.SOURCE_REMOVE;
                });
        } catch (_e) {
            this._backdropSoonId = 0;
            this._syncBackdrop();
        }
    }

    _clearBackdropSoon() {
        if (!this._backdropSoonId)
            return;
        try {
            global.compositor.get_laters().remove(this._backdropSoonId);
        } catch (_e) {
            // Later may already have run.
        }
        this._backdropSoonId = 0;
    }

    _menuPainted() {
        const actor = this._boxPointer ?? this._menuActor;
        return !!(actor?.mapped && actor?.visible);
    }

    _syncBackdrop() {
        if (this._syncingBackdrop)
            return;
        this._syncingBackdrop = true;
        try {
            this._matchSettingsHeight();
            this._positionSettingsWindow();
            this._syncPlate(this._backdrop, this._shell, () => this._updateBackdropRound());
            const edit = !!this._panel?.editMode && !!this._settingsShell?.visible;
            if (edit && SETTINGS_USE_GLASS)
                this._syncPlate(this._settingsBackdrop, this._settingsShell,
                    () => this._updateSettingsBackdropRound());
            else
                this._settingsBackdrop?.hide();
        } finally {
            this._syncingBackdrop = false;
        }
    }

    _syncPlate(plate, actor, updateRound) {
        if (!plate)
            return;
        this._attachBackdrop();
        const radius = this._glass?.blurRadius ?? 0;
        // Follow the painted menu, not isOpen: open-state flips before show
        // and after the close animation starts.
        if (!this._menuPainted() || radius <= 0 || !actor?.mapped) {
            if (plate.visible)
                plate.hide();
            return;
        }
        const parent = plate.get_parent();
        if (!parent) {
            if (plate.visible)
                plate.hide();
            return;
        }

        let x = 0;
        let y = 0;
        let w = 0;
        let h = 0;
        try {
            [x, y] = actor.get_transformed_position();
            [w, h] = actor.get_transformed_size();
        } catch (_e) {
            if (plate.visible)
                plate.hide();
            return;
        }
        if (!Number.isFinite(x) || !Number.isFinite(y) || w < 2 || h < 2) {
            if (plate.visible)
                plate.hide();
            return;
        }

        let px = 0;
        let py = 0;
        try {
            [px, py] = parent.get_transformed_position();
        } catch (_e) {
            px = 0;
            py = 0;
        }
        const nextX = Math.round(x - px);
        const nextY = Math.round(y - py);
        const nextW = Math.max(1, Math.round(w));
        const nextH = Math.max(1, Math.round(h));
        if (plate.x !== nextX || plate.y !== nextY)
            plate.set_position(nextX, nextY);
        if (plate.width !== nextW || plate.height !== nextH)
            plate.set_size(nextW, nextH);
        updateRound?.();
        const fade = this._boxPointer?.opacity ?? this._menuActor?.opacity ?? 255;
        if (plate.opacity !== fade)
            plate.opacity = fade;
        if (!plate.visible)
            plate.show();
        if (this._menuActor?.get_parent() === parent &&
            plate.get_next_sibling() !== this._menuActor) {
            try {
                parent.set_child_below_sibling(plate, this._menuActor);
            } catch (_e) {
                // ignore
            }
        }
    }

    _scaleFactor() {
        try {
            return St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        } catch (_e) {
            return 1;
        }
    }

    /** Display scale and board scale. Both glass cards use this one factor. */
    _cornerScale() {
        const board = cellScale();
        const panel = Number.isFinite(board) && board > 0 ? board : 1;
        return this._scaleFactor() * panel;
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

    _syncBlur() {
        if (!this._backdrop)
            return;
        const scale = this._scaleFactor();
        const radius = Math.max(0, Math.round((this._glass?.blurRadius ?? 40) * scale));
        const brightness = BLUR_BRIGHTNESS_DARK;
        this._backdrop.setBlur(radius);
        this._syncBackdropBlur(radius, brightness);
        if (SETTINGS_USE_GLASS) {
            this._settingsBackdrop?.setBlur(radius);
            this._syncSettingsBackdropBlur(radius, brightness);
        } else {
            this._settingsBackdrop?.setBlur(0);
            this._syncSettingsBackdropBlur(0, brightness);
        }
        this._syncBackdrop();
    }

    _backdropPaint() {
        return this._backdrop?.paintActor ?? this._backdrop;
    }

    _settingsBackdropPaint() {
        return this._settingsBackdrop?.paintActor ?? this._settingsBackdrop;
    }

    _attachActorBlur(actor, name, warnLabel) {
        if (!actor)
            return null;
        try {
            const effect = new Shell.BlurEffect({
                mode: Shell.BlurMode.ACTOR,
                radius: 40,
                brightness: BLUR_BRIGHTNESS_DARK,
            });
            actor.add_effect_with_name(name, effect);
            return effect;
        } catch (e) {
            console.warn(`Pulse: ${warnLabel}: ${e.message}`);
            return null;
        }
    }

    _removeNamedEffect(actor, name) {
        if (!actor)
            return;
        try {
            if (actor.get_effect(name))
                actor.remove_effect_by_name(name);
        } catch (_e) {
            // ignore
        }
    }

    _attachBackdropBlur() {
        if (this._backdropBlur)
            return;
        this._backdropBlur = this._attachActorBlur(
            this._backdropPaint(), BLUR_NAME, 'actor blur unavailable');
    }

    _detachBackdropBlur() {
        const actor = this._backdropPaint();
        if (!actor)
            return;
        this._removeNamedEffect(actor, BLUR_NAME);
        this._backdropBlur = null;
    }

    _attachSettingsBackdropBlur() {
        if (this._settingsBackdropBlur)
            return;
        this._settingsBackdropBlur = this._attachActorBlur(
            this._settingsBackdropPaint(),
            SETTINGS_BLUR_NAME,
            'settings actor blur unavailable');
    }

    _detachSettingsBackdropBlur() {
        const actor = this._settingsBackdropPaint();
        if (!actor)
            return;
        this._removeNamedEffect(actor, SETTINGS_BLUR_NAME);
        this._settingsBackdropBlur = null;
    }

    _syncBackdropBlur(radius, brightness) {
        this._syncBlurEffect(this._backdropBlur, radius, brightness);
    }

    _syncSettingsBackdropBlur(radius, brightness) {
        this._syncBlurEffect(this._settingsBackdropBlur, radius, brightness);
    }

    _syncBlurEffect(effect, radius, brightness) {
        if (!effect)
            return;
        try {
            if (effect.enabled !== undefined)
                effect.enabled = radius > 0;
            if (typeof effect.set_radius === 'function')
                effect.set_radius(radius);
            else if (effect.radius !== undefined)
                effect.radius = radius;
            const value = Math.max(0, Math.min(1, brightness));
            if (typeof effect.set_brightness === 'function')
                effect.set_brightness(value);
            else if (effect.brightness !== undefined)
                effect.brightness = value;
        } catch (e) {
            console.warn(`Pulse: actor blur sync failed: ${e.message}`);
        }
    }

    _attachNamedRound(actor, name, warnLabel) {
        if (!actor)
            return null;
        try {
            const effect = new RoundedClipEffect();
            actor.add_effect_with_name(name, effect);
            return effect;
        } catch (e) {
            console.warn(`Pulse: ${warnLabel}: ${e.message}`);
            return null;
        }
    }

    _attachBackdropRound() {
        if (!this._backdrop || this._backdropRound)
            return;
        this._backdropRound = this._attachNamedRound(
            this._backdrop, ROUND_NAME, 'backdrop clip unavailable');
    }

    _detachBackdropRound() {
        if (!this._backdrop)
            return;
        this._removeNamedEffect(this._backdrop, ROUND_NAME);
        this._backdropRound = null;
    }

    _attachSettingsBackdropRound() {
        if (!this._settingsBackdrop || this._settingsBackdropRound)
            return;
        this._settingsBackdropRound = this._attachNamedRound(
            this._settingsBackdrop, ROUND_NAME, 'settings backdrop clip unavailable');
    }

    _detachSettingsBackdropRound() {
        if (!this._settingsBackdrop)
            return;
        this._removeNamedEffect(this._settingsBackdrop, ROUND_NAME);
        this._settingsBackdropRound = null;
    }

    _updateBackdropRound() {
        this._updatePlateRound(this._backdropRound, this._backdrop);
    }

    _updateSettingsBackdropRound() {
        this._updatePlateRound(this._settingsBackdropRound, this._settingsBackdrop);
    }

    _updatePlateRound(effect, plate) {
        if (!plate)
            return;
        const w = plate.width;
        const h = plate.height;
        if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1)
            return;
        const radius = panelCornerRadius(w, h, this._panelRadius, this._cornerScale());
        if (!effect)
            return;
        try {
            effect.update(
                w, h,
                radius,
                0,
                [1, 1, 1, 0],
                1.0);
        } catch (e) {
            console.warn(`Pulse: backdrop clip update: ${e.message}`);
        }
    }

    _attachRoundClip(actor) {
        if (this._roundEffect && actor?.get_effect(ROUND_NAME) === this._roundEffect) {
            this._updateRoundClip();
            return;
        }
        this._detachRoundClip(actor);
        this._prepareClip(actor);
        this._roundEffect = this._attachNamedRound(
            actor, ROUND_NAME, 'rounded clip unavailable');
    }

    _detachRoundClip(actor) {
        if (!actor)
            return;
        this._removeNamedEffect(actor, ROUND_NAME);
        this._roundEffect = null;
    }

    _attachSettingsRoundClip() {
        if (!this._settingsShell)
            return;
        if (this._settingsRound &&
            this._settingsShell.get_effect(SETTINGS_ROUND_NAME) === this._settingsRound) {
            this._updateSettingsRoundClip();
            return;
        }
        this._detachSettingsRoundClip();
        this._prepareClip(this._settingsShell);
        this._settingsRound = this._attachNamedRound(
            this._settingsShell, SETTINGS_ROUND_NAME, 'settings rounded clip unavailable');
    }

    _detachSettingsRoundClip() {
        if (!this._settingsShell)
            return;
        this._removeNamedEffect(this._settingsShell, SETTINGS_ROUND_NAME);
        this._settingsRound = null;
    }

    _updateRoundClip() {
        this._updateShellRound(this._roundEffect, this._shell);
    }

    _updateSettingsRoundClip() {
        this._updateShellRound(this._settingsRound, this._settingsShell);
    }

    _updateShellRound(effect, actor) {
        if (!effect || !actor)
            return;
        const rawW = actor.width;
        const rawH = actor.height;
        if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 1 || rawH < 1)
            return;
        const scale = this._scaleFactor();
        const rim = this._glass?.borderAlpha ?? 0.22;
        const border = [1, 1, 1, rim];
        try {
            effect.update(
                rawW, rawH,
                panelCornerRadius(rawW, rawH, this._panelRadius, this._cornerScale()),
                GLASS_BORDER * scale,
                border,
                1.0);
        } catch (e) {
            console.warn(`Pulse: round clip update: ${e.message}`);
        }
    }
}
