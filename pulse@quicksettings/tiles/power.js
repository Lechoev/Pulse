// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class PowerAdapter extends BaseAdapter {
    _toggle() {
        return firstQuickItem(getQuickSettings()?._powerProfiles);
    }

    getState() {
        return this._toggleState(this._toggle(), {
            title: 'Power Mode',
            iconName: 'power-profile-balanced-symbolic',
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
        openSettingsPanel('gnome-power-panel.desktop');
    }
}
