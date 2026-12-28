const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { openQrDisplay } = require('../src/qr-display');

const LINK_1 = 'https://s.team/q/1/1111111111111111111';
const LINK_2 = 'https://s.team/q/1/2222222222222222222';
const MOVE_UP = /^\x1b\[(\d+)A\x1b\[0J/; // cursor up n lines, then clear to the end of the screen

async function open({ isTTY = true, browser = true, columns = 120 } = {}) {
  const written = [];
  const opened = [];
  const display = await openQrDisplay({
    write: (text) => written.push(text),
    isTTY,
    columns: () => columns,
    browser,
    openBrowser: (address) => opened.push(address),
  });
  return { display, written, opened };
}

const state = async (display) => (await fetch(`${display.address}state`)).json();
const picture = async (display) => {
  const res = await fetch(`${display.address}code.svg`);
  return { type: res.headers.get('content-type'), svg: await res.text() };
};

test('draws the code in the terminal and opens the bigger copy once', async (t) => {
  const { display, written, opened } = await open();
  t.after(() => display.close());

  display.show(LINK_1);
  display.show(LINK_2);

  assert.match(display.address, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.deepEqual(opened, [display.address]);
  assert.equal(written.length, 2);
  assert.match(written[0], /[▄▀█]/);
  assert.ok(written[0].includes(display.address), 'the terminal says where the bigger copy is');
});

test('a renewed code replaces the old one in place on a terminal', async (t) => {
  const { display, written } = await open();
  t.after(() => display.close());

  display.show(LINK_1);
  display.show(LINK_2);

  assert.doesNotMatch(written[0], MOVE_UP);
  const linesInFirst = written[0].split('\n').length - 1;
  assert.equal(Number(written[1].match(MOVE_UP)?.[1]), linesInFirst);
  assert.notEqual(written[1].replace(MOVE_UP, ''), written[0], 'the second drawing is a different code');
});

test('on a narrow terminal the redraw still starts at the top of the old code', async (t) => {
  const columns = 40;
  const { display, written } = await open({ columns });
  t.after(() => display.close());

  display.show(LINK_1);
  display.show(LINK_2);

  // A line longer than the terminal is wide takes more than one row on screen.
  const lines = written[0].replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n').slice(0, -1);
  const rowsOnScreen = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / columns)), 0);
  assert.ok(rowsOnScreen > lines.length, 'this test needs at least one line that wraps at 40 columns');
  assert.equal(Number(written[1].match(MOVE_UP)?.[1]), rowsOnScreen);
});

test('a renewed code is printed again, with no cursor moves, when output is not a terminal', async (t) => {
  const { display, written } = await open({ isTTY: false });
  t.after(() => display.close());

  display.show(LINK_1);
  display.show(LINK_2);

  assert.equal(written.length, 2);
  assert.doesNotMatch(written[1], /\x1b\[\d+A/);
});

test('the page serves the current code and follows the sign-in', async (t) => {
  const { display } = await open();
  t.after(() => display.close());

  display.show(LINK_1);
  const first = { ...(await state(display)), ...(await picture(display)) };
  assert.equal(first.state, 'waiting');
  assert.match(first.type, /image\/svg\+xml/);
  assert.match(first.svg, /^<svg /);

  display.show(LINK_2);
  const second = { ...(await state(display)), ...(await picture(display)) };
  assert.notEqual(second.svg, first.svg);
  assert.notEqual(second.code, first.code, 'the page can tell there is a new picture to load');

  display.scanned();
  assert.equal((await state(display)).state, 'scanned');
  display.done(true);
  assert.equal((await state(display)).state, 'done');

  const page = await fetch(display.address);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Steam app/);
});

test('after the scan a late code is ignored', async (t) => {
  const { display, written } = await open();
  t.after(() => display.close());

  display.show(LINK_1);
  const before = await picture(display);
  display.scanned();
  display.show(LINK_2);

  assert.equal(written.length, 1);
  assert.equal((await picture(display)).svg, before.svg);
});

test('a sign-in that fails is reported to the page as ended', async (t) => {
  const { display } = await open();
  t.after(() => display.close());
  display.show(LINK_1);
  display.done(false);
  assert.equal((await state(display)).state, 'ended');
});

test('the page answers only this computer\'s own address', async (t) => {
  const { display } = await open();
  t.after(() => display.close());
  display.show(LINK_1);

  const { port } = new URL(display.address);
  const status = (path, host) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });

  assert.equal(await status('/state', `127.0.0.1:${port}`), 200);
  assert.equal(await status('/state', 'evil.example'), 403); // another site pointing its name at this computer
  assert.equal(await status('/nothing-here', `127.0.0.1:${port}`), 404);
});

test('with the browser turned off there is no page and nothing is opened', async () => {
  const { display, written, opened } = await open({ browser: false });

  display.show(LINK_1);
  display.done(true);

  assert.equal(display.address, null);
  assert.deepEqual(opened, []);
  assert.match(written[0], /[▄▀█]/);
  assert.doesNotMatch(written[0], /127\.0\.0\.1/);
});
