// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {BaseAdapter} from './base.js';

export class ScreenshotAdapter extends BaseAdapter {
    getState() {
        return {
            available: true,
            checked: false,
            title: 'Screenshot',
            subtitle: null,
            iconName: 'screenshooter-symbolic',
        };
    }

    activate() {
        try {
            Main.panel.closeQuickSettings?.();
        } catch (_e) {
            // ignore
        }

        try {
            if (Main.screenshotUI?.open) {
                Main.screenshotUI.open();
                return;
            }
        } catch (_e) {
            // fall through
        }

        try {
            // Older Shell builds.
            Main.screenshotUI?.show?.();
        } catch (e) {
            console.warn(`Pulse: screenshot UI unavailable: ${e.message}`);
        }
    }
}
