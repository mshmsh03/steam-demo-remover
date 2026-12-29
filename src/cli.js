'use strict';

const { parseArgs } = require('node:util');
const { pickDemos } = require('./pick-demos');
const { runQueue } = require('./run-queue');
const { version } = require('../package.json');

const HELP = `steam-demo-remover ${version}
Remove every demo license from your Steam account.

Usage:
  steam-demo-remover scan [--named] [--with-addons] [--json]
  steam-demo-remover remove [--named] [--with-addons] [--limit <n>] [--rate <n>] [--yes]

Commands:
  scan      List the demos on your account. Removes nothing.
  remove    Remove the demos, after showing the count and asking you to type "yes".

Options:
  --named       Also pick free games whose name says demo or trial version ("Demo",
                "Free Trial", "Trial Version"). Steam does not call those demos,
                so read the list scan --named prints first.
  --with-addons Also pick demos that come in a free package together with add-ons
                (DLC) and nothing else. The add-ons are removed with the demo.
  --limit <n>   remove: stop after n demos. Try 3 first.
  --rate <n>    remove: the most calls to Steam per second, 1 to 10 (default 3).
  --yes         remove: do not ask before removing.
  --json        scan: print the whole list as JSON.
  --verbose     One line per demo, and technical detail on errors.
  --no-browser  Show the sign-in code in the terminal only.
  -h, --help    Show this help.
  -v, --version Show the version.

You sign in by scanning a QR code with the Steam app on your phone. The code is drawn
in the terminal and, bigger, on a page in your browser. No password is typed and
nothing is saved on this computer, so each run asks for a new scan.

Examples:
  steam-demo-remover scan
  steam-demo-remover remove --limit 3
  steam-demo-remover remove`;

const EXIT = { OK: 0, FAILED: 1, USAGE: 2, STOPPED_BY_STEAM: 3 };
const SAMPLE_SIZE = 10;
const SETTLE_MS = 3000;
const PROGRESS_EVERY_MS = 2000;

class UsageError extends Error {}

const count = (n) => n.toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

function duration(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function wholeNumber(text, name, min, max) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new UsageError(`--${name} must be a whole number from ${min} to ${max}, not "${text}".`);
  }
  return n;
}

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        named: { type: 'boolean', default: false },
        'with-addons': { type: 'boolean', default: false },
        limit: { type: 'string' },
        rate: { type: 'string' },
        yes: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false },
        'no-browser': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (err) {
    // Node appends advice about positional arguments that does not apply here.
    throw new UsageError(err.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? `${err.message.split('. ')[0]}.` : err.message);
  }
  const { values, positionals } = parsed;
  if (values.help || values.version) return values;
  if (positionals.length !== 1 || !['scan', 'remove'].includes(positionals[0])) {
    throw new UsageError(positionals.length ? `Unknown command "${positionals.join(' ')}".` : 'Say what to do: scan or remove.');
  }
  return {
    ...values,
    command: positionals[0],
    browser: !values['no-browser'],
    withAddons: values['with-addons'],
    limit: values.limit === undefined ? Infinity : wholeNumber(values.limit, 'limit', 1, 10_000_000),
    rate: values.rate === undefined ? 3 : wholeNumber(values.rate, 'rate', 1, 10),
  };
}

// App names and types are public, so the big read goes through a second session that has no
// account: Steam held them back from a signed-in session that had read a lot (docs/decisions.md).
// The sign-in then reads only the few apps that session could not see. If the session without
// an account fails, every app is read through the sign-in, as before.
async function readApps({ steam, user, appIds, progress, onNoData, err }) {
  let reader;
  let apps;
  try {
    reader = await steam.logOnAnonymous();
    const lost = new Promise((_, reject) => {
      reader.on('error', (e) => reject(new Error(`Lost the session without an account (${e.message})`)));
    });
    lost.catch(() => {}); // only matters while this read is running
    apps = await Promise.race([steam.fetchApps(reader, appIds, progress('Apps'), onNoData), lost]);
  } catch (e) {
    const why = e.message.replace(/\.( Run the command again\.)?$/, '');
    err(`  ${why}. Reading app details through your sign-in instead.`);
    return steam.fetchApps(user, appIds, progress('Apps'), onNoData);
  } finally {
    if (reader) reader.logOff();
  }
  const unseen = appIds.filter((id) => !apps[id]);
  if (unseen.length) {
    Object.assign(apps, await steam.fetchApps(user, unseen, progress('Apps left for your sign-in'), onNoData));
  }
  return apps;
}

