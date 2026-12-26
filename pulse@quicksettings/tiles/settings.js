// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {openControlCenter} from '../utils.js';
import {BaseAdapter} from './base.js';

export class SettingsAdapter extends BaseAdapter {
    getState() {
        return {
            available: true,
            checked: false,
            title: 'Settings',
            subtitle: null,
            iconName: 'org.gnome.Settings-symbolic',
        };
    }

    activate() {
        this.openSettings();
    }

    openSettings() {
        openControlCenter();
    }
}
