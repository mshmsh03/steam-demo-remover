const test = require('node:test');
const assert = require('node:assert/strict');
const { pickDemos } = require('../src/pick-demos');

const ME = 1001;
const FREE_ON_DEMAND = 12;
const NO_COST = 0;
const PAID_ONCE = 1;

const license = (package_id, owner_id = ME) => ({ package_id, owner_id });
const pick = (over) => pickDemos({ ownAccountId: ME, licenses: [], packages: {}, apps: {}, ...over });
const appIds = (result) => result.targets.map((t) => t.appid);

test('picks a demo that sits alone in a free package', () => {
  const r = pick({
    licenses: [license(50)],
    packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700] } },
    apps: { 700: { type: 'Demo', name: 'Space Cats Demo' } },
  });
  assert.deepEqual(r.targets, [{ appid: 700, name: 'Space Cats Demo', packages: [50] }]);
});

test('goes by Steam\'s type, not by the word "Demo" in the name', () => {
  const r = pick({
    licenses: [license(50), license(51)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: FREE_ON_DEMAND, appids: [701] },
    },
    apps: {
      700: { type: 'Game', name: 'Tech Demo Simulator' }, // a free game with Demo in its name
      701: { type: 'demo', name: 'Space Cats: Prologue' }, // a demo with no Demo in its name
    },
  });
  assert.deepEqual(appIds(r), [701]);
  assert.equal(r.kept.notDemo, 1);
});

test('accepts both free billing types and refuses a paid package', () => {
  const r = pick({
    licenses: [license(50), license(51), license(52)],
    packages: {
      50: { billingtype: NO_COST, appids: [700] },
      51: { billingtype: FREE_ON_DEMAND, appids: [701] },
      52: { billingtype: PAID_ONCE, appids: [702] },
    },
    apps: {
      700: { type: 'Demo', name: 'A Demo' },
      701: { type: 'Demo', name: 'B Demo' },
      702: { type: 'Demo', name: 'C Demo' },
    },
  });
  assert.deepEqual(appIds(r), [700, 701]);
  assert.deepEqual(r.kept.bundled, [{ appid: 702, name: 'C Demo' }]);
});

test('leaves a demo alone when its package also holds something that is not a demo', () => {
  const r = pick({
    licenses: [license(50)],
    packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700, 800] } },
    apps: { 700: { type: 'Demo', name: 'A Demo' }, 800: { type: 'Game', name: 'A' } },
  });
  assert.deepEqual(appIds(r), []);
  assert.deepEqual(r.kept.bundled, [{ appid: 700, name: 'A Demo' }]);
});

test('leaves a demo alone when a second, paid package also grants it', () => {
  const r = pick({
    licenses: [license(50), license(60)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      60: { billingtype: PAID_ONCE, appids: [700, 800] },
    },
    apps: { 700: { type: 'Demo', name: 'A Demo' }, 800: { type: 'Game', name: 'A' } },
  });
  assert.deepEqual(appIds(r), []);
});

test('lists one demo once when two free packages grant it', () => {
  const r = pick({
    licenses: [license(51), license(50)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: NO_COST, appids: [700] },
    },
    apps: { 700: { type: 'Demo', name: 'A Demo' } },
  });
  assert.deepEqual(r.targets, [{ appid: 700, name: 'A Demo', packages: [50, 51] }]);
});

test('ignores licenses that belong to someone else (family sharing)', () => {
  const r = pick({
    licenses: [license(50, 2002)],
    packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700] } },
    apps: { 700: { type: 'Demo', name: 'A Demo' } },
  });
  assert.deepEqual(appIds(r), []);
  assert.equal(r.kept.borrowedLicenses, 1);
});

test('leaves alone anything Steam gave no details for', () => {
  const r = pick({
    licenses: [license(50), license(51), license(52)],
    packages: {
      50: null, // no package info came back
      51: { billingtype: FREE_ON_DEMAND, appids: [701] }, // app 701 has no type
      52: { billingtype: FREE_ON_DEMAND, appids: [702, 703] }, // demo next to an unknown app
    },
    apps: { 701: {}, 702: { type: 'Demo', name: 'C Demo' } },
  });
  assert.deepEqual(appIds(r), []);
  assert.equal(r.kept.unknown, 2); // apps 701 and 703
  assert.deepEqual(r.kept.bundled, [{ appid: 702, name: 'C Demo' }]);
});

test('returns targets sorted by app id and counts what it read', () => {
  const r = pick({
    licenses: [license(52), license(50), license(51)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [900] },
      51: { billingtype: FREE_ON_DEMAND, appids: [700] },
      52: { billingtype: FREE_ON_DEMAND, appids: [800] },
    },
    apps: {
      700: { type: 'Demo', name: 'A Demo' },
      800: { type: 'Game', name: 'B' },
      900: { type: 'Demo', name: 'C Demo' },
    },
  });
  assert.deepEqual(appIds(r), [700, 900]);
  assert.equal(r.ownLicenses, 3);
});

// Steam's license flags. Almost every license carries REGION_RESTRICTION_EXPIRED; it changes nothing.
const EXPIRED = 8;
const REGION_RESTRICTION_EXPIRED = 512;
const flagged = (package_id, flags) => ({ ...license(package_id), flags });

test('leaves a demo alone when Steam has marked its license expired', () => {
  const r = pick({
    licenses: [flagged(50, REGION_RESTRICTION_EXPIRED), flagged(51, REGION_RESTRICTION_EXPIRED | EXPIRED)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: FREE_ON_DEMAND, appids: [701] },
    },
    apps: {
      700: { type: 'Demo', name: 'Space Cats Demo' },
      701: { type: 'Demo', name: 'Old Dogs Demo' },
    },
  });
  assert.deepEqual(appIds(r), [700]);
  assert.deepEqual(r.kept.expired, [{ appid: 701, name: 'Old Dogs Demo' }]);
});

test('one expired license among those that grant a demo keeps it out', () => {
  const r = pick({
    licenses: [flagged(50, 0), flagged(51, EXPIRED)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: NO_COST, appids: [700] },
    },
    apps: { 700: { type: 'Demo', name: 'Space Cats Demo' } },
  });
  assert.deepEqual(appIds(r), []);
  assert.deepEqual(r.kept.expired, [{ appid: 700, name: 'Space Cats Demo' }]);
});

test('a demo tied to a paid package is reported as that, expired or not', () => {
  const r = pick({
    licenses: [flagged(50, EXPIRED)],
    packages: { 50: { billingtype: PAID_ONCE, appids: [700] } },
    apps: { 700: { type: 'Demo', name: 'Space Cats Demo' } },
  });
  assert.deepEqual(r.kept.bundled, [{ appid: 700, name: 'Space Cats Demo' }]);
  assert.deepEqual(r.kept.expired, []);
});
