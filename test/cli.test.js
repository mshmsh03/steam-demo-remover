const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const { main } = require('../src/cli');
const { version } = require('../package.json');

const ME = 1001;
const BIN = path.join(__dirname, '..', 'bin', 'steam-demo-remover.js');

// A pretend Steam account: three demos, one free game, one paid game.
function fakeWorld({ cancelCode = 1 } = {}) {
  const world = {
    licenses: [50, 51, 52, 53, 60].map((package_id) => ({ package_id, owner_id: ME })),
    packages: {
      50: { billingtype: 12, appids: [700] },
      51: { billingtype: 12, appids: [701] },
      52: { billingtype: 12, appids: [702] },
      53: { billingtype: 12, appids: [800] },
      60: { billingtype: 1, appids: [900] },
    },
    apps: {
      700: { type: 'Demo', name: 'Alpha Demo' },
      701: { type: 'Demo', name: 'Beta Demo' },
      702: { type: 'Demo', name: 'Gamma Demo' },
      800: { type: 'Game', name: 'Free Game' },
      900: { type: 'Game', name: 'Paid Game' },
    },
    signIns: 0,
    qrOptions: null,
    qrEvents: [],
    cancelled: [],
    loggedOff: false,
    readersOpened: 0,
    readerLoggedOff: false,
    packageReadsBy: [],
    appReads: [],
    hiddenFromReader: new Set(), // apps only the signed-in session gets details for
  };
  const user = new EventEmitter();
  user.steamID = { accountid: ME };
  user.logOff = () => { world.loggedOff = true; };
  const reader = new EventEmitter(); // the session without an account
  reader.logOff = () => { world.readerLoggedOff = true; };
  world.user = user;
  world.reader = reader;
  world.steam = {
    signInWithQr: async ({ onQr, onScanned }) => {
      world.signIns++;
      onQr('https://s.team/q/1/123');
      onQr('https://s.team/q/1/456'); // Steam replaces the code while it waits
      onScanned();
      return 'token';
    },
    logOn: async () => ({ user, licenses: world.licenses }),
    logOnAnonymous: async () => { world.readersOpened++; return reader; },
    fetchPackages: async (by, ids) => {
      world.packageReadsBy.push(by);
      return Object.fromEntries(ids.map((id) => [id, world.packages[id] ?? null]));
    },
    fetchApps: async (by, ids) => {
      world.appReads.push({ by, ids });
      const seen = ids.filter((id) => world.apps[id] && !(by === reader && world.hiddenFromReader.has(id)));
      return Object.fromEntries(seen.map((id) => [id, world.apps[id]]));
    },
    cancelLicenseForApp: async (_u, appid) => {
      world.cancelled.push(appid);
      if (cancelCode === 1) {
        const gone = Object.keys(world.packages).find((p) => world.packages[p].appids.includes(appid));
        world.licenses = world.licenses.filter((l) => l.package_id !== Number(gone));
        user.emit('licenses', world.licenses);
      }
      return cancelCode;
    },
    resultName: (code) => ({ 1: 'OK', 15: 'AccessDenied' }[code] || String(code)),
  };
  return world;
}

async function run(argv, world = fakeWorld(), { answer = 'yes', isTTY = true } = {}) {
  const stdout = [];
  const stderr = [];
  const code = await main(argv, {
    steam: world.steam,
    out: (s) => stdout.push(s),
    err: (s) => stderr.push(s),
    qrDisplay: async (options) => {
      world.qrOptions = options;
      return {
        show: (url) => world.qrEvents.push(`show ${url}`),
        scanned: () => world.qrEvents.push('scanned'),
        done: (signedIn) => world.qrEvents.push(signedIn ? 'signed in' : 'not signed in'),
      };
    },
    confirm: async () => answer,
    isTTY,
    sleep: async () => {},
    onInterrupt: () => {},
  });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n'), world };
}

test('scan lists the demos and removes nothing', async () => {
  const r = await run(['scan']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stdout, /Alpha Demo/);
  assert.match(r.stdout, /Nothing was removed/);
  assert.doesNotMatch(r.stdout, /Free Game|Paid Game/);
  assert.deepEqual(r.world.cancelled, []);
  assert.equal(r.world.loggedOff, true);
});

