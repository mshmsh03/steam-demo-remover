'use strict';

// What a removal call can come back with. Numbers are Steam's own result codes.
const RESULT = { OK: 1, RATE_LIMIT: 84, NO_REPLY: 'no-reply' };

const SLOW_DOWN = new Set([84 /* RateLimitExceeded */, 25 /* LimitExceeded */]);
// Trouble reaching Steam, not an answer about the license: worth another try.
const TRANSIENT = new Set([RESULT.NO_REPLY, 3 /* NoConnection */, 10 /* Busy */, 16 /* Timeout */, 20 /* ServiceUnavailable */]);

const FIRST_SLOW_DOWN_WAIT_MS = 30 * 1000;
const LONGEST_SLOW_DOWN_WAIT_MS = 15 * 60 * 1000;
const TRANSIENT_WAIT_MS = 10 * 1000;

/**
 * Remove the targets one at a time, at a steady pace.
 *
 * Steam is reached only through `remove`, and time only through `sleep`, so the whole
 * loop can be tested without a network or a clock.
 *
 * @param {object} o
 * @param {{appid: number}[]} o.targets
 * @param {(appid: number) => Promise<number|string>} o.remove - resolves with Steam's result code
 * @param {(ms: number) => Promise<void>} o.sleep
 * @param {number} [o.perSecond=3] - calls per second when all is well
 * @param {number} [o.limit] - stop after this many targets
 * @param {number} [o.maxBadInARow=10] - stop when this many in a row are refused or fail
 * @param {number} [o.maxRateLimitWaits=12] - stop when Steam says "slow down" this many times in a row
 * @param {number} [o.transientRetries=5] - extra tries for one demo when Steam can't be reached
 * @param {(target: object) => boolean} [o.isGone] - true when the license has already left the account
 * @param {() => boolean} [o.shouldStop]
 * @param {(target: object, outcome: string, code?: number|string) => void} [o.onResult]
 * @param {(waitMs: number) => void} [o.onSlowDown]
 */
async function runQueue({
  targets, remove, sleep,
  perSecond = 3, limit = Infinity, maxBadInARow = 10, maxRateLimitWaits = 12, transientRetries = 5,
  isGone = () => false, shouldStop = () => false, onResult = () => {}, onSlowDown = () => {},
}) {
  const out = { removed: 0, alreadyGone: 0, failed: 0, refused: {}, rateLimitWaits: 0, stopped: null };
  const gapMs = Math.round(1000 / perSecond);
  let badInARow = 0;
  let handled = 0;
  let calledBefore = false;

  for (const target of targets) {
    if (handled >= limit) { out.stopped = 'limit'; break; }
    if (shouldStop()) { out.stopped = 'asked'; break; }
    if (isGone(target)) {
      out.alreadyGone++;
      onResult(target, 'already-gone');
      continue;
    }
    handled++;

    if (calledBefore) await sleep(gapMs);
    calledBefore = true;

    let code = await remove(target.appid);
    let slowDownWaits = 0;
    let transientTries = 0;
    while (code !== RESULT.OK) {
      if (SLOW_DOWN.has(code)) {
        if (slowDownWaits >= maxRateLimitWaits) break;
        const waitMs = Math.min(FIRST_SLOW_DOWN_WAIT_MS * 2 ** slowDownWaits, LONGEST_SLOW_DOWN_WAIT_MS);
        slowDownWaits++;
        out.rateLimitWaits++;
        onSlowDown(waitMs);
        await sleep(waitMs);
      } else if (TRANSIENT.has(code)) {
        if (transientTries >= transientRetries) break;
        transientTries++;
        await sleep(TRANSIENT_WAIT_MS);
      } else {
        break;
      }
      if (shouldStop()) break;
      code = await remove(target.appid);
    }

    if (code === RESULT.OK) {
      out.removed++;
      badInARow = 0;
      onResult(target, 'removed', code);
      continue;
    }
    if (SLOW_DOWN.has(code)) {
      onResult(target, 'rate-limited', code);
      out.stopped = shouldStop() ? 'asked' : 'rate-limited';
      break;
    }
    if (TRANSIENT.has(code)) {
      out.failed++;
      onResult(target, 'failed', code);
    } else {
      out.refused[code] = (out.refused[code] || 0) + 1;
      onResult(target, 'refused', code);
    }
    badInARow++;
    if (badInARow >= maxBadInARow) { out.stopped = 'nothing-works'; break; }
  }

  return out;
}

module.exports = { runQueue, RESULT };
