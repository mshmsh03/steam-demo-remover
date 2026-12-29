'use strict';

// Everything that talks to Steam lives here. The rules for what gets removed are in
// pick-demos.js and the pacing is in run-queue.js; neither touches the network.

const SteamUser = require('steam-user');
const { LoginSession, EAuthTokenPlatformType } = require('steam-session');
const { RESULT } = require('./run-queue');

// The Steam desktop app's own "Remove from account" call. It exists only on the client
// connection, not on the public web API, which is why this tool signs in like the app.
const CANCEL_METHOD = 'UserAccount.CancelLicenseForApp#1';
const SERVICE_CALL = 151; // EMsg.ServiceMethodCallFromClient

const PACKAGES_PER_REQUEST = 1000;
const APPS_PER_REQUEST = 500;

const LOOKUP_TIMEOUT_MS = 3 * 60 * 1000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The request body: one protobuf field, `uint32 appid = 1`. */
function encodeAppIdRequest(appid) {
  if (!Number.isInteger(appid) || appid < 1 || appid > 0xffffffff) {
    throw new Error(`Not a valid app id: ${appid}`);
  }
  const bytes = [0x08];
  let rest = appid;
  while (rest > 0x7f) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

/**
 * Ask Steam to remove the license that grants one app. Resolves with Steam's result
 * code (1 means removed), or 'no-reply' when no answer comes back in time.
 *
 * steam-user has no public method for this call, so it goes through the library's
 * internal `_send`. package.json pins the exact steam-user version for that reason.
 */
function cancelLicenseForApp(user, appid, timeoutMs = 15000) {
  const body = encodeAppIdRequest(appid);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(RESULT.NO_REPLY), timeoutMs);
    user._send({ msg: SERVICE_CALL, proto: { target_job_name: CANCEL_METHOD } }, body, (_body, header) => {
      clearTimeout(timer);
      resolve(header?.proto?.eresult ?? RESULT.NO_REPLY);
    });
  });
}

/**
 * Sign in by QR code. Nothing is typed: the person approves in the Steam phone app.
 * Resolves with a refresh token that is kept in memory only.
 */
async function signInWithQr({ onQr, onScanned = () => {}, timeoutMs = 3 * 60 * 1000, session = new LoginSession(EAuthTokenPlatformType.SteamClient) }) {
  session.loginTimeout = timeoutMs;
  let shown = null;
  let scanned = false;
  const show = (link) => {
    if (!link || link === shown || scanned) return;
    shown = link;
    onQr(link);
  };

  const approved = new Promise((resolve, reject) => {
    // Steam replaces the code about every 20 seconds; only the newest is sure to work.
    // steam-session 1.9.4 reports the new link only in this event.
    session.on('debug', (label, answer) => {
      if (label === 'poll response') show(answer?.newChallengeUrl);
    });
    session.on('remoteInteraction', () => {
      scanned = true;
      onScanned();
    });
    session.on('authenticated', () => resolve(session.refreshToken));
    session.on('timeout', () => reject(new Error('Nobody approved the sign-in in time. Run the command again for a new QR code.')));
    session.on('error', (err) => reject(new Error(`Steam sign-in failed: ${err.message}`)));
  });
  approved.catch(() => {}); // the caller gets it below; this only covers a failure to start

  const { qrChallengeUrl } = await session.startWithQR();
  show(qrChallengeUrl);
  return approved;
}