test('scan --json prints only JSON on stdout', async () => {
  const r = await run(['scan', '--json']);
  const data = JSON.parse(r.stdout);
  assert.deepEqual(data.demos.map((d) => d.appid), [700, 701, 702]);
  assert.equal(data.kept.notDemo, 2);
});

test('remove --limit 2 removes two and checks them against the live license list', async () => {
  const r = await run(['remove', '--limit', '2', '--yes']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.world.cancelled, [700, 701]);
  assert.match(r.stderr, /at most 3 per second/); // a ceiling: the real pace depends on how fast Steam answers
  assert.match(r.stderr, /2 removed/);
  assert.match(r.stderr, /2 of the 2 tried are gone from your license list/);
  assert.deepEqual(r.world.licenses.map((l) => l.package_id), [52, 53, 60]);
});

test('remove asks first and does nothing unless the answer is yes', async () => {
  const r = await run(['remove'], fakeWorld(), { answer: 'y' });
  assert.equal(r.code, 0);
  assert.deepEqual(r.world.cancelled, []);
  assert.match(r.stderr, /Nothing was removed/);
});

test('remove goes ahead when the answer is yes', async () => {
  const r = await run(['remove'], fakeWorld(), { answer: ' YES ' });
  assert.deepEqual(r.world.cancelled, [700, 701, 702]);
  assert.match(r.stderr, /3 removed/);
});

test('remove refuses to run unattended without --yes, before signing in', async () => {
  const r = await run(['remove'], fakeWorld(), { isTTY: false });
  assert.equal(r.code, 2);
  assert.equal(r.world.signIns, 0);
  assert.match(r.stderr, /--yes/);
});

test('remove reports refusals by code and exits 3 when nothing works', async () => {
  const r = await run(['remove', '--yes'], fakeWorld({ cancelCode: 15 }));
  assert.equal(r.code, 3);
  assert.match(r.stderr, /0 removed/);
  assert.match(r.stderr, /3 refused by Steam.*15.*AccessDenied/s);
  assert.equal(r.world.licenses.length, 5);
});

test('says so when there are no demos', async () => {
  const world = fakeWorld();
  world.licenses = world.licenses.filter((l) => l.package_id >= 53);
  const r = await run(['remove', '--yes'], world);
  assert.equal(r.code, 0);
  assert.match(r.stderr, /No demos/);
  assert.deepEqual(world.cancelled, []);
});

test('a failed sign-in is one clear line and exit code 1', async () => {
  const world = fakeWorld();
  world.steam.signInWithQr = async () => { throw new Error('Nobody approved the sign-in in time.'); };
  const r = await run(['scan'], world);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nobody approved the sign-in in time/);
  assert.doesNotMatch(r.stderr, /at .*\.js:\d+/); // no stack trace without --verbose
  assert.deepEqual(world.qrEvents, ['not signed in']);
});

test('shows every code Steam sends, then closes the code once signed in', async () => {
  const r = await run(['scan']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.world.qrEvents, ['show https://s.team/q/1/123', 'show https://s.team/q/1/456', 'scanned', 'signed in']);
  assert.deepEqual(r.world.qrOptions, { browser: true });
});

test('--no-browser keeps the code in the terminal only', async () => {
  const r = await run(['scan', '--no-browser']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.world.qrOptions, { browser: false });
});

test('a connection lost during the scan is one clear line, not a crash', async () => {
  const world = fakeWorld();
  let user;
  const realLogOn = world.steam.logOn;
  world.steam.logOn = async () => { const s = await realLogOn(); user = s.user; return s; };
  world.steam.fetchApps = () => new Promise(() => { setImmediate(() => user.emit('error', new Error('LoggedInElsewhere'))); });
  const r = await run(['scan'], world);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Lost the connection to Steam \(LoggedInElsewhere\)/);
  assert.equal(r.stdout, '');
});

test('usage mistakes exit 2 with a pointer to --help', async () => {
  for (const argv of [[], ['delete'], ['remove', '--limit', '0'], ['remove', '--limit', 'ten'], ['remove', '--rate', '50'], ['scan', '--nope']]) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.match(r.stderr, /--help/, argv.join(' '));
    assert.equal(r.world.signIns, 0);
  }
});

