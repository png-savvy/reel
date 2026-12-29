// Automatic weekly catalog refresh (movies & TV shows) on Tuesdays at 4:00 AM local time.
// Tuesday morning lets weekend theatrical/streaming releases and Sunday-night TV episodes settle
// in IMDb's daily dataset dumps with enough votes and ratings to enter the catalog.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, CATALOG_PATH, hasCatalog, swapCatalog } from './db.mjs';

export const REFRESH_DAY = 2; // Tuesday (0 = Sun … 6 = Sat)
export const REFRESH_HOUR = 4; // 04:00 local time
export const REFRESH_WEEKDAY = 'Tuesday';
const CHECK_INTERVAL_MS = 15 * 60e3;
const RETRY_BACKOFF_MS = 6 * 60 * 60e3;
const STARTUP_DELAY_MS = 15e3;

export function mostRecentSlot(now = new Date()) {
  const d = new Date(now.getTime());
  d.setHours(REFRESH_HOUR, 0, 0, 0);
  const diff = (d.getDay() - REFRESH_DAY + 7) % 7;
  d.setDate(d.getDate() - diff);
  if (d.getTime() > now.getTime()) d.setDate(d.getDate() - 7);
  return d;
}

export function nextSlot(now = new Date()) {
  const d = mostRecentSlot(now);
  d.setDate(d.getDate() + 7);
  return d;
}

const state = {
  running: false,
  startedAt: null,
  stage: null,
  lastFinishedAt: null,
  lastFailedAt: null,
  lastError: null,
};

let reloadCb = () => {};

export function refreshStatus() {
  return {
    running: state.running,
    startedAt: state.startedAt,
    stage: state.stage,
    lastFinishedAt: state.lastFinishedAt,
    lastError: state.lastError,
    weekday: REFRESH_WEEKDAY,
    hour: REFRESH_HOUR,
    nextAt: nextSlot().toISOString(),
  };
}

export function isRefreshDue(builtAt, now = new Date()) {
  if (!hasCatalog() || !builtAt) return false;
  const builtMs = Date.parse(builtAt);
  if (!Number.isFinite(builtMs)) return false;
  if (builtMs >= mostRecentSlot(now).getTime()) return false;
  if (state.lastFailedAt && now.getTime() - state.lastFailedAt < RETRY_BACKOFF_MS) return false;
  return true;
}

export function triggerCatalogRefresh({ reason = 'manual' } = {}) {
  if (state.running) return { started: false, running: true };
  state.running = true;
  state.startedAt = new Date().toISOString();
  state.stage = 'starting';
  state.lastError = null;
  const staged = CATALOG_PATH + '.building';
  const script = path.join(ROOT, 'server', 'build-catalog.mjs');
  console.log(`[auto-refresh] starting catalog refresh (${reason}) — movies & TV shows`);

  const child = spawn(process.execPath, [script, '--refresh', '--clean', '--stage'], {
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  const onLine = (line) => {
    const clean = line.replace(/^\[catalog [^\]]+\]\s*/, '').trim();
    if (clean) {
      state.stage = clean;
      console.log(`[auto-refresh] ${clean}`);
    }
  };
  let outBuf = '';
  child.stdout.on('data', (chunk) => {
    outBuf += chunk.toString();
    const lines = outBuf.split('\n');
    outBuf = lines.pop();
    lines.forEach(onLine);
  });
  child.stderr.on('data', (chunk) => {
    const s = chunk.toString();
    stderrBuf = (stderrBuf + s).slice(-2000);
    process.stderr.write(s);
  });

  child.on('error', (err) => {
    state.running = false;
    state.stage = null;
    state.lastFailedAt = Date.now();
    state.lastError = err.message;
    console.error('[auto-refresh] failed to start builder:', err.message);
  });

  child.on('close', (code) => {
    if (outBuf.trim()) onLine(outBuf);
    if (code === 0 && fs.existsSync(staged)) {
      try {
        swapCatalog(staged);
        state.lastFinishedAt = new Date().toISOString();
        state.lastError = null;
        reloadCb();
        console.log('[auto-refresh] catalog updated and reloaded successfully');
      } catch (e) {
        state.lastFailedAt = Date.now();
        state.lastError = e.message;
        console.error('[auto-refresh] failed to swap catalog:', e.message);
      }
    } else {
      try { fs.rmSync(staged, { force: true }); } catch { /* ignore */ }
      state.lastFailedAt = Date.now();
      state.lastError = stderrBuf.trim().split('\n').pop() || `Catalog builder exited with code ${code}`;
      console.error(`[auto-refresh] refresh failed (code ${code})`);
    }
    state.running = false;
    state.stage = null;
  });

  return { started: true, running: true };
}

export function startCatalogScheduler({ getBuiltAt, onReload }) {
  if (onReload) reloadCb = onReload;
  if (process.env.REEL_AUTO_REFRESH === '0') return;
  const check = (reason) => {
    if (state.running) return;
    if (isRefreshDue(getBuiltAt())) triggerCatalogRefresh({ reason });
  };
  setTimeout(() => check('weekly-catchup'), STARTUP_DELAY_MS).unref();
  setInterval(() => check('weekly-schedule'), CHECK_INTERVAL_MS).unref();
  console.log(`[auto-refresh] scheduled weekly on ${REFRESH_WEEKDAY}s at ${String(REFRESH_HOUR).padStart(2, '0')}:00 (next: ${nextSlot().toLocaleString()})`);
}
