// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {disconnectIds, firstQuickItem, getQuickSettings, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class KeyboardAdapter extends BaseAdapter {
    _backlightToggle() {
        return firstQuickItem(getQuickSettings()?._backlight);
    }

    /** Stock backlight toggle, only while GNOME is showing it. */
    _usableBacklight() {
        const toggle = this._backlightToggle();
        if (toggle && toggle.visible !== false)
            return toggle;
        return null;
    }

    getState() {
        const toggle = this._usableBacklight();
        if (toggle) {
            return {
                available: true,
                checked: !!toggle.checked,
                title: toggle.title || 'Keyboard',
                subtitle: toggle.subtitle || null,
                iconName: toggle.icon_name || toggle.iconName ||
                    'input-keyboard-symbolic',
            };
        }

        const sources = this._inputSources();
        return {
            available: true,
            checked: false,
            title: 'Keyboard',
            subtitle: sources.current?.displayName || sources.current?.shortName || null,
            iconName: 'input-keyboard-symbolic',
        };
    }

    _attach() {
        const raw = this._backlightToggle();
        this._backlightWatch = raw;
        this._backlightVisibleId = 0;
        if (raw) {
            try {
                this._backlightVisibleId = raw.connect('notify::visible',
                    () => this._onBacklightVisible());
            } catch (_e) {
                this._backlightVisibleId = 0;
            }
        }

        const toggle = this._usableBacklight();
        if (toggle) {
            this._bindToggle(toggle);
            return;
        }

        const ism = this._inputSourceManager();
        if (!ism)
            return;
        this._object = ism;
        try {
            this._signalIds = [
                ism.connect('sources-changed', () => this._notify()),
                ism.connect('current-source-changed', () => this._notify()),
            ];
        } catch (_e) {
            this._signalIds = [];
        }
    }

    _isBound() {
        return !!this._object;
    }

    _detach() {
        if (this._backlightWatch && this._backlightVisibleId) {
            disconnectIds(this._backlightWatch, [this._backlightVisibleId]);
        }
        this._backlightWatch = null;
        this._backlightVisibleId = 0;
        super._detach();
    }

    _onBacklightVisible() {
        if (!this._attached)
            return;
        this._detach();
        this._ensureAttached();
        this._notify();
    }

    activate() {
        const toggle = this._usableBacklight();
        if (toggle) {
            this._emitClick(toggle);
            return;
        }

        // Cycle layouts when the keyboard has no backlight toggle.
        const {list, current} = this._inputSources();
        if (list.length < 2)
            return;
        const index = Math.max(0, list.indexOf(current));
        const next = list[(index + 1) % list.length];
        try {
            next?.activate?.(true);
        } catch (_e) {
            // ignore
        }
        this._notify();
    }

    getMenuToggle() {
        return this._usableBacklight();
    }

    getMenuItems() {
        if (this._usableBacklight())
            return null;

        const {list, current} = this._inputSources();
        const items = list.map(source => ({
            title: source.displayName || source.shortName || source.id,
            subtitle: source.shortName || null,
            iconName: 'input-keyboard-symbolic',
            checked: source === current,
            activate: () => {
                try {
                    source.activate?.(true);
                } catch (_e) {
                    // ignore
                }
                this._notify();
            },
        }));

        items.push({
            title: 'Keyboard Settings',
            iconName: 'preferences-desktop-keyboard-symbolic',
            isSettings: true,
            activate: () => this.openSettings(),
        });
        return items;
    }

    openSettings() {
        openSettingsPanel('gnome-keyboard-panel.desktop');
    }

    _inputSourceManager() {
        try {
            return Main.inputMethod?._inputSourceManager ??
                Main.panel?.statusArea?.keyboard?._inputSourceManager ??
                null;
        } catch (_e) {
            return null;
        }
    }

    _inputSources() {
        const ism = this._inputSourceManager();
        if (!ism)
            return {list: [], current: null};

        let list = [];
        try {
            if (ism.inputSources) {
                list = Object.values(ism.inputSources)
                    .filter(Boolean)
                    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
            } else if (typeof ism.getInputSources === 'function') {
                list = [...ism.getInputSources()];
            }
        } catch (_e) {
            list = [];
        }

        return {
            list,
            current: ism.currentSource ?? list[0] ?? null,
        };
    }
}
