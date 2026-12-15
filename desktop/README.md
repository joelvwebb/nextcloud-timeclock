# Time Clock – desktop app

Electron app for Windows and Linux: a complete offline time clock that syncs with the Time Clock app for Nextcloud.

* **PIN station** is the home screen (keyboard or touchscreen keypad, badge/RFID readers that type, optional name list,
  webcam photo, notes, time-off requests, tips, hours and leave balances).
* **Administrator** (local password) opens the full manager UI: timesheets with audited edits, time off and leave
  tracking for vacation, sick, personal, floating, comp, bereavement, jury and unpaid leave, tips, who's in, 18 reports with
  CSV/PDF export, people and leave rules, backup/restore and CSV import, setup, and Nextcloud sync.
* The engine in `src/` is a JavaScript port of the PHP server logic and is checked against the same fixtures
  (`../tests/fixtures/scenarios.json`).

```bash
npm install
npm test                  # 41 shared scenarios + engine tests
npm start                 # run
npm run dist:linux        # dist/*.deb
npm run dist:win          # dist/*.exe
node scripts/seed-demo.js my-demo.json    # demo data; view it with: node src/devserver.js my-demo.json 8877
```

Data is stored in a single JSON file (Electron `userData`, or `TIMECLOCK_DATA_DIR`), written atomically, with a daily
backup. Sync is described in [../docs/SYNC.md](../docs/SYNC.md).

Security: the renderer is sandboxed (`contextIsolation`, no Node), requests go through a small IPC bridge, administrator
routes need a session (30 minutes), PIN attempts are throttled, and the Nextcloud app password is kept in the OS keyring
when available. The installers are not code-signed.
