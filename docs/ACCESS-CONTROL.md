# Access control (Nextcloud app)

The back office is **deny-by-default**. Being a Nextcloud user is not enough.

| Who | Gets | How |
|---|---|---|
| Nextcloud administrators, users listed under **Administrator users**, and members of the optional **Extra admin group** | Everything: settings, employees, pay rules, imports, backups, sync, reports, approvals | Automatic / Setup → Access |
| **Manager group** | Edit punches, approve time off and time changes, run reports. Cannot change settings, master data, imports/backups | Setup → Access |
| **Report-only users** (Setup → Access: user ids, or a report group) | Every report (including audit) and the live Who's in board. Read-only: no clock, no edits, no settings | Setup → Access |
| **Employee web-access group** (optional) | The web clock for their own time only | Setup → Access |
| Everyone else | No access to the web app or its API (HTTP 403 and a "restricted" page) | Use the kiosk |

Staff do not need a Nextcloud account at all: the public kiosk (`/apps/timeclock/station/<token>`) authenticates every action
by the selected name plus PIN (or a badge scan), is rate limited and brute-force protected.

Auto-enrol is **off** by default; when on, only users in the employee group get an employee record.

Every change to settings, employees, pay/leave rules, holidays, jobs, imports and exports is written to the audit log with the acting user.
Desktop app: the local administrator password plays the same role as the admin; the kiosk screen never exposes back-office functions.

Add individual people by typing their Nextcloud user ids, separated by commas, in *Administrator users* or *Report-only users*. Saving warns about ids that don't match an account. Nextcloud ids are case sensitive.

## Keeping real data out of git
Imported production data (e.g. from Time Clock MTS) is written outside the repository and `*.mdb`, `timeclock-import*.json`, `pins.csv` and `mts-import-output/` are git-ignored; a pre-commit hook also refuses them.
