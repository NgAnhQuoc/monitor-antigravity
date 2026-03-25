// =============================================================
// Quota Tracker — wraps live fetch + globalState cache
// =============================================================

'use strict';

const vscode  = require('vscode');
const client  = require('./antigravityClient');

const STATE_KEY      = 'autoRetry.quotaData';
const POLL_INTERVAL  = 120 * 1000; // 2 minutes

/** @type {vscode.ExtensionContext} */
let _ctx;

/** Last live snapshot fetched from the language server */
let _liveSnapshot = null;

/** ISO timestamp of the last successful live fetch */
let _lastFetchAt  = null;

// ── Init ──────────────────────────────────────────────────────
function init(context) {
  _ctx = context;
  const legacyPinned = _ctx.globalState.get('autoRetry.pinnedModel', null);
  _pinnedModelIds = _ctx.globalState.get('autoRetry.pinnedModels', legacyPinned ? [legacyPinned] : []);
}

// ── Cached state helpers ──────────────────────────────────────
function loadCached() {
  return _ctx.globalState.get(STATE_KEY, null);
}

async function saveCached(snapshot) {
  await _ctx.globalState.update(STATE_KEY, snapshot);
}

// ── Live fetch ────────────────────────────────────────────────
/**
 * Fetch real quota from the Antigravity language server.
 * Caches result; returns null if not available.
 * @param {Function} [onUpdate] optional callback called when data arrives
 */
async function fetchLive(onUpdate) {
  try {
    const snapshot = await client.fetchLiveSnapshot();
    if (snapshot) {
      _liveSnapshot = snapshot;
      _lastFetchAt  = new Date().toISOString();
      await saveCached(snapshot);
      if (typeof onUpdate === 'function') onUpdate(snapshot);
    }
    return snapshot;
  } catch (e) {
    console.log(`[QuotaTracker] fetchLive error: ${e.message}`);
    return null;
  }
}

// ── Polling ───────────────────────────────────────────────────
let _pollTimer = null;

function startPolling(onUpdate) {
  stopPolling();
  // Fetch immediately on start
  fetchLive(onUpdate);
  _pollTimer = setInterval(() => fetchLive(onUpdate), POLL_INTERVAL);
}

function stopPolling() {
  if (_pollTimer) {
    clearInterval(_pollTimer);
    _pollTimer = null;
  }
}

// ── Public snapshot ───────────────────────────────────────────
/**
 * Return the best snapshot available:
 *  1. Live snapshot (from the language server)
 *  2. Cached snapshot (from globalState)
 *  3. Empty placeholder
 */
function getSnapshot() {
  if (_liveSnapshot) return { ..._liveSnapshot, lastFetchAt: _lastFetchAt };

  const cached = loadCached();
  if (cached)   return { ...cached, source: 'cached', lastFetchAt: _lastFetchAt };

  return { timestamp: null, models: [], promptCredits: null, source: 'empty', lastFetchAt: null };
}

// ── Reconnect (re-detect process) ─────────────────────────────
function reconnect(onUpdate) {
  client.invalidateCache();
  _liveSnapshot = null;
  fetchLive(onUpdate);
}

// ── Legacy compat (track manual retries — no-op now) ──────────
async function trackRequest() {}
async function resetAllUsage() {}
async function resetModelUsage() {}
async function setUsage() {}

// ── Pinned Model for Status Bar ───────────────────────────────
let _pinnedModelIds = [];
let _onPinnedChange = null;

function getPinnedModelIds() {
  return _pinnedModelIds;
}

async function togglePinnedModelId(id) {
  if (_pinnedModelIds.includes(id)) {
    _pinnedModelIds = _pinnedModelIds.filter(pid => pid !== id);
  } else {
    _pinnedModelIds.push(id);
  }
  if (_ctx) await _ctx.globalState.update('autoRetry.pinnedModels', _pinnedModelIds);
  if (_onPinnedChange) _onPinnedChange(id);
}

function onPinnedModelChange(cb) {
  _onPinnedChange = cb;
}

module.exports = {
  init,
  fetchLive,
  startPolling,
  stopPolling,
  getSnapshot,
  reconnect,
  getPinnedModelIds,
  togglePinnedModelId,
  onPinnedModelChange,
  // legacy stubs kept for compatibility
  trackRequest,
  resetAllUsage,
  resetModelUsage,
  setUsage,
};
