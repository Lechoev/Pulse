// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

/** Active-tile colors: defaults, GSettings JSON, and hex helpers. */

export const TILE_COLORS_KEY = 'tile-colors';

/** Stock Control Center scrim, matching PANEL_FILL_DARK in the live host. */
export const DEFAULT_PANEL_COLOR = '#202024';

export const COLORABLE_TILES = [
    {id: 'wifi', title: 'Wi-Fi', iconName: 'network-wireless-symbolic'},
    {id: 'bluetooth', title: 'Bluetooth', iconName: 'bluetooth-active-symbolic'},
    {id: 'airplane', title: 'Airplane Mode', iconName: 'airplane-mode-symbolic'},
    {id: 'night-light', title: 'Night Light', iconName: 'night-light-symbolic'},
    {id: 'dark-mode', title: 'Dark Style', iconName: 'dark-mode-symbolic'},
    {id: 'do-not-disturb', title: 'Do Not Disturb', iconName: 'notifications-disabled-symbolic'},
    {id: 'power', title: 'Power Mode', iconName: 'power-profile-balanced-symbolic'},
    {id: 'vpn', title: 'VPN', iconName: 'network-vpn-symbolic'},
    {id: 'keyboard', title: 'Keyboard', iconName: 'input-keyboard-symbolic'},
    {id: 'screen-record', title: 'Screen Record', iconName: 'media-record-symbolic'},
    {id: 'volume', title: 'Sound', iconName: 'audio-volume-high-symbolic'},
    {id: 'brightness', title: 'Brightness', iconName: 'display-brightness-symbolic'},
    {id: 'settings', title: 'Settings', iconName: 'org.gnome.Settings-symbolic'},
    {id: 'screenshot', title: 'Screenshot', iconName: 'screenshooter-symbolic'},
    {id: 'lock', title: 'Lock', iconName: 'system-lock-screen-symbolic'},
];

export const DEFAULT_TILE_COLORS = {
    'wifi': '#0a84ff',
    'bluetooth': '#409cff',
    'airplane': '#ff9500',
    'night-light': '#ffb340',
    'dark-mode': '#5e5ce6',
    'do-not-disturb': '#0a84ff',
    'power': '#30d178',
    'vpn': '#64d2ff',
    'keyboard': '#0a84ff',
    'screen-record': '#0a84ff',
    'volume': '#ffffff',
    'brightness': '#ffffff',
    'settings': '#8e8e93',
    'screenshot': '#8e8e93',
    'lock': '#8e8e93',
};

export const COLOR_SWATCHES = [
    '#0a84ff',
    '#ff9500',
    '#30d178',
];

const COLORABLE_IDS = new Set(COLORABLE_TILES.map(tile => tile.id));

export function isColorableTile(id) {
    return COLORABLE_IDS.has(id);
}

const TOGGLE_PREVIEW_SKIP = new Set([
    'volume',
    'brightness',
    'settings',
    'screenshot',
    'lock',
]);

export function hasTogglePreview(id) {
    return COLORABLE_IDS.has(id) && !TOGGLE_PREVIEW_SKIP.has(id);
}

export const HEADER_OFF_IDS = [
    'header-edit',
    'header-cancel',
    'header-power',
];

const TILE_IDS = new Set([
    ...COLORABLE_IDS,
    'calculator',
    'clocks',
    'timer',
    'stopwatch',
    'media',
    ...HEADER_OFF_IDS,
]);

export function hasOffSurface(id) {
    return TILE_IDS.has(id);
}

export const MAX_SAVED_COLORS = 15;

export function emptyTileColors() {
    return {
        shared: null,
        tiles: {},
        sharedOff: null,
        tilesOff: {},
        palette: [],
        defaults: null,
        panel: null,
    };
}

function parseColorMap(source, allowed) {
    const tiles = {};
    if (!source || typeof source !== 'object')
        return tiles;
    for (const [id, value] of Object.entries(source)) {
        const hex = normalizeHex(value);
        if (allowed.has(id) && hex)
            tiles[id] = hex;
    }
    return tiles;
}

function serializeColorMap(source, allowed) {
    const tiles = {};
    if (!source || typeof source !== 'object')
        return tiles;
    for (const id of allowed) {
        const hex = normalizeHex(source[id]);
        if (hex)
            tiles[id] = hex;
    }
    return tiles;
}

