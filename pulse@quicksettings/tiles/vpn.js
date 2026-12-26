// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {findNetworkToggle, openSettingsPanel} from '../utils.js';
import {BaseAdapter} from './base.js';

export class VpnAdapter extends BaseAdapter {
    getState() {
        return this._toggleState(findNetworkToggle('vpn'), {
            title: 'VPN',
            iconName: 'network-vpn-symbolic',
            keepSubtitle: true,
        });
    }

    _attach() {
        this._bindToggle(findNetworkToggle('vpn'));
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        this._activateToggle(findNetworkToggle('vpn'));
    }

    getMenuToggle() {
        return findNetworkToggle('vpn');
    }

    openSettings() {
        openSettingsPanel('gnome-network-panel.desktop');
    }
}
