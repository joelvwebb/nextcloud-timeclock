# Time Clock for Nextcloud

> **User manual:** [PDF](docs/Time-Clock-User-Manual.pdf) · [online version](docs/USER-MANUAL.md) — using the station, managing time, reporting, QuickBooks export, troubleshooting, and a guide for people coming from Timeclock MTS.

A full employee time clock for **Nextcloud**, with a **desktop app** (Windows `.exe`, Debian/Ubuntu `.deb`) that works
completely offline and syncs with it, and an **Android app**. Modelled on the feature set of
[Time Clock MTS](https://www.timeclockmts.com/) and adapted to Nextcloud.

| Part | Folder | What it is |
|---|---|---|
| Nextcloud app | [`nextcloud-app/timeclock`](nextcloud-app/timeclock) | The server: web clock, public PIN station, reports, pay rules, leave tracking, sync API (PHP 8, Nextcloud 28–35, no build step) |
| Desktop app | [`desktop`](desktop) | Electron app with the same screens and the same pay/leave engine working offline; syncs with Nextcloud |
| Android app | [`android`](android) | Kotlin shell for the PIN station (kiosk tablets) or the manager UI |
| Tests | [`tests`](tests) | Shared pay/leave scenarios run by both the PHP and the JavaScript engine |

![PIN station: scrollable name list, then PIN](docs/screenshots/station-name-selected.png)
![Station menu](docs/screenshots/station-menu.png)
![Request a time change](docs/screenshots/station-time-change.png)
![Managers approve time changes](docs/screenshots/admin-time-change-approvals.png)

## Features

**Punching** – web clock, public PIN / badge / RFID-keyboard station, tap-your-name list, job switching, notes, admin
messages, early-punch restriction, optional webcam photo and GPS, punches to the second, who's-in board with forced
clock-out.

**Pay rules** – daily overtime and double time, weekly overtime, 7th-day overtime, forced overtime, rounding, automatic
break deduction, minimum / call-in hours, shift differentials, salaried and exempt staff, weekly/biweekly/semi-monthly/
monthly pay periods, period locking, holidays with eligibility rules and premium pay.

**Worker types** – hourly or salary, **FLSA exempt or non-exempt** (salaried non-exempt staff get overtime on top of
salary; exempt requires salary), and **volunteers**: hours are tracked but never paid, and they accrue no vacation, sick
or other leave. See [docs/PAY-AND-LEAVE-RULES.md](docs/PAY-AND-LEAVE-RULES.md).

**Leave tracking** – every employee has a rule per leave type and the app tabulates, per leave year, hours **and days**
*gained*, *used*, *forfeited* and *balance*:

| Type | Behaviour |
|---|---|
| Vacation, Sick, Personal, Floating holiday, Comp time | Tracked with a balance. Accrual: per hour worked, fixed hours per year, or lump-sum grant (prorated for the first year); balance cap; carry-over (all / none / up to N hours); waiting period; opening balances, comp-time earned and cash-outs as adjustments |
| Bereavement, Jury duty | Paid, used-only (no balance) |
| Unpaid / FMLA | Used-only, unpaid |

Time-off requests come from the PIN station or the web, are checked against balance − pending − scheduled, and approved
requests create the punches so everything lands on timesheets and payroll (VAC / SICK / PERS / OTH).
Details and the exact maths: [docs/PAY-AND-LEAVE-RULES.md](docs/PAY-AND-LEAVE-RULES.md).

**Who can do what (Nextcloud):** only administrators, the manager group and an optional employee group reach the back office; everyone else uses the kiosk. See [docs/ACCESS-CONTROL.md](docs/ACCESS-CONTROL.md).

![Employee pay type](docs/screenshots/admin-employee-pay-type.png)

![Leave balances report](docs/screenshots/report-leave-balances.png)

**Employee statements** – a *Statements* tab builds one printable page per person (hours, overtime, and vacation / sick / personal time gained, used and remaining) for any selection of staff, as paper or a single PDF.

**Reports (18)** – payroll register (by pay code) and summary, timecards, overtime analysis, holiday pay, leave balances,
leave ledger by year, exceptions & edits, daily detail, punchcard, attendance, tardy, job cost, department cost, who's
in, missed punches, tip diary, audit trail. Every report exports to **CSV (Excel)**, a real **PDF** file and **Print**; payroll hours export to **QuickBooks** (Desktop .iif or CSV).

![Payroll register](docs/screenshots/report-payroll-register.png)

**Import / export** – full JSON backup and restore (shared between the Nextcloud and desktop apps), CSV import with
templates for employees, leave rules, punches, adjustments, holidays, jobs, departments, shifts and tips, CSV export of
every table. See [docs/DATA-IMPORT-EXPORT.md](docs/DATA-IMPORT-EXPORT.md).

**Also**: tips diary, email alerts (server), roles through Nextcloud groups, audit trail, server-side time.

## Install

### Nextcloud app

```bash
cp -r nextcloud-app/timeclock /var/www/nextcloud/apps/
chown -R www-data:www-data /var/www/nextcloud/apps/timeclock
sudo -u www-data php /var/www/nextcloud/occ app:enable timeclock
```

Open **Time Clock** in Nextcloud → **Setup** → enable the public PIN station and copy the station link.
More: [nextcloud-app/timeclock/README.md](nextcloud-app/timeclock/README.md).

### Desktop app

Download the installer from the releases page (or build it, below).

```bash
sudo apt install ./nextcloud-timeclock-desktop_1.3.0_amd64.deb      # Debian / Ubuntu
```

Windows: run `TimeClock-Setup-1.3.0.exe`. The installers are **not code-signed**, so Windows SmartScreen shows a warning
that you have to confirm.

First start: the app asks you to choose an **administrator password** (local to that computer) and then shows the
**PIN station** – a kiosk screen for employees. The *Administrator* link at the bottom opens the full manager UI
(timesheets, time off, tips, who's in, reports, people, data, setup). Data lives in one JSON file in the user-data folder
(*menu → Open data folder*), with an automatic daily backup.

![Desktop admin](docs/screenshots/admin-timesheet.png)

#### Connect it to Nextcloud

Create an **app password** for a Nextcloud administrator, open **Nextcloud sync** in the desktop app and enter server,
user and app password. Everything you do offline is queued and uploaded when you are online; the server's data is
downloaded after the first sync. Details: [docs/SYNC.md](docs/SYNC.md).

![Sync](docs/screenshots/admin-sync.png)

### Android app

A kiosk-friendly shell around the Nextcloud app: set the station address once, choose *PIN station* (employees punch) or
*Admin* (manager UI with Nextcloud login), optionally pin the screen and protect the settings with a PIN. Camera
(punch photo), GPS, CSV/JSON file import, CSV/JSON export to Downloads and Print/PDF work inside the app.
See [android/README.md](android/README.md).

## Build from source

```bash
# desktop (Node 18+)
cd desktop && npm install
npm test                  # pay/leave fixtures + engine tests
npm start                 # run the app
npm run dist:linux        # dist/*.deb
npm run dist:win          # dist/*.exe  (NSIS installer; builds on Linux without Wine)

# android (Android SDK + Gradle 8.7, JDK 17)
cd android && gradle assembleDebug

# Nextcloud app tests (PHP 8.3, no Nextcloud needed)
php tests/php/run.php
```

The UI (`nextcloud-app/timeclock/js/*.js` and `css/style.css`) is shared: `npm run prepare-ui` copies it into the desktop
app, so web, desktop and Android always show the same screens. GitHub Actions ([`build.yml`](.github/workflows/build.yml))
runs the tests and builds the `.deb`, `.exe` and debug `.apk`.

## How well is it tested?

* 41 shared pay/leave scenarios (including a daylight-saving week) pass on **both** the PHP and the JavaScript engine.
* 15 desktop engine tests: admin lock, PIN throttling, time off, manager edits and locks, all reports, backup/restore,
  CSV import, sync against a mock server (offline queue, id remapping, retries, idempotency).
* The packaged Linux app was launched and its IPC bridge and admin lock were checked.
* **Not yet verified:** the PHP app inside a real Nextcloud (migration, controllers, real basic-auth sync), the Windows
  installer on Windows, and the Android app (no Android SDK was available to compile it). Please try these on a test
  instance first.

## Not included / differences from Time Clock MTS

* No fingerprint-scanner drivers (keyboard-style barcode, magstripe and RFID readers work).
* No direct payroll-package connectors – export CSV instead.
* Desktop app does not send email alerts (the server does); replace-restore is disabled while connected to Nextcloud.
* Sync is last-writer-wins per record.
* One pay rate per employee (plus shift differentials); no per-job rates.
* The Android app needs a connection to the server; it shows a "no connection" screen and retries automatically.
  Use the desktop app where offline punching is required.

## Screenshots

| | |
|---|---|
| ![](docs/screenshots/station-pin.png) PIN station | ![](docs/screenshots/station-hours.png) Employee hours & balances |
| ![](docs/screenshots/admin-timeoff-leave-cards.png) Time off with leave balances | ![](docs/screenshots/admin-leave-rules.png) Per-employee leave rules |
| ![](docs/screenshots/report-leave-ledger.png) Leave ledger by year | ![](docs/screenshots/report-overtime.png) Overtime analysis |
| ![](docs/screenshots/admin-data.png) Backup, import and export | ![](docs/screenshots/admin-setup.png) Setup |

Screenshots show the shared UI served by the desktop engine with demo data; they are not from a live Nextcloud server.

## License

[AGPL-3.0-or-later](LICENSE)
