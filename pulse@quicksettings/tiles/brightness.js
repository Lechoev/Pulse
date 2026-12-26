// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class BrightnessAdapter extends BaseAdapter {
    _item() {
        return firstQuickItem(getQuickSettings()?._brightness);
    }

    getState() {
        const item = this._item();
        if (!item) {
            return {
                available: false,
                checked: false,
                title: 'Brightness',
                subtitle: null,
                iconName: 'display-brightness-symbolic',
                value: 0,
            };
        }

        const slider = item.slider;
        const max = slider?.maximum_value > 0 ? slider.maximum_value : 1;
        const value = (slider?.value ?? 0) / max;
        const available = item.visible !== false && Number.isFinite(value);
        return {
            available,
            checked: false,
            title: 'Brightness',
            subtitle: null,
            iconName: item.icon_name || item.iconName || 'display-brightness-symbolic',
            value: available ? value : 0,
        };
    }

    _attach() {
        this._bindSlider(this._item());
    }

    _isBound() {
        return !!this._object;
    }

    setValue(value) {
        this._setSliderValue(this._item(), value);
    }

    openSettings() {
        openSettingsPanel('gnome-power-panel.desktop');
    }
}