/** Connect as the signed-in account and wait for its license list. */
function logOn(refreshToken, { timeoutMs = 60 * 1000 } = {}) {
  const user = new SteamUser({ enablePicsCache: false, autoRelogin: true, renewRefreshTokens: false });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Steam did not send the license list in time. Try again.')), timeoutMs);
    const fail = (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not connect to Steam: ${err.message}`));
    };
    user.once('error', fail);
    user.once('licenses', (licenses) => {
      clearTimeout(timer);
      user.removeListener('error', fail);
      resolve({ user, licenses });
    });
    user.logOn({ refreshToken });
  });
}

/**
 * Open a second session that has no account. App names and types are public, and Steam held
 * them back from a signed-in session that had read a lot, so the big read goes through here.
 */
function logOnAnonymous({ timeoutMs = 30 * 1000, user = new SteamUser({ enablePicsCache: false, autoRelogin: true }) } = {}) {
  return new Promise((resolve, reject) => {
    const fail = (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not open a session without an account: ${err.message}`));
    };
    const timer = setTimeout(() => {
      user.removeListener('error', fail);
      user.on('error', () => {}); // nobody waits for this session any more
      user.logOff();
      reject(new Error('Steam did not open a session without an account in time'));
    }, timeoutMs);
    user.once('error', fail);
    user.once('loggedOn', () => {
      clearTimeout(timer);
      user.removeListener('error', fail);
      resolve(user);
    });
    user.logOn({ anonymous: true });
  });
}

/** Package id -> { billingtype, appids }, or null when Steam gave no details. */
async function fetchPackages(user, packageIds, onProgress = () => {}) {
  const out = {};
  let done = 0;
  for (const ids of chunk(packageIds, PACKAGES_PER_REQUEST)) {
    const { packages } = await withTimeout(user.getProductInfo([], ids, true), LOOKUP_TIMEOUT_MS, 'Steam stopped answering while reading packages. Run the command again.');
    for (const id of ids) {
      const info = packages[id]?.packageinfo;
      out[id] = info ? { billingtype: Number(info.billingtype), appids: (info.appids || []).map(Number) } : null;
    }
    done += ids.length;
    onProgress(done, packageIds.length);
  }
  return out;
}

// Steam now and then answers a lookup with an app that carries no data. steam-user (pinned)
// reads that data without checking, throws inside its own message handler, and the process
// ends: seen on a real run on 2026-12-29, about 14,500 apps into a read. So before the library
// sees an answer, an app without data gets an empty document. It then comes out with no
// details, and an app with no details is left alone.
const NO_DETAILS = Buffer.from('"appinfo"\n{\n}\n');
const guards = new WeakMap();

function tolerateAppsWithoutData(user) {
  if (guards.has(user)) return guards.get(user);
  const guard = { report: () => {} };
  const send = user._send;
  user._send = function guardedSend(header, body, callback) {
    if (header !== SteamUser.EMsg.ClientPICSProductInfoRequest || typeof callback !== 'function') {
      return send.call(this, header, body, callback);
    }
    return send.call(this, header, body, (answer, ...rest) => {
      for (const app of answer?.apps ?? []) {
        if (!app.buffer || app.buffer.length === 0) {
          app.buffer = NO_DETAILS;
          guard.report(Number(app.appid));
        }
      }
      return callback(answer, ...rest);
    });
  };
  guards.set(user, guard);
  return guard;
}

/**
 * App id -> { type, name }. Apps Steam gave no details for are left out.
 * `onNoData(appid)` is called for each app Steam answered for without any data.
 */
async function fetchApps(user, appIds, onProgress = () => {}, onNoData = () => {}) {
  tolerateAppsWithoutData(user).report = onNoData;
  const out = {};
  let done = 0;
  for (const ids of chunk(appIds, APPS_PER_REQUEST)) {
    const { apps } = await withTimeout(user.getProductInfo(ids, [], true), LOOKUP_TIMEOUT_MS, 'Steam stopped answering while reading apps. Run the command again.');
    for (const id of ids) {
      const common = apps[id]?.appinfo?.common;
      if (common) out[id] = { type: common.type, name: common.name };
    }
    done += ids.length;
    onProgress(done, appIds.length);
  }
  return out;
}

const resultName = (code) => SteamUser.EResult[code] || String(code);

module.exports = { signInWithQr, logOn, logOnAnonymous, fetchPackages, fetchApps, cancelLicenseForApp, encodeAppIdRequest, chunk, withTimeout, resultName };
