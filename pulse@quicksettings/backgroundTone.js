// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';

const LIGHT_ON = 0.48;
const DARK_ON = 0.38;
const SAMPLE_MAX = 96;
const WALLPAPER_MAX = 192;

/**
 * Average luminance of the wallpaper under the Pulse panel.
 * The decoded pixbuf is cached by URI and mtime so menu open stays cheap.
 */
export class BackgroundTone {
    constructor() {
        this._bgSettings = null;
        this._ifaceSettings = null;
        this._bgIds = [];
        this._ifaceId = 0;
        this._cacheUri = '';
        this._cacheMtime = 0;
        this._pixbuf = null;
        this._light = false;
        this._luminance = 0.18;
        this._listeners = [];
        this._pendingRect = null;

        try {
            this._bgSettings = Gio.Settings.new('org.gnome.desktop.background');
            for (const key of [
                'picture-uri',
                'picture-uri-dark',
                'primary-color',
                'picture-options',
            ]) {
                this._bgIds.push(this._bgSettings.connect(`changed::${key}`,
                    () => this._invalidateWallpaper()));
            }
        } catch (_e) {
            this._bgSettings = null;
        }

        try {
            this._ifaceSettings = Gio.Settings.new('org.gnome.desktop.interface');
            this._ifaceId = this._ifaceSettings.connect('changed::color-scheme',
                () => this._invalidateWallpaper());
        } catch (_e) {
            this._ifaceSettings = null;
        }
    }

    get light() {
        return this._light;
    }

    get luminance() {
        return this._luminance;
    }

    connect(callback) {
        this._listeners.push(callback);
        return callback;
    }

    disconnect(callback) {
        this._listeners = this._listeners.filter(fn => fn !== callback);
    }

    destroy() {
        this._listeners = [];
        if (this._bgSettings) {
            for (const id of this._bgIds) {
                try {
                    this._bgSettings.disconnect(id);
                } catch (_e) {
                    // ignore
                }
            }
        }
        this._bgIds = [];
        if (this._ifaceSettings && this._ifaceId) {
            try {
                this._ifaceSettings.disconnect(this._ifaceId);
            } catch (_e) {
                // ignore
            }
        }
        this._ifaceId = 0;
        this._bgSettings = null;
        this._ifaceSettings = null;
        this._pixbuf = null;
    }

    /**
     * @param {{x:number,y:number,width:number,height:number}|null} rect
     */
    refresh(rect = null) {
        this._pendingRect = rect;
        const wallpaperLum = this._wallpaperLuminance(rect);
        if (wallpaperLum !== null)
            this._commitLuminance(wallpaperLum);
    }

    _invalidateWallpaper() {
        this._cacheUri = '';
        this._pixbuf = null;
        this.refresh(this._pendingRect);
    }

    _commitLuminance(lum) {
        if (!Number.isFinite(lum))
            return;
        this._luminance = Math.max(0, Math.min(1, lum));
        let next = this._light;
        if (this._luminance >= LIGHT_ON)
            next = true;
        else if (this._luminance <= DARK_ON)
            next = false;
        const changed = next !== this._light;
        this._light = next;
        if (changed) {
            for (const fn of this._listeners)
                fn(this._light, this._luminance);
        }
    }

    _preferDarkWallpaper() {
        try {
            return this._ifaceSettings?.get_string('color-scheme') === 'prefer-dark';
        } catch (_e) {
            return false;
        }
    }

    _wallpaperUri() {
        if (!this._bgSettings)
            return '';
        const keys = this._preferDarkWallpaper()
            ? ['picture-uri-dark', 'picture-uri']
            : ['picture-uri', 'picture-uri-dark'];
        for (const key of keys) {
            try {
                const uri = this._bgSettings.get_string(key);
                if (uri)
                    return uri;
            } catch (_e) {
                // key may be missing on older schemas
            }
        }
        return '';
    }

    _primaryColorLuminance() {
        try {
            const hex = this._bgSettings?.get_string('primary-color') ?? '#000000';
            const n = hex.replace('#', '');
            if (n.length < 6)
                return 0.12;
            const r = parseInt(n.slice(0, 2), 16);
            const g = parseInt(n.slice(2, 4), 16);
            const b = parseInt(n.slice(4, 6), 16);
            return perceivedBrightness(r, g, b);
        } catch (_e) {
            return 0.12;
        }
    }

