# Time Clock for Nextcloud

Employee time clock app for Nextcloud 28–32, modelled on the feature set of Time Clock MTS
(timeclockmts.com), adapted to a web/Nextcloud setting. No build step: PHP backend plus vanilla JS.

## Install

```bash
cp -r timeclock /var/www/nextcloud/apps/        # or your apps-extra directory
chown -R www-data:www-data /var/www/nextcloud/apps/timeclock
sudo -u www-data php /var/www/nextcloud/occ app:enable timeclock
```

Open **Time Clock** from the Nextcloud menu. Nextcloud admins are Time Clock admins.
Go to **Setup**, tick *Enable the public PIN station page*, save, and copy the station link.

## Public PIN station (no login)

`https://your-nextcloud/index.php/apps/timeclock/station/<secret-token>`

Put it on a tablet or shared PC. An employee types a **PIN** (or scans a **badge / card / RFID fob** with a
keyboard-style reader) and can:

- clock in / out (one tap), switch jobs, add a note
- request time off, cancel a pending request
- enter tips
- see this week's hours, overtime, vacation/sick balances, recent punches, and request status
- read admin messages left for them

Options: a tap-your-name list (with or without PIN), webcam photo capture at clock-in, GPS capture,
required notes, early-punch restriction. The link token is secret and can be regenerated. PIN attempts are
rate-limited and brute-force throttled by Nextcloud. The page auto-returns to the PIN screen after 90 s idle.

## Features

| Area | What's included |
|---|---|
| Punching | Web clock, public PIN/badge station, job/task tracking and mid-day job switch, notes, admin punch messages, early-punch restriction, optional photo + GPS, punches to the second |
| Pay rules | Daily OT and double time, weekly OT, 7th-day OT, forced OT punches, rounding (nearest/up/down), automatic break deduction, holidays (optionally counting toward OT), salaried/exempt employees, shift pay differentials |
| Time off & leave tracking | Per-employee rules for vacation, sick, personal, floating holiday and comp time (hourly accrual, fixed annual accrual, or lump-sum grant; caps; carry-over; waiting period), gained / used / forfeited / balance in hours **and** days per leave year, used-only tracking for bereavement, jury duty and unpaid/FMLA, requests from web or station, approve/deny, approved requests auto-create punches, balance checks that include pending and scheduled leave |
| Tips | Cash/card tips, tips paid out, tip diary per employee |
| Worker types | Hourly or salary, FLSA exempt / non-exempt (salaried non-exempt get overtime on top of salary), volunteers (hours tracked, unpaid, no leave) |
| People | Departments, shifts, jobs, PINs, badge codes, link to Nextcloud users, import all users, auto-enroll |
| Management | Who's in now (with force clock-out), timesheet editing with required reason, add/edit/delete punches |
| Reports | 18 reports: payroll register and summary, timecards, overtime, holiday pay, leave balances and per-year leave ledger, exceptions, daily detail, punchcard, attendance, tardy, job and department cost, who's in, missed punches, tips, audit trail. CSV export (opens in Excel) and Print/PDF |
| Data | Full JSON backup/restore, CSV import for employees, leave rules, punches, adjustments, holidays, jobs, departments, shifts and tips, CSV templates |
| Companion apps | Desktop app (Windows/Linux, offline, syncs with this app) and Android app (PIN station or manager UI) – see the repository README |
| Security | Roles via Nextcloud groups (admin / manager / employee), full audit trail of punches and edits, server-side time only, idle auto-lock, employees see only their own data |
| Alerts | Email on clock in/out, new time-off requests, weekly hours exceeded (uses Nextcloud's mail settings) |

## Roles

- **Admin**: Nextcloud admins, plus members of the optional *admin group* setting.
- **Manager**: members of the *manager group* setting. Can see everyone, edit times, approve time off, run reports.
- **Employee**: everyone else; sees their own clock, timesheet, time off, tips and reports.

## Not included (differences from the Windows product)

- No fingerprint scanner driver support (browsers can't talk to those). Badge/RFID/barcode readers that
  act as keyboards work in the PIN field.
- No direct payroll-package connectors; use the CSV export (choose the report, export, import into your payroll).
- No Windows desktop client or SQL Server/MySQL switch: data lives in Nextcloud's own database.
- Time is always the Nextcloud server's clock (equivalent to "internet time security").
- No employee scheduling/rostering (the original product doesn't have it either; it has shift tracking).

## Notes

- Set the time zone in Setup if different from the server's; all daily/weekly overtime boundaries use it.
- Reports compute on demand and are intended for small to mid-size teams (hundreds of employees).
- Table names are prefixed `tc_`. Uninstalling doesn't drop the tables automatically.
