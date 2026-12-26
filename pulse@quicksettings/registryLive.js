// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {AirplaneAdapter} from './tiles/airplane.js';
import {BluetoothAdapter} from './tiles/bluetooth.js';
import {BrightnessAdapter} from './tiles/brightness.js';
import {CalculatorAdapter} from './tiles/calculator.js';
import {ClocksAdapter} from './tiles/clocks.js';
import {DarkModeAdapter} from './tiles/darkMode.js';
import {DoNotDisturbAdapter} from './tiles/doNotDisturb.js';
import {KeyboardAdapter} from './tiles/keyboard.js';
import {LockAdapter} from './tiles/lock.js';
import {MediaAdapter} from './tiles/mediaLive.js';
import {NightLightAdapter} from './tiles/nightLight.js';
import {PowerAdapter} from './tiles/power.js';
import {ScreenRecordAdapter} from './tiles/screenRecord.js';
import {ScreenshotAdapter} from './tiles/screenshot.js';
import {SettingsAdapter} from './tiles/settings.js';
import {StopwatchAdapter} from './tiles/stopwatch.js';
import {TimerAdapter} from './tiles/timer.js';
import {VolumeAdapter} from './tiles/volume.js';
import {VpnAdapter} from './tiles/vpn.js';
import {WifiAdapter} from './tiles/wifi.js';

const DEFINITIONS = [
    {
        id: 'wifi',
        kind: 'hybrid',
        title: 'Wi-Fi',
        iconName: 'network-wireless-symbolic',
        defaultColSpan: 2,
        defaultRowSpan: 2,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new WifiAdapter(),
    },
    {
        id: 'bluetooth',
        kind: 'hybrid',
        title: 'Bluetooth',
        iconName: 'bluetooth-active-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new BluetoothAdapter(),
    },
    {
        id: 'airplane',
        kind: 'toggle',
        title: 'Airplane Mode',
        iconName: 'airplane-mode-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new AirplaneAdapter(),
    },
    {
        id: 'night-light',
        kind: 'toggle',
        title: 'Night Light',
        iconName: 'night-light-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new NightLightAdapter(),
    },
    {
        id: 'dark-mode',
        kind: 'toggle',
        title: 'Dark Style',
        iconName: 'dark-mode-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new DarkModeAdapter(),
    },
    {
        id: 'do-not-disturb',
        kind: 'toggle',
        title: 'Do Not Disturb',
        iconName: 'preferences-system-notifications-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new DoNotDisturbAdapter(),
    },
    {
        id: 'power',
        kind: 'hybrid',
        title: 'Power Mode',
        iconName: 'power-profile-balanced-symbolic',
        defaultColSpan: 2,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new PowerAdapter(),
    },
    {
        id: 'vpn',
        kind: 'hybrid',
        title: 'VPN',
        iconName: 'network-vpn-symbolic',
        defaultColSpan: 2,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new VpnAdapter(),
    },
    {
        id: 'keyboard',
        kind: 'hybrid',
        title: 'Keyboard',
        iconName: 'input-keyboard-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new KeyboardAdapter(),
    },
    {
        id: 'settings',
        kind: 'navigate',
        title: 'Settings',
        iconName: 'org.gnome.Settings-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new SettingsAdapter(),
    },
    {
        id: 'screenshot',
        kind: 'navigate',
        title: 'Screenshot',
        iconName: 'screenshooter-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new ScreenshotAdapter(),
    },
    {
        id: 'screen-record',
        kind: 'toggle',
        title: 'Screen Record',
        iconName: 'media-record-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new ScreenRecordAdapter(),
    },
    {
        id: 'calculator',
        kind: 'navigate',
        title: 'Calculator',
        iconName: 'accessories-calculator-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new CalculatorAdapter(),
    },
    {
        id: 'clocks',
        kind: 'navigate',
        title: 'Clocks',
        iconName: 'org.gnome.Clocks-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new ClocksAdapter(),
    },
    {
        id: 'stopwatch',
        kind: 'navigate',
        title: 'Stopwatch',
        iconName: 'stopwatch-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new StopwatchAdapter(),
    },
    {
        id: 'timer',
        kind: 'navigate',
        title: 'Timer',
        iconName: 'alarm-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new TimerAdapter(),
    },
    {
        id: 'lock',
        kind: 'navigate',
        title: 'Lock',
        iconName: 'system-lock-screen-symbolic',
        defaultColSpan: 1,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 2,
        create: () => new LockAdapter(),
    },
    {
        id: 'media',
        kind: 'media',
        title: 'Media',
        iconName: 'audio-x-generic-symbolic',
        defaultColSpan: 2,
        defaultRowSpan: 2,
        minColSpan: 2,
        maxColSpan: 4,
        minRowSpan: 2,
        maxRowSpan: 2,
        create: () => new MediaAdapter(),
    },
    {
        id: 'volume',
        kind: 'slider',
        title: 'Sound',
        iconName: 'audio-volume-high-symbolic',
        defaultColSpan: 4,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 4,
        create: () => new VolumeAdapter(),
    },
    {
        id: 'brightness',
        kind: 'slider',
        title: 'Brightness',
        iconName: 'display-brightness-symbolic',
        defaultColSpan: 4,
        defaultRowSpan: 1,
        minColSpan: 1,
        maxColSpan: 4,
        minRowSpan: 1,
        maxRowSpan: 4,
        create: () => new BrightnessAdapter(),
    },
];

export class Registry {
    constructor() {
        this._defs = new Map(DEFINITIONS.map(def => [def.id, def]));
    }

    has(id) {
        return this._defs.has(id);
    }

    get(id) {
        return this._defs.get(id) ?? null;
    }

    list() {
        return [...this._defs.values()];
    }

    createAdapter(id) {
        const def = this.get(id);
        return def ? def.create() : null;
    }
}