async function readAccount(steam, user, licenses, err) {
  const ownId = user.steamID.accountid;
  const packageIds = [...new Set(licenses.filter((l) => Number(l.owner_id) === Number(ownId)).map((l) => Number(l.package_id)))];

  const progress = (label) => {
    let last = 0;
    return (done, total) => {
      if (done === total || Date.now() - last > PROGRESS_EVERY_MS) {
        last = Date.now();
        err(`  ${label}: ${count(done)} of ${count(total)}`);
      }
    };
  };
  const packages = await steam.fetchPackages(user, packageIds, progress('Packages'));
  const appIds = [...new Set(Object.values(packages).flatMap((p) => p?.appids ?? []))];
  const noData = new Set();
  const apps = await readApps({ steam, user, appIds, progress, onNoData: (appid) => noData.add(appid), err });
  const ids = [...noData].filter((id) => !apps[id]); // one session may see what the other could not
  if (ids.length) {
    const more = ids.length > SAMPLE_SIZE ? ` and ${count(ids.length - SAMPLE_SIZE)} more` : '';
    err(`  Steam sent no data for ${plural(ids.length, 'app')} (${ids.slice(0, SAMPLE_SIZE).join(', ')}${more}). Left alone.`);
  }
  return pickDemos({ ownAccountId: ownId, licenses, packages, apps });
}

function describe(found, pick) {
  const { targets, named, withAddons, kept } = found;
  const lines = [`${plural(targets.length, 'demo')} can be removed.`];
  for (const t of targets.slice(0, SAMPLE_SIZE)) lines.push(`  ${t.name}`);
  if (targets.length > SAMPLE_SIZE) lines.push(`  ...and ${count(targets.length - SAMPLE_SIZE)} more (scan --json lists them all)`);

  // A removal takes the add-ons along, so every one is shown with what goes too.
  const oneShared = withAddons.length === 1;
  const demosWithAddons = `${plural(withAddons.length, 'demo')} that ${oneShared ? 'shares' : 'share'} a free package with add-ons only`;
  if (pick.withAddons && withAddons.length) {
    lines.push('', `${demosWithAddons} can be removed too. ${oneShared ? 'Its' : 'Their'} add-ons go with ${oneShared ? 'it' : 'them'}, so read the list:`);
    for (const t of withAddons) lines.push(`  ${t.name} (with: ${t.addons.join(', ')})`);
  }

  // Picked by name, not by Steam's own label, so every one is shown: this list is the check.
  const one = named.length === 1;
  const gamesNamedDemo = `${plural(named.length, 'free game')} named as a demo or trial`;
  if (pick.named && named.length) {
    lines.push('', `${gamesNamedDemo} can be removed too. Steam does not call ${one ? 'it a demo' : 'them demos'}, so read the list:`);
    for (const t of named) lines.push(`  ${t.name}`);
  }

  const left = [];
  if (!pick.withAddons && withAddons.length) left.push(`  ${demosWithAddons} (add --with-addons to pick ${oneShared ? 'it' : 'them'} too)`);
  if (!pick.named && named.length) left.push(`  ${gamesNamedDemo}, which Steam does not call ${one ? 'a demo' : 'demos'} (add --named to pick ${one ? 'it' : 'them'} too)`);
  if (kept.notDemo) left.push(`  ${plural(kept.notDemo, 'app')} that Steam does not call a demo`);
  if (kept.bundled.length) left.push(`  ${plural(kept.bundled.length, 'demo')} tied to a paid or mixed package`);
  if (kept.expired.length) left.push(`  ${plural(kept.expired.length, 'demo')} Steam has marked expired (Steam refuses to remove those)`);
  if (kept.unknown) left.push(`  ${plural(kept.unknown, 'app')} Steam gave no details for`);
  if (kept.borrowedLicenses) left.push(`  ${plural(kept.borrowedLicenses, 'license')} shared with you by someone else`);
  if (left.length) lines.push('', 'Left alone:', ...left);
  return lines.join('\n');
}

