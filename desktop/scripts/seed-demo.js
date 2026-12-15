'use strict';
// Fills a store with realistic demo data (used for screenshots, demos and manual testing).
const U = require('../src/util');
const calc = require('../src/calc');
const svc = require('../src/services');
const { saveRule } = require('../src/data');

function seed(db) {
	const zone = calc.tz(db);
	const today = calc.today(db);
	const mk = (t, r) => db.insert(t, r, { noSync: true });
	Object.assign(db.d.settings, { kiosk_title: 'Sunrise Bakery – Time Clock', kiosk_list: true, kiosk_list_requires_pin: true, weekly_ot: 40, daily_ot1: 8, daily_ot2: 12, holiday_mult: 1.5, holiday_min_days: 90, hours_per_day: 8, pay_period: 'biweekly', pay_anchor: U.addDays(calc.weekStart(db, today), -7), early_punch_minutes: 0 });

	const dep = {}; ['Kitchen', 'Front counter', 'Office', 'Warehouse', 'Delivery'].forEach(n => { dep[n] = mk('departments', { name: n }).id; });
	const job = {}; [['BK', 'Baking'], ['CT', 'Counter service'], ['DL', 'Deliveries'], ['IN', 'Inventory'], ['AD', 'Admin']].forEach(([c, n]) => { job[c] = mk('jobs', { code: c, name: n, active: 1 }).id; });
	const day = mk('shifts', { name: 'Day', start_time: '07:00', end_time: '15:00', pay_diff: 0 }).id;
	const night = mk('shifts', { name: 'Night', start_time: '22:00', end_time: '06:00', pay_diff: 1.5 }).id;
	[['2026-11-26', 'Thanksgiving', 8, 0], ['2026-12-25', 'Christmas Day', 8, 0], ['2027-01-01', "New Year's Day", 8, 0]].forEach(([date, name, hours, ot]) => mk('holidays', { date, name, hours, affects_ot: ot }));
	const hol = U.addDays(today, -5); // a recent company day so holiday pay shows up in reports
	mk('holidays', { date: hol, name: 'Company Day', hours: 8, affects_ot: 0 });

	const E = (o) => mk('employees', Object.assign({ uid: '', email: '', badge: '', department_id: 0, shift_id: 0, job_id: 0, hourly_rate: 0, salaried: 0, weekly_salary: 0, ot_exempt: 0, active: 1, hire_date: '2025-02-03', no_holiday: 0 }, o));
	const maria = E({ name: 'Maria Santos', pin: '1111', department_id: dep.Kitchen, shift_id: day, job_id: job.BK, hourly_rate: 18.5, hire_date: '2024-03-04' });
	const james = E({ name: 'James Whitaker', pin: '2222', department_id: dep['Front counter'], shift_id: day, job_id: job.CT, hourly_rate: 16.25, hire_date: '2025-06-16' });
	const priya = E({ name: 'Priya Patel', pin: '3333', department_id: dep.Office, job_id: job.AD, salaried: 1, weekly_salary: 1100, ot_exempt: 1, hire_date: '2023-01-09' });
	const tom = E({ name: 'Tom Becker', pin: '4444', department_id: dep.Warehouse, shift_id: night, job_id: job.IN, hourly_rate: 21, hire_date: '2024-09-23' });
	const aisha = E({ name: 'Aisha Johnson', pin: '5555', department_id: dep.Kitchen, shift_id: day, job_id: job.BK, hourly_rate: 17, no_holiday: 1, hire_date: '2025-10-01' });
	const luis = E({ name: 'Luis Ortega', pin: '6666', department_id: dep.Delivery, job_id: job.DL, hourly_rate: 19, hire_date: '2025-04-07' });
	const walt = E({ name: 'Walt Reyes', pin: '8888', department_id: dep['Front counter'], job_id: job.CT, volunteer: 1, hire_date: U.addDays(today, -120) });
	const dana = E({ name: 'Dana Cho', pin: '9999', department_id: dep.Office, job_id: job.AD, salaried: 1, weekly_salary: 960, ot_exempt: 0, hire_date: '2025-08-11' });
	const grace = E({ name: 'Grace Kim', pin: '7777', department_id: dep['Front counter'], shift_id: day, job_id: job.CT, hourly_rate: 15.5, hire_date: U.addDays(today, -25) });

	// per-employee leave rules: vacation, sick, personal, floating holiday and comp time
	const rule = (e, t, o) => saveRule(db, e.id, t, o);
	for (const e of [maria, tom, luis, grace]) { rule(e, 'vacation', { method: 'annual', annual: 80, cap: 160, carry: 40 }); rule(e, 'sick', { method: 'hourly', rate: 0.0333, cap: 40 }); }
	rule(james, 'vacation', { method: 'hourly', rate: 0.0385 }); rule(james, 'sick', { method: 'hourly', rate: 0.0333, cap: 40 });
	rule(priya, 'vacation', { method: 'annual', annual: 120, cap: 200, carry: 40 }); rule(priya, 'sick', { method: 'grant', annual: 48 });
	rule(aisha, 'sick', { method: 'hourly', rate: 0.0333, cap: 40 });
	for (const e of [maria, james, tom, luis, priya]) rule(e, 'personal', { method: 'grant', annual: 16 });
	for (const e of [maria, james, luis]) rule(e, 'floating', { method: 'grant', annual: 8 });
	rule(grace, 'vacation', { method: 'annual', annual: 40, wait_days: 90 });
	mk('adjustments', { employee_id: luis.id, type: 'comp', date: U.addDays(today, -30), hours: 6, note: 'Worked the street fair' });
	mk('adjustments', { employee_id: maria.id, type: 'vacation', date: '2025-01-01', hours: 24, note: 'Opening balance carried from old system' });
	mk('adjustments', { employee_id: james.id, type: 'vacation', date: '2025-06-16', hours: 16, note: 'Hiring bonus' });
	mk('adjustments', { employee_id: tom.id, type: 'sick', date: '2026-01-01', hours: 16, note: 'Annual sick-leave grant' });
	mk('adjustments', { employee_id: luis.id, type: 'vacation', date: '2026-07-01', hours: -8, note: 'Cash-out of one day' });

	const ts = (d, h, m = 0) => U.localToTs(d, h, m, 0, zone);
	let rnd = 7; const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };
	const punch = (e, d, h1, m1, h2, m2, extra = {}) => mk('punches', Object.assign({ employee_id: e.id, job_id: e.job_id, clock_in: ts(d, h1, m1), clock_out: ts(d, h2, m2), note: '', out_note: '', photo: '', lat: 0, lng: 0, source: 'station', force_ot: 0, timeoff_id: 0, created_by: 'station:' + e.name, edited: 0, edit_reason: '' }, extra));
	const isWeekday = d => { const w = U.dow(d); return w >= 1 && w <= 5; };

	for (let i = 21; i >= 1; i--) {
		const d = U.addDays(today, -i);
		if (!isWeekday(d)) continue;
		const jit = () => Math.floor(rand() * 9);
		if (d !== hol) {
			punch(maria, d, 6, 55 + jit() % 5 - 3 > 0 ? 55 + jit() % 4 : 55, 15, 2 + jit());
			punch(james, d, 7, jit(), U.dow(d) === 3 || U.dow(d) === 4 ? 18 : 16, 30 + jit());       // long Wed/Thu -> overtime
			punch(priya, d, 8, 30 + jit(), 17, jit() * 3, { source: 'web' });
			punch(luis, d, 9, jit(), 17, 30 + jit());
			if (isWeekday(d) && U.dow(d) % 2 === 1) punch(walt, d, 10, jit(), 14, jit());
			punch(dana, d, 8, 15 + jit(), U.dow(d) === 2 ? 19 : 17, 30 + jit(), { source: 'web' });
			if (i < 18) punch(grace, d, 7, 10 + jit(), 15, jit());
		}
		punch(aisha, d, 7, jit(), 12 + (U.dow(d) % 2), 0);
		if (U.dow(d) <= 4) { const nxt = U.addDays(d, 1); punch(tom, d, 22, jit() % 6, 6, 0, { clock_out: ts(nxt, 6, jit()) }); }
	}
	// a worked holiday (premium pay), a forced overtime punch and a manager-corrected punch
	punch(maria, hol, 7, 0, 15, 0);
	punch(luis, U.addDays(today, -3), 17, 45, 19, 45, { force_ot: 1, note: 'Rush order delivery', edited: 1, edit_reason: 'Added by manager – forgot to clock in', source: 'manager', created_by: 'admin' });
	// still clocked in right now
	mk('punches', { employee_id: maria.id, job_id: job.BK, clock_in: Math.floor(Date.now() / 1000) - 3 * 3600 - 420, clock_out: null, note: '', out_note: '', photo: '', lat: 0, lng: 0, source: 'station', force_ot: 0, timeoff_id: 0, created_by: 'station:Maria Santos', edited: 0, edit_reason: '' });
	mk('punches', { employee_id: luis.id, job_id: job.DL, clock_in: Math.floor(Date.now() / 1000) - 5400, clock_out: null, note: '', out_note: '', photo: '', lat: 0, lng: 0, source: 'station', force_ot: 0, timeoff_id: 0, created_by: 'station:Luis Ortega', edited: 0, edit_reason: '' });

	// time off: approved past, approved future, pending
	const t1 = svc.requestTimeoff(db, maria, 'vacation', U.addDays(today, -40), U.addDays(today, -38), 8, 'Family trip', 'station:Maria Santos'); svc.decideTimeoff(db, t1.id, true, 'admin');
	const t2 = svc.requestTimeoff(db, maria, 'vacation', U.addDays(today, 20), U.addDays(today, 24), 8, 'Holiday week', 'station:Maria Santos'); svc.decideTimeoff(db, t2.id, true, 'admin');
	const t3 = svc.requestTimeoff(db, james, 'vacation', U.addDays(today, 8), U.addDays(today, 9), 8, 'Wedding', 'station:James Whitaker');
	const tp = svc.requestTimeoff(db, james, 'personal', U.addDays(today, -14), U.addDays(today, -14), 8, 'Appointment', 'station:James Whitaker'); svc.decideTimeoff(db, tp.id, true, 'admin');
	const tj = svc.requestTimeoff(db, luis, 'jury', U.addDays(today, -13), U.addDays(today, -12), 8, 'Jury summons', 'station:Luis Ortega'); svc.decideTimeoff(db, tj.id, true, 'admin');
	const tc = svc.requestTimeoff(db, luis, 'comp', U.addDays(today, -4), U.addDays(today, -4), 6, 'Comp day', 'station:Luis Ortega'); svc.decideTimeoff(db, tc.id, true, 'admin');
	const t4 = svc.requestTimeoff(db, tom, 'sick', U.addDays(today, -7), U.addDays(today, -7), 8, 'Flu', 'station:Tom Becker'); svc.decideTimeoff(db, t4.id, true, 'admin');
	void t3;

	for (const [e, dd, cash, card, out] of [[aisha, -2, 22, 41.5, 4], [aisha, -1, 18, 35, 0], [james, -1, 9, 27.25, 0], [grace, -3, 12, 19, 0]])
		mk('tips', { employee_id: e.id, date: U.addDays(today, dd), cash, card, paid_out: out, note: '' });
	mk('messages', { employee_id: 0, text: 'Reminder: staff meeting Friday 3:00 pm in the back room.', active: 1 });
	mk('messages', { employee_id: james.id, text: 'James – please see Maria about your schedule change.', active: 1 });
	svc.audit(db, 'admin', 'settings', 0, 'Demo data created');
	db.save();
}
module.exports = { seed };
if (require.main === module) {
	const { Store } = require('../src/store');
	const file = process.argv[2]; if (!file) { console.error('usage: node scripts/seed-demo.js <data.json>'); process.exit(1); }
	const db = new Store(file); if (db.all('employees').length) { console.error('Refusing to seed a non-empty database.'); process.exit(1); }
	seed(db); db.flush(); console.log('Demo data written to', file);
}
