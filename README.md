# Money Tracker

A private, offline personal-finance web app (PWA) for HSBC UK screenshots, CSV/Excel files and manual entries.

- Everything runs and is stored **on your device** (IndexedDB). No server, no analytics, no outside scripts or fonts.
- Text in screenshots is read on-device by the bundled [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0); its worker, engine and English data live in `vendor/tesseract/`.
- This repository holds **code only** — never put real financial data or screenshots here.

## Install on iPhone
Open the GitHub Pages link in Safari → Share → **Add to Home Screen**. Open it once online so it can save itself for offline use.

## Data safety
Deleting the Home Screen icon or clearing Safari website data can erase your data. Use **More › Backup** regularly; the backup `.json` is also how data moves to another device.

## Developing
- Unit tests (fake data): `node --test tests/*.test.mjs`
- After changing any file, regenerate the offline file list: `node tools/build-sw.mjs`
