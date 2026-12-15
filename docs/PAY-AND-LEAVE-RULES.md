# Pay and leave rules

The Nextcloud app (PHP) and the desktop app (JavaScript) implement the same rules. Both run the shared test
fixtures in [`tests/fixtures/scenarios.json`](../tests/fixtures/scenarios.json), so they cannot drift apart.

## Hours and overtime

Evaluated per employee, per day and per week (week start and time zone come from Setup):

| Rule | Setting |
|---|---|
| Daily overtime after N hours, double time after M hours | `daily_ot1`, `daily_ot2` |
| Weekly overtime after N hours (hours already paid as daily OT are not paid twice) | `weekly_ot` |
| 7th consecutive day worked in a week paid as overtime | `seventh_day_ot` |
| Forced overtime punches (a manager marks a punch as overtime) | per punch |
| Rounding of punches (nearest / up / down, step in minutes) | `rounding_*` |
| Automatic unpaid break deduction after N hours | `break_after_hours`, `break_minutes` |
| Minimum paid / call-in hours per worked day | `min_paid_hours` |
| Shift pay differential (extra $/h for a shift, e.g. nights) | per shift |
| Salaried employees (weekly salary) and overtime-exempt employees | per employee |
| Pay periods: weekly, biweekly, semi-monthly, monthly, with anchor date | `pay_period`, `pay_anchor` |
| Period locking: punches on or before `lock_through` cannot be edited | `lock_through` |

## Holiday pay

* A holiday has a name, paid hours (default 8) and a flag "counts toward overtime".
* Eligibility: not marked "not eligible for holiday pay", not salaried, and (optionally) employed at least
  `holiday_min_days` days.
* Holiday hours are paid as regular hours; if the employee **works** the holiday, the worked hours are paid with the
  premium `holiday_mult` (e.g. 1.5) shown separately as *holiday premium $* in the payroll register.

## Leave tracking (vacation, sick, personal, floating, comp, …)

Each tracked type has its own rule **per employee** (People → *Leave rules*, or CSV import):

| Field | Meaning |
|---|---|
| Method `hourly` | hours earned per hour worked (e.g. `0.0385` ≈ 80 h per year at full time) |
| Method `annual` | a fixed number of hours per year, accrued evenly every day |
| Method `grant` | a lump sum credited at the start of each leave year; the first one is prorated by the days remaining in the year |
| Cap | maximum balance; accrual beyond it is recorded as *forfeited* (0 = no cap) |
| Carry-over | at the leave-year boundary: `0` carry everything, `-1` use-it-or-lose-it, `N` carry at most N hours |
| Waiting period | days after hire (or first activity) before anything accrues |

The **leave year** starts on the date in Setup (`leave_year_start`, default `01-01`). **Hours per day**
(`hours_per_day`, default 8) converts hours to days everywhere.

Tracked types: **Vacation, Sick, Personal, Floating holiday, Comp time**. Comp time is *earned* with a positive
adjustment (for example hours worked on a weekend) and *used* through an approved request.
Used-only types: **Bereavement, Jury duty** (paid, no balance) and **Unpaid / FMLA** (unpaid, no punches created).

For every type, employee and leave year the ledger records:

* **Opening** – carried in from the last year
* **Gained** – accrual + lump-sum grants + positive adjustments
* **Used** – approved leave (taken and scheduled) + negative adjustments (cash-outs)
* **Forfeited** – lost to caps and carry-over limits
* **Closing balance**, also in days

Approved leave is turned into punches (`source = timeoff`), so it appears on timesheets and is paid in the payroll
register under VAC / SICK / PERS / OTH (floating, comp, bereavement, jury). Leave that is still in the future counts
as *scheduled*; requests that are not yet decided count as *pending*. A new request is refused if
`balance − pending − scheduled` is smaller than the hours requested.

Reports: **Leave balances** (this leave year, one row per employee and type) and **Leave ledger by year**.

## Known simplifications

* Job-specific pay rates are not supported (one rate per employee, plus shift differentials).
* The leave engine accrues per calendar day; there is no "accrue only on pay-period boundaries" option.
* Holiday on a day with approved leave: the holiday takes precedence, the leave request skips holiday dates.
