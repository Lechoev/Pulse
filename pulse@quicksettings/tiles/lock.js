// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

import {BaseAdapter} from './base.js';

export class LockAdapter extends BaseAdapter {
    getState() {
        return {
            available: true,
            checked: false,
            title: 'Lock',
            subtitle: null,
            iconName: 'system-lock-screen-symbolic',
        };
    }

    activate() {
        try {
            SystemActions.getDefault().activateLockScreen();
        } catch (e) {
            console.warn(`Pulse: lock screen failed: ${e.message}`);
        }
    }
}
