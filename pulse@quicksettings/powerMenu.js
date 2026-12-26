// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

/**
 * Header power button with Suspend / Restart / Power Off / Log Out.
 */
export const PulsePowerButton = GObject.registerClass({
    Signals: {
        'color-pick': {},
    },
}, class PulsePowerButton extends St.Button {
    _init() {
        const icon = new St.Icon({
            style_class: 'pulse-power-icon',
            icon_name: 'system-shutdown-symbolic',
            icon_size: 12,
        });
        super._init({
            style_class: 'pulse-power-button',
            child: icon,
            can_focus: true,
            reactive: true,
            accessible_name: 'Power',
        });
        this.icon = icon;
        this._colorPickMode = false;
        this.set_size(24, 24);
        this.set_style(
            'width: 24px; height: 24px; min-width: 24px; min-height: 24px;' +
            'padding: 0; border-radius: 12px;');

        this._actions = SystemActions.getDefault();
        this._menu = new PopupMenu.PopupMenu(this, 0.5, St.Side.BOTTOM);
        this._menu.actor.add_style_class_name('pulse-power-menu');
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();

        this._manager = new PopupMenu.PopupMenuManager(this);
        this._manager.addMenu(this._menu);

        this._addItem('system-suspend-symbolic', 'Suspend', () => {
            this._actions.activateSuspend();
        });
        this._addItem('view-refresh-symbolic', 'Restart', () => {
            this._actions.activateRestart();
        });
        this._addItem('system-shutdown-symbolic', 'Power Off', () => {
            this._actions.activatePowerOff();
        });
        this._addItem('system-log-out-symbolic', 'Log Out', () => {
            this._actions.activateLogout();
        });

        this.connect('clicked', () => this._onClicked());
        this.connect('destroy', () => this._destroyMenu());
    }

    setColorPickMode(active) {
        this._colorPickMode = !!active;
        if (this._colorPickMode)
            this._menu?.close();
    }

    _onClicked() {
        if (this._colorPickMode) {
            this.emit('color-pick');
            return;
        }
        this._toggleMenu();
    }

    _addItem(iconName, label, activate) {
        const item = new PopupMenu.PopupImageMenuItem(label, iconName);
        item.connect('activate', () => {
            try {
                Main.panel.closeQuickSettings?.();
            } catch (_e) {
                // ignore
            }
            try {
                activate();
            } catch (e) {
                console.warn(`Pulse: power action failed: ${e.message}`);
            }
        });
        this._menu.addMenuItem(item);
    }

    _toggleMenu() {
        if (this._menu.isOpen)
            this._menu.close();
        else
            this._menu.open();
    }

    _destroyMenu() {
        try {
            this._menu?.close();
        } catch (_e) {
            // ignore
        }
        try {
            this._manager?.removeMenu?.(this._menu);
        } catch (_e) {
            // ignore
        }
        try {
            this._menu?.destroy?.();
        } catch (_e) {
            // ignore
        }
        this._menu = null;
        this._manager = null;
    }
});