export function normalizeHex(value) {
    if (typeof value !== 'string')
        return null;
    const raw = value.trim().toLowerCase();
    const short = /^#([0-9a-f]{3})$/.exec(raw);
    if (short) {
        const [r, g, b] = short[1];
        return `#${r}${r}${g}${g}${b}${b}`;
    }
    if (/^#[0-9a-f]{6}$/.test(raw))
        return raw;
    return null;
}

export function parseTileColors(raw) {
    const empty = emptyTileColors();
    if (!raw || typeof raw !== 'string')
        return empty;
    try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object')
            return empty;
        const shared = normalizeHex(data.shared);
        const tiles = parseColorMap(data.tiles, COLORABLE_IDS);
        const sharedOff = normalizeHex(data.sharedOff);
        const tilesOff = parseColorMap(data.tilesOff, TILE_IDS);
        return {
            shared,
            tiles,
            sharedOff,
            tilesOff,
            palette: paletteOf(data),
            defaults: defaultsOf(data, true),
            panel: normalizeHex(data.panel),
        };
    } catch (_e) {
        return empty;
    }
}

export function serializeTileColors(store) {
    const parsed = store && typeof store === 'object' ? store : emptyTileColors();
    const shared = normalizeHex(parsed.shared);
    const tiles = serializeColorMap(parsed.tiles, COLORABLE_IDS);
    const sharedOff = normalizeHex(parsed.sharedOff);
    const tilesOff = serializeColorMap(parsed.tilesOff, TILE_IDS);
    const palette = paletteOf(parsed);
    const defaults = defaultsOf(parsed);
    const panel = normalizeHex(parsed.panel);
    const defaultsChanged = JSON.stringify(defaults) !== JSON.stringify(COLOR_SWATCHES);
    if (!shared && Object.keys(tiles).length === 0 &&
        !sharedOff && Object.keys(tilesOff).length === 0 &&
        palette.length === 0 && !defaultsChanged && !panel)
        return '';
    const data = {shared, tiles, palette};
    if (sharedOff)
        data.sharedOff = sharedOff;
    if (Object.keys(tilesOff).length > 0)
        data.tilesOff = tilesOff;
    if (defaultsChanged)
        data.defaults = defaults;
    if (panel)
        data.panel = panel;
    return JSON.stringify(data);
}

export function defaultsOf(store, raw = false) {
    if (!Array.isArray(store?.defaults))
        return raw ? null : [...COLOR_SWATCHES];
    const defaults = [];
    for (const value of store.defaults) {
        const hex = normalizeHex(value);
        if (hex)
            defaults.push(hex);
    }
    return defaults;
}

export function paletteOf(store) {
    const source = Array.isArray(store?.palette) ? store.palette : [];
    const palette = [];
    for (const value of source) {
        const hex = normalizeHex(value);
        if (!hex || palette.includes(hex))
            continue;
        palette.push(hex);
        if (palette.length >= MAX_SAVED_COLORS)
            break;
    }
    return palette;
}

export function readTileColors(settings) {
    try {
        return parseTileColors(settings?.get_string(TILE_COLORS_KEY) ?? '');
    } catch (_e) {
        return emptyTileColors();
    }
}

export function writeTileColors(settings, store) {
    if (!settings)
        return;
    try {
        settings.set_string(TILE_COLORS_KEY, serializeTileColors(store));
    } catch (_e) {
        // Schema may not be loaded until the next shell start.
    }
}

export function hasCustomTileColor(store, id) {
    if (!store)
        return false;
    if (normalizeHex(store.shared))
        return true;
    return !!normalizeHex(store.tiles?.[id]);
}

export function resolveTileColor(store, id) {
    const shared = normalizeHex(store?.shared);
    if (shared)
        return shared;
    const own = normalizeHex(store?.tiles?.[id]);
    if (own)
        return own;
    return DEFAULT_TILE_COLORS[id] ?? '#0a84ff';
}

export function hasCustomOffTileColor(store, id) {
    if (!store)
        return false;
    if (normalizeHex(store.sharedOff))
        return true;
    return !!normalizeHex(store.tilesOff?.[id]);
}