test('--help explains both commands', async () => {
  const r = await run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /scan/);
  assert.match(r.stdout, /remove/);
  assert.match(r.stdout, /--limit/);
  assert.match(r.stdout, /--no-browser/);
});

test('the real program starts: --version prints the package version', () => {
  assert.equal(execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' }).trim(), version);
});

test('the real program exits 2 on an unknown command', () => {
  const r = spawnSync(process.execPath, [BIN, 'delete'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--help/);
  assert.equal(r.stdout, '');
});

test('demos with an expired license are counted, explained and never sent to Steam', async () => {
  const world = fakeWorld();
  world.licenses.find((l) => l.package_id === world.licenses[0].package_id).flags = 8; // Steam's "expired" mark
  const expiredApp = world.packages[world.licenses[0].package_id].appids[0];

  const scan = await run(['scan'], world);
  assert.match(scan.stdout, /1 demo Steam has marked expired/);
  assert.match(scan.stdout, /refuses to remove/);

  const removal = await run(['remove', '--yes'], world);
  assert.equal(removal.code, 0);
  assert.ok(world.cancelled.length > 0);
  assert.ok(!world.cancelled.includes(expiredApp), 'the expired demo was not sent to Steam');
});

// A free game that Steam does not call a demo, but whose name says "Demo".
function worldWithNamedDemo(options) {
  const world = fakeWorld(options);
  world.licenses.push({ package_id: 54, owner_id: ME });
  world.packages[54] = { billingtype: 12, appids: [801] };
  world.apps[801] = { type: 'Game', name: 'Space Cats Demo' };
  return world;
}

test('scan says a game named Demo is left alone, and how to pick it', async () => {
  const r = await run(['scan'], worldWithNamedDemo());
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stdout, /Left alone:[\s\S]*1 free game named as a demo or trial[\s\S]*--named/);
  assert.doesNotMatch(r.stdout, /Space Cats Demo/);
});

test('scan --named lists every game picked by name', async () => {
  const r = await run(['scan', '--named'], worldWithNamedDemo());
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stdout, /1 free game named as a demo or trial can be removed too[\s\S]*Space Cats Demo/);
  assert.match(r.stdout, /Nothing was removed/);
  assert.deepEqual(r.world.cancelled, []);
});

test('scan --json carries the games named Demo apart from the demos', async () => {
  const r = await run(['scan', '--json'], worldWithNamedDemo());
  const data = JSON.parse(r.stdout);
  assert.deepEqual(data.demos.map((d) => d.appid), [700, 701, 702]);
  assert.deepEqual(data.named, [{ appid: 801, name: 'Space Cats Demo', packages: [54] }]);
});

test('remove without --named never sends a game named Demo to Steam', async () => {
  const r = await run(['remove', '--yes'], worldWithNamedDemo());
  assert.equal(r.code, 0);
  assert.deepEqual(r.world.cancelled, [700, 701, 702]);
  assert.ok(r.world.licenses.some((l) => l.package_id === 54));
});

test('remove --named removes the demos, then the games named Demo, after showing them', async () => {
  let asked = '';
  const world = worldWithNamedDemo();
  const stderr = [];
  const code = await main(['remove', '--named'], {
    steam: world.steam,
    out: () => {},
    err: (s) => stderr.push(s),
    qrDisplay: async () => ({ show() {}, scanned() {}, done() {} }),
    confirm: async (question) => { asked = `${stderr.join('\n')}\n${question}`; return 'yes'; },
    isTTY: true,
    sleep: async () => {},
    onInterrupt: () => {},
  });
  assert.equal(code, 0);
  assert.match(asked, /Space Cats Demo/); // the name is on screen before the question
  assert.match(asked, /Remove 4 demos/);
  assert.match(asked, /1 of them is a game Steam does not call a demo/);
  assert.deepEqual(world.cancelled, [700, 701, 702, 801]);
  assert.deepEqual(world.licenses.map((l) => l.package_id), [53, 60]);
});

test('remove --named works when the account has only games named Demo left', async () => {
  const world = worldWithNamedDemo();
  world.licenses = world.licenses.filter((l) => l.package_id >= 53);
  const r = await run(['remove', '--named', '--yes'], world);
  assert.equal(r.code, 0);
  assert.deepEqual(world.cancelled, [801]);
  assert.match(r.stderr, /1 removed/);
});

