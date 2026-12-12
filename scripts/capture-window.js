/* global require, process, console */
/*
 * Saves a picture of one window on this PC as a PNG. Run with Electron by scripts/vscode-test.js --screenshot:
 *
 *   electron scripts/capture-window.js "<text in the window's title>" <file.png>
 *
 * It only reads the screen: it looks for a window whose title contains the text and writes that window's picture.
 */
'use strict';
const fs = require('node:fs');
const { app, desktopCapturer } = require('electron');

const [match, dest] = process.argv.slice(2);

app.whenReady().then(async () => {
  if (!match || !dest) throw new Error('usage: capture-window.js "<title text>" <file.png>');
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
  const source = sources.find((s) => s.name.includes(match));
  if (!source) throw new Error('no window with "' + match + '" in its title; open windows: ' + sources.map((s) => s.name).join(' | '));
  if (source.thumbnail.isEmpty()) throw new Error('the window gave an empty picture');
  fs.writeFileSync(dest, source.thumbnail.toPNG());
  const { width, height } = source.thumbnail.getSize();
  console.log('saved ' + width + 'x' + height + ' to ' + dest);
  app.exit(0);
}).catch((e) => { console.error(String((e && e.message) || e)); app.exit(1); });
