# steam-demo-remover

A Node command-line tool that removes demo licenses from a Steam account. Read `docs/decisions.md` first.

## Commands

- `npm install`
- `npm test` (Node's built-in runner, no internet, about 2 seconds; the QR page tests use a port on 127.0.0.1)
- `node bin/steam-demo-remover.js --help`

## Layout

- `src/pick-demos.js`: which demos are safe to remove. Pure, no network.
- `src/run-queue.js`: pacing, retries and stop rules. Pure; time and Steam are passed in.
- `src/steam.js`: everything that talks to Steam.
- `src/qr-display.js`: draws the sign-in QR code in the terminal and on a local page, and redraws it when Steam replaces it.
- `src/cli.js`: arguments, wording, the scan and remove flows. Steam and the terminal come in through `deps`, so `test/cli.test.js` runs both flows against a pretend account.
- `legacy/browser-script.js`: version 1, kept as the slow fallback. Do not change it.

## Things to know

- `steam-user` is pinned to an exact version because the cancel call uses its internal `_send`. Before bumping it, re-check `_send(header, body, callback)` and that the callback still gets `(body, header)` with `header.proto.eresult`.
- Never run `remove` against a real account to test. Use the pretend account in `test/cli.test.js`. An anonymous Steam session (`logOn({anonymous: true})`) is enough to check the read side for real.
- Steam replaces the QR code about every 20 seconds (measured). Treat an old code as dead: that is the likely reason the first real scan failed, though it was not tested on its own. `steam-session` (pinned) reports the new link only in its `debug` event, as `('poll response', { newChallengeUrl })`. Re-check that before bumping it. A test that calls `signInWithQr` must pass its own `session`, or it goes to real Steam.
- Steam refuses to remove a license that carries its `Expired` flag (8 in `license.flags`): the call answers 8, InvalidParam. `pick-demos.js` leaves those out. Flag 512 (`RegionRestrictionExpired`) is on almost every license and changes nothing.
- `pick-demos.js` returns three lists: `targets` (Steam's type is Demo), `named` (a free game whose name says demo or trial version) and `withAddons` (a demo whose free package also holds DLC). Only `--named` sends `named` to Steam and only `--with-addons` sends `withAddons`; both are printed in full first. Keep the by-name rule narrower than the type rule: a name is weaker proof, and a bare "Trial" is usually a full game's own title. Steam's other two removal routes (website endpoint, Support page) also refuse expired licenses; the tries are in `docs/decisions.md`.
- `overrides` in `package.json` replace two packages under `steam-user` that have security advisories (`adm-zip`, `steam-appticket`). The tool uses neither. See `docs/decisions.md` before changing them, and drop them once `steam-user` updates.
- Steam can answer an app lookup with no data (seen after several full reads in an hour on one signed-in session). `steam-user` crashes on that, so `fetchApps` puts a guard on `user._send` that gives such an app an empty document. Re-check the guard before bumping `steam-user`. A session without an account was not affected; the story is in `docs/decisions.md`.
- App names and types are read through a second session with no account (`steam.logOnAnonymous`, used by `readApps` in `cli.js`). The sign-in reads the license list, the packages, and only the apps that session gave no details for; if that session fails, the sign-in reads every app. Keep it that way round: big reads on the signed-in session are what Steam held back. A test that calls `logOnAnonymous` must pass its own `user`, or it goes to real Steam.
- No sign-in token is saved anywhere, by design.
- Messages go to stderr, data (`scan`, `--json`) to stdout.
