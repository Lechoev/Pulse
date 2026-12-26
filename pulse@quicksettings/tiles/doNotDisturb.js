// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Gio from 'gi://Gio';

import {disconnectIds} from '../utils.js';
import {BaseAdapter} from './base.js';

const SCHEMA = 'org.gnome.desktop.notifications';

export class DoNotDisturbAdapter extends BaseAdapter {
    constructor() {
        super();
        this._settings = new Gio.Settings({schema_id: SCHEMA});
    }

    getState() {
        const banners = this._settings.get_boolean('show-banners');
        const checked = !banners;
        return {
            available: true,
            checked,
            title: 'Do Not Disturb',
            subtitle: null,
            iconName: checked
                ? 'notifications-disabled-symbolic'
                : 'preferences-system-notifications-symbolic',
        };
    }

    _attach() {
        disconnectIds(this._object, this._signalIds);
        this._signalIds = [];
        this._object = this._settings;
        this._signalIds = [
            this._settings.connect('changed::show-banners', () => this._notify()),
        ];
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        const banners = this._settings.get_boolean('show-banners');
        this._settings.set_boolean('show-banners', !banners);
    }
}
