const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const SteamUser = require('steam-user');
const { encodeAppIdRequest, cancelLicenseForApp, chunk, withTimeout, signInWithQr, fetchApps, logOnAnonymous } = require('../src/steam');

const hex = (buf) => buf.toString('hex');

// Expected bytes come from the protobuf encoding rules (field 1, varint), worked by hand:
// 150 is the example in the protobuf documentation.
test('encodes the app id as protobuf field 1', () => {
  assert.equal(hex(encodeAppIdRequest(1)), '0801');
  assert.equal(hex(encodeAppIdRequest(150)), '089601');
  assert.equal(hex(encodeAppIdRequest(300)), '08ac02');
  assert.equal(hex(encodeAppIdRequest(4294967295)), '08ffffffff0f');
});

test('refuses an app id that is not a positive whole number', () => {
  for (const bad of [0, -5, 1.5, NaN, '440', 4294967296]) {
    assert.throws(() => encodeAppIdRequest(bad), /app id/);
  }
});

test('sends the cancel call and resolves with Steam\'s result code', async () => {
  const sent = [];
  const user = {
    _send(header, body, callback) {
      sent.push({ header, body: hex(body) });
      callback(Buffer.alloc(0), { proto: { eresult: 1 } });
    },
  };
  assert.equal(await cancelLicenseForApp(user, 150), 1);
  assert.deepEqual(sent, [{
    header: { msg: 151, proto: { target_job_name: 'UserAccount.CancelLicenseForApp#1' } },
    body: '089601',
  }]);
});

test('resolves with no-reply when Steam never answers', async () => {
  const user = { _send() {} };
  assert.equal(await cancelLicenseForApp(user, 150, 20), 'no-reply');
});

test('a lookup that answers in time passes its value through', async () => {
  assert.equal(await withTimeout(Promise.resolve('data'), 1000, 'too slow'), 'data');
});

test('a lookup that never answers fails with the given message', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'Steam stopped answering'), /Steam stopped answering/);
});

test('splits a list into chunks', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});

// A stand-in for steam-session's LoginSession: same events, no network.
function pretendSession(firstLink) {
  const session = new EventEmitter();
  session.startWithQR = async () => ({ qrChallengeUrl: firstLink });
  return session;
}
const nextTick = () => new Promise((resolve) => setImmediate(resolve));

test('shows the new QR link each time Steam replaces it', async () => {
  const session = pretendSession('link-1');
  const shown = [];
  const signIn = signInWithQr({ session, onQr: (link) => shown.push(link) });
  await nextTick();
  session.emit('debug', 'poll response', {}); // most answers carry no new link
  session.emit('debug', 'poll response', { newChallengeUrl: 'link-2' });
  session.emit('debug', 'poll response', { newChallengeUrl: 'link-2' }); // the same one again
  session.emit('debug', 'start qr session response', { newChallengeUrl: 'link-9' }); // not a poll answer
  session.emit('debug', 'poll response', { newChallengeUrl: 'link-3' });
  session.refreshToken = 'token';
  session.emit('authenticated');
  assert.equal(await signIn, 'token');
  assert.deepEqual(shown, ['link-1', 'link-2', 'link-3']);
});

test('stops replacing the QR link once the phone has scanned it', async () => {
  const session = pretendSession('link-1');
  const shown = [];
  let scans = 0;
  const signIn = signInWithQr({ session, onQr: (link) => shown.push(link), onScanned: () => { scans++; } });
  await nextTick();
  session.emit('remoteInteraction');
  session.emit('debug', 'poll response', { newChallengeUrl: 'link-2' });
  session.refreshToken = 'token';
  session.emit('authenticated');
  await signIn;
  assert.equal(scans, 1);
  assert.deepEqual(shown, ['link-1']);
});

test('a sign-in nobody approves fails with a plain message', async () => {
  const session = pretendSession('link-1');
  const signIn = signInWithQr({ session, onQr: () => {}, timeoutMs: 1234 });
  await nextTick();
  session.emit('timeout');
  await assert.rejects(signIn, /Nobody approved the sign-in in time/);
  assert.equal(session.loginTimeout, 1234);
});

// A real steam-user object that is never connected: its answers come from the test.
// `makeAnswer` builds a fresh answer for every lookup, as Steam would send one.
function userAnswering(makeAnswer) {
  const user = new SteamUser({ enablePicsCache: false });
  let fail;
  const died = new Promise((_, reject) => { fail = reject; });
  user._send = (header, body, callback) => {
    setImmediate(() => Promise.resolve().then(() => callback(makeAnswer())).catch(fail));
  };
  return { user, died };
}
const appData = (type, name) => Buffer.from(`"appinfo"\n{\n\t"common"\n\t{\n\t\t"type"\t\t"${type}"\n\t\t"name"\t\t"${name}"\n\t}\n}\n\0`);

test('an app Steam answers for without data does not stop the read: it is left out and reported', async () => {
  const { user, died } = userAnswering(() => ({
    apps: [
      { appid: 5, change_number: 1, missing_token: false, buffer: null },
      { appid: 6, change_number: 1, missing_token: false, buffer: appData('Game', 'Six') },
      { appid: 7, change_number: 1, missing_token: false, buffer: Buffer.alloc(0) },
    ],
  }));
  const withoutData = [];
  const apps = await Promise.race([fetchApps(user, [5, 6, 7], () => {}, (appid) => withoutData.push(appid)), died]);
  assert.deepEqual(apps, { 6: { type: 'Game', name: 'Six' } });
  assert.deepEqual(withoutData, [5, 7]);
});

test('reading apps twice on one connection keeps a single guard in place', async () => {
  const { user, died } = userAnswering(() => ({ apps: [{ appid: 5, change_number: 1, buffer: null }, { appid: 6, change_number: 1, buffer: appData('Demo', 'Six Demo') }] }));
  const withoutData = [];
  await Promise.race([fetchApps(user, [5, 6], () => {}, (appid) => withoutData.push(appid)), died]);
  const sendAfterFirstRead = user._send;
  const apps = await Promise.race([fetchApps(user, [5, 6], () => {}, (appid) => withoutData.push(appid)), died]);
  assert.deepEqual(apps, { 6: { type: 'Demo', name: 'Six Demo' } });
  assert.deepEqual(withoutData, [5, 5]);
  assert.equal(user._send, sendAfterFirstRead);
});

// A pretend steam-user object, for the sign-in without an account.
function pretendUser() {
  const user = new EventEmitter();
  user.logOnCalls = [];
  user.logOn = (details) => { user.logOnCalls.push(details); };
  user.logOff = () => { user.loggedOff = true; };
  return user;
}

test('opens a session without an account and resolves once Steam accepts it', async () => {
  const user = pretendUser();
  const opening = logOnAnonymous({ user });
  user.emit('loggedOn', {});
  assert.equal(await opening, user);
  assert.deepEqual(user.logOnCalls, [{ anonymous: true }]);
});

test('a session without an account that Steam refuses fails with a plain message', async () => {
  const user = pretendUser();
  const opening = logOnAnonymous({ user });
  user.emit('error', new Error('ServiceUnavailable'));
  await assert.rejects(opening, /Could not open a session without an account: ServiceUnavailable/);
});

test('a session without an account that never opens gives up and closes', async () => {
  const user = pretendUser();
  await assert.rejects(logOnAnonymous({ user, timeoutMs: 5 }), /Steam did not open a session without an account in time/);
  assert.equal(user.loggedOff, true);
  assert.doesNotThrow(() => user.emit('error', new Error('a late failure nobody waits for')));
});
