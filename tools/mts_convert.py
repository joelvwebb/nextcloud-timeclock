#!/usr/bin/env python3
"""Convert a Time Clock MTS Access database (.mdb) into a Time Clock for Nextcloud backup file.

    pip install access-parser
    python3 tools/mts_convert.py timeclock.mdb OUTPUT_DIR [--tz America/New_York]

Writes OUTPUT_DIR/timeclock-import.json (import in Data -> Restore, mode "merge"), pins.csv (NEW PINs: MTS PINs are
encrypted and cannot be recovered) and report.txt. The output contains personal data: keep it private.
SSNs, birth dates, addresses and phone numbers are deliberately NOT copied.
"""
import csv, datetime as D, json, os, secrets, sys
from collections import Counter, defaultdict
from zoneinfo import ZoneInfo
from access_parser import AccessParser

src, out = sys.argv[1], sys.argv[2]
tz = ZoneInfo(sys.argv[sys.argv.index('--tz') + 1] if '--tz' in sys.argv else 'America/New_York')
os.makedirs(out, exist_ok=True)
db = AccessParser(src)

def rows(name):
    d = db.parse_table(name)
    n = len(next(iter(d.values()))) if d else 0
    return [{k: v[i] for k, v in d.items()} for i in range(n)]

def ts(s):  # naive local MTS time -> epoch (rounded to the second; Access stores fractions)
    return round(D.datetime.fromisoformat(str(s)).replace(tzinfo=tz).timestamp())

def ymd(s): return str(s)[:10]
log = []
note = log.append
LEAVE = {1: 'vacation', 2: 'sick', 3: 'personal', 0: 'unpaid'}  # time-off REQUEST classes
ENTRY_LEAVE = {1: 'vacation', 2: 'sick', 3: 'personal'}   # time ENTRY classes (0 = ordinary work)
DEFAULT_PIN = sys.argv[sys.argv.index('--default-pin') + 1] if '--default-pin' in sys.argv else '1986'
cfg = rows('tblSettings')[0]

T = {k: [] for k in ['departments', 'jobs', 'shifts', 'holidays', 'employees', 'leave_rules', 'timeoff', 'punches', 'adjustments']}
for r in rows('tblDepartments'): T['departments'].append({'id': r['lngID'], 'name': r['strName'].strip()})
for r in rows('tblJobs'):
    T['jobs'].append({'id': r['lngID'], 'code': str(r['lngCode']), 'name': r['strName'].strip(), 'active': int(not r['blnDisabled'] and not r['blnDeleted'])})
for r in rows('tblShifts'):
    T['shifts'].append({'id': r['lngID'], 'name': r['strName'].strip(), 'start_time': '%02d:%02d' % (r['bytHourStart'], r['bytMinuteStart']),
                        'end_time': '%02d:%02d' % (r['bytHourEnd'], r['bytMinuteEnd']), 'pay_diff': 0})
    if abs(r['dblLoading'] - 1) > 1e-9: note(f"Shift '{r['strName']}' has a pay loading of {r['dblLoading']}: set its differential by hand.")
for r in rows('tblHolidays'):
    T['holidays'].append({'id': r['lngID'], 'date': '%04d-%02d-%02d' % (r['lngYear'], r['lngMonth'], r['lngDay']), 'name': r['strName'].strip(),
                          'hours': r['dblCreditedHours'], 'affects_ot': int(bool(cfg['blnHolidaysEffectOvertime']))})

times = defaultdict(list)
for r in rows('tblTimes'): times[r['lngEmployeeID']].append(r)
etypes = {r['lngID']: r for r in rows('tblEmploymentTypes')}
emps = rows('tblEmployees')
keep = [e for e in emps if not e['blnDeleted'] or times.get(e['lngID'])]
note(f"Employees in MTS: {len(emps)}; imported: {len(keep)} (skipped {len(emps)-len(keep)} deleted employees with no time records).")
names = Counter(e['strFullName'].strip().lower() for e in keep)
used_pins, roster = set(), []
def newpin():
    while True:
        p = '%04d' % (1000 + secrets.randbelow(9000))
        if p not in used_pins: used_pins.add(p); return p