async function removeDemos({ steam, user, licenses, targets, extra, opts, deps }) {
  const { err, sleep } = deps;
  const planned = Math.min(opts.limit, targets.length);
  // The list runs in this order: plain demos, demos with add-ons, games picked by name.
  const plain = targets.length - extra.withAddons - extra.byName;
  const plannedWithAddons = Math.min(extra.withAddons, Math.max(0, planned - plain));
  const plannedByName = Math.max(0, planned - plain - extra.withAddons);

  if (!opts.yes) {
    const answer = await deps.confirm(
      `\nRemove ${plural(planned, 'demo')} from your Steam account?\n`
      + (plannedWithAddons ? `${count(plannedWithAddons)} of them ${plannedWithAddons === 1 ? 'comes' : 'come'} with add-ons that go too.\n` : '')
      + (plannedByName ? `${count(plannedByName)} of them ${plannedByName === 1 ? 'is a game Steam does not call a demo' : 'are games Steam does not call demos'}, picked by name.\n` : '')
      + 'This cannot be undone here, but a demo can be added again from its store page.\n'
      + 'Type yes to go on: ',
    );
    if (answer.trim().toLowerCase() !== 'yes') {
      err('Nothing was removed.');
      return EXIT.OK;
    }
  }

  // Steam sends the license list again when it changes; that list is the proof of removal.
  let owned = new Set(licenses.map((l) => Number(l.package_id)));
  user.on('licenses', (list) => { owned = new Set(list.map((l) => Number(l.package_id))); });
  const isGone = (t) => t.packages.every((id) => !owned.has(id));

  let lostConnection = null;
  let interrupted = false;
  user.on('error', (e) => { lostConnection = e; });
  deps.onInterrupt(() => {
    interrupted = true;
    err('\nStopping after the current demo...');
  });

  const started = Date.now();
  const tried = [];
  let removedSoFar = 0;
  let lastProgress = 0;
  err(`\nRemoving ${plural(planned, 'demo')}, at most ${opts.rate} per second. Ctrl+C stops safely.`);

  const result = await runQueue({
    targets,
    remove: (appid) => steam.cancelLicenseForApp(user, appid),
    sleep,
    perSecond: opts.rate,
    limit: opts.limit,
    isGone,
    shouldStop: () => interrupted || !!lostConnection,
    onSlowDown: (waitMs) => err(`  Steam says slow down. Waiting ${duration(waitMs)}, then trying again.`),
    onResult: (target, outcome, code) => {
      if (outcome !== 'already-gone') tried.push(target);
      if (outcome === 'removed') removedSoFar++;
      if (opts.verbose) {
        const why = outcome === 'refused' || outcome === 'failed' ? ` (Steam code ${code}: ${steam.resultName(code)})` : '';
        err(`  ${outcome.padEnd(12)} ${target.name}${why}`);
      } else if (Date.now() - lastProgress > PROGRESS_EVERY_MS) {
        lastProgress = Date.now();
        const perSecond = removedSoFar / ((Date.now() - started) / 1000);
        const left = planned - tried.length;
        const eta = perSecond > 0 ? `, about ${duration((left / perSecond) * 1000)} left` : '';
        err(`  ${count(removedSoFar)} of ${count(planned)} removed${eta}`);
      }
    },
  });

  if (result.removed > 0) await sleep(SETTLE_MS);
  const gone = tried.filter(isGone).length;
  const refusedTotal = Object.values(result.refused).reduce((a, b) => a + b, 0);

  err(`\nFinished in ${duration(Date.now() - started)}.`);
  err(`  ${count(result.removed)} removed (Steam answered OK)`);
  if (tried.length) {
    err(`  ${count(gone)} of the ${count(tried.length)} tried are gone from your license list`);
    if (gone < result.removed) err('  Steam can be slow to update that list: run scan in a minute to check.');
  }
  if (result.alreadyGone) err(`  ${count(result.alreadyGone)} were already gone`);
  if (refusedTotal) {
    const codes = Object.entries(result.refused).map(([code, n]) => `${count(n)} with code ${code} ${steam.resultName(Number(code))}`).join(', ');
    err(`  ${count(refusedTotal)} refused by Steam: ${codes}`);
  }
  if (result.failed) err(`  ${count(result.failed)} got no answer from Steam`);

  const leftOver = targets.length - gone - result.alreadyGone;
  if (lostConnection) {
    err(`\nLost the connection to Steam (${lostConnection.message}). Run remove again to carry on.`);
    return EXIT.FAILED;
  }
  const noneWorked = result.removed === 0 && refusedTotal + result.failed > 0;
  if (result.stopped === 'nothing-works' || noneWorked) {
    err(noneWorked
      ? '\nSteam removed none of the demos it was asked about.'
      : '\nStopped: Steam refused or ignored 10 demos in a row, so going on would not help.');
    err('Run again with --verbose --limit 10 to see the reason for each.');
    return EXIT.STOPPED_BY_STEAM;
  }
  if (result.stopped === 'rate-limited') {
    err('\nStopped: Steam kept saying slow down. Wait an hour, then run remove again. It carries on where it stopped.');
    return EXIT.STOPPED_BY_STEAM;
  }
  if (leftOver > 0) err(`\n${plural(leftOver, 'demo')} still on the account. Run remove again to carry on.`);
  return EXIT.OK;
}

