// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Cairo from 'gi://cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** CSS pixels. Matches `.pulse-media-art` border-radius. */
export const ART_RADIUS = 10;
/** Longest side kept for the media tile surface and disk cache. */
export const ART_CACHE_MAX_SIDE = 384;
const ART_CACHE_KEEP = 32;

const BASE = {r: 28, g: 28, b: 32};

/**
 * Decode image bytes into a pixbuf, or null on failure.
 */
export function pixbufFromBytes(bytes) {
    try {
        const gbytes = bytes instanceof GLib.Bytes
            ? bytes
            : GLib.Bytes.new(bytes);
        const stream = Gio.MemoryInputStream.new_from_bytes(gbytes);
        return GdkPixbuf.Pixbuf.new_from_stream(stream, null);
    } catch (_e) {
        return null;
    }
}

export function scalePixbufToMax(pixbuf, maxSide = ART_CACHE_MAX_SIDE) {
    if (!pixbuf)
        return null;
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    if (width <= maxSide && height <= maxSide)
        return pixbuf;
    const scale = Math.min(maxSide / width, maxSide / height);
    return pixbuf.scale_simple(
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
        GdkPixbuf.InterpType.BILINEAR);
}

export function pruneArtCache(dirPath, keep = ART_CACHE_KEEP) {
    if (!dirPath)
        return;
    try {
        const dir = Gio.File.new_for_path(dirPath);
        const enumerator = dir.enumerate_children(
            'standard::name,time::modified',
            Gio.FileQueryInfoFlags.NONE,
            null);
        const files = [];
        let info = enumerator.next_file(null);
        while (info) {
            const name = info.get_name();
            if (name?.endsWith('.png')) {
                files.push({
                    file: dir.get_child(name),
                    mtime: info.get_modification_date_time()?.to_unix() ?? 0,
                });
            }
            info = enumerator.next_file(null);
        }
        enumerator.close(null);
        if (files.length <= keep)
            return;
        files.sort((a, b) => b.mtime - a.mtime);
        for (const entry of files.slice(keep)) {
            try {
                entry.file.delete(null);
            } catch (_e) {
                // Cache file may already be gone.
            }
        }
    } catch (_e) {
        // Cache directory may be missing on the first run.
    }
}

/**
 * Pick a vivid dominant color from album art.
 * Skips near-black / near-white / gray pixels and scores by saturation × population.
 */
export function extractDominantColor(pixbuf) {
    if (!pixbuf)
        return null;

    let sample = pixbuf;
    const maxSide = 48;
    if (pixbuf.get_width() > maxSide || pixbuf.get_height() > maxSide) {
        const scale = Math.min(
            maxSide / pixbuf.get_width(),
            maxSide / pixbuf.get_height());
        sample = pixbuf.scale_simple(
            Math.max(1, Math.round(pixbuf.get_width() * scale)),
            Math.max(1, Math.round(pixbuf.get_height() * scale)),
            GdkPixbuf.InterpType.BILINEAR);
    }

    const width = sample.get_width();
    const height = sample.get_height();
    const rowstride = sample.get_rowstride();
    const nChannels = sample.get_n_channels();
    const pixels = sample.get_pixels();
    const buckets = new Map();

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * rowstride + x * nChannels;
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            const a = nChannels > 3 ? pixels[i + 3] : 255;
            if (a < 200)
                continue;

            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const chroma = max - min;
            const sat = max === 0 ? 0 : chroma / max;
            const lum = (r + g + b) / (3 * 255);

            // Skip dull / extreme luminance pixels.
            if (sat < 0.18 || lum < 0.12 || lum > 0.90)
                continue;

            const key = `${r >> 4},${g >> 4},${b >> 4}`;
            let bucket = buckets.get(key);
            if (!bucket) {
                bucket = {r: 0, g: 0, b: 0, w: 0, score: 0};
                buckets.set(key, bucket);
            }
            const weight = 0.45 + sat * 1.4 + (lum > 0.25 && lum < 0.75 ? 0.35 : 0);
            bucket.r += r * weight;
            bucket.g += g * weight;
            bucket.b += b * weight;
            bucket.w += weight;
            bucket.score += weight * (0.6 + sat);
        }
    }

    let best = null;
    for (const bucket of buckets.values()) {
        if (!best || bucket.score > best.score)
            best = bucket;
    }

    if (!best || best.w < 1) {
        // Fallback: average all non-transparent pixels.
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = y * rowstride + x * nChannels;
                const a = nChannels > 3 ? pixels[i + 3] : 255;
                if (a < 200)
                    continue;
                r += pixels[i];
                g += pixels[i + 1];
                b += pixels[i + 2];
                n++;
            }
        }
        if (n < 1)
            return null;
        return {
            r: Math.round(r / n),
            g: Math.round(g / n),
            b: Math.round(b / n),
        };
    }

    return {
        r: Math.round(best.r / best.w),
        g: Math.round(best.g / best.w),
        b: Math.round(best.b / best.w),
    };
}

function srgbToLinear(c) {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(r, g, b) {
    return 0.2126 * srgbToLinear(r) +
        0.7152 * srgbToLinear(g) +
        0.0722 * srgbToLinear(b);
}

/** Composite translucent accent over the dark Pulse glass base. */
export function compositeOnGlass(color, alpha = 0.34) {
    const a = Math.max(0, Math.min(1, alpha));
    return {
        r: Math.round(color.r * a + BASE.r * (1 - a)),
        g: Math.round(color.g * a + BASE.g * (1 - a)),
        b: Math.round(color.b * a + BASE.b * (1 - a)),
        a,
    };
}

/**
 * WCAG-ish foreground: light text on dark effective bg, dark text on light.
 */
export function contrastForeground(color, alpha = 0.34) {
    const effective = compositeOnGlass(color, alpha);
    const lum = relativeLuminance(effective.r, effective.g, effective.b);
    return lum > 0.45
        ? {r: 18, g: 18, b: 20, lightBg: true}
        : {r: 255, g: 255, b: 255, lightBg: false};
}

export function rgbaCss(color, alpha = 1) {
    return `rgba(${color.r|0}, ${color.g|0}, ${color.b|0}, ${alpha})`;
}

/**
 * Paint `surface` into width×height, cover-scaled and clipped to a rounded rect.
 * Caller clears the context first. Corners stay transparent, so the edge
 * blends with whatever is behind the widget.
 */
export function paintCoverRounded(cr, surface, width, height, radius) {
    const sw = surface.getWidth();
    const sh = surface.getHeight();
    if (sw < 1 || sh < 1 || width < 1 || height < 1)
        return;

    const scale = Math.max(width / sw, height / sh);
    const dx = (width - sw * scale) / 2;
    const dy = (height - sh * scale) / 2;
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));

    cr.save();
    if (r >= 0.5) {
        cr.newPath();
        cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
        cr.arc(width - r, r, r, 1.5 * Math.PI, 2 * Math.PI);
        cr.arc(width - r, height - r, r, 0, 0.5 * Math.PI);
        cr.arc(r, height - r, r, 0.5 * Math.PI, Math.PI);
        cr.closePath();
        cr.clip();
    }
    cr.translate(dx, dy);
    cr.scale(scale, scale);
    cr.setSourceSurface(surface, 0, 0);
    const pattern = cr.getSource();
    if (pattern)
        pattern.setFilter(Cairo.Filter.BILINEAR);
    cr.paint();
    cr.restore();
}
