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

**Not covered.** Prologues (641 on the tested account), trials, betas and playtests: not asked for. Other app types with "Demo" in the name (DLC, applications). Demos that share a free package with a game or add-on. (Trials and add-on packages were taken up later the same day, in the next entry.)

## 2026-12-29: Trial versions by name, and demos that come with add-ons

**Problem.** The owner asked whether more demos were left, and wanted trials removed too. A search of the whole account by name and by Steam's type found: 7 that Steam calls demos, each in a free package with one add-on of its own; 14 trial versions and demos filed as games that the "Demo" word rule missed; 15 full games with "Trial" in their own title; 5 demos that share a package with a free full game; about 660 prologues.

**Options for trials.**

1. Widen `--named` to phrases that say trial version.
2. Match the bare word "Trial".
3. A separate option for trials.

**Picked: 1.** The owner approved the list of 20 by name ("Remove the 20"); the shape of the rule was decided during the build.

**Declined.** Option 2: of the 25 free games with the bare word, 15 are full games (*Hunter's Trial*, *Trial of the Towers*). Option 3: one more switch for the same kind of pick.

**The rules.** `--named` now also matches *Free Trial*, *Taster Trial*, *Trial Version*, *Trial Edition*, *DEMOver* and the Japanese 体験版; the other conditions are unchanged. `--with-addons` is new: Steam's type is `Demo`, and every license that grants it is a free package, not expired, holding only demos and DLC. `pick-demos.js` returns these in `withAddons`, each with the names of the add-ons that go too.

**Steam's own mark does not help.** Steam's public app data has a `demoofappid` field. Read for all 23,899 apps on the account: only 5 of the 64 demos filed as games carried it, and the one game that still has it is a full free game (*TrackMania Nations Forever*). So it cannot replace the name rule.

**Measured on the real account.** On the saved account data the rules picked the approved 14 by name, and 7 with add-ons: the approved 6 plus *It Takes Two Friend's Pass*, which the owner kept because it lets you play a friend's copy. On the account: 20 calls, 20 answered OK, all 20 gone from the live license list. The one that was kept was held back by the runner and never sent. So the client call also removes a demo whose package holds an add-on, and the add-on goes with it.

**Not covered.** Prologues, betas and playtests: not asked for. Games with only "Trial" in the title. Demos that share a package with a game. Other app types named Demo (applications, DLC, music).

## 2026-12-29: Steam held back app details from the signed-in session (found on that run)

**What happened.** The first try ended while reading the account, about 14,500 apps in: `TypeError: Cannot read properties of null (reading 'toString')` inside `steam-user`. Steam had answered for an app with no data, and the library reads that data without checking. The second try, with a guard in place, did not crash, but Steam sent data for only about 165 of 28,257 apps. Nothing was removed either time.

**Evidence.** In the same minutes a session without an account got full data: 2,500 apps, then 1,500, then all 28,256 (details for 28,157). Seven minutes after the second try, the signed-in session got full data for a sample of 25 apps. Before the first try, that account's sessions had done two full reads within the hour (04:28 and 04:44). So the hold-back is on the signed-in session and it passes. Package data was not affected. Which fields the empty answers carried was not recorded, so the mechanism is not known.

**Done.** `fetchApps` gives an app without data an empty document before the library sees it, so the app comes out with no details and is left alone, and the read says how many that was. A test reproduces the crash with the real library.

**Follow-up.** The run that worked read app details through a session without an account, using the tool's own `fetchApps` from a one-off runner. That is now built into the tool: see the next entry.

## 2026-12-29: App details are read without the account

**Problem.** When Steam held app details back from the signed-in session (the entry above), the tool found no demos. A one-off script got around it; the tool itself could not.

**Decision (the owner said "Build it").** The tool opens a second session that has no account and reads app names and types through it. The sign-in is used for the license list, for what each package holds, and for the removals.

- **Packages stay on the sign-in.** They were never held back. Reading them without an account was not tried.
- **What the second session gives no details for is asked through the sign-in.** Measured on the tested account: the session without an account gave details for 28,157 of 28,256 apps; an earlier signed-in read lacked details for 96 of 31,456. So the two see almost the same, and the leftover (99 apps) fits in one request. The tool then sees no less than it did before.
- **If the second session fails, the sign-in reads every app, as before.** That covers a session that is refused, does not open within 30 seconds, is lost part way, or stops answering. The tool says which in one line. Reason: stopping there would cost the person a new QR scan for a read that may well work.
- **The second session is closed as soon as the read is done**, before any removal starts.

**Checked.** The tool's own `logOnAnonymous` and `fetchApps` against real Steam, no account: the session opened in 1.5 seconds; of 2,000 apps asked, 1,995 came with details and none came without data, in 6.2 seconds; the process ended by itself after sign-off. Both kinds of session open at once on the real account: seen working in the one-off run earlier that day, where the session without an account stayed open through the whole signed-in run.

**Checked end to end** (06:03 to 06:05 the same day, the tested account, `scan --named --with-addons`). The sign-in read 27,305 licenses and their packages. The session without an account read 28,231 apps. The 99 apps it gave no details for were asked through the sign-in, which had details for 3 of them, so 96 stayed without details; the one-off run, which did not have that step, had 99. No app came without data. 2 minutes 26 seconds from start to end, QR sign-in included. Nothing was removed.

**Not checked.** A run of the finished tool while Steam is holding details back from the signed-in session: whether the hold-back was still on during this run is not known. And whether Steam ever holds details back from a session without an account.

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