export function resolveOffTileColor(store, id) {
    const shared = normalizeHex(store?.sharedOff);
    if (shared)
        return shared;
    return normalizeHex(store?.tilesOff?.[id]);
}

function withOnColors(store, shared, tiles) {
    const current = parseTileColors(serializeTileColors(store));
    return {
        shared,
        tiles,
        sharedOff: current.sharedOff,
        tilesOff: current.tilesOff,
        palette: current.palette,
        defaults: current.defaults,
        panel: current.panel,
    };
}

export function setSharedTileColor(store, hex) {
    const color = normalizeHex(hex);
    if (!color)
        return parseTileColors(serializeTileColors(store));
    return withOnColors(store, color, {});
}

export function setOneTileColor(store, id, hex) {
    const color = normalizeHex(hex);
    if (!COLORABLE_IDS.has(id) || !color)
        return parseTileColors(serializeTileColors(store));
    const tiles = {};
    for (const tile of COLORABLE_TILES)
        tiles[tile.id] = resolveTileColor(store, tile.id);
    tiles[id] = color;
    return withOnColors(store, null, tiles);
}

export function setSharedOffTileColor(store, hex) {
    const color = normalizeHex(hex);
    const current = parseTileColors(serializeTileColors(store));
    if (!color)
        return current;
    return {
        ...current,
        sharedOff: color,
        tilesOff: {},
    };
}

export function clearOffTileColor(store, id) {
    const current = parseTileColors(serializeTileColors(store));
    if (id === '*') {
        return {
            ...current,
            sharedOff: null,
            tilesOff: {},
        };
    }
    if (!hasOffSurface(id))
        return current;
    const tilesOff = {...current.tilesOff};
    if (current.sharedOff) {
        for (const tileId of TILE_IDS)
            tilesOff[tileId] = current.sharedOff;
    }
    delete tilesOff[id];
    return {
        ...current,
        sharedOff: null,
        tilesOff,
    };
}

export function setOneOffTileColor(store, id, hex) {
    const color = normalizeHex(hex);
    const current = parseTileColors(serializeTileColors(store));
    if (!hasOffSurface(id) || !color)
        return current;
    const tilesOff = {...current.tilesOff};
    if (current.sharedOff) {
        for (const tileId of TILE_IDS)
            tilesOff[tileId] = current.sharedOff;
    }
    tilesOff[id] = color;
    return {
        ...current,
        sharedOff: null,
        tilesOff,
    };
}

export function setSavedPalette(store, palette, defaults = undefined) {
    const current = parseTileColors(serializeTileColors(store));
    return {
        shared: current.shared,
        tiles: current.tiles,
        sharedOff: current.sharedOff,
        tilesOff: current.tilesOff,
        palette: paletteOf({palette}),
        defaults: defaults === undefined ? defaultsOf(current, true) : defaultsOf({defaults}, true),
        panel: current.panel,
    };
}

export function resolvePanelColor(store) {
    return normalizeHex(store?.panel) ?? DEFAULT_PANEL_COLOR;
}

export function hasCustomPanelColor(store) {
    return !!normalizeHex(store?.panel);
}

export function panelIsLight(store) {
    return hexLuminance(resolvePanelColor(store)) > 0.62;
}

export function setPanelColor(store, hex) {
    const color = normalizeHex(hex);
    const current = parseTileColors(serializeTileColors(store));
    if (!color)
        return current;
    return {
        ...current,
        panel: color,
    };
}

export function clearPanelColor(store) {
    const current = parseTileColors(serializeTileColors(store));
    return {
        ...current,
        panel: null,
    };
}

export function hexToRgb(hex) {
    const color = normalizeHex(hex) ?? '#0a84ff';
    return {
        r: parseInt(color.slice(1, 3), 16),
        g: parseInt(color.slice(3, 5), 16),
        b: parseInt(color.slice(5, 7), 16),
    };
}

export function rgbToHex(r, g, b) {
    const to = value => Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, '0');
    return `#${to(r)}${to(g)}${to(b)}`;
}