def rule(typ, emp, et, pre, kind):
    if not (emp['blnAccrueVacations'] if kind == 'vacation' else emp['blnAccrueSickLeave']) or not et: return None
    amt, every, unit = et['sng%sAccrue' % pre], et['sng%sAccrueEvery' % pre], et['byt%sAccrueUnit' % pre]
    if not amt or not every: return None
    carry = 0 if et['bln%sCarryOverBalance' % pre] else -1
    cap = et['sng%sAccrueLimit' % pre] if et['bln%sAccrueLimit' % pre] else 0
    if unit == 0:
        if amt / every > 1: return None
        return {'method': 'hourly', 'rate': round(amt / every, 6), 'annual': 0, 'cap': cap, 'carry': carry}
    return {'method': 'annual', 'rate': 0, 'annual': round(amt / every * 52, 2), 'cap': cap, 'carry': carry}

for e in keep:
    i = e['lngID']; name = e['strFullName'].strip()
    if names[name.lower()] > 1: name += f' (MTS #{i})'
    et = etypes.get(e['lngEmploymentType']); active = int(not e['blnDisabled'] and not e['blnDeleted'])
    vol = int(e['lngEmploymentType'] == 1)
    sal = int(e['bytPaymentBasis'] == 2 and not vol)
    emp = {'id': i, 'uid': '', 'name': name, 'email': e['strEmailAddress'].strip() if '@' in (e['strEmailAddress'] or '') else '', 'pin': '', 'badge': '',
           'department_id': e['lngDepartmentID'] or 0, 'shift_id': e['lngShiftID'] or 0, 'job_id': 0,
           'hourly_rate': 0 if sal else round(e['dblNormalRatePerHour'], 2), 'salaried': sal, 'weekly_salary': round(e['dblSalaryPerPeriod'], 2) if sal else 0,
           'ot_exempt': int(sal and bool(e['blnDoNotPayOvertime'])), 'volunteer': vol, 'active': active,
           'hire_date': ymd(e['datHired']) if e['datHired'] else '', 'no_holiday': int(not e['blnCreditPaidHolidays'])}
    if vol: emp.update({'hourly_rate': 0, 'salaried': 0, 'weekly_salary': 0, 'ot_exempt': 0})
    emp['pin'] = DEFAULT_PIN; roster.append((name, emp['pin'], active))
    T['employees'].append(emp)
    if not vol:
        for typ, pre in (('vacation', 'Vacation'), ('sick', 'SickLeave')):
            r = rule(typ, e, et, pre, typ)
            if r: T['leave_rules'].append(dict(employee_id=i, type=typ, wait_days=0, **r))
        for typ, k in (('vacation', 'sngVacationStartingBalance'), ('sick', 'sngSickTimeStartingBalance')):
            if e[k]:
                d = ymd(e['datAccrualStart']) if e['blnOverrideAccrualStart'] and e['datAccrualStart'] else emp['hire_date']
                T['adjustments'].append({'employee_id': i, 'type': typ, 'date': d, 'hours': round(e[k], 2), 'note': 'Opening balance imported from Time Clock MTS'})
    if not vol and not emp['hourly_rate'] and not sal: pass

# time-off requests
reqs = []
nid = 0
for r in rows('tblTimeOffRequests'):
    if r['blnDeleted'] or r['lngEmployeeID'] not in {e['id'] for e in T['employees']}: continue
    typ = LEAVE.get(r['lngClassificationID'], 'vacation')
    s, en = ymd(r['datFirstDay']), ymd(r['datLastDay'])
    a, b = D.datetime.fromisoformat(str(r['datStartTime'])), D.datetime.fromisoformat(str(r['datEndTime']))
    hpd = round(max((b - a).total_seconds() / 3600, 0) or 8, 2)
    d0, d1 = D.date.fromisoformat(s), D.date.fromisoformat(en)
    days = [d0 + D.timedelta(n) for n in range((d1 - d0).days + 1) if (d0 + D.timedelta(n)).weekday() < 5]
    nid += 1
    notes = ' | '.join(x.strip() for x in (r['strEmployeeNotes'], r['strAdministratorNotes'], r['strApprovalNotes']) if x and x.strip())
    reqs.append({'id': nid, 'employee_id': r['lngEmployeeID'], 'type': typ, 'start_date': s, 'end_date': en, 'hours_per_day': hpd,
                 'hours_total': round(hpd * len(days), 2), 'status': {1: 'approved', 0: 'pending', 2: 'denied'}.get(r['bytStatus'], 'pending'),
                 'note': notes[:250], 'decided_by': 'MTS import' if r['bytStatus'] in (1, 2) else '', 'decided_at': ts(r['datProcessed']) if r['datProcessed'] and r['bytStatus'] in (1, 2) else 0,
                 'created': ts(r['datRequest']) if r['datRequest'] else 0})
