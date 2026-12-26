// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings} from '../utils.js';
import {BaseAdapter} from './base.js';

export class AirplaneAdapter extends BaseAdapter {
    _toggle() {
        return firstQuickItem(getQuickSettings()?._rfkill);
    }

    getState() {
        return this._toggleState(this._toggle(), {
            title: 'Airplane Mode',
            iconName: 'airplane-mode-symbolic',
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
