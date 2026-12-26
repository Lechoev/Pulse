// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class BluetoothAdapter extends BaseAdapter {
    _toggle() {
        return firstQuickItem(getQuickSettings()?._bluetooth);
    }

    getState() {
        return this._toggleState(this._toggle(), {
            title: 'Bluetooth',
            iconName: 'bluetooth-active-symbolic',
            keepSubtitle: true,
        });
    }

    _attach() {
        this._bindToggle(this._toggle());
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        this._emitClick(this._toggle());
    }

    getMenuToggle() {
        return this._toggle();
    }

    openSettings() {
        openSettingsPanel('gnome-bluetooth-panel.desktop');
    }
}
