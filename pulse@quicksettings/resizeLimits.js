// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import {COLUMNS, gridSize} from './grid.js';
import {groupSizeForMembers, isGroupEntry} from './layoutStore.js';

/**
 * Span bounds used while a tile is resized in Edit.
 * Groups stay at the size that matches their member count.
 * Media is 2×2 or 4×2. Sliders keep one axis locked.
 */
export function resizeSpanLimits(entry, def) {
    if (isGroupEntry(entry)) {
        const forced = groupSizeForMembers(entry.members?.length ?? 2);
        return {
            minColSpan: forced.colSpan,
            maxColSpan: forced.colSpan,
            minRowSpan: forced.rowSpan,
            maxRowSpan: forced.rowSpan,
            lockHeight: false,
            lockWidth: false,
        };
    }
    if (def?.kind === 'media') {
        return {
            minColSpan: 2,
            maxColSpan: 4,
            minRowSpan: 2,
            maxRowSpan: 2,
            lockHeight: true,
            lockWidth: false,
        };
    }
    if (def?.kind === 'slider') {
        const vertical = entry?.orientation === 'vertical';
        return {
            minColSpan: vertical ? 1 : 2,
            maxColSpan: vertical ? 1 : 4,
            minRowSpan: vertical ? 2 : 1,
            maxRowSpan: vertical ? 4 : 1,
            lockHeight: !vertical,
            lockWidth: vertical,
        };
    }
    return {
        minColSpan: def?.minColSpan ?? 1,
        maxColSpan: Math.min(def?.maxColSpan ?? 4, COLUMNS),
        minRowSpan: def?.minRowSpan ?? 1,
        maxRowSpan: def?.maxRowSpan ?? 2,
        lockHeight: false,
        lockWidth: false,
    };
}

export function snapResizeSpans(def, entry, colSpan, rowSpan, pixelWidth) {
    if (def?.kind === 'media') {
        const mid = (gridSize(2, 2).width + gridSize(4, 2).width) / 2;
        return {
            colSpan: pixelWidth >= mid ? 4 : 2,
            rowSpan: 2,
        };
    }
    if (def?.kind === 'slider' && entry?.orientation === 'vertical')
        return {colSpan: 1, rowSpan};
    if (def?.kind === 'slider')
        return {colSpan, rowSpan: 1};
    return {colSpan, rowSpan};
}
