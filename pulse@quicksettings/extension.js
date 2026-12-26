// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {PulseHost} from './hostGlass.js';

export default class PulseExtension extends Extension {
    enable() {
        this._host = new PulseHost(this);
        this._host.enable();
    }

    disable() {
        this._host?.disable();
        this._host = null;
    }
}