test('--help explains --named', async () => {
  const r = await run(['--help']);
  assert.match(r.stdout, /--named/);
});

// A demo that Steam calls a demo, in a free package together with its own add-on.
function worldWithAddonDemo(options) {
  const world = fakeWorld(options);
  world.licenses.push({ package_id: 55, owner_id: ME });
  world.packages[55] = { billingtype: 12, appids: [710, 760] };
  world.apps[710] = { type: 'Demo', name: 'Road Trip Trial' };
  world.apps[760] = { type: 'DLC', name: 'Road Trip Trial - Activation' };
  return world;
}

test('scan says a demo with add-ons is left alone, and how to pick it', async () => {
  const r = await run(['scan'], worldWithAddonDemo());
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stdout, /Left alone:[\s\S]*1 demo that shares a free package with add-ons only[\s\S]*--with-addons/);
  assert.doesNotMatch(r.stdout, /Road Trip Trial/);
});

test('scan --with-addons lists each demo with the add-ons that would go too', async () => {
  const r = await run(['scan', '--with-addons'], worldWithAddonDemo());
  assert.match(r.stdout, /1 demo that shares a free package with add-ons only can be removed too[\s\S]*Road Trip Trial \(with: Road Trip Trial - Activation\)/);
  assert.deepEqual(r.world.cancelled, []);
  const json = JSON.parse((await run(['scan', '--json'], worldWithAddonDemo())).stdout);
  assert.deepEqual(json.withAddons, [{ appid: 710, name: 'Road Trip Trial', packages: [55], addons: ['Road Trip Trial - Activation'] }]);
});

test('remove without --with-addons never sends a demo that has add-ons', async () => {
  const r = await run(['remove', '--yes'], worldWithAddonDemo());
  assert.deepEqual(r.world.cancelled, [700, 701, 702]);
  assert.ok(r.world.licenses.some((l) => l.package_id === 55));
});

test('remove --with-addons --named says what each kind is before asking, then removes all of them', async () => {
  const world = worldWithAddonDemo();
  world.licenses.push({ package_id: 54, owner_id: ME });
  world.packages[54] = { billingtype: 12, appids: [801] };
  world.apps[801] = { type: 'Game', name: 'Space Cats: Free Trial' };
  let asked = '';
  const stderr = [];
  const code = await main(['remove', '--with-addons', '--named'], {
    steam: world.steam,
    out: () => {},
    err: (s) => stderr.push(s),
    qrDisplay: async () => ({ show() {}, scanned() {}, done() {} }),
    confirm: async (question) => { asked = `${stderr.join('\n')}\n${question}`; return 'yes'; },
    isTTY: true,
    sleep: async () => {},
    onInterrupt: () => {},
  });
  assert.equal(code, 0);
  assert.match(asked, /Road Trip Trial \(with: Road Trip Trial - Activation\)/);
  assert.match(asked, /Space Cats: Free Trial/);
  assert.match(asked, /Remove 5 demos/);
  assert.match(asked, /1 of them comes with add-ons that go too/);
  assert.match(asked, /1 of them is a game Steam does not call a demo/);
  assert.deepEqual(world.cancelled, [700, 701, 702, 710, 801]);
  assert.deepEqual(world.licenses.map((l) => l.package_id), [53, 60]);
});

test('--help explains --with-addons', async () => {
  const r = await run(['--help']);
  assert.match(r.stdout, /--with-addons/);
});

test('says which apps Steam sent no data for, and leaves them alone', async () => {
  const world = fakeWorld();
  const realFetch = world.steam.fetchApps;
  world.steam.fetchApps = async (user, ids, onProgress, onNoData) => {
    onNoData(700);
    onNoData(700); // Steam can answer for the same app twice
    const apps = await realFetch(user, ids, onProgress);
    delete apps[700];
    return apps;
  };
  const r = await run(['remove', '--yes'], world);
  assert.match(r.stderr, /Steam sent no data for 1 app \(700\)\. Left alone\./);
  assert.deepEqual(r.world.cancelled, [701, 702]);
});

