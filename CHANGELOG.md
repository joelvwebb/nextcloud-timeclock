# Changelog

## 1.4.4
- **New Statements tab – one page per employee.** Tick any number of people (or filter by department, include inactive), pick the dates, and press *Build statements*. Each person gets their own page with regular / overtime / double-time / holiday / time-off hours, daily totals, optionally every punch, and a **time-off table: leave gained, used and balance (hours and days) plus pending/scheduled** for vacation, sick, personal and every other tracked type, as of the period end. **Print** puts one person per page; **PDF (all)** saves one file with a page break between people. Report-only users can use it; everyone else, when "employees may view their own reports" is on, sees only their own statement. Works in the Nextcloud app and the desktop app (new `GET /api/statements`). Pay and cost are not shown on statements.
- **Who's in → Clock in:** administrators and managers get a *Clock in* button on every person who is out (choose the job, add a note), next to the existing *Clock out*.
- **Scrolling / Back fixes:** on the PIN station the "My hours" page no longer traps scrolling in an inner box, and every sub-screen has a *← Back* bar pinned at the top. The signed-in Nextcloud page's scroll area now always has a bounded height so long timesheets and reports scroll.

## 1.4.3
- **Setup → General (access):** administrator users and report-only users are picked from the server's active Nextcloud accounts (shown with their Time Clock name) instead of typing user ids; remove someone with ×. The admin, manager, report-only and employee groups are picked from a list of Nextcloud groups with member counts. Existing settings are kept (ids that no longer match an account are marked "not found"). The desktop app keeps plain text fields.

## 1.4.2
- **Shared PINs:** several people may now use the same PIN (the station always asks for the name first, so each person still signs in as themselves). Badge / card codes stay unique, because a badge scan signs in without a name, and a PIN may not equal someone's badge code.
- CSV imports that refer to an employee by PIN only match when exactly one person has that PIN (otherwise use the name).

## 1.4.1
- **People → Edit:** the Nextcloud user is now picked from a drop-down of the server's accounts (display name and user id; disabled accounts and accounts already linked to someone else are marked). Picking an account fills in a blank name and email. One account can no longer be linked to two people.
- **Import (merge) is safer to repeat:** an employee already present is recognised by Nextcloud user id *or* name (case and extra spaces ignored), so re-importing after linking people to logins no longer duplicates them and their punches. `occ timeclock:import --dry-run` now shows exactly what would be added (with employee names) without changing anything.

## 1.4.0
- **People tab:** search box, click any column to sort, and filters for status (active / inactive / everyone), department, shift, worker/pay type, FLSA status, Nextcloud login and PIN. More columns: email, shift, default job, FLSA, hire date. Every setup list (jobs, shifts, holidays, …) can now be searched and sorted.
- **Hide inactive employees** (Setup → General, on by default): inactive people are left out of pick lists, reports and Who's in. They never appear on the PIN station.
- **PIN station:** names on the left, PIN pad on the right (stacked on phones), so the page no longer needs scrolling. A coloured dot shows each person's status: green = clocked in, red = clocked out, orange = approved time off today. Dots refresh every 30 seconds and right after each punch.
- **PIN station "My hours":** choose the period (this/last week, this/last pay period, this/last month, this year or any dates); totals, daily hours and punches scroll inside their own box; **Save as PDF**.
- **PDF export** built in (no print dialog needed): reports and timesheets in the web app and desktop app, and "My hours" at the station. Works in the Android app too (saved to Downloads).
- **QuickBooks export** (Reports → ⬇ QuickBooks): QuickBooks Desktop timesheets (.iif), payroll hours per employee (.csv) for QuickBooks Online Payroll or an accountant, or daily hours by payroll item (.csv). Payroll item names and name format are set under Setup → QuickBooks export. Volunteers are skipped; salaried staff export overtime only.
- Fix: the word "null" no longer appears above the tabs (1.3.1).

## 1.3.1
- The word "null" no longer shows above the tabs (and on the Punches view and setup lists): empty parts are skipped instead of printed.

## 1.3.0
- Version bump: named admin users, report-only role, MTS converter, Nextcloud 28–35.

## 1.2.3
- Public PIN station renders as a plain page (no Nextcloud guest frame); clock and heading sizes scale to the screen.

## 1.2.2
Fixes found running on a live Nextcloud 35.0.4 server:
- Every data request failed with error 500 ("Could not load Time Clock"): on Nextcloud 35 the query builder returns a parameter object instead of a string, which `Repo::param()` rejected.
- Setup page printed "[object HTMLDivElement],…" instead of the settings sections, hiding the PIN station checkbox and Save button.
- Pages taller than the window could not scroll; the app now has its own scrolling area.
- Tardy grace setting now says 0 = off.
- Bump the version for every release: Nextcloud's script URLs only change with the version, so proxies such as Cloudflare otherwise keep serving the old JavaScript.

## 1.2.0
- Kiosk (Nextcloud, desktop, Android): always a scrollable list of everyone; pick your name, enter your PIN (a PIN alone is no longer accepted; badge scans still are).
- One-tap clock in/out; **time-change requests** (missed or wrong punch) with manager approval; time-off requests from the kiosk.
- Nextcloud access is deny-by-default: only admins, the manager group and an optional employee group reach the back office; all admin changes are audited.
- Named administrator users and a report-only role (users or group); Setup warns about unknown user ids.
- `tools/mts_convert.py` converts a Time Clock MTS database to an importable backup.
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
