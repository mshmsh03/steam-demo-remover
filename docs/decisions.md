# Decisions

## 2026-12-28: How version 2 reaches the fast removal call

**Problem.** Version 1 was slow twice: a 15–25 minute popup scan, and the website's `removelicense` endpoint, which Steam holds to about one removal every 10 minutes. The Steam client has its own call, `UserAccount.CancelLicenseForApp`, that the website limit does not cover. It exists only on the client connection (the public web API answers 404 for it), so something has to be signed in the way the Steam app is.

**Options.**

1. A Node command-line tool that signs in as a Steam client (QR code) using the `steam-user` library.
2. A script pasted into the Steam desktop app's developer console (Steam started with `-cef-enable-debugging`).
3. Keep the browser script and only tidy it.

**Picked: 1, by the owner.** It keeps working across Steam app updates, reads the license list and app types straight from Steam, and needs no password. It costs a Node install and a new sign-in on the account.

**Declined.** Option 2 hooks into Steam's internal, renamed-on-every-update code. Option 3 stays at one removal per 10 minutes.

**Revisit** if the trial on a real account shows Steam refusing the client call for these demos. The fallback is the website endpoint in `legacy/browser-script.js`.

## 2026-12-28: Decided during the build (cheap to change)

- **The cancel call goes through `steam-user`'s internal `_send`.** The library has no public method for it. `steam-user` is pinned to exactly 5.3.0 so an update cannot change that underneath us. Checked against real Steam with an anonymous session: the call gets an answer with a result code.
- **QR sign-in only, and no token saved.** No password is ever typed and no credential sits on disk. The price is one scan per run.
- **Demos are chosen by Steam's app type, not by title.** More exact than the word "Demo". Old demos typed `Game` are missed; the legacy script still finds those.
- **No saved queue.** A scan takes a few minutes and reads the live list, so a re-run carries on by itself.
- **3 calls per second by default.** Slower than the 7–13 per second another project reports, on purpose, until measured on a real account. **Measured 2026-12-29:** the real pace was 0.93 per second (3,132 demos in 56 minutes), because the queue waits for each answer before it sends the next call, so the setting is a ceiling. Steam never asked to slow down. Sending calls without waiting for the answer would be faster. Not built: the run it was needed for is done.
- **The browser script moved to `legacy/browser-script.js`**, unchanged.

## 2026-12-29: Two packages under steam-user replaced (repo check)

GitHub listed 20 advisories, all in two packages that `steam-user` 5.3.0 (its newest version) brings along: `adm-zip` 0.5.18 and, through `steam-appticket` 1.0.2, `protobufjs` 6.11.6. `steam-user` uses them only to unpack downloaded game files and to read ownership tickets. This tool calls neither.

- **`overrides` in `package.json`** put `adm-zip` at 0.6.1 and `steam-appticket` at 2.0.1 (which uses the already-installed `protobufjs` 7.6.6). `npm audit` went from 4 high to 0. Checked: all tests, a zip round trip through `steam-user`'s own unzip helper, the ticket parser on a bad ticket, and a real anonymous read from Steam.
- **`adm-zip` 0.6.1, not the newest.** 0.6.2 to 0.7.2 were all published the day before; a version that new waits.
- **Reaches only a clone.** npm applies `overrides` in the project you install in. Tested with a packed copy installed as a dependency, which is how `npx github:...` installs it: that still gets 0.5.18 and 1.0.2. Shipping an `npm-shrinkwrap.json` was tried too and npm ignored it for a tarball. Those users are exposed only through code this tool never runs.
- **Remove the overrides** when `steam-user` itself moves to fixed versions.

## 2026-12-28: Steam refuses expired licenses (found on the first real removal)

The first three demos tried, the three with the lowest app ids, all came back with code 8 (InvalidParam). A read of the license list showed why: their licenses carry Steam's `Expired` flag (8). Tried on the same account, one sign-in: 3 more expired licenses, 3 refusals; 3 licenses without the flag, 3 removed and gone from the live list.

- **Expired licenses are left out of the removal list** and counted in `scan` with the reason. Otherwise a run starts with the oldest demos, meets ten refusals in a row and stops before it reaches one it can remove.
- **No option to try them anyway.** Six of six were refused, and another project reports the same for every route it tried. Add one if Steam is ever seen removing an expired license.
- **Not tried:** the website's Remove link on an expired license.

## 2026-12-28: The QR code would not scan (found on the first real try)

Measured against real Steam: the QR link is replaced about every 21 seconds. The tool drew only the first one, so the code on screen was most likely dead before a phone could reach it. (The swap is measured. That an old code is refused was not tested on its own.)

- **Every new code is drawn.** `steam-session` 1.9.4 has no public event for it, so the tool reads the new link from the library's `debug` event. The library is pinned for that reason.
- **A bigger copy opens in the browser**, on a page served from 127.0.0.1 only, and it reloads the code by itself. Reason: a terminal draws the code with half-block letters, and how well a phone reads those depends on the terminal's font and line spacing. `--no-browser` turns it off.
- **The terminal code sets its own black and white** (the `qrcode` library, in place of `qrcode-terminal`), so it is not drawn inverted on a light terminal theme.
- **Dropped: "open this link on your phone".** It was never verified, and the link now changes every 20 seconds.