byday = {}
for q in reqs:
    if q['status'] != 'approved': continue
    d0, d1 = D.date.fromisoformat(q['start_date']), D.date.fromisoformat(q['end_date'])
    for n in range((d1 - d0).days + 1): byday[(q['employee_id'], q['type'], (d0 + D.timedelta(n)).isoformat())] = q['id']

# punches
ids = {e['id'] for e in T['employees']}
notes_by_time = defaultdict(list)
for n in rows('tblTimeNotes'):
    if n['strNote'] and n['strNote'].strip(): notes_by_time[n['lngTimeID']].append(n['strNote'].strip())
pid, anomalies, longp, dropped_h = 0, [], [], 0
LATEST = max(ts(r['datEvent']) for r in rows('tblTimes') if str(r['datEvent']) <= D.date.today().isoformat() + ' 23:59:59')
for emp_id, ev in times.items():
    if emp_id not in ids: continue
    ev.sort(key=lambda r: (str(r['datEvent']), r['lngID'])); cur = None
    pairs = []
    for r in ev:
        if r['blnEventType']:
            if cur: anomalies.append((emp_id, str(cur['datEvent']), 'clock-in with no clock-out (dropped)'))
            cur = r
        elif cur: pairs.append((cur, r)); cur = None
        else: anomalies.append((emp_id, str(r['datEvent']), 'clock-out with no clock-in (dropped)'))
    if cur:
        if ts(cur['datEvent']) > LATEST - 36 * 3600:   # still clocked in at the time the copy was made
            pid += 1
            T['punches'].append({'id': pid, 'employee_id': emp_id, 'job_id': cur['lngJobID'] or 0, 'clock_in': ts(cur['datEvent']), 'clock_out': None, 'note': '', 'out_note': '', 'photo': '',
                                 'lat': 0, 'lng': 0, 'source': 'import', 'force_ot': 0, 'timeoff_id': 0, 'created_by': 'MTS import', 'edited': 0, 'edit_reason': ''})
        else: anomalies.append((emp_id, str(cur['datEvent']), 'final clock-in never closed (dropped)'))
    for a, b in pairs:
        cin, cout = ts(a['datEvent']), ts(b['datEvent'])
        cls = a['lngClassificationID']
        if cout <= cin: anomalies.append((emp_id, str(a['datEvent']), 'zero-length (dropped)')); continue
        edited = bool(a['blnEdited'] or b['blnEdited']); tid = 0; src = 'import'
        notes = ' | '.join(notes_by_time.get(a['lngID'], []) + notes_by_time.get(b['lngID'], []))[:250]
        reason = 'Edited in Time Clock MTS' if edited else ''
        if (cout - cin) / 3600 > 16:
            longp.append((emp_id, str(a['datEvent']), round((cout - cin) / 3600, 1))); reason = (reason + ' ' if reason else '') + 'Imported: unusually long, please review'; edited = True
        if cls in ENTRY_LEAVE:
            typ = ENTRY_LEAVE[cls]; day = ymd(a['datEvent']); tid = byday.get((emp_id, typ, day), 0); src = 'timeoff'
            if not tid:
                nid += 1; tid = nid; hrs = round((cout - cin) / 3600, 2)
                reqs.append({'id': tid, 'employee_id': emp_id, 'type': typ, 'start_date': day, 'end_date': day, 'hours_per_day': hrs, 'hours_total': hrs, 'status': 'approved',
                             'note': 'Imported from Time Clock MTS time entry', 'decided_by': 'MTS import', 'decided_at': 0, 'created': 0})
        pid += 1
        T['punches'].append({'id': pid, 'employee_id': emp_id, 'job_id': a['lngJobID'] or 0, 'clock_in': cin, 'clock_out': cout, 'note': notes, 'out_note': '', 'photo': '',
                             'lat': 0, 'lng': 0, 'source': src, 'force_ot': 0, 'timeoff_id': tid, 'created_by': 'MTS import', 'edited': int(edited), 'edit_reason': reason})
