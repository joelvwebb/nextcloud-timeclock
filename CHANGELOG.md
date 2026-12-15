# Changelog

## 1.2.0
- Kiosk (Nextcloud, desktop, Android): always a scrollable list of everyone; pick your name, enter your PIN (a PIN alone is no longer accepted; badge scans still are).
- One-tap clock in/out; **time-change requests** (missed or wrong punch) with manager approval; time-off requests from the kiosk.
- Nextcloud access is deny-by-default: only admins, the manager group and an optional employee group reach the back office; all admin changes are audited.
- Nextcloud 28–35 supported (APIs checked against the v35.0.4 source; not run on a live 35 server).
- Database backup/restore covers time-change requests. See docs/ACCESS-CONTROL.md.

## 1.1.0

* **Volunteer worker type** – hours tracked, never paid, no leave accrual, no time-off requests.
* **Pay type and FLSA status** are now separate choices: hourly or salary, non-exempt or exempt. Salaried non-exempt staff
  receive overtime on top of salary; exempt status requires salary. New *Pay class* column in payroll reports.

## 1.0.0

* **Nextcloud app** – web clock, public PIN station, 18 reports, full pay-rule engine, JSON backup/restore, CSV import,
  sync API.
* **Leave tracking** – per-employee rules for vacation, sick, personal, floating holiday and comp time (hourly,
  annual or lump-sum accrual, caps, carry-over, waiting period); gained / used / forfeited / balance in hours and days per
  leave year; used-only bereavement, jury duty and unpaid/FMLA.
* **Desktop app** (Windows `.exe`, Debian/Ubuntu `.deb`) – offline PIN station and admin UI, same engine and reports,
  sync with Nextcloud.
* **Android app** – PIN station / manager UI for Nextcloud in a kiosk-friendly shell.
