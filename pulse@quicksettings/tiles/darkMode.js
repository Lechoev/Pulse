// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings} from '../utils.js';
import {BaseAdapter} from './base.js';

export class DarkModeAdapter extends BaseAdapter {
    _toggle() {
        return firstQuickItem(getQuickSettings()?._darkMode);
    }

    getState() {
        return this._toggleState(this._toggle(), {
            title: 'Dark Style',
            iconName: 'dark-mode-symbolic',
            availableWhenMissing: true,
            alwaysAvailable: true,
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
}
