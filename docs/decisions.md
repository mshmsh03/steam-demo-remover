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
- **Demos are chosen by Steam's app type, not by title.** More exact than the word "Demo". Old demos typed `Game` are missed; the legacy script still finds those. (Since 2026-12-29 `--named` picks them: see "Games named Demo" below.)
- **No saved queue.** A scan takes a few minutes and reads the live list, so a re-run carries on by itself.
- **3 calls per second by default.** Slower than the 7–13 per second another project reports, on purpose, until measured on a real account. **Measured 2026-12-29:** the real pace was 0.93 per second (3,132 demos in 56 minutes), because the queue waits for each answer before it sends the next call, so the setting is a ceiling. Steam never asked to slow down. Sending calls without waiting for the answer would be faster. Not built: the run it was needed for is done.
- **The browser script moved to `legacy/browser-script.js`**, unchanged.

## 2026-12-29: Two packages under steam-user replaced (repo check)

GitHub listed 20 advisories, all in two packages that `steam-user` 5.3.0 (its newest version) brings along: `adm-zip` 0.5.18 and, through `steam-appticket` 1.0.2, `protobufjs` 6.11.6. `steam-user` uses them only to unpack downloaded game files and to read ownership tickets. This tool calls neither.

- **`overrides` in `package.json`** put `adm-zip` at 0.6.1 and `steam-appticket` at 2.0.1 (which uses the already-installed `protobufjs` 7.6.6). `npm audit` went from 4 high to 0. Checked: all tests, a zip round trip through `steam-user`'s own unzip helper, the ticket parser on a bad ticket, and a real anonymous read from Steam.
- **`adm-zip` 0.6.1, not the newest.** 0.6.2 to 0.7.2 were all published the day before; a version that new waits.
- **Reaches only a clone.** npm applies `overrides` in the project you install in. Tested with a packed copy installed as a dependency, which is how `npx github:...` installs it: that still gets 0.5.18 and 1.0.2. Shipping an `npm-shrinkwrap.json` was tried too and npm ignored it for a tarball. Those users are exposed only through code this tool never runs.
- **Remove the overrides** when `steam-user` itself moves to fixed versions.

## 2026-12-29: Games named "Demo" are picked only with `--named`

**Problem.** After the full run the owner still saw demos in the Steam library. A library search for "demo" showed 110 entries. Read against the account's license data: 64 were demos their developers published as games (Steam's type is `Game`), 10 were real demos that share a package with something else, and 38 only had the letters inside another word (Demon, Demolition). The 4,123 expired demos were not in the library at all.

**Options.**

1. An option that also picks by name, prints every pick, and leaves the default as it was.
2. Always pick by name as well.
3. Leave them, and point to the legacy script.

**Picked: 1, by the owner**, after reading the list of 64.

**Declined.** Option 2: a free game can have "Demo" in its title, so a person has to read the list first. Option 3: one removal every 10 minutes.

**The rule, narrower than the one for demos on purpose** (a name is weaker proof than Steam's own label): Steam's type is `Game`; the name has "Demo" as a word of its own; every license of the owner's that grants it is a free package holding that one game and nothing else; no license expired. `pick-demos.js` returns these in `named`, apart from `targets`, and only `--named` sends them to Steam.

**Measured on the real account.** The rule picked 64, the same 64 as the library list. All 64 were removed in one minute and were gone from the live license list. Steam answered OK every time, so the client call works on free games as it does on demos.

**Not covered.** Prologues (641 on the tested account), trials, betas and playtests: not asked for. Other app types with "Demo" in the name (DLC, applications). Demos that share a free package with a game or add-on.

## 2026-12-28: Steam refuses expired licenses (found on the first real removal)

The first three demos tried, the three with the lowest app ids, all came back with code 8 (InvalidParam). A read of the license list showed why: their licenses carry Steam's `Expired` flag (8). Tried on the same account, one sign-in: 3 more expired licenses, 3 refusals; 3 licenses without the flag, 3 removed and gone from the live list.

- **Expired licenses are left out of the removal list** and counted in `scan` with the reason. Otherwise a run starts with the oldest demos, meets ten refusals in a row and stops before it reaches one it can remove.
- **No option to try them anyway.** Six of six were refused, and another project reports the same for every route it tried. Add one if Steam is ever seen removing an expired license.
- **The two other routes, tried 2026-12-29 on three more expired demos, same account:** the website's `POST /account/removelicense` answered 29 (DuplicateRequest) for one; Steam Support's `AjaxDoPackageRemove` answered "There was an unexpected error removing this product from your account" for two. All three stayed on the live license list. Support's own page offered the removal and said the product was not in the Steam library. Of the 4,123 expired demo packages, 3,665 carry `deactivated_demo` in their package info; 458 do not.
- **Not checked:** whether the Support request matched what Steam's own page sends (its script was not found in the public file), and whether the website's licenses page lists the expired demos (only its first 100 rows were read; none was a demo).

## 2026-12-28: The QR code would not scan (found on the first real try)

Measured against real Steam: the QR link is replaced about every 21 seconds. The tool drew only the first one, so the code on screen was most likely dead before a phone could reach it. (The swap is measured. That an old code is refused was not tested on its own.)

- **Every new code is drawn.** `steam-session` 1.9.4 has no public event for it, so the tool reads the new link from the library's `debug` event. The library is pinned for that reason.
- **A bigger copy opens in the browser**, on a page served from 127.0.0.1 only, and it reloads the code by itself. Reason: a terminal draws the code with half-block letters, and how well a phone reads those depends on the terminal's font and line spacing. `--no-browser` turns it off.
- **The terminal code sets its own black and white** (the `qrcode` library, in place of `qrcode-terminal`), so it is not drawn inverted on a light terminal theme.
- **Dropped: "open this link on your phone".** It was never verified, and the link now changes every 20 seconds.
