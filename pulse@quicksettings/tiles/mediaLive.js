// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 a.lechoev

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {getQuickSettings} from '../utils.js';
import {BaseAdapter} from './base.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const OBJECT_PATH = '/org/mpris/MediaPlayer2';
const ROOT_IFACE = 'org.mpris.MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const DBUS_NAME = 'org.freedesktop.DBus';
const DBUS_PATH = '/org/freedesktop/DBus';
const DBUS_IFACE = 'org.freedesktop.DBus';

function unpackVariant(value) {
    if (value === null || value === undefined)
        return null;
    if (value instanceof GLib.Variant)
        return value.deep_unpack();
    return value;
}

function metadataMap(raw) {
    const meta = unpackVariant(raw) || {};
    const out = {};
    for (const [key, value] of Object.entries(meta))
        out[key] = unpackVariant(value);
    return out;
}

function firstArtist(meta) {
    const artist = meta['xesam:artist'];
    if (Array.isArray(artist))
        return artist.filter(Boolean).join(', ');
    if (typeof artist === 'string')
        return artist;
    const albumArtist = meta['xesam:albumArtist'];
    if (Array.isArray(albumArtist))
        return albumArtist.filter(Boolean).join(', ');
    return '';
}

class MprisPlayer {
    constructor(busName, onChanged) {
        this.busName = busName;
        this._onChanged = onChanged;
        this._destroyed = false;
        this.playbackStatus = 'Stopped';
        this.metadata = {};
        this.position = 0;
        this._positionStamp = 0;
        this.rate = 1;
        this.canGoNext = false;
        this.canGoPrevious = false;
        this.canPlay = false;
        this.canPause = false;
        this.canSeek = false;
        this.canControl = true;
        this.shuffle = null;
        this.loopStatus = null;
        this.identity = busName.slice(MPRIS_PREFIX.length);
        this.desktopEntry = null;
        this.playRank = 0;
        this._player = null;
        this._root = null;
        this._propId = 0;
        this._ownerId = 0;
        this._rootPropId = 0;
        this._seekedId = 0;

        try {
            this._player = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SESSION,
                Gio.DBusProxyFlags.NONE,
                null,
                busName,
                OBJECT_PATH,
                PLAYER_IFACE,
                null);
            this._root = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SESSION,
                Gio.DBusProxyFlags.NONE,
                null,
                busName,
                OBJECT_PATH,
                ROOT_IFACE,
                null);
        } catch (e) {
            console.warn(`Pulse media: proxy failed for ${busName}: ${e.message}`);
            return;
        }

        this._propId = this._player.connect('g-properties-changed',
            (_p, changed) => this._onProps(changed));
        this._ownerId = this._player.connect('notify::g-name-owner', () => {
            if (!this._player?.g_name_owner)
                this._onChanged?.(this, true);
        });
        this._seekedId = this._player.connect('g-signal',
            (_p, _sender, signal, params) => {
                if (signal !== 'Seeked' || this._destroyed)
                    return;
                try {
                    const [pos] = params.deep_unpack();
                    if (typeof pos === 'number') {
                        this._markPosition(pos);
                        this._onChanged?.(this, false);
                    }
                } catch (_e) {
                    // ignore malformed Seeked
                }
            });
        this._rootPropId = this._root.connect('g-properties-changed',
            (_p, changed) => this._onRootProps(changed));

        this._pullAll();
    }

    get alive() {
        return !this._destroyed && !!this._player?.g_name_owner;
    }

    get playing() {
        return this.playbackStatus === 'Playing';
    }

    get length() {
        const length = this.metadata['mpris:length'];
        return typeof length === 'number' ? length : 0;
    }

    get trackId() {
        const id = this.metadata['mpris:trackid'];
        return typeof id === 'string' ? id : null;
    }

    destroy() {
        this._destroyed = true;
        if (this._player && this._propId)
            this._player.disconnect(this._propId);
        if (this._player && this._ownerId)
            this._player.disconnect(this._ownerId);
        if (this._player && this._seekedId)
            this._player.disconnect(this._seekedId);
        if (this._root && this._rootPropId)
            this._root.disconnect(this._rootPropId);
        this._propId = 0;
        this._ownerId = 0;
        this._seekedId = 0;
        this._rootPropId = 0;
        this._player = null;
        this._root = null;
        this._onChanged = null;
    }

    _readCached(proxy, name, fallback = null) {
        try {
            const variant = proxy.get_cached_property(name);
            if (!variant)
                return fallback;
            return unpackVariant(variant);
        } catch (_e) {
            return fallback;
        }
    }

    _pullAll() {
        this._applyCached();
        this._getAll(PLAYER_IFACE, map => {
            if (this._destroyed)
                return;
            this._applyPlayerMap(map);
            this._refreshPosition();
            this._onChanged?.(this, false);
        });
        this._getAll(ROOT_IFACE, map => {
            if (this._destroyed)
                return;
            if (typeof map.Identity === 'string' && map.Identity)
                this.identity = map.Identity;
            if (typeof map.DesktopEntry === 'string')
                this.desktopEntry = map.DesktopEntry;
            this._onChanged?.(this, false);
        });
        this._onChanged?.(this, false);
    }

    _applyCached() {
        const status = this._readCached(this._player, 'PlaybackStatus', this.playbackStatus);
        this._applyStatus(status, false);

        const meta = this._readCached(this._player, 'Metadata', null);
        if (meta)
            this.metadata = metadataMap(meta);

        this.canGoNext = !!this._readCached(this._player, 'CanGoNext', this.canGoNext);
        this.canGoPrevious = !!this._readCached(this._player, 'CanGoPrevious', this.canGoPrevious);
        this.canPlay = !!this._readCached(this._player, 'CanPlay', this.canPlay);
        this.canPause = !!this._readCached(this._player, 'CanPause', this.canPause);
        this.canSeek = !!this._readCached(this._player, 'CanSeek', this.canSeek);
        this.canControl = this._readCached(this._player, 'CanControl', true) !== false;

        const shuffle = this._readCached(this._player, 'Shuffle', undefined);
        this.shuffle = typeof shuffle === 'boolean' ? shuffle : null;
        const loop = this._readCached(this._player, 'LoopStatus', undefined);
        this.loopStatus = typeof loop === 'string' ? loop : null;

        const rate = this._readCached(this._player, 'Rate', this.rate);
        if (typeof rate === 'number' && rate > 0)
            this.rate = rate;

        const identity = this._readCached(this._root, 'Identity', null);
        if (identity)
            this.identity = identity;
        const desktop = this._readCached(this._root, 'DesktopEntry', null);
        if (desktop)
            this.desktopEntry = desktop;
    }

    _applyPlayerMap(map) {
        if ('PlaybackStatus' in map)
            this._applyStatus(map.PlaybackStatus, true);
        if ('Metadata' in map)
            this.metadata = metadataMap(map.Metadata);
        if ('CanGoNext' in map)
            this.canGoNext = !!map.CanGoNext;
        if ('CanGoPrevious' in map)
            this.canGoPrevious = !!map.CanGoPrevious;
        if ('CanPlay' in map)
            this.canPlay = !!map.CanPlay;
        if ('CanPause' in map)
            this.canPause = !!map.CanPause;
        if ('CanSeek' in map)
            this.canSeek = !!map.CanSeek;
        if ('CanControl' in map)
            this.canControl = map.CanControl !== false;
        if ('Shuffle' in map)
            this.shuffle = typeof map.Shuffle === 'boolean' ? map.Shuffle : null;
        if ('LoopStatus' in map)
            this.loopStatus = typeof map.LoopStatus === 'string' ? map.LoopStatus : null;
        if ('Rate' in map && typeof map.Rate === 'number' && map.Rate > 0)
            this.rate = map.Rate;
        if ('Position' in map && typeof map.Position === 'number')
            this._markPosition(map.Position);
    }

    _getAll(iface, callback) {
        Gio.DBus.session.call(
            this.busName,
            OBJECT_PATH,
            'org.freedesktop.DBus.Properties',
            'GetAll',
            new GLib.Variant('(s)', [iface]),
            GLib.VariantType.new('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                if (this._destroyed)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const [raw] = reply.deep_unpack();
                    const map = {};
                    for (const [key, value] of Object.entries(raw || {}))
                        map[key] = unpackVariant(value);
                    callback(map);
                } catch (_e) {
                    // Some players omit optional interfaces/props.
                }
            });
    }

    _onProps(changed) {
        if (this._destroyed)
            return;
        const map = unpackVariant(changed) || {};
        let notify = false;

        if ('PlaybackStatus' in map) {
            this._applyStatus(unpackVariant(map.PlaybackStatus), true);
            notify = true;
        }
        if ('Metadata' in map) {
            this.metadata = metadataMap(map.Metadata);
            notify = true;
        }
        if ('CanGoNext' in map) {
            this.canGoNext = !!unpackVariant(map.CanGoNext);
            notify = true;
        }
        if ('CanGoPrevious' in map) {
            this.canGoPrevious = !!unpackVariant(map.CanGoPrevious);
            notify = true;
        }
        if ('CanPlay' in map) {
            this.canPlay = !!unpackVariant(map.CanPlay);
            notify = true;
        }
        if ('CanPause' in map) {
            this.canPause = !!unpackVariant(map.CanPause);
            notify = true;
        }
        if ('CanSeek' in map) {
            this.canSeek = !!unpackVariant(map.CanSeek);
            notify = true;
        }
        if ('CanControl' in map) {
            this.canControl = unpackVariant(map.CanControl) !== false;
            notify = true;
        }
        if ('Shuffle' in map) {
            const shuffle = unpackVariant(map.Shuffle);
            this.shuffle = typeof shuffle === 'boolean' ? shuffle : null;
            notify = true;
        }
        if ('LoopStatus' in map) {
            const loop = unpackVariant(map.LoopStatus);
            this.loopStatus = typeof loop === 'string' ? loop : null;
            notify = true;
        }
        if ('Position' in map) {
            const position = unpackVariant(map.Position);
            if (typeof position === 'number')
                this._markPosition(position);
            notify = true;
        }
        if ('Rate' in map) {
            const rate = unpackVariant(map.Rate);
            if (typeof rate === 'number' && rate > 0)
                this.rate = rate;
            notify = true;
        }

        if (notify)
            this._onChanged?.(this, false);
    }

    _onRootProps(changed) {
        if (this._destroyed)
            return;
        const map = unpackVariant(changed) || {};
        let notify = false;
        if ('Identity' in map) {
            const identity = unpackVariant(map.Identity);
            if (identity)
                this.identity = identity;
            notify = true;
        }
        if ('DesktopEntry' in map) {
            this.desktopEntry = unpackVariant(map.DesktopEntry);
            notify = true;
        }
        if (notify)
            this._onChanged?.(this, false);
    }

    _applyStatus(status, bumpRank) {
        const next = typeof status === 'string' ? status : 'Stopped';
        const wasPlaying = this.playbackStatus === 'Playing';
        // Freeze interpolated time before flipping status (getter uses playbackStatus).
        if (wasPlaying && next !== 'Playing' && this._positionStamp) {
            const dt = GLib.get_monotonic_time() - this._positionStamp;
            this._markPosition((this.position || 0) + dt * (this.rate || 1));
        }
        this.playbackStatus = next;
        if (bumpRank && next === 'Playing' && !wasPlaying)
            this.playRank = GLib.get_monotonic_time();
        else if (next === 'Playing' && this.playRank === 0)
            this.playRank = GLib.get_monotonic_time();
        if (!wasPlaying && next === 'Playing')
            this._positionStamp = GLib.get_monotonic_time();
    }

    _markPosition(pos) {
        this.position = Math.max(0, pos || 0);
        this._positionStamp = GLib.get_monotonic_time();
    }

    /** Live position: interpolate between D-Bus Position polls while Playing. */
    estimatedPosition() {
        let pos = this.position || 0;
        if (this.playing && this._positionStamp) {
            const dt = GLib.get_monotonic_time() - this._positionStamp;
            pos += dt * (this.rate || 1);
        }
        if (this.length > 0)
            pos = Math.min(pos, this.length);
        return Math.max(0, pos);
    }

    _refreshPosition() {
        if (!this._player || !this.alive)
            return;

        // Never trust cached Position: MPRIS almost never emits notify for it.
        Gio.DBus.session.call(
            this.busName,
            OBJECT_PATH,
            'org.freedesktop.DBus.Properties',
            'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE, 'Position']),
            GLib.VariantType.new('(v)'),
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                if (this._destroyed)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const [value] = reply.deep_unpack();
                    this._markPosition(unpackVariant(value) || 0);
                    this._onChanged?.(this, false);
                } catch (_e) {
                    // Player may omit Position; keep interpolating from last mark.
                    this._onChanged?.(this, false);
                }
            });
    }

    _call(method, params = null) {
        if (!this._player || !this.alive)
            return;
        try {
            this._player.call(
                method,
                params,
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                null);
        } catch (e) {
            console.warn(`Pulse media: ${method} failed: ${e.message}`);
        }
    }

    _setProperty(iface, name, variant) {
        if (!this.alive)
            return;
        Gio.DBus.session.call(
            this.busName,
            OBJECT_PATH,
            'org.freedesktop.DBus.Properties',
            'Set',
            new GLib.Variant('(ssv)', [iface, name, variant]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            null);
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    raise() {
        if (!this._root || !this.alive)
            return;
        try {
            this._root.call('Raise', null, Gio.DBusCallFlags.NONE, -1, null, null);
        } catch (_e) {
            // optional
        }
    }

    setPosition(position) {
        const trackId = this.trackId || '/org/mpris/MediaPlayer2/TrackList/NoTrack';
        const pos = Math.max(0, Math.round(position));
        this._call('SetPosition', new GLib.Variant('(ox)', [trackId, pos]));
        this._markPosition(pos);
    }

    setShuffle(value) {
        if (this.shuffle === null)
            return;
        this._setProperty(PLAYER_IFACE, 'Shuffle', new GLib.Variant('b', !!value));
    }

    cycleLoop() {
        if (this.loopStatus === null)
            return;
        const order = ['None', 'Track', 'Playlist'];
        const index = Math.max(0, order.indexOf(this.loopStatus));
        const next = order[(index + 1) % order.length];
        this._setProperty(PLAYER_IFACE, 'LoopStatus', new GLib.Variant('s', next));
    }
}

export class MediaAdapter extends BaseAdapter {
    constructor() {
        super();
        this._players = new Map();
        this._activeName = null;
        this._nameOwnerId = 0;
        this._positionId = 0;
        this._positionPoll = 0;
        this._listPending = false;
        this._menuOpenId = 0;
        this._menu = null;
    }

    getState() {
        const player = this._activePlayer();
        if (!player) {
            return {
                available: true,
                checked: false,
                title: 'No media',
                subtitle: 'Play something',
                iconName: 'audio-x-generic-symbolic',
                artUrl: null,
                playbackStatus: 'Stopped',
                playing: false,
                canGoNext: false,
                canGoPrevious: false,
                canPlay: false,
                canPause: false,
                canSeek: false,
                canControl: false,
                position: 0,
                length: 0,
                shuffle: null,
                loopStatus: null,
                identity: null,
                hasPlayer: false,
            };
        }

        const title = player.metadata['xesam:title'] || player.identity || 'Unknown';
        const artist = firstArtist(player.metadata);
        const artUrl = player.metadata['mpris:artUrl'] || null;

        return {
            available: true,
            checked: player.playing,
            title: String(title),
            subtitle: artist || player.identity || '',
            iconName: player.playing
                ? 'media-playback-pause-symbolic'
                : 'media-playback-start-symbolic',
            artUrl: typeof artUrl === 'string' ? artUrl : null,
            playbackStatus: player.playbackStatus,
            playing: player.playing,
            canGoNext: player.canGoNext,
            canGoPrevious: player.canGoPrevious,
            canPlay: player.canPlay,
            canPause: player.canPause,
            canSeek: player.canSeek,
            canControl: player.canControl,
            position: player.estimatedPosition(),
            length: player.length || 0,
            shuffle: player.shuffle,
            loopStatus: player.loopStatus,
            identity: player.identity,
            desktopEntry: player.desktopEntry,
            hasPlayer: true,
        };
    }

    activate() {
        this.playPause();
    }

    playPause() {
        this._activePlayer()?.playPause();
    }

    next() {
        this._activePlayer()?.next();
    }

    previous() {
        this._activePlayer()?.previous();
    }

    raise() {
        this._activePlayer()?.raise();
    }

    setPosition(position) {
        this._activePlayer()?.setPosition(position);
    }

    setShuffle(value) {
        this._activePlayer()?.setShuffle(value);
    }

    cycleLoop() {
        this._activePlayer()?.cycleLoop();
    }

    _attach() {
        this._nameOwnerId = Gio.DBus.session.signal_subscribe(
            DBUS_NAME,
            DBUS_IFACE,
            'NameOwnerChanged',
            DBUS_PATH,
            null,
            Gio.DBusSignalFlags.NONE,
            (_conn, _sender, _path, _iface, _signal, params) => {
                const [name, oldOwner, newOwner] = params.deep_unpack();
                if (!this._attached || !name?.startsWith(MPRIS_PREFIX))
                    return;
                if (newOwner)
                    this._addPlayer(name);
                else if (oldOwner)
                    this._removePlayer(name);
            });

        this._menu = getQuickSettings()?.menu ?? null;
        if (this._menu) {
            try {
                this._menuOpenId = this._menu.connect('open-state-changed',
                    (_menu, isOpen) => {
                        this._ensurePositionTimer();
                        if (isOpen)
                            this._activePlayer()?._refreshPosition();
                        this._notify();
                    });
            } catch (_e) {
                this._menuOpenId = 0;
            }
        }

        this._listPlayers();
        this._ensurePositionTimer();
    }

    _detach() {
        if (this._nameOwnerId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerId);
            this._nameOwnerId = 0;
        }
        if (this._menu && this._menuOpenId) {
            try {
                this._menu.disconnect(this._menuOpenId);
            } catch (_e) {
                // Menu may already be gone.
            }
        }
        this._menuOpenId = 0;
        this._menu = null;
        this._stopPositionTimer();
        for (const player of this._players.values())
            player.destroy();
        this._players.clear();
        this._activeName = null;
        super._detach();
    }

    _listPlayers() {
        if (this._listPending)
            return;
        this._listPending = true;
        Gio.DBus.session.call(
            DBUS_NAME,
            DBUS_PATH,
            DBUS_IFACE,
            'ListNames',
            null,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (conn, res) => {
                this._listPending = false;
                if (!this._attached)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const [names] = reply.deep_unpack();
                    for (const name of names) {
                        if (name.startsWith(MPRIS_PREFIX))
                            this._addPlayer(name);
                    }
                    this._recomputeActive();
                    this._notify();
                } catch (e) {
                    console.warn(`Pulse media: ListNames failed: ${e.message}`);
                }
            });
    }

    _addPlayer(busName) {
        if (!this._attached || this._players.has(busName))
            return;
        const player = new MprisPlayer(busName, (source, vanished) => {
            if (vanished) {
                this._removePlayer(busName);
                return;
            }
            if (source.playing)
                this._activeName = busName;
            this._recomputeActive();
            this._ensurePositionTimer();
            this._notify();
        });
        if (!player._player) {
            player.destroy();
            return;
        }
        this._players.set(busName, player);
        this._recomputeActive();
        this._ensurePositionTimer();
        this._notify();
    }

    _removePlayer(busName) {
        const player = this._players.get(busName);
        if (!player)
            return;
        player.destroy();
        this._players.delete(busName);
        if (this._activeName === busName)
            this._activeName = null;
        this._recomputeActive();
        this._ensurePositionTimer();
        this._notify();
    }

    _activePlayer() {
        if (this._activeName && this._players.has(this._activeName))
            return this._players.get(this._activeName);
        return null;
    }

    _recomputeActive() {
        const players = [...this._players.values()].filter(p => p.alive);
        if (players.length === 0) {
            this._activeName = null;
            return;
        }

        const playing = players
            .filter(p => p.playing)
            .sort((a, b) => b.playRank - a.playRank);
        if (playing.length > 0) {
            this._activeName = playing[0].busName;
            return;
        }

        if (this._activeName && this._players.has(this._activeName))
            return;

        // Prefer a paused player with metadata over a blank one.
        const ranked = players.sort((a, b) => {
            const aMeta = a.metadata['xesam:title'] ? 1 : 0;
            const bMeta = b.metadata['xesam:title'] ? 1 : 0;
            if (aMeta !== bMeta)
                return bMeta - aMeta;
            return b.playRank - a.playRank;
        });
        this._activeName = ranked[0].busName;
    }

    _uiVisible() {
        const menu = this._menu ?? getQuickSettings()?.menu;
        if (!menu)
            return true;
        return menu.isOpen !== false;
    }

    _ensurePositionTimer() {
        const player = this._activePlayer();
        const need = !!player?.playing && this._uiVisible();
        if (need && !this._positionId) {
            this._positionPoll = 0;
            // 200ms UI ticks with interpolated position; resync from D-Bus ~1s.
            this._positionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                const active = this._activePlayer();
                if (!this._attached || !active?.playing || !this._uiVisible()) {
                    this._positionId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._positionPoll++;
                if (this._positionPoll % 5 === 0)
                    active._refreshPosition();
                else
                    this._notify();
                return GLib.SOURCE_CONTINUE;
            });
            player._refreshPosition();
        } else if (!need) {
            this._stopPositionTimer();
        }
    }

    _stopPositionTimer() {
        if (this._positionId) {
            GLib.source_remove(this._positionId);
            this._positionId = 0;
        }
    }
}
