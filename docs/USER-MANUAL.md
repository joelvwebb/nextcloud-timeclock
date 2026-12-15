---
title: Time Clock for Nextcloud
subtitle: User manual — version 1.4
---

# About this manual

This manual covers **Time Clock for Nextcloud** version 1.4.3. It is written for three groups of readers:

| You are… | Read |
|---|---|
| **Staff** who clock in and out | Chapter 3 (The PIN station) — that is all you need |
| **Managers** who check timesheets and approve requests | Chapters 2–7 |
| **Administrators** who set the system up and run payroll | Everything, especially chapters 8–12 |

If you used **Timeclock MTS** before, start with chapter 1: it explains what changed and where everything went.

Words in **bold** are buttons, tabs or settings exactly as they appear on screen. "Setup → General" means: open the
**Setup** tab, then the **General** section.

# 1. Coming from Timeclock MTS

Time Clock for Nextcloud replaces Timeclock MTS. Everything you used day to day is still here, but it now runs on the
organisation's Nextcloud server instead of one Windows PC, so it works from any browser, tablet or phone.

## 1.1 The big differences

| | Timeclock MTS (old) | Time Clock for Nextcloud (new) |
|---|---|---|
| **Where it runs** | A Windows program, data in a Microsoft Access file (`.mdb`) on one PC or a network share | On the Nextcloud server. Open it in any web browser; a Windows/Linux desktop app and an Android tablet app are also available |
| **Where staff clock in** | At the PC running MTS | At the **PIN station**: any browser, a wall tablet, the Android app or the desktop app. Several stations can run at once |
| **How staff sign in** | Pick name, type password/PIN | Tap your name, type your PIN (or scan a badge). Coloured dots show at a glance who is in |
| **Seeing your own hours** | Ask a manager or use the MTS employee view | At the station: **My hours** — any period, scrollable, **Save as PDF** |
| **Managers** | Must be at the MTS PC with the administrator password | Log in to Nextcloud from anywhere. Access is controlled by Nextcloud accounts and groups |
| **Requests** | Time-off requests | Time-off requests **and** time-change requests (missed / wrong punch), both approved by a manager |
| **Reports** | Printed or exported from the PC | 18 reports in the browser: CSV (Excel), **PDF**, print, and **QuickBooks** export |
| **Backups** | Copy the `.mdb` file | Part of the server backup, plus **Data → Backup** (one JSON file) at any time |
| **Audit** | Limited | Every edit, deletion, setting change, import and export is logged with who did it and why |
| **Offline** | Yes (local program) | The web version needs the network. The desktop app works fully offline and syncs later |

## 1.2 Where did it go? (task finder)

| You want to… | In MTS you… | Now you… |
|---|---|---|
| Clock in / out | Picked your name at the MTS PC | Station: tap name → PIN → **Continue** → **Clock in / Clock out** |
| Switch job / task | Changed job at punch time | Station: **🔀 Switch job** |
| See your hours | Asked the office | Station: **📋 My hours & requests** |
| Request vacation / sick | Filled a request in MTS | Station: **🏖 Request time off** |
| Fix a forgotten punch | Asked a manager to edit it | Station: **✏️ Request time change** — a manager approves it |
| Add / edit an employee | Employee list | **People** tab → **+ Add** / **Edit** |
| Set someone inactive | Untick "active" | **People** → Edit → untick **Active**. Inactive people disappear from the station and lists |
| Edit a punch | Edit time entries | **Timesheet** tab → pick person and week → **Edit** (a reason is required and logged) |
| Approve time off | Approve request | **Time off** tab → **Approve** / **Deny** |
| Who is here now? | In/out board | Station dots, or the **Who's in** tab |
| Payroll hours | Run the pay-period report | **Reports** → *Payroll register* → **This pay period** → **Run** |
| Send hours to QuickBooks | Exported / retyped | **Reports** → **⬇ QuickBooks** (chapter 7.4) |
| Overtime, rounding, breaks | Settings | **Setup → Overtime, rounding & breaks** |
| Holidays | Holidays list | **Setup** → *Holidays* table |
| Vacation / sick accrual | Accrual settings | **People** → **Leave rules** on each person (chapter 6.3) |
| Lock a finished pay period | Close the period | **Setup → Pay periods & locking** → *Lock through* |
| Back up | Copy the `.mdb` | **Data → Backup** (and the nightly server backup) |

