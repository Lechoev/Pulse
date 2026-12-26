// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {BaseAdapter} from './base.js';

const UIMode = {
    SCREENSHOT: 0,
    SCREENCAST: 1,
};

export class ScreenRecordAdapter extends BaseAdapter {
    getState() {
        const ui = Main.screenshotUI;
        const recording = !!ui?.screencast_in_progress;
        return {
            available: typeof ui?.open === 'function',
            checked: recording,
            title: recording ? 'Stop Recording' : 'Screen Record',
            subtitle: null,
            iconName: recording
                ? 'screencast-stop-symbolic'
                : 'media-record-symbolic',
        };
    }

    _attach() {
        const ui = Main.screenshotUI;
        if (!ui)
            return;

        this._object = ui;
        this._signalIds = [
            ui.connect('notify::screencast-in-progress', () => this._notify()),
        ];
    }

    _isBound() {
        return !!this._object;
    }

    activate() {
        const ui = Main.screenshotUI;
        if (!ui)
            return;

        try {
            Main.panel.closeQuickSettings?.();
        } catch (_e) {
            // ignore
        }

        if (ui.screencast_in_progress) {
            try {
                ui.stopScreencast();
            } catch (e) {
                console.warn(`Pulse: stop screencast failed: ${e.message}`);
            }
            return;
        }

        try {
            const result = ui.open(UIMode.SCREENCAST);
            if (result?.catch)
                result.catch(err => console.warn(`Pulse: screen record UI: ${err}`));
        } catch (e) {
            console.warn(`Pulse: screen record UI unavailable: ${e.message}`);
        }
    }
}
