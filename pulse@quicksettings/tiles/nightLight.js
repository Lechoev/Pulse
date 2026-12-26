// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings} from '../utils.js';
import {BaseAdapter} from './base.js';

export class NightLightAdapter extends BaseAdapter {
    _toggle() {
        return firstQuickItem(getQuickSettings()?._nightLight);
    }

    getState() {
        return this._toggleState(this._toggle(), {
            title: 'Night Light',
            iconName: 'night-light-symbolic',
        });
    }

    _attach() {
        this._bindToggle(this._toggle());
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        const toggle = this._toggle();
        if (!toggle)
            return;
        toggle.checked = !toggle.checked;
    }
}
