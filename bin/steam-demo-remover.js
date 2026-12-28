#!/usr/bin/env node
'use strict';

const readline = require('node:readline/promises');
const { main } = require('../src/cli');

function showQr(url) {
  require('qrcode-terminal').generate(url, { small: true }, (qr) => {
    console.error(qr);
    console.error(`If the code will not scan, try opening this link on the phone that has the Steam app:\n${url}\n`);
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
  // Loaded lazily so --help and --version answer at once.
  get steam() { return require('../src/steam'); },
  out: (text) => console.log(text),
  err: (text) => console.error(text),
  showQr,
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
