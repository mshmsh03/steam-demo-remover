'use strict';

const http = require('node:http');
const QRCode = require('qrcode');

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in to Steam</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #eceef1; color: #15181d; font: 18px/1.5 system-ui, sans-serif; }
  main { padding: 24px; text-align: center; }
  h1 { margin: 0; font-size: 24px; }
  p { margin: 8px auto 0; max-width: 30em; }
  #code { display: block; box-sizing: border-box; width: min(70vmin, 440px); aspect-ratio: 1; margin: 20px auto; padding: 12px; background: #fff; border-radius: 12px; }
</style>
</head>
<body>
<main>
  <h1 id="title">Scan this with the Steam app</h1>
  <img id="code" alt="QR code for signing in to Steam">
  <p id="status" role="status">Open the Steam app on your phone, tap the shield, then scan. The code renews itself about every 20 seconds.</p>
</main>
<script>
  const code = document.getElementById('code');
  const title = document.getElementById('title');
  const status = document.getElementById('status');
  let drawn = 0;

  function say(heading, text) {
    code.hidden = true;
    title.textContent = heading;
    status.textContent = text;
  }

  async function refresh() {
    let now;
    try {
      now = await (await fetch('/state', { cache: 'no-store' })).json();
    } catch {
      now = { state: 'ended' }; // the program has stopped
    }
    if (now.state === 'done') return say('Signed in', 'You can close this tab and go back to the terminal.');
    if (now.state === 'ended') return say('This sign-in has ended', 'Close this tab. To sign in, run the command again.');
    if (now.state === 'scanned') {
      say('Scanned', 'Now approve the sign-in on your phone.');
    } else if (now.code !== drawn) {
      drawn = now.code;
      code.src = '/code.svg?' + now.code; // a new address, so the browser loads the new picture
    }
    setTimeout(refresh, 1000);
  }
  refresh();
</script>
</body>
</html>
`;

const withoutColours = (line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

// qrcode answers before it returns when it is given a callback, so this is not async.
function draw(link, options) {
  let drawn;
  QRCode.toString(link, options, (error, text) => {
    if (error) throw error;
    drawn = text;
  });
  return drawn;
}

/** A page on this computer only. `current()` gives { state, code, svg } at the moment of asking. */
function startPage(current) {
  const server = http.createServer((req, res) => {
    // A website that points its own name at this computer arrives with its own name here.
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return res.writeHead(403).end();
    if (req.method !== 'GET') return res.writeHead(405).end();
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    const { svg, ...state } = current();
    if (pathname === '/') {
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(PAGE);
    }
    if (pathname === '/state') {
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(state));
    }
    if (pathname === '/code.svg' && svg) {
      return res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }).end(svg);
    }
    return res.writeHead(404).end();
  });
  server.unref(); // never the reason the program stays open
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      address: `http://127.0.0.1:${server.address().port}/`,
      close: () => {
        server.close();
        server.closeAllConnections();
      },
    }));
  });
}

/**
 * Shows the sign-in QR code in the terminal and, unless `browser` is false, as a bigger
 * picture on a local page. `show(link)` is called again each time Steam replaces the code.
 */
async function openQrDisplay({ write, isTTY, columns = () => undefined, openBrowser, browser = true, closeAfterMs = 5000 }) {
  let state = 'waiting';
  let svg = '';
  let code = 0; // goes up with every new code
  let rowsDrawn = 0; // rows the last drawing takes on screen
  let opened = false;
  const page = browser ? await startPage(() => ({ state, code, svg })).catch(() => null) : null;

  return {
    address: page ? page.address : null,

    show(link) {
      if (state !== 'waiting') return;
      svg = draw(link, { type: 'svg', margin: 4 });
      code += 1;
      const lines = [...draw(link, { type: 'terminal', small: true }).split('\n'), 'The code renews itself every 20 seconds or so.'];
      if (page) lines.push('Will not scan? A bigger copy is in your browser:', page.address);

      const overOldCode = isTTY && rowsDrawn ? `\x1b[${rowsDrawn}A\x1b[0J` : '';
      write(`${overOldCode}${lines.join('\n')}\n`);
      // A line wider than the terminal wraps, and going back up has to count those rows too.
      const width = columns() || Infinity;
      rowsDrawn = lines.reduce((rows, line) => rows + Math.max(1, Math.ceil(withoutColours(line).length / width)), 0);

      if (page && !opened) {
        opened = true;
        openBrowser(page.address);
      }
    },

    scanned() {
      if (state === 'waiting') state = 'scanned';
    },

    /** The sign-in is over. The page stays up a moment so an open tab can say so. */
    done(signedIn) {
      state = signedIn ? 'done' : 'ended';
      if (page) setTimeout(page.close, closeAfterMs).unref();
    },

    close() {
      if (page) page.close();
    },
  };
}

module.exports = { openQrDisplay };