/**
 * Run the program. Everything outside this process (Steam, the terminal, the clock)
 * comes in through `deps`, so tests can run the whole flow with a pretend account.
 * Resolves with the exit code.
 */
async function main(argv, deps) {
  const { out, err } = deps;
  let opts;
  try {
    opts = parse(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(`${e.message}\nRun steam-demo-remover --help to see how to use it.`);
    return EXIT.USAGE;
  }
  if (opts.help) { out(HELP); return EXIT.OK; }
  if (opts.version) { out(version); return EXIT.OK; }
  if (opts.command === 'remove' && !opts.yes && !deps.isTTY) {
    err('remove asks you to type "yes" first, and there is no keyboard here. Add --yes to run it unattended.\nRun steam-demo-remover --help to see how to use it.');
    return EXIT.USAGE;
  }

  const { steam } = deps; // read late: loading the Steam library is slow, and --help does not need it
  let user;
  try {
    const qr = await deps.qrDisplay({ browser: opts.browser });
    err('Sign in: open the Steam app on your phone, tap the shield, then scan this code.');
    let token;
    try {
      token = await steam.signInWithQr({
        onQr: qr.show,
        onScanned: () => {
          qr.scanned();
          err('Scanned. Now approve the sign-in on your phone.');
        },
      });
    } finally {
      qr.done(Boolean(token));
    }
    const session = await steam.logOn(token);
    user = session.user;
    err(`Signed in. Reading ${plural(session.licenses.length, 'license')}...`);

    // steam-user reports a connection it cannot recover as an 'error' event.
    const lost = new Promise((_, reject) => {
      user.once('error', (e) => reject(new Error(`Lost the connection to Steam (${e.message}). Run the command again.`)));
    });
    lost.catch(() => {}); // only matters while the scan is running
    const found = await Promise.race([readAccount(steam, user, session.licenses, err), lost]);

    if (opts.command === 'scan') {
      if (opts.json) {
        out(JSON.stringify({ demos: found.targets, named: found.named, withAddons: found.withAddons, kept: found.kept, ownLicenses: found.ownLicenses }, null, 2));
      } else {
        const flags = `${opts.named ? '--named ' : ''}${opts.withAddons ? '--with-addons ' : ''}`;
        out(`${describe(found, opts)}\n\nNothing was removed. To try it on three:  steam-demo-remover remove ${flags}--limit 3`);
      }
      return EXIT.OK;
    }

    err(`\n${describe(found, opts)}`);
    const sharing = opts.withAddons ? found.withAddons : [];
    const byName = opts.named ? found.named : [];
    const targets = [...found.targets, ...sharing, ...byName];
    if (!targets.length) {
      err('\nNo demos to remove.');
      return EXIT.OK;
    }
    return await removeDemos({ steam, user, licenses: session.licenses, targets, extra: { withAddons: sharing.length, byName: byName.length }, opts, deps });
  } catch (e) {
    err(opts.verbose ? e.stack : e.message);
    return EXIT.FAILED;
  } finally {
    if (user) user.logOff();
  }
}

module.exports = { main, EXIT };
