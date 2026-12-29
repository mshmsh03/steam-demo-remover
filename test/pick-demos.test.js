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
  assert.deepEqual(r.named, [{ appid: 700, name: 'Tech Demo Simulator', packages: [50] }]); // offered apart, never in targets
  assert.equal(r.kept.notDemo, 0);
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

// Picking by name: games Steam does not call a demo, but whose name says "Demo".
const namedIds = (result) => result.named.map((t) => t.appid);
const freeGame = (name) => pick({
  licenses: [license(50)],
  packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700] } },
  apps: { 700: { type: 'Game', name } },
});

test('by name: "Demo" must stand as its own word', () => {
  for (const name of ['Ghostrunner Demo', 'El Culto(Demo)', 'PITCH-HIT : DEMO', 'Trash TV (demo)', 'Seance: The Unquiet (Demo 1)', 'Harvest Island: Demo', 'Power of Ten - Demo', 'Danganronpa V3: Killing Harmony Demo Ver.']) {
    assert.deepEqual(namedIds(freeGame(name)), [700], name);
  }
  for (const name of ['Demon Core', 'Demolition', 'Eudemons Online', "Darwin's Demons", 'Demo2 Racing', 'Space Cats: Prologue']) {
    const r = freeGame(name);
    assert.deepEqual(namedIds(r), [], name);
    assert.equal(r.kept.notDemo, 1, name);
  }
});

test('by name: only what Steam files as a game', () => {
  for (const type of ['DLC', 'Application', 'Tool', 'Music', 'Video', 'Config']) {
    const r = pick({
      licenses: [license(50)],
      packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700] } },
      apps: { 700: { type, name: 'Space Cats Demo' } },
    });
    assert.deepEqual(namedIds(r), [], type);
    assert.equal(r.kept.notDemo, 1, type);
  }
  assert.deepEqual(namedIds(pick({
    licenses: [license(50)],
    packages: { 50: { billingtype: NO_COST, appids: [700] } },
    apps: { 700: { type: 'game', name: 'Space Cats Demo' } }, // old apps spell the type in lower case
  })), [700]);
});

test('by name: the game must sit alone in a free package', () => {
  const r = pick({
    licenses: [license(50), license(51), license(52), license(53)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700, 800] }, // shares its package with another game
      51: { billingtype: PAID_ONCE, appids: [701] }, // bought
      52: { billingtype: FREE_ON_DEMAND, appids: [702] }, // free here...
      53: { billingtype: PAID_ONCE, appids: [702, 801] }, // ...and also part of something bought
    },
    apps: {
      700: { type: 'Game', name: 'A Demo' },
      701: { type: 'Game', name: 'B Demo' },
      702: { type: 'Game', name: 'C Demo' },
      800: { type: 'Game', name: 'A' },
      801: { type: 'Game', name: 'C' },
    },
  });
  assert.deepEqual(namedIds(r), []);
  assert.deepEqual(appIds(r), []);
  assert.equal(r.kept.notDemo, 5);
});

test('by name: an expired license keeps the game out', () => {
  const r = pick({
    licenses: [flagged(50, REGION_RESTRICTION_EXPIRED | EXPIRED), flagged(51, REGION_RESTRICTION_EXPIRED)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: FREE_ON_DEMAND, appids: [701] },
    },
    apps: { 700: { type: 'Game', name: 'Old Dogs Demo' }, 701: { type: 'Game', name: 'Space Cats Demo' } },
  });
  assert.deepEqual(namedIds(r), [701]);
  assert.equal(r.kept.notDemo, 1);
});

test('by name: sorted by app id, and listed once when two free packages grant it', () => {
  const r = pick({
    licenses: [license(52), license(51), license(50)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [900] },
      51: { billingtype: NO_COST, appids: [700] },
      52: { billingtype: FREE_ON_DEMAND, appids: [700] },
    },
    apps: { 700: { type: 'Game', name: 'A Demo' }, 900: { type: 'Game', name: 'C Demo' } },
  });
  assert.deepEqual(r.named, [
    { appid: 700, name: 'A Demo', packages: [51, 52] },
    { appid: 900, name: 'C Demo', packages: [50] },
  ]);
});