T['timeoff'] = reqs
backup = {'app': 'timeclock', 'format': 1, 'exported_at': D.datetime.now(D.timezone.utc).isoformat(), 'settings': {}, 'tables': T}
json.dump(backup, open(f'{out}/timeclock-import.json', 'w'), separators=(',', ':'))
# also write size-limited chunks (web servers cap uploads / run time). Every chunk repeats the small lookup tables, so ids
# stay consistent; rows already present are skipped by the importer.
CH = 6000
P = T['punches']
for n_, st in enumerate(range(0, len(P), CH) or [0], 1):
    part = dict(T, punches=P[st:st + CH])
    if n_ > 1: part = dict(part, adjustments=[], leave_rules=[])
    fn = f'{out}/chunks/timeclock-import-{n_:02d}.json'; os.makedirs(os.path.dirname(fn), exist_ok=True)
    json.dump(dict(backup, tables=part), open(fn, 'w'), separators=(',', ':')); os.chmod(fn, 0o600)
with open(f'{out}/pins.csv', 'w', newline='') as f:
    w = csv.writer(f); w.writerow(['name', 'pin']); w.writerows((n, p) for n, p, _ in sorted(roster))
os.chmod(f'{out}/pins.csv', 0o600); os.chmod(f'{out}/timeclock-import.json', 0o600)
nohr = [e['name'] for e in T['employees'] if e['active'] and not e['volunteer'] and not e['hourly_rate'] and not e['salaried']]
rep = [f"Time Clock MTS import report ({src})", *log, '',
       'Rows: ' + ', '.join(f'{k}={len(v)}' for k, v in T.items()),
       f"Employees given the default PIN {DEFAULT_PIN} (MTS PINs are encrypted): {len(roster)} ({sum(e['active'] for e in T['employees'])} active). Everyone must change it.",
       f"Volunteers: {sum(e['volunteer'] for e in T['employees'])}; salaried: {sum(e['salaried'] for e in T['employees'])}",
       f"Active non-volunteers with NO pay rate recorded (set rates in People): {len(nohr)}",
       f"Leave rules from MTS accrual settings: {len(T['leave_rules'])}; opening balances: {len(T['adjustments'])}",
       f"Time-off requests: {len([r for r in reqs if r['note'] != 'Imported from Time Clock MTS time entry'])}; synthesised from leave time entries: {len([r for r in reqs if r['note'] == 'Imported from Time Clock MTS time entry'])}",
       f"Dropped unpaired/zero-length punches: {len(anomalies)}", *[f'   emp #{a} {b} {c}' for a, b, c in anomalies],
       f"Punches longer than 16 h (imported, flagged 'edited' for review): {len(longp)}", *[f'   emp #{a} {b} {c} h' for a, b, c in longp[:40]],
       '', 'NOT imported: SSNs, birth dates, addresses, phones, MTS passwords/PINs, tip/email-alert tables (empty), bulletins, MTS holiday-credit time entries (holidays come from the Holidays table).',
       f"Time zone used for MTS local times: {tz.key}. Set the same time zone in Time Clock -> Setup.",
       f"MTS settings to mirror in Setup: weekly OT after {cfg['dblWeeklyOTLimit']} h = {bool(cfg['blnWeeklyOvertime'])}; daily OT = {bool(cfg['blnDailyOvertime'])} ({cfg['dblDailyOTLimit']} h); 7th-day OT = {bool(cfg['blnSeventhDayOvertime'])}; auto break = {bool(cfg['blnAutomaticBreakDeduction'])} ({cfg['dblAutomaticBreakLength']}); rounding code = {cfg['bytTimeRounding']}."]
open(f'{out}/report.txt', 'w').write('\n'.join(rep) + '\n'); os.chmod(f'{out}/report.txt', 0o600)
print('\n'.join(rep))
