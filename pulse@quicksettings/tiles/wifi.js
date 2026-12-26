// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {findNetworkToggle, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class WifiAdapter extends BaseAdapter {
    getState() {
        return this._toggleState(findNetworkToggle('wifi'), {
            title: 'Wi-Fi',
            iconName: 'network-wireless-symbolic',
            keepSubtitle: true,
        });
    }

    _attach() {
        this._bindToggle(findNetworkToggle('wifi'));
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        this._activateToggle(findNetworkToggle('wifi'));
    }

    getMenuToggle() {
        return findNetworkToggle('wifi');
    }

    openSettings() {
        openSettingsPanel('gnome-wifi-panel.desktop');
    }
}