## 1.3 What was brought over from MTS

The MTS database was converted and imported on 15 December 2026. Imported:

* **Departments, jobs, shifts and holidays** (86 holidays).
* **306 employees** (17 deleted MTS employees with no time records were skipped), with department, shift, job, pay rate,
  hire date, active/inactive, worker type (paid or volunteer) and e-mail.
* **44,863 punches** — every MTS time entry — with job and note.
* **1,214 time-off records** (509 MTS requests plus vacation/sick/personal time entries turned into approved time off).
* **37 leave rules** from MTS accrual settings and **14 opening-balance adjustments**.

Deliberately **not** imported: Social Security numbers, birth dates, home addresses, phone numbers, MTS passwords,
bulletins and empty tables. Those stay only in the old MTS file.

## 1.4 Things to do after switching

1. **Give everyone their own PIN.** MTS stores PINs encrypted, so they could not be copied. Every imported person was
   given the same starting PIN. People can share a PIN (they pick their name first), but personal PINs are safer:
   set them in **People → Edit**.
2. **Check pay rates.** Some active paid staff had no pay rate in MTS. Use the **People** tab filters
   (*Worker / pay*) and sort by **Pay** to find them.
3. **Review flagged punches.** Punches longer than 16 hours were imported but marked *edited* so they show up in the
   **Exceptions & edits** report. MTS also contained a few punches dated in the future (typing mistakes in the old
   data): run the **Daily hours detail** report for next year to find and fix them.
4. **Link office staff to their Nextcloud logins** (People → Edit → *Nextcloud user*) if they should use the web clock.
5. **Keep the old MTS file** read-only for a year in case an old record needs checking, then archive it securely
   (it contains personal data).

# 2. The parts of the system