// App names and types are public. Steam held them back from a signed-in session that had read
// a lot, so they are read through a second session that has no account.
test('app details are read through a session without an account, which is closed afterwards', async () => {
  const r = await run(['scan']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.equal(r.world.readersOpened, 1);
  assert.equal(r.world.appReads.length, 1);
  assert.equal(r.world.appReads[0].by, r.world.reader);
  assert.equal(r.world.packageReadsBy[0], r.world.user); // what a package holds still needs the sign-in
  assert.equal(r.world.readerLoggedOff, true);
});

test('an app the session without an account cannot see is asked for through the sign-in', async () => {
  const world = fakeWorld();
  world.hiddenFromReader.add(702);
  const realFetchApps = world.steam.fetchApps;
  world.steam.fetchApps = async (by, ids, onProgress) => {
    const apps = await realFetchApps(by, ids);
    onProgress(ids.length, ids.length);
    return apps;
  };
  const r = await run(['scan'], world);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stderr, /Apps: 5 of 5/);
  assert.equal(world.appReads.length, 2);
  assert.equal(world.appReads[1].by, world.user);
  assert.deepEqual(world.appReads[1].ids, [702]);
  assert.match(r.stderr, /Apps left for your sign-in: 1 of 1/);
});

test('an app one session got no data for and the other did see is not reported as left alone', async () => {
  const world = fakeWorld();
  world.hiddenFromReader.add(702);
  const realFetchApps = world.steam.fetchApps;
  world.steam.fetchApps = async (by, ids, onProgress, onNoData) => {
    if (by === world.reader) onNoData(702);
    const apps = await realFetchApps(by, ids);
    onProgress(ids.length, ids.length);
    return apps;
  };
  const r = await run(['remove', '--yes'], world);
  assert.doesNotMatch(r.stderr, /Steam sent no data/);
  assert.deepEqual(world.cancelled, [700, 701, 702]);
});

test('when no session without an account opens, app details come through the sign-in, and it says so', async () => {
  const world = fakeWorld();
  world.steam.logOnAnonymous = async () => { throw new Error('Could not open a session without an account: ServiceUnavailable'); };
  const r = await run(['scan'], world);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.equal(world.appReads.length, 1);
  assert.equal(world.appReads[0].by, world.user);
  assert.match(r.stderr, /Could not open a session without an account: ServiceUnavailable\. Reading app details through your sign-in instead\./);
});

test('when the read without an account stops part way, app details come through the sign-in', async () => {
  const world = fakeWorld();
  const realFetchApps = world.steam.fetchApps;
  world.steam.fetchApps = async (by, ids) => {
    if (by === world.reader) throw new Error('Steam stopped answering while reading apps. Run the command again.');
    return realFetchApps(by, ids);
  };
  const r = await run(['scan'], world);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stderr, /Steam stopped answering while reading apps\. Reading app details through your sign-in instead\./);
  assert.doesNotMatch(r.stderr, /Run the command again/);
  assert.equal(world.readerLoggedOff, true);
});

test('losing the session without an account during the read is not a crash: the sign-in reads instead', async () => {
  const world = fakeWorld();
  const realFetchApps = world.steam.fetchApps;
  world.steam.fetchApps = (by, ids) => {
    if (by !== world.reader) return realFetchApps(by, ids);
    return new Promise(() => {
      setImmediate(() => {
        world.reader.emit('error', new Error('NoConnection'));
        world.reader.emit('error', new Error('NoConnection')); // a second failure must not crash either
      });
    });
  };
  const r = await run(['scan'], world);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /3 demos can be removed/);
  assert.match(r.stderr, /Lost the session without an account \(NoConnection\)\. Reading app details through your sign-in instead\./);
  assert.equal(world.readerLoggedOff, true);
});

test('a read that fails through the sign-in too ends with one clear line, and the extra session is closed', async () => {
  const world = fakeWorld();
  world.steam.fetchApps = async () => { throw new Error('Steam stopped answering while reading apps. Run the command again.'); };
  const r = await run(['scan'], world);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Steam stopped answering while reading apps\. Run the command again\./);
  assert.equal(r.stdout, '');
  assert.equal(world.readerLoggedOff, true);
});
