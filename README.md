# Money: income & expense

A personal income and expense tracker for iPhone. It is a static web app (PWA): open it in Safari, tap Share, then Add to Home Screen. It works offline and keeps all data on the device (IndexedDB). There is no server.

## Features
- Entries: income (รายรับ), expense (รายจ่าย) and transfer (โอน) between payment methods
- Payment methods with opening balances; credit cards show the amount owed
- Recurring entries (daily, weekly, monthly, yearly) that are added automatically; edit or delete one entry, this and following, or the whole series
- Monthly budgets per expense category (yellow at 80%, red when over)
- Monthly summary with a category chart, and searchable history
- Export by date range to Excel (.xlsx) or CSV
- Backup to one JSON file and restore

## Files
- `index.html`, `css/app.css`, `js/app.js` (screens), `js/core.js` (data and logic)
- `sw.js` (offline cache), `manifest.webmanifest`, `icons/`

## Updating
After changing any file, bump `CACHE` in `sw.js` (for example `money-v10`) so installed copies pick up the new version.

The `?v=` number on the CSS and JS links in `index.html` (and in `sw.js`) should be raised together with `CACHE`, so a phone never mixes old and new files.
