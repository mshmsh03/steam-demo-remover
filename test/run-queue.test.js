const test = require('node:test');
const assert = require('node:assert/strict');
const { runQueue, RESULT } = require('../src/run-queue');

const target = (appid) => ({ appid, name: `Demo ${appid}`, packages: [appid + 1] });
const targets = (n) => Array.from({ length: n }, (_, i) => target(100 + i));

// A fake Steam: answers each call from a script, then with OK.
function fake(script = []) {
  const calls = [];
  const waits = [];
  return {
    calls,
    waits,
    remove: async (appid) => {
      calls.push(appid);
      return script.length ? script.shift() : RESULT.OK;
    },
    sleep: async (ms) => { waits.push(ms); },
  };
}

test('removes every target once and reports the count', async () => {
  const f = fake();
  const out = await runQueue({ targets: targets(3), remove: f.remove, sleep: f.sleep, perSecond: 4 });
  assert.deepEqual(f.calls, [100, 101, 102]);
  assert.equal(out.removed, 3);
  assert.equal(out.stopped, null);
});

test('paces calls to the asked rate', async () => {
  const f = fake();
  await runQueue({ targets: targets(3), remove: f.remove, sleep: f.sleep, perSecond: 4 });
  assert.deepEqual(f.waits, [250, 250]); // between calls, none after the last
});

test('stops after --limit targets', async () => {
  const f = fake();
  const out = await runQueue({ targets: targets(10), remove: f.remove, sleep: f.sleep, limit: 3 });
  assert.equal(f.calls.length, 3);
  assert.equal(out.removed, 3);
  assert.equal(out.stopped, 'limit');
});

test('waits and retries the same demo when Steam says slow down, waiting longer each time', async () => {
  const f = fake([RESULT.RATE_LIMIT, RESULT.RATE_LIMIT, RESULT.OK]);
  const out = await runQueue({ targets: targets(1), remove: f.remove, sleep: f.sleep });
  assert.deepEqual(f.calls, [100, 100, 100]);
  assert.deepEqual(f.waits, [30000, 60000]);
  assert.equal(out.removed, 1);
  assert.equal(out.rateLimitWaits, 2);
});

test('gives up the run when Steam keeps saying slow down', async () => {
  const f = fake(Array(50).fill(RESULT.RATE_LIMIT));
  const out = await runQueue({ targets: targets(2), remove: f.remove, sleep: f.sleep, maxRateLimitWaits: 4 });
  assert.equal(out.stopped, 'rate-limited');
  assert.equal(out.removed, 0);
  assert.equal(f.calls.length, 5); // first try + 4 retries
  assert.ok(Math.max(...f.waits) <= 15 * 60 * 1000);
});

test('retries a dropped connection, then moves on and counts it as failed', async () => {
  const f = fake([RESULT.NO_REPLY, RESULT.NO_REPLY, RESULT.NO_REPLY, RESULT.OK]);
  const out = await runQueue({ targets: targets(2), remove: f.remove, sleep: f.sleep, transientRetries: 2 });
  assert.deepEqual(f.calls, [100, 100, 100, 101]);
  assert.equal(out.failed, 1);
  assert.equal(out.removed, 1);
});

test('records a refusal with its code and carries on', async () => {
  const f = fake([8, RESULT.OK, 29]);
  const out = await runQueue({ targets: targets(3), remove: f.remove, sleep: f.sleep });
  assert.deepEqual(f.calls, [100, 101, 102]);
  assert.equal(out.removed, 1);
  assert.deepEqual(out.refused, { 8: 1, 29: 1 });
});

test('stops early when nothing works, instead of burning through the whole list', async () => {
  const f = fake(Array(100).fill(15));
  const out = await runQueue({ targets: targets(100), remove: f.remove, sleep: f.sleep, maxBadInARow: 10 });
  assert.equal(f.calls.length, 10);
  assert.equal(out.stopped, 'nothing-works');
  assert.deepEqual(out.refused, { 15: 10 });
});

test('a success resets the bad streak', async () => {
  const script = [];
  for (let i = 0; i < 30; i++) script.push(i % 5 === 4 ? RESULT.OK : 15);
  const f = fake(script);
  const out = await runQueue({ targets: targets(30), remove: f.remove, sleep: f.sleep, maxBadInARow: 10 });
  assert.equal(out.stopped, null);
  assert.equal(out.removed, 6);
});

test('skips a demo that is already gone without calling Steam', async () => {
  const f = fake();
  const out = await runQueue({
    targets: targets(3), remove: f.remove, sleep: f.sleep,
    isGone: (t) => t.appid === 101,
  });
  assert.deepEqual(f.calls, [100, 102]);
  assert.equal(out.alreadyGone, 1);
  assert.equal(out.removed, 2);
});

test('stops cleanly when asked to (Ctrl+C)', async () => {
  const f = fake();
  let n = 0;
  const out = await runQueue({
    targets: targets(10), remove: f.remove, sleep: f.sleep,
    shouldStop: () => ++n > 2,
  });
  assert.equal(f.calls.length, 2);
  assert.equal(out.stopped, 'asked');
});

test('reports each result as it happens', async () => {
  const f = fake([RESULT.OK, 8]);
  const seen = [];
  await runQueue({
    targets: targets(2), remove: f.remove, sleep: f.sleep,
    onResult: (t, outcome, code) => seen.push([t.appid, outcome, code]),
  });
  assert.deepEqual(seen, [[100, 'removed', 1], [101, 'refused', 8]]);
});
