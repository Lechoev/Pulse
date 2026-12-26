// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

export const DEFAULT_LAYOUT = [
    {id: 'wifi', colSpan: 2, rowSpan: 2, hidden: false},
    {id: 'bluetooth', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'airplane', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'night-light', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'dark-mode', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'do-not-disturb', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'power', colSpan: 2, rowSpan: 1, hidden: false},
    {id: 'vpn', colSpan: 2, rowSpan: 1, hidden: false},
    {id: 'keyboard', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'settings', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'screenshot', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'screen-record', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'calculator', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'clocks', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'stopwatch', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'lock', colSpan: 1, rowSpan: 1, hidden: false},
    {id: 'media', colSpan: 2, rowSpan: 2, hidden: false},
    {id: 'volume', colSpan: 4, rowSpan: 1, hidden: false, orientation: 'horizontal'},
    {id: 'brightness', colSpan: 4, rowSpan: 1, hidden: false, orientation: 'horizontal'},
];

export const GROUP_MAX_MEMBERS = 4;

export function isGroupEntry(entry) {
    return !!entry && entry.type === 'group' && Array.isArray(entry.members);
}

export function newGroupId() {
    return `group:${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/**
 * Group tiles are only 2×1 (two icons) or 2×2 (up to four).
 * Adding a 3rd icon auto-expands to 2×2.
 */
export function groupSizeForMembers(count) {
    const n = Math.max(0, count | 0);
    if (n <= 2)
        return {colSpan: 2, rowSpan: 1};
    return {colSpan: 2, rowSpan: 2};
}

/** Media player is only 2×2 or 4×2 (full board width). */
export function mediaSizeForSpan(colSpan) {
    return {
        colSpan: (colSpan || 2) >= 3 ? 4 : 2,
        rowSpan: 2,
    };
}

export function normalizeSliderOrientation(value) {
    return value === 'vertical' ? 'vertical' : 'horizontal';
}

/**
 * Horizontal sliders stay one row tall and 2–4 columns wide.
 * Vertical sliders stay one column wide and 2–4 rows tall.
 */
export function sliderSizeForSpan(colSpan, rowSpan = 1, orientation = 'horizontal') {
    if (normalizeSliderOrientation(orientation) === 'vertical') {
        const span = Math.round(Number(rowSpan) || Number(colSpan) || 4);
        return {
            colSpan: 1,
            rowSpan: Math.max(2, Math.min(4, span)),
            orientation: 'vertical',
        };
    }
    const span = Math.round(Number(colSpan) || 4);
    return {
        colSpan: Math.max(2, Math.min(4, span)),
        rowSpan: 1,
        orientation: 'horizontal',
    };
}

/** Keep the long side when a slider turns, so 4×1 becomes 1×4 and back. */
export function toggleSliderOrientationSize(entry) {
    const orientation = normalizeSliderOrientation(entry?.orientation);
    if (orientation === 'horizontal') {
        return sliderSizeForSpan(1, entry?.colSpan ?? 4, 'vertical');
    }
    return sliderSizeForSpan(entry?.rowSpan ?? 4, 1, 'horizontal');
}

export class LayoutStore {
    constructor(settings, registry) {
        this._settings = settings;
        this._registry = registry;
        this._layout = this._load();
        this._writing = false;
        this._changedId = this._settings.connect('changed::layout', () => {
            if (this._writing)
                return;
            this._layout = this._load();
            this.emitChanged();
        });
        this._listeners = new Set();
    }

    destroy() {
        if (this._changedId) {
            this._settings.disconnect(this._changedId);
            this._changedId = 0;
        }
        this._listeners.clear();
    }

    connect(callback) {
        this._listeners.add(callback);
        return callback;
    }

    disconnect(callback) {
        this._listeners.delete(callback);
    }

    emitChanged() {
        for (const listener of this._listeners)
            listener(this._layout);
    }

    getLayout() {
        return this._layout.map(entry => cloneEntry(entry));
    }

    getVisibleLayout() {
        return this.getLayout().filter(entry => !entry.hidden);
    }

    getHiddenLayout() {
        // Tray shows standalone tiles that are hidden, plus dissolved group members.
        return this.getLayout().filter(entry => {
            if (isGroupEntry(entry))
                return false;
            return !!entry.hidden;
        });
    }

    setLayout(layout) {
        this._layout = this._normalize(layout);
        this._save();
        this.emitChanged();
    }

    updateEntry(id, patch) {
        const next = this.getLayout();
        const index = next.findIndex(entry => entry.id === id);
        if (index < 0)
            return;
        next[index] = {...next[index], ...patch};
        this.setLayout(next);
    }

    reorder(fromId, toId) {
        if (fromId === toId)
            return;
        const next = this.getLayout();
        const from = next.findIndex(entry => entry.id === fromId);
        const to = next.findIndex(entry => entry.id === toId);
        if (from < 0 || to < 0)
            return;
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        this.setLayout(next);
    }

    /**
     * Build the layout that mergeEntries would write, without saving it.
     * Returns {group, layout} or null when the merge is not allowed.
     */
    previewMerge(sourceId, targetId) {
        if (!sourceId || !targetId || sourceId === targetId)
            return null;

        const fresh = this.getLayout();
        const srcIdx = fresh.findIndex(e => e.id === sourceId);
        const tgtIdx = fresh.findIndex(e => e.id === targetId);
        if (srcIdx < 0 || tgtIdx < 0)
            return null;

        const source = fresh[srcIdx];
        const target = fresh[tgtIdx];
        if (source.hidden || target.hidden)
            return null;
        if (this._isSlider(source) || this._isSlider(target))
            return null;

        const members = uniqueIds([
            ...this._membersOf(target),
            ...this._membersOf(source),
        ].filter(id => this._canGroupId(id)));

        if (members.length < 2)
            return null;
        if (members.length > GROUP_MAX_MEMBERS)
            return null;

        const size = groupSizeForMembers(members.length);
        const group = {
            id: isGroupEntry(target) ? target.id : newGroupId(),
            type: 'group',
            members,
            colSpan: size.colSpan,
            rowSpan: size.rowSpan,
            hidden: false,
        };

        const layout = [];
        for (let i = 0; i < fresh.length; i++) {
            if (i === srcIdx)
                continue;
            if (i === tgtIdx)
                layout.push(group);
            else
                layout.push(fresh[i]);
        }
        return {group, layout};
    }

    /**
     * Merge source onto target. Either may already be a group.
     * Returns the resulting group id.
     */
    mergeEntries(sourceId, targetId) {
        const preview = this.previewMerge(sourceId, targetId);
        if (!preview)
            return null;
        this.setLayout(preview.layout);
        return preview.group.id;
    }

    /**
     * Pull one member out of a group into its own tile at optional size.
     * If the group shrinks to 1 member, dissolve it.
     */
    extractMember(groupId, memberId, {colSpan = 1, rowSpan = 1} = {}) {
        const fresh = this.getLayout();
        const groupIndex = fresh.findIndex(e => e.id === groupId);
        if (groupIndex < 0)
            return null;
        const group = fresh[groupIndex];
        if (!isGroupEntry(group))
            return null;
        if (!group.members.includes(memberId))
            return null;

        const remaining = group.members.filter(id => id !== memberId);
        const extracted = {
            id: memberId,
            colSpan,
            rowSpan,
            hidden: false,
        };

        const out = [];
        for (let i = 0; i < fresh.length; i++) {
            if (i !== groupIndex) {
                out.push(fresh[i]);
                continue;
            }
            if (remaining.length >= 2) {
                const size = groupSizeForMembers(remaining.length);
                out.push({
                    ...group,
                    members: remaining,
                    colSpan: size.colSpan,
                    rowSpan: size.rowSpan,
                });
            } else if (remaining.length === 1) {
                const def = this._registry.get(remaining[0]);
                out.push({
                    id: remaining[0],
                    colSpan: def?.defaultColSpan ?? 1,
                    rowSpan: def?.defaultRowSpan ?? 1,
                    hidden: false,
                });
            }
            out.push(extracted);
        }

        this.setLayout(out);
        return extracted.id;
    }

    reset() {
        this.setLayout(DEFAULT_LAYOUT);
    }

    _isSlider(entry) {
        if (isGroupEntry(entry))
            return false;
        return this._registry.get(entry.id)?.kind === 'slider';
    }

    _canGroupId(id) {
        const def = this._registry.get(id);
        return !!def && def.kind !== 'slider' && def.kind !== 'media';
    }

    _membersOf(entry) {
        if (isGroupEntry(entry))
            return [...entry.members];
        return [entry.id];
    }

    _load() {
        const raw = this._settings.get_string('layout');
        if (!raw)
            return this._normalize(DEFAULT_LAYOUT);

        try {
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed) || parsed.length === 0)
                return this._normalize(DEFAULT_LAYOUT);
            return this._normalize(parsed);
        } catch (_e) {
            return this._normalize(DEFAULT_LAYOUT);
        }
    }

    _save() {
        this._writing = true;
        try {
            this._settings.set_string('layout', JSON.stringify(this._layout));
        } finally {
            this._writing = false;
        }
    }

    _normalize(layout) {
        const claimed = new Set();
        const result = [];
        const seenIds = new Set();

        const pushStandalone = (id, colSpan, rowSpan, hidden, orientation) => {
            if (!this._registry.has(id) || claimed.has(id) || seenIds.has(id))
                return;
            const def = this._registry.get(id);
            let c = clamp(colSpan ?? def.defaultColSpan, def.minColSpan, def.maxColSpan);
            let r = clamp(rowSpan ?? def.defaultRowSpan, def.minRowSpan, def.maxRowSpan);
            let next = {id, colSpan: c, rowSpan: r, hidden: !!hidden};
            if (def.kind === 'slider') {
                const size = sliderSizeForSpan(c, r, orientation);
                next = {
                    id,
                    colSpan: size.colSpan,
                    rowSpan: size.rowSpan,
                    hidden: !!hidden,
                    orientation: size.orientation,
                };
            }
            if (def.kind === 'media') {
                const size = mediaSizeForSpan(c);
                next.colSpan = size.colSpan;
                next.rowSpan = size.rowSpan;
            }
            result.push(next);
            seenIds.add(id);
        };

        for (const entry of layout) {
            if (isGroupEntry(entry)) {
                let members = uniqueIds((entry.members || [])
                    .filter(id => this._canGroupId(id) && !claimed.has(id) && !seenIds.has(id)));
                // Overflow beyond 4 becomes standalone hidden? Keep first 4 in group.
                const overflow = members.slice(GROUP_MAX_MEMBERS);
                members = members.slice(0, GROUP_MAX_MEMBERS);
                if (members.length >= 2) {
                    for (const id of members)
                        claimed.add(id);
                    const groupId = String(entry.id || newGroupId());
                    const size = groupSizeForMembers(members.length);
                    result.push({
                        id: groupId,
                        type: 'group',
                        members,
                        colSpan: size.colSpan,
                        rowSpan: size.rowSpan,
                        hidden: !!entry.hidden,
                    });
                    seenIds.add(groupId);
                    for (const id of overflow)
                        pushStandalone(id, undefined, undefined, false);
                } else if (members.length === 1) {
                    const def = this._registry.get(members[0]);
                    pushStandalone(
                        members[0],
                        entry.colSpan ?? def.defaultColSpan,
                        entry.rowSpan ?? def.defaultRowSpan,
                        entry.hidden);
                }
                continue;
            }

            if (!entry?.id)
                continue;
            pushStandalone(
                entry.id, entry.colSpan, entry.rowSpan, entry.hidden, entry.orientation);
        }

        for (const def of this._registry.list()) {
            if (claimed.has(def.id) || seenIds.has(def.id))
                continue;
            pushStandalone(def.id, def.defaultColSpan, def.defaultRowSpan, true);
        }

        return result;
    }
}

function cloneEntry(entry) {
    if (isGroupEntry(entry)) {
        return {
            id: entry.id,
            type: 'group',
            members: [...entry.members],
            colSpan: entry.colSpan,
            rowSpan: entry.rowSpan,
            hidden: !!entry.hidden,
        };
    }
    return {...entry};
}

function uniqueIds(ids) {
    const out = [];
    const seen = new Set();
    for (const id of ids) {
        if (!id || seen.has(id))
            continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, Math.round(value)));
}