    _loadWallpaper() {
        const uri = this._wallpaperUri();
        if (!uri) {
            this._pixbuf = null;
            this._cacheUri = '';
            return null;
        }

        let path = null;
        try {
            path = Gio.File.new_for_uri(uri).get_path();
        } catch (_e) {
            path = null;
        }
        if (!path) {
            this._pixbuf = null;
            return null;
        }

        let mtime = 0;
        try {
            const info = Gio.File.new_for_path(path).query_info(
                'time::modified', Gio.FileQueryInfoFlags.NONE, null);
            mtime = info.get_modification_date_time()?.to_unix() ?? 0;
        } catch (_e) {
            mtime = 0;
        }

        if (this._pixbuf && this._cacheUri === uri && this._cacheMtime === mtime)
            return this._pixbuf;

        try {
            this._pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(
                path, WALLPAPER_MAX, WALLPAPER_MAX, true);
            this._cacheUri = uri;
            this._cacheMtime = mtime;
            return this._pixbuf;
        } catch (e) {
            console.warn(`Pulse: wallpaper sample failed: ${e.message}`);
            this._pixbuf = null;
            this._cacheUri = '';
            return null;
        }
    }

    _wallpaperLuminance(rect) {
        const pixbuf = this._loadWallpaper();
        if (!pixbuf)
            return this._primaryColorLuminance();

        const monitor = global.display?.get_primary_monitor?.() ?? 0;
        let mx = 0;
        let my = 0;
        let mw = pixbuf.get_width();
        let mh = pixbuf.get_height();
        try {
            const geo = global.display.get_monitor_geometry(monitor);
            mx = geo.x;
            my = geo.y;
            mw = geo.width;
            mh = geo.height;
        } catch (_e) {
            mw = global.stage?.width || mw;
            mh = global.stage?.height || mh;
        }

        const sample = rect && rect.width > 8 && rect.height > 8
            ? rect
            : {
                x: mx + mw * 0.55,
                y: my + 36,
                width: mw * 0.42,
                height: mh * 0.55,
            };

        return sampleCoverLuminance(pixbuf, sample, {x: mx, y: my, width: mw, height: mh});
    }
}

function sampleCoverLuminance(pixbuf, rect, monitor) {
    const pw = pixbuf.get_width();
    const ph = pixbuf.get_height();
    if (pw < 1 || ph < 1 || monitor.width < 1 || monitor.height < 1)
        return averageLuminance(pixbuf);

    const scale = Math.max(monitor.width / pw, monitor.height / ph);
    const drawW = pw * scale;
    const drawH = ph * scale;
    const offX = monitor.x + (monitor.width - drawW) / 2;
    const offY = monitor.y + (monitor.height - drawH) / 2;

    const x0 = clamp((rect.x - offX) / scale, 0, pw - 1);
    const y0 = clamp((rect.y - offY) / scale, 0, ph - 1);
    const x1 = clamp((rect.x + rect.width - offX) / scale, 0, pw);
    const y1 = clamp((rect.y + rect.height - offY) / scale, 0, ph);
    return averageLuminance(pixbuf, x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
}

function averageLuminance(pixbuf, sx = 0, sy = 0, sw = null, sh = null) {
    if (!pixbuf)
        return null;

    let sample = pixbuf;
    const width0 = pixbuf.get_width();
    const height0 = pixbuf.get_height();
    const x = Math.max(0, Math.floor(sx));
    const y = Math.max(0, Math.floor(sy));
    const w = Math.max(1, Math.min(width0 - x, Math.floor(sw ?? width0)));
    const h = Math.max(1, Math.min(height0 - y, Math.floor(sh ?? height0)));

    if (w !== width0 || h !== height0 || x !== 0 || y !== 0) {
        try {
            sample = pixbuf.new_subpixbuf(x, y, w, h);
        } catch (_e) {
            sample = pixbuf;
        }
    }

    if (sample.get_width() > SAMPLE_MAX || sample.get_height() > SAMPLE_MAX) {
        const scale = Math.min(
            SAMPLE_MAX / sample.get_width(),
            SAMPLE_MAX / sample.get_height());
        sample = sample.scale_simple(
            Math.max(1, Math.round(sample.get_width() * scale)),
            Math.max(1, Math.round(sample.get_height() * scale)),
            GdkPixbuf.InterpType.BILINEAR);
    }

    const width = sample.get_width();
    const height = sample.get_height();
    const rowstride = sample.get_rowstride();
    const nChannels = sample.get_n_channels();
    const pixels = sample.get_pixels();
    let sum = 0;
    let n = 0;
    const stepX = Math.max(1, Math.floor(width / 32));
    const stepY = Math.max(1, Math.floor(height / 32));

    for (let py = 0; py < height; py += stepY) {
        for (let px = 0; px < width; px += stepX) {
            const i = py * rowstride + px * nChannels;
            const a = nChannels > 3 ? pixels[i + 3] : 255;
            if (a < 16)
                continue;
            sum += perceivedBrightness(pixels[i], pixels[i + 1], pixels[i + 2]);
            n += 1;
        }
    }

    return n > 0 ? sum / n : null;
}

/** Mean sRGB level in 0…1. Pale wallpapers score high even when they are cool-tinted. */
function perceivedBrightness(r, g, b) {
    return (r + g + b) / (3 * 255);
}

function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}
