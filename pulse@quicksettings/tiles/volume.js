// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {firstQuickItem, getQuickSettings, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class VolumeAdapter extends BaseAdapter {
    _item() {
        return firstQuickItem(getQuickSettings()?._volumeOutput);
    }

    getState() {
        const item = this._item();
        if (!item) {
            return {
                available: false,
                checked: false,
                title: 'Sound',
                subtitle: null,
                iconName: 'audio-volume-high-symbolic',
                value: 0,
            };
        }

        return {
            available: item.visible !== false,
            checked: false,
            title: 'Sound',
            subtitle: null,
            iconName: item.icon_name || item.iconName || 'audio-volume-high-symbolic',
            value: this._sliderFraction(item),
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

    toggleMute() {
        const item = this._item();
        item?.emit('icon-clicked');
    }

    openSettings() {
        openSettingsPanel('gnome-sound-panel.desktop');
    }
}
