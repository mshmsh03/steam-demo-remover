#!/usr/bin/env node
'use strict';

const { spawn } = require('node:child_process');
const readline = require('node:readline/promises');
const { main } = require('../src/cli');

function openBrowser(address) {
  const [command, args] = {
    win32: ['cmd', ['/c', 'start', '', address]],
    darwin: ['open', [address]],
  }[process.platform] || ['xdg-open', [address]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => {}); // no browser to start: the address is printed under the code
  child.unref();
}

// Loaded lazily, like Steam below, so --help and --version answer at once.
function qrDisplay(options) {
  return require('../src/qr-display').openQrDisplay({
    write: (text) => process.stderr.write(text),
    isTTY: Boolean(process.stderr.isTTY),
    columns: () => process.stderr.columns,
    openBrowser,
    ...options,
  });
}

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

main(process.argv.slice(2), {
  get steam() { return require('../src/steam'); },
  out: (text) => console.log(text),
  err: (text) => console.error(text),
  qrDisplay,
  confirm,
  isTTY: Boolean(process.stdin.isTTY),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onInterrupt: (stop) => {
    process.once('SIGINT', () => {
      stop();
      process.once('SIGINT', () => process.exit(130));
    });
  },
}).then(
  (code) => process.stdout.write('', () => process.exit(code)),
  (e) => {
    console.error(e.stack || e);
    process.exit(1);
  },
);