test('by name: a trial version counts, a game with Trial in its own title does not', () => {
  for (const name of ['Hacker Simulator: Free Trial', 'Monster Hunter Stories 2: Wings of Ruin Trial Version', 'PRO EVOLUTION SOCCER 2017 TRIAL EDITION', '心の闇の先に Trial VersionⅡ', 'Test Tube Titans: Taster Trial', 'Taimanin Asagi 1: Trial／対魔忍アサギ・体験版', 'のり男子っ‼【体験版】', 'The will of a single Tale【DEMOver.】']) {
    assert.deepEqual(namedIds(freeGame(name)), [700], name);
  }
  for (const name of ["Hunter's Trial", 'Trial of the Towers', 'Vampire on Trial', 'Jack Axe: The Trial', 'Toki Time Trial', 'BioGun: Clinical Trial', 'Trials Rising', 'Free Trials of Fire']) {
    const r = freeGame(name);
    assert.deepEqual(namedIds(r), [], name);
    assert.equal(r.kept.notDemo, 1, name);
  }
});

// Demos that come in a free package together with add-ons (DLC) and nothing else.
test('with add-ons: a demo whose free package also holds only add-ons is offered apart, with what goes along', () => {
  const r = pick({
    licenses: [license(50)],
    packages: { 50: { billingtype: FREE_ON_DEMAND, appids: [700, 750] } },
    apps: { 700: { type: 'Demo', name: 'Road Trip Trial' }, 750: { type: 'DLC', name: 'Road Trip Trial - Activation' } },
  });
  assert.deepEqual(appIds(r), []);
  assert.deepEqual(r.withAddons, [{ appid: 700, name: 'Road Trip Trial', packages: [50], addons: ['Road Trip Trial - Activation'] }]);
  assert.deepEqual(r.kept.bundled, []);
  assert.equal(r.kept.notDemo, 1); // the add-on itself is not a demo
});

test('with add-ons: not when the package holds a game, is paid, is expired or has an app without details', () => {
  const r = pick({
    licenses: [license(50), license(51), flagged(52, EXPIRED), license(53), license(54), license(55)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700, 750, 800] }, // a full game rides along
      51: { billingtype: PAID_ONCE, appids: [701, 751] }, // bought
      52: { billingtype: FREE_ON_DEMAND, appids: [702, 752] }, // expired
      53: { billingtype: FREE_ON_DEMAND, appids: [703, 753] }, // 753 has no details
      54: { billingtype: FREE_ON_DEMAND, appids: [704, 754] }, // fine on its own...
      55: { billingtype: PAID_ONCE, appids: [704, 801] }, // ...but the demo is also part of something bought
    },
    apps: {
      700: { type: 'Demo', name: 'A Demo' }, 750: { type: 'DLC', name: 'A add-on' }, 800: { type: 'Game', name: 'A' },
      701: { type: 'Demo', name: 'B Demo' }, 751: { type: 'DLC', name: 'B add-on' },
      702: { type: 'Demo', name: 'C Demo' }, 752: { type: 'DLC', name: 'C add-on' },
      703: { type: 'Demo', name: 'D Demo' },
      704: { type: 'Demo', name: 'E Demo' }, 754: { type: 'DLC', name: 'E add-on' }, 801: { type: 'Game', name: 'E' },
    },
  });
  assert.deepEqual(r.withAddons, []);
  assert.deepEqual(appIds(r), []);
  assert.deepEqual(r.kept.bundled.map((b) => b.appid), [700, 701, 702, 703, 704]);
});

test('with add-ons: a demo alone in a free package stays an ordinary pick', () => {
  const r = pick({
    licenses: [license(50), license(51)],
    packages: {
      50: { billingtype: FREE_ON_DEMAND, appids: [700] },
      51: { billingtype: FREE_ON_DEMAND, appids: [701, 750, 751] },
    },
    apps: {
      700: { type: 'Demo', name: 'A Demo' },
      701: { type: 'Demo', name: 'B Demo' }, 750: { type: 'DLC', name: 'B textures' }, 751: { type: 'dlc', name: 'B key' },
    },
  });
  assert.deepEqual(appIds(r), [700]);
  assert.deepEqual(r.withAddons, [{ appid: 701, name: 'B Demo', packages: [51], addons: ['B textures', 'B key'] }]);
});
