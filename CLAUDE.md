# steam-demo-remover

A Node command-line tool that removes demo licenses from a Steam account. Read `docs/decisions.md` first.

## Commands

- `npm install`
- `npm test` (Node's built-in runner, no network, about 2 seconds)
- `node bin/steam-demo-remover.js --help`

## Layout

- `src/pick-demos.js`: which demos are safe to remove. Pure, no network.
- `src/run-queue.js`: pacing, retries and stop rules. Pure; time and Steam are passed in.
- `src/steam.js`: everything that talks to Steam.
- `src/cli.js`: arguments, wording, the scan and remove flows. Steam and the terminal come in through `deps`, so `test/cli.test.js` runs both flows against a pretend account.
- `legacy/browser-script.js`: version 1, kept as the slow fallback. Do not change it.

## Things to know

- `steam-user` is pinned to an exact version because the cancel call uses its internal `_send`. Before bumping it, re-check `_send(header, body, callback)` and that the callback still gets `(body, header)` with `header.proto.eresult`.
- Never run `remove` against a real account to test. Use the pretend account in `test/cli.test.js`. An anonymous Steam session (`logOn({anonymous: true})`) is enough to check the read side for real.
- No sign-in token is saved anywhere, by design.
- Messages go to stderr, data (`scan`, `--json`) to stdout.
