# Steam Demo Remover

A command-line tool that finds **every demo license** on your Steam account and removes them, using the same call the Steam desktop app makes when you choose *Remove from account*.

Steam has no bulk-remove button. If your account has collected hundreds or thousands of demos, the only official way is one *Remove* link per license on [your licenses page](https://store.steampowered.com/account/licenses/).

## Why version 2

Version 1 was a script you pasted into the browser console. It worked, but it was slow in two places. Version 2 fixes both.

| | Version 1 (browser script) | Version 2 (this tool) |
|---|---|---|
| Finding the demos | A popup clicked through every page of the license list: 15–25 minutes for about 46,000 licenses | Reads the license list straight from Steam. Measured on a real account: 30,524 licenses and 31,456 apps read in under 3 minutes, sign-in included |
| What counts as a demo | A title with the word "Demo" in it | Steam's own app type, `Demo`. With `--named`, also free games whose name says demo or trial version, after listing every one |
| Removing | The website's `removelicense` endpoint, which Steam holds to about one removal every 10 minutes | The Steam client's own `CancelLicenseForApp` call. Measured: 3,132 demos in 56 minutes, about one per second |
| Picking up after a stop | A saved queue in the browser | Nothing to save. Every run reads the live list, so what is gone is simply not on it |

**Measured on a real account.** The scan read 30,524 licenses in under 3 minutes. A full run removed 3,132 demos in 56 minutes, about one per second, and all 3,132 were gone from the license list afterwards. Steam never asked the tool to slow down. The pace is lower than the `--rate` setting because the tool waits for Steam's answer before it sends the next call. [ArchiSteamFarm](https://github.com/JustArchiNET/ArchiSteamFarm) uses the same call for its `rmlicense` command. Run `remove --limit 3` first and see what your account does.

**Expired licenses cannot be removed.** Steam marks some demo licenses as expired, and it refuses to remove those: 6 of 6 tried came back with code `8` (InvalidParam). Steam's two other routes were tried on three more and refused them too (see [Limits](#limits)). The tool counts them in `scan`, lists them in `scan --json`, and does not send them to Steam. On the account this was tested on, 4,122 of 7,258 demos were expired. They did not show in its Steam library.

**Demos that Steam files as games.** Some demos were published as full games, so Steam's type for them is `Game` and they stay in your library after a run. `--named` picks those as well. On the tested account that was 64 of them, removed in one minute. Trial versions are picked the same way when the name says so (*Free Trial*, *Trial Version*, *Trial Edition*): 14 more on that account.

**Demos that come with an add-on.** Some demos sit in a free package together with their own add-on, such as an activation key or a texture pack. The tool leaves those alone unless you add `--with-addons`, because removing the demo takes the add-on with it. The tested account had 7. The 6 that were tried were removed.

## What you need

- [Node.js](https://nodejs.org) 20 or newer
- The Steam app on your phone, to approve the sign-in

## Use

```
npx github:mshmsh03/steam-demo-remover scan
```

Lists the demos on your account. Removes nothing.

```
npx github:mshmsh03/steam-demo-remover remove --limit 3
```

Removes three demos, so you can see it work and how fast Steam answers.

```
npx github:mshmsh03/steam-demo-remover remove
```

Shows the count and the first ten names, asks you to type `yes`, then removes them all. Ctrl+C stops safely after the current demo. Run it again to carry on.

```
npx github:mshmsh03/steam-demo-remover scan --named
```

Also lists every free game whose name says demo or trial version. Steam does not call those demos, so read the list. If it is right, `remove --named` removes them together with the demos.

```
npx github:mshmsh03/steam-demo-remover scan --with-addons
```

Also lists every demo that shares a free package with add-ons, and names the add-ons next to it. `remove --with-addons` removes the demo and those add-ons.

### Options

| Option | For | Meaning |
|---|---|---|
| `--named` | both | Also pick free games whose name says demo or trial version. Without it, `scan` only counts them |
| `--with-addons` | both | Also pick demos whose free package holds add-ons (DLC) too. The add-ons are removed with the demo. Without it, `scan` only counts them |
| `--limit <n>` | `remove` | Stop after `n` demos |
| `--rate <n>` | `remove` | The most calls to Steam per second, 1 to 10. Default 3. The measured pace was about 1 per second |
| `--yes` | `remove` | Do not ask before removing |
| `--json` | `scan` | Print the whole list as JSON, for example `scan --json > demos.json` |
| `--verbose` | both | One line per demo, and technical detail on errors |
| `--no-browser` | both | Show the sign-in code in the terminal only |

## Signing in

The tool shows a QR code. Open the Steam app on your phone, tap the shield, and scan it. You type no password, and the tool saves nothing on your computer, so every run asks for a new scan.

The code is drawn in the terminal, and a bigger copy opens in your browser on a page served from your own computer (`http://127.0.0.1:...`). Steam replaces the code about every 20 seconds, so both copies redraw themselves to stay current. If the terminal copy will not scan, use the browser one. `--no-browser` turns the page off.

Steam treats this as a new sign-in, so you may get its usual "new device" notice. The tool signs out when it finishes. To remove the device from your account as well, use *Steam Guard → Manage devices* in Steam.

The tool can only reach the fast removal call by signing in the way the Steam app does. That call does not exist on Steam's website or public web API.

Your sign-in is used for three things: your license list, what each package holds, and the removals. The names and types of apps are public, so the tool reads those through a second connection that is not signed in to any account, and closes it before any removal starts.

## Safety

A demo is removed only when all of these are true:

- Steam's own type for the app is `Demo`. A game such as *Demon Slayer*, or a free game with "Demo" in its title, is not matched.
- Every license of yours that grants it is a free package (Steam billing type *No Cost* or *Free On Demand*).
- Those packages hold nothing but demos. A demo that comes inside a package with a game, DLC or tool is left alone, because removing it would take the rest with it.
- The license is yours. Licenses lent to you through family sharing are ignored.
- Steam returned details for it. Anything Steam gave no details for is left alone.
- Steam has not marked the license expired. It refuses to remove those, so the tool does not ask.

With `--named`, a game is picked as well when all of these are true:

- Steam's type for it is `Game`, and its name says demo or trial version: "Demo" as a word of its own, *Free Trial*, *Taster Trial*, *Trial Version*, *Trial Edition*, or the Japanese 体験版. *Ghostrunner Demo*, *El Culto(Demo)* and *Liberated: Free Trial* match. *Demon Core*, *Demolition* and *Hunter's Trial* do not: "Trial" alone is too often a full game's own title.
- Every license of yours that grants it is a free package that holds this one game and nothing else.
- The license is yours, and Steam has not marked it expired.

A name is weaker proof than Steam's own label: a free game can have "Demo" in its title. So the tool never picks by name on its own, and with `--named` it prints every name before it removes anything.

With `--with-addons`, a demo is picked as well when all of these are true:

- Steam's type for it is `Demo`.
- Every license of yours that grants it is a free package that holds only demos and add-ons (Steam's type `DLC`). A package with a game, a tool, or anything Steam gave no details for is left alone.
- The license is yours, and Steam has not marked it expired.

The add-ons in those packages go with the demo, so the tool names them next to each demo before it removes anything.

`scan` shows what would be removed and what is left alone, and why. `remove` shows the same, then waits for you to type `yes`.

After removing, the tool compares against the license list Steam sends back, and reports how many are really gone, not just how many calls Steam answered with OK.

> Removing a demo license is permanent, but demos are free. You can add one back from its store page.

## If Steam refuses

The tool reads the result code Steam returns for each call.

| Code | Meaning | What the tool does |
|---|---|---|
| `1` OK | Removed | Next demo |
| `84` RateLimitExceeded, `25` LimitExceeded | Slow down | Waits 30 seconds, then longer each time up to 15 minutes, and retries the same demo. Gives up the run after 12 waits in a row |
| `3`, `10`, `16`, `20`, or no answer | Steam could not be reached | Retries the same demo up to 5 times, 10 seconds apart |
| `8` InvalidParam | Steam will not remove this license. Seen for every expired license tried | Counts it by code and moves on |
| Anything else | Steam refused this license | Counts it by code and moves on |

If 10 demos in a row are refused or get no answer, the run stops rather than work through the whole list for nothing. `--verbose` shows the code for each demo.

Exit codes: `0` finished, `1` could not sign in or lost the connection, `2` wrong usage, `3` Steam stopped the run (refusals or rate limit).

## The old browser script

Version 1 is kept in [`legacy/browser-script.js`](legacy/browser-script.js). It needs nothing installed and no new sign-in, and it uses the website endpoint, so it is the fallback if Steam refuses the client call for some licenses. Its instructions are in the comment at the top of the file. Expect about one removal every 10 minutes. It does not help with expired licenses: the website endpoint refused the one that was tried.

## Limits

- Demos whose license Steam has marked expired stay on the account. All three of Steam's routes were tried on the tested account and none removed one: the client call (6 tries, code `8`), the website's remove endpoint (1 try, code `29` DuplicateRequest) and Steam Support's "remove from my account" page (2 tries, "There was an unexpected error removing this product from your account"). Only Steam's support staff could clear them.
- One demo with a normal license was also refused with code `8`. On a later read of the same account it was counted as expired too.
- Demos and trial versions that their developers published as type `Game` are picked up only with `--named`, and only when the name says so. A game with just "Trial" in its title is not picked, and neither are prologues, betas and playtests.
- A demo that shares its package with a game is left alone, even when everything in the package is free. One that shares it with add-ons only is picked with `--with-addons`.
- Steam can hold back app details from a signed-in session that has read a lot. On the tested account, after three full reads within an hour, Steam sent details for about 165 of 28,257 apps and nothing for the rest, while a session without an account got details for 28,157 of 28,256 in the same minutes. So the tool reads app details through a session without an account, and asks through your sign-in only for the apps that session gave no details for (99 on the tested account; the sign-in had details for 3 of them). If that session cannot open or fails part way, the tool says so and reads every app through your sign-in, as it did before; an app that comes without data is counted and left alone. Not measured: how long Steam holds details back from a signed-in session, and whether it ever does the same to a session without an account.
- The removal call is not a public, documented API. Steam can change it. The tool pins the exact version of the [steam-user](https://github.com/DoctorMcKay/node-steam-user) library it was tested with.

## Development

```
git clone https://github.com/mshmsh03/steam-demo-remover
cd steam-demo-remover
npm install
npm test
node bin/steam-demo-remover.js --help
```

The rules for what gets removed are in `src/pick-demos.js` and the pacing in `src/run-queue.js`. Neither touches the network, and both are covered by tests. Everything that talks to Steam is in `src/steam.js`, and the sign-in code is drawn by `src/qr-display.js`.

## Disclaimer

Not affiliated with Valve. It acts on your own account only, and only on free demo licenses. Use at your own risk.

## License

MIT
