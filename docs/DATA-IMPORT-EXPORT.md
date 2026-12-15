# Import and export

**Data → Backup** writes one JSON file with every table and the settings (format shared by the Nextcloud app and the
desktop app, so a backup made in one can be restored in the other). *Merge* adds what is missing and never duplicates (people are matched by Nextcloud login **or** name, so it is safe to repeat; `occ timeclock:import FILE --dry-run` shows what would be added);
*Replace* wipes first.

**Data → Import from CSV** accepts a CSV saved from Excel. The first row holds column names (case-insensitive; spaces
and underscores are equal). Re-importing is safe: existing rows are updated or skipped. Download a template for every
type from the same screen.

| Type | Columns |
|---|---|
| employees | `name, uid, email, pin, badge, department, shift, job, hourly_rate, salaried, weekly_salary, ot_exempt, no_holiday, active, hire_date` plus optional leave columns `<type>_<field>` where type is vacation, sick, personal, floating or comp and field is `method, rate, annual, cap, carry, wait_days` (e.g. `vacation_method, vacation_annual, personal_method`) |
| leave_rules | `employee, type, method, rate, annual, cap, carry, wait_days` |
| adjustments | `employee, type, date, hours, note` — type is any leave type; negative hours deduct (cash-out), positive hours add (opening balance, comp time earned) |
| punches | `employee, clock_in, clock_out, job, note` — dates `YYYY-MM-DD HH:MM` or `MM/DD/YYYY h:mm AM` |
| holidays | `date, name, hours, affects_ot` |
| jobs / departments / shifts / tips | see the templates |

**Export**: every report has *Export CSV* and *Print / PDF*; **Data → Export tables** exports the raw tables.