| Part | Who uses it | How to open it |
|---|---|---|
| **PIN station** (kiosk) | Everyone, to clock in/out | The station link from **Setup**, on a tablet, the Android app, or the desktop app's start screen |
| **Back office** | Managers, administrators, report users | Nextcloud → app menu → **Time Clock** (https://intranet.spcfriends.com) |
| **Desktop app** (Windows / Linux) | A station PC, or a manager who needs to work offline | Install `TimeClock-Setup-1.4.0.exe` or the `.deb`; syncs with Nextcloud |
| **Android app** | A wall tablet as station | Install the APK, paste the station link once |

The back office has these tabs (you only see the ones your role allows):

| Tab | What it is for |
|---|---|
| **Clock** | Clock yourself in/out from the browser (staff with web access) |
| **Timesheet** | One person's punches for a week or period; managers edit, add and delete punches here |
| **Time off** | Request time off; managers approve or deny requests and time-change requests |
| **Tips** | Tip diary (if used) |
| **Who's in** | Live board of who is clocked in |
| **Reports** | All reports, CSV / PDF / print / QuickBooks |
| **People** | Employees: details, PINs, pay, leave rules (administrators) |
| **Data** | Backup, restore, CSV import and export (administrators) |
| **Setup** | All settings, the station link, departments, jobs, shifts, holidays (administrators) |

## 2.1 Roles

| Role | Can do | Set in |
|---|---|---|
| **Administrator** | Everything | Nextcloud admins automatically; plus **Setup → General → Administrator users** or the *Extra admin group* |
| **Manager** | Edit punches, approve time off and time changes, run reports | **Setup → General → Manager group** |
| **Report-only** | Every report and Who's in; cannot change anything | **Setup → General → Report-only users / group** |
| **Employee (web)** | The web clock and their own timesheet | **Setup → General → Employee web-access group** |
| **Everyone else** | Only the PIN station (no Nextcloud account needed) | — |

People and groups are picked from lists of the server's Nextcloud accounts and groups: choose **+ Add a person…** and
remove someone with **×**.

# 3. The PIN station (for staff)

![The PIN station: names on the left, PIN pad on the right](screenshots/station-signin.png)

## 3.1 Clocking in and out

1. **Tap your name** in the list on the left. Scroll the list if needed; the page itself does not scroll.
2. **Type your PIN** on the pad on the right (or on a keyboard) and press **Continue**.
   If your organisation uses badges or key fobs, just scan it — no need to pick your name.
3. Press **Clock in** or **Clock out**. You see a confirmation, and the screen returns to the name list.

The dot next to each name shows the current status:

| Dot | Meaning |
|---|---|
| <span class="dot in"></span> green | Clocked in |
| <span class="dot out"></span> red | Clocked out |
| <span class="dot leave"></span> orange | On approved time off today (vacation, sick, personal…) |

Dots refresh every 30 seconds and right after every punch.

On a phone or narrow tablet the list and the PIN pad are stacked:

![Station on a phone](screenshots/station-mobile.png){.narrow}

## 3.2 The station menu

After your PIN you see your status and the menu:

![Station menu](screenshots/station-menu-new.png)

| Button | What it does |
|---|---|
| **Clock in / Clock out** | Records the punch with the server's time (the time on the tablet does not matter) |
| **🔀 Switch job** | Clocks out of the current job and into another in one step |
| **🏖 Request time off** | Ask for vacation, sick, personal or other leave. Your balance is checked; a manager approves it |
| **✏️ Request time change** | Forgot to punch, or punched wrong? Ask for the correction here; a manager approves it |
| **📋 My hours & requests** | Your hours, leave balances and the status of your requests |
| **Done** | Signs you out of the station (it also signs out by itself after a short time) |

Some buttons only appear if the administrator has switched them on (**Setup → Public PIN station**).

## 3.3 My hours

![My hours with a period picker, scrolling box and PDF](screenshots/station-my-hours.png)

* Choose the **Period**: this week, last week, this pay period, last pay period, this month, last month, this year, or
  **Custom dates**.
* You see totals (regular, overtime, time off, total), then **daily totals** and every **punch**. The box scrolls on
  its own, so long periods show completely.
* **⬇ Save as PDF** downloads a PDF of exactly what you see (on the Android tablet it is saved to *Downloads*).

# 4. Daily work for managers

## 4.1 Who's in

The **Who's in** tab lists everyone clocked in, since when, and how long they have been on the clock. **Clock out**
ends a punch for someone who forgot (the change is logged).

## 4.2 Timesheets and editing punches

![Timesheet](screenshots/admin-timesheet.png)

1. Open **Timesheet**, choose the person and the period.
2. **Edit** a punch to change its times or job, **+ Add punch** for a missing one, or delete a wrong one.
3. Every change asks for a **reason** (e.g. *forgot to clock out*). The punch is marked *edited* and the change is
   written to the audit trail.
4. **⬇ PDF** saves the timesheet as a PDF; **🖨 Print** prints it.

Punches in a **locked** period (see 8.4) cannot be changed until the lock date is moved back.

## 4.3 Approving requests

![Time change approvals](screenshots/admin-time-change-approvals.png)

Open **Time off**. Two lists wait for you:

* **Time-off requests** — check the dates and the balance shown, then **Approve** or **Deny**. Approving creates the
  leave hours on the timesheet automatically (marked VAC, SICK, PERS or OTH).
* **Time change requests** — the requested correction and the employee's reason. **Approve** applies it to the
  timesheet; **Deny** leaves the timesheet unchanged.

E-mail alerts for new requests can be switched on in **Setup → Email alerts**.

# 5. People

![People tab with search, filters and sortable columns](screenshots/people-filters.png)

## 5.1 Finding people

* **Search** looks in every column (name, e-mail, PIN, badge, department…).
* **Filters**: *Status* (active / inactive / everyone), *Department*, *Shift*, *Worker / pay*, *FLSA*,
  *Nextcloud login* (linked or not) and *PIN* (set or missing).
* **Click any column heading to sort**; click again to reverse. **Reset sort** returns to name order.
* The line *Showing X of Y* tells you how many match.

With **Hide inactive employees** switched on (Setup → General, on by default) the Status filter starts on *Active*.

## 5.2 Adding or editing a person

Press **+ Add** (or **Edit** on a row). The important fields:

| Field | Notes |
|---|---|
| **Name** | As it should appear on the station and in reports (and in QuickBooks, see 7.4) |
| **Nextcloud user** | Pick the person's Nextcloud account from the list if they should use the web clock or the back office. Leave on *none* for station-only staff. Picking an account fills in a blank name and e-mail. Accounts already linked to someone else are marked |
| **PIN** | 3–10 digits. Several people may share a PIN |
| **Badge / card / fob** | For barcode, magnetic-stripe or RFID readers. Must be unique |
| **Department, Shift, Default job** | Used by reports, shift differentials and the tardy report |
| **Worker type** | *Paid employee* or *Volunteer* (hours tracked, never paid, no leave accrual) |
| **Pay type, rate, salary** | Hourly or salary. Salaried non-exempt staff earn overtime on top of salary |
| **FLSA status** | *Non-exempt* (overtime) or *Exempt* (no overtime — requires Salary) |
| **Active** | Untick when someone leaves. Their history stays; they vanish from the station and pick lists |
| **Hire date** | Used for holiday eligibility and leave waiting periods |

## 5.3 Leave rules

Each person has a rule per leave type: press **Leave rules** on their row.

![Leave rules](screenshots/admin-leave-rules.png)

| Type | How it works |
|---|---|
| Vacation, Sick, Personal, Floating holiday, Comp time | Balance tracked. Accrual per hour worked, a fixed number of hours per year, or a lump sum (prorated in the first year); optional cap, carry-over and waiting period |
| Bereavement, Jury duty | Paid, no balance |
| Unpaid / FMLA | Tracked, unpaid |

Opening balances, corrections and cash-outs are entered as **Leave adjustments** (Setup tab; negative hours deduct).
The leave year starts on the date in **Setup → Holiday pay, minimums & leave math**.

# 6. Pay rules in short

| Rule | Setting (Setup) |
|---|---|
| Daily overtime after N hours, double time after M hours | *Overtime, rounding & breaks* |
| Weekly overtime after N hours (no double counting) | *Overtime, rounding & breaks* |
| 7th consecutive day overtime | *Overtime, rounding & breaks* |
| Overtime and double-time multipliers | *Overtime, rounding & breaks* |
| Rounding of punches (nearest / up / down, N minutes) | *Overtime, rounding & breaks* |
| Automatic unpaid break after N hours | *Overtime, rounding & breaks* |
| Pay period (weekly, biweekly, semi-monthly, monthly) and its start date | *Pay periods & locking* |
| Holiday premium, holiday eligibility, minimum / call-in hours | *Holiday pay, minimums & leave math* |
| Tardy grace minutes (0 = any lateness counts) | *Punching* |
| Early-punch restriction before shift start | *Punching* |

The full rules with worked examples are in `docs/PAY-AND-LEAVE-RULES.md`.

# 7. Reports

![Reports toolbar](screenshots/reports-toolbar.png)

## 7.1 Running a report

1. Open **Reports**, choose the **Report**.
2. Choose the dates, or press a quick button: **This pay period**, **Last pay period**, **This week**, **Last week**,
   **This month**, **Last month**, **Last 14 days**.
3. Optionally limit to one **Employee** or **Department**, then press **Run**.

## 7.2 The reports

| Report | Use it for |
|---|---|
| Payroll register (by pay code) | Payroll: regular, OT, DT, holiday, vacation, sick, personal, other — hours and pay per person |
| Payroll summary (hours & cost) | One line per person with totals and cost |
| Timecards (printable) | Signed timecards per person |
| Overtime analysis | Who is earning overtime and why |
| Holiday pay | Holiday hours and premiums |
| Leave balances | Gained, used and balance this leave year |
| Leave ledger by year | Gained / used / forfeited per leave year |
| Exceptions & edits | Edited, long, forced-overtime and flagged punches — review before payroll |
| Daily hours detail | Hours per person per day by pay code (also the basis of the QuickBooks export) |
| Detailed punchcard | Every punch with job and note |
| Attendance summary | Days worked, absences |
| Tardy / late arrivals | Late arrivals against shift start, after the grace period |
| Job cost / Department cost | Hours and cost by job or department |
| Who is in now | Snapshot of the in/out board |
| Missed punches | Punches left open too long |
| Tip diary | Tips (if used) |
| Audit trail | Every change: who, when, what, why |

## 7.3 Exporting

| Button | Gives you |
|---|---|
| **⬇ Export CSV (Excel)** | The table as a CSV file that opens in Excel or LibreOffice |
| **⬇ PDF** | A real PDF file (landscape automatically for wide reports), with page numbers and a totals row |
| **🖨 Print** | The browser's print dialog |
| **⬇ QuickBooks** | Payroll hours for QuickBooks (next section) |

## 7.4 QuickBooks export

![QuickBooks export](screenshots/reports-quickbooks.png)

Choose the pay period (e.g. **Last pay period**), press **⬇ QuickBooks** and pick a format:

| Format | For |
|---|---|
| **QuickBooks Desktop — timesheets (.iif)** | QuickBooks Desktop: *File → Utilities → Import → IIF Files*. Creates time entries per employee, per day, per payroll item, marked *use for payroll* |
| **Payroll hours per employee (.csv)** | QuickBooks Online Payroll, or to send to your accountant / payroll service. One row per person, one column per payroll item |
| **Daily hours by payroll item (.csv)** | Third-party import tools that need one line per person per day |

Before the first export, open **Setup → QuickBooks export**:

* **Payroll item names** must match the payroll items in QuickBooks **exactly** (e.g. *Hourly Rate*, *Overtime Rate*,
  *Vacation Hourly Rate*). Check them in QuickBooks under *Lists → Payroll Item List*.
* **Employee names**: *As entered here* or *Last, First*. The name must match the employee name in QuickBooks
  exactly; otherwise QuickBooks offers to create a new employee — cancel and fix the name instead.

Volunteers are left out. Salaried staff export overtime only (their salary covers the rest).
**Always try the first import on a backup copy of the QuickBooks company file.**

# 8. Setup (administrators)

## 8.1 General

Time zone, first day of the week, the access roles (chapter 2.1), whether employees can see their own reports,
auto-lock of the back office after idle minutes, and **Hide inactive employees**.

## 8.2 Punching

Notes, webcam photo, GPS location at punch, early-punch restriction, tardy grace period, and how long an open punch may
run before it is flagged as missed.

## 8.3 Overtime, rounding & breaks

See chapter 6.

## 8.4 Pay periods & locking

Pick the pay period type and an **anchor date** (the first day of any pay period). **Lock through**: punches on or
before this date can no longer be changed — set it after payroll is done.

## 8.5 Holiday pay, minimums & leave math; Time off

Holiday premium and eligibility, minimum paid hours, hours per workday (converts leave hours to days), the leave year
start, which weekdays count for time off, and time-off rules.

## 8.6 Email alerts

Send alerts to one or more addresses: on every punch, on new time-off requests, or when weekly hours exceed a limit.

## 8.7 Public PIN station

Switch the station on, set its title, and choose which buttons staff see (time off, time changes, tips, hours).
After saving, the **station link** appears at the top of Setup. Treat the link like a key:
**Regenerate link** if it leaks — every tablet then needs the new link.

## 8.8 Departments, jobs, shifts, holidays, messages

Tables at the bottom of Setup. Each list can be searched and sorted. Shifts can carry a pay differential (extra per hour).
*Punch messages* are shown to staff when they punch.

# 9. Data: backup, import, export

| Action | Where | Notes |
|---|---|---|
| **Backup** | Data → Backup | One JSON file with every table and the settings. Keep a copy after each payroll |
| **Restore — merge** | Data → Restore (*Merge*) | Adds what is missing, never duplicates (people match by name or Nextcloud login) |
| **Restore — replace** | Data → Restore | **Wipes everything first.** Only for disaster recovery |
| **Import from CSV** | Data → Import from CSV | Employees, punches, adjustments, holidays, jobs… Download a template for each type from the same screen |
| **Export tables** | Data → Export tables | Raw tables as CSV |

The server is also backed up nightly as part of the Nextcloud backup.

# 10. Desktop and Android apps

**Desktop app (Windows / Linux).** Install it, choose a local administrator password, and it opens on the PIN
station. The *Administrator* link (bottom right) opens the same back office. It works completely offline; to share data
with Nextcloud open **Nextcloud sync**, enter the server address, an administrator user name and an **app password**
(Nextcloud → Settings → Security → Devices & sessions), then **Test connection** and **Sync now**. Windows shows a
SmartScreen warning because the installer is not code-signed — choose *More info → Run anyway*.

**Android app.** Install the APK, paste the station link, choose *PIN station*, **Save**. Turn on *Kiosk lock* for a
wall tablet and protect the settings with a PIN. The app shows the server's station page, so it updates automatically
when the server is updated. PDFs and exports are saved to *Downloads*.

# 11. Troubleshooting

| Problem | What to do |
|---|---|
| **"Invalid PIN"** | Check the right name is selected. The person must be *Active*. After several wrong tries the station pauses for a short time — wait a minute. An administrator can reset the PIN in People → Edit |
| **A person is missing from the station** | They are inactive (People → Status filter *Inactive*) — tick **Active**. The station refreshes its list every 30 seconds |
| **The dots are the wrong colour** | Wait 30 seconds or reload the page. Orange only shows for *approved* time off that covers today |
| **Station page says it is disabled / link does not work** | Setup → Public PIN station must be ticked. If the link was regenerated, copy the new link to every tablet |
| **After an update the screen looks old or a button is missing** | Reload with **Ctrl + Shift + R** (Mac: Cmd + Shift + R). The site sits behind Cloudflare, which may keep old files for up to 4 hours; new versions use new file addresses, so a reload is normally enough |
| **"Could not load Time Clock: Error 500"** | A server error. Note the time and ask the administrator to check the Nextcloud log (Administration → Logging) |
| **"Restricted" page or HTTP 403 in the back office** | Your Nextcloud account has no Time Clock role. An administrator adds you in Setup → General |
| **Cannot save a PIN** | The PIN equals someone's badge code — choose another. (Shared PINs are fine.) |
| **Cannot save a badge** | Another person already has that badge code |
| **"Already linked" when choosing a Nextcloud user** | That login belongs to another employee. Unlink it there first |
| **Cannot edit a punch** | The date is on or before *Lock through* (Setup → Pay periods & locking) |
| **Someone forgot to clock out** | Run *Missed punches*, then fix it in Timesheet (or the employee sends a time-change request) |
| **Overtime looks wrong** | Check Setup → Overtime (daily vs weekly thresholds), the week start day, the person's FLSA status, and whether a holiday *counts toward OT* |
| **Leave balance looks wrong** | Check the person's Leave rules, hire date (waiting period), the leave year start, and Leave adjustments. The *Leave ledger* report shows every step |
| **Times are off by an hour** | Setup → General → Time zone (e.g. America/New_York) |
| **QuickBooks import creates new employees or items** | Names must match exactly. Fix the name format / payroll items in Setup → QuickBooks export, or rename in Time Clock |
| **Where did my PDF go?** | The browser's *Downloads* folder; on the Android tablet, the *Downloads* folder of the tablet |
| **Desktop app will not sync** | Use the `https://` address, an administrator account and an **app password** (not the normal password). Failed items are listed for review |
| **I deleted something by mistake** | Every deletion is in the *Audit trail* report. Records can be restored from a Data → Backup file or the server backup — ask the administrator |

## 11.1 For the server administrator

* App files: `/var/snap/nextcloud/current/nextcloud/extra-apps/timeclock`. Check the version with
  `sudo nextcloud.occ app:list | grep timeclock`.
* Errors: Nextcloud → Administration → Logging, or the Nextcloud log file, filtered for `timeclock`.
* Re-importing a backup/conversion from the command line (safe to repeat; shows what it would add first):
  `sudo nextcloud.occ timeclock:import FILE --dry-run`, then without `--dry-run`.
* Updating: install the new package, then `occ upgrade`; always raise the version number so Cloudflare serves the new
  files.

# 12. Glossary

| Term | Meaning |
|---|---|
| **Punch** | One clock-in with its clock-out |
| **Station** | The public PIN page used to clock in and out |
| **Pay period** | The period payroll is run for (weekly, biweekly…) |
| **Lock through** | Date up to which punches can no longer be changed |
| **FLSA exempt / non-exempt** | Whether the person can earn overtime under US federal law |
| **Volunteer** | Hours are tracked, never paid, no leave accrues |
| **Leave rule** | How a person earns a type of leave |
| **Adjustment** | A manual leave correction (opening balance, cash-out) |
| **IIF** | The import file format of QuickBooks Desktop |
| **Audit trail** | The log of every change |