export function hexToRgba(hex, alpha = 0.92) {
    const {r, g, b} = hexToRgb(hex);
    const a = Math.max(0, Math.min(1, Number(alpha) || 0));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function hexLuminance(hex) {
    const {r, g, b} = hexToRgb(hex);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function contrastInk(hex) {
    return hexLuminance(hex) > 0.62
        ? 'rgba(18, 18, 22, 0.96)'
        : 'rgba(255, 255, 255, 0.98)';
}

export function lightenHex(hex, amount = 0.08) {
    const {r, g, b} = hexToRgb(hex);
    const lift = Math.max(0, Math.min(1, amount));
    return rgbToHex(
        r + (255 - r) * lift,
        g + (255 - g) * lift,
        b + (255 - b) * lift);
}

export function rgbToHsl(r, g, b) {
    const rr = r / 255;
    const gg = g / 255;
    const bb = b / 255;
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const light = (max + min) / 2;
    if (max === min)
        return {h: 0, s: 0, l: light};
    const delta = max - min;
    const sat = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue = 0;
    if (max === rr)
        hue = (gg - bb) / delta + (gg < bb ? 6 : 0);
    else if (max === gg)
        hue = (bb - rr) / delta + 2;
    else
        hue = (rr - gg) / delta + 4;
    return {h: hue / 6, s: sat, l: light};
}

export function hslToRgb(h, s, l) {
    const hue = ((Number(h) % 1) + 1) % 1;
    const sat = Math.max(0, Math.min(1, Number(s) || 0));
    const light = Math.max(0, Math.min(1, Number(l) || 0));
    if (sat === 0) {
        const gray = Math.round(light * 255);
        return {r: gray, g: gray, b: gray};
    }
    const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
    const p = 2 * light - q;
    const channel = t => {
        let x = t;
        if (x < 0)
            x += 1;
        if (x > 1)
            x -= 1;
        if (x < 1 / 6)
            return p + (q - p) * 6 * x;
        if (x < 1 / 2)
            return q;
        if (x < 2 / 3)
            return p + (q - p) * (2 / 3 - x) * 6;
        return p;
    };
    return {
        r: Math.round(channel(hue + 1 / 3) * 255),
        g: Math.round(channel(hue) * 255),
        b: Math.round(channel(hue - 1 / 3) * 255),
    };
}

export function hexToHsl(hex) {
    const {r, g, b} = hexToRgb(hex);
    return rgbToHsl(r, g, b);
}

export function hslToHex(h, s, l) {
    const {r, g, b} = hslToRgb(h, s, l);
    return rgbToHex(r, g, b);
}

export function rgbToHsv(r, g, b) {
    const rr = r / 255;
    const gg = g / 255;
    const bb = b / 255;
    const max = Math.max(rr, gg, bb);
    const min = Math.min(rr, gg, bb);
    const delta = max - min;
    let hue = 0;
    if (delta !== 0) {
        if (max === rr)
            hue = ((gg - bb) / delta) % 6;
        else if (max === gg)
            hue = (bb - rr) / delta + 2;
        else
            hue = (rr - gg) / delta + 4;
        hue /= 6;
        if (hue < 0)
            hue += 1;
    }
    return {
        h: hue,
        s: max === 0 ? 0 : delta / max,
        v: max,
    };
}

export function hsvToRgb(h, s, v) {
    const hue = ((Number(h) % 1) + 1) % 1;
    const sat = Math.max(0, Math.min(1, Number(s) || 0));
    const val = Math.max(0, Math.min(1, Number(v) || 0));
    const i = Math.floor(hue * 6);
    const f = hue * 6 - i;
    const p = val * (1 - sat);
    const q = val * (1 - f * sat);
    const t = val * (1 - (1 - f) * sat);
    const table = [
        [val, t, p],
        [q, val, p],
        [p, val, t],
        [p, q, val],
        [t, p, val],
        [val, p, q],
    ];
    const [rr, gg, bb] = table[i % 6];
    return {
        r: Math.round(rr * 255),
        g: Math.round(gg * 255),
        b: Math.round(bb * 255),
    };
}

export function hexToHsv(hex) {
    const {r, g, b} = hexToRgb(hex);
    return rgbToHsv(r, g, b);
}

export function hsvToHex(h, s, v) {
    const {r, g, b} = hsvToRgb(h, s, v);
    return rgbToHex(r, g, b);
}
