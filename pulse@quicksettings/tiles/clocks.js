// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {BaseAdapter} from './base.js';

const DESKTOP_IDS = [
    'org.gnome.clocks.desktop',
    'org.gnome.Clocks.desktop',
    'gnome-clocks.desktop',
];

export class ClocksAdapter extends BaseAdapter {
    _app() {
        const system = Shell.AppSystem.get_default();
        for (const id of DESKTOP_IDS) {
            const app = system.lookup_app(id);
            if (app)
                return app;
        }
        return null;
    }

    getState() {
        return {
            available: !!this._app(),
            checked: false,
            title: 'Clocks',
            subtitle: null,
            iconName: 'org.gnome.Clocks-symbolic',
        };
    }

    activate() {
        const app = this._app();
        if (!app) {
            console.warn('Pulse: Clocks not found');
            return;
        }

        Main.overview.hide();
        try {
            Main.panel.closeQuickSettings?.();
        } catch (_e) {
            // ignore
        }
        app.activate();
    }
}
