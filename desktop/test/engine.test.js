'use strict';
// End-to-end tests of the offline engine through the same router the UI uses, plus the sync client against a mock server.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { Store } = require('../src/store');
const { createRouter } = require('../src/router');
const { createDesktop } = require('../src/sync');
const data = require('../src/data');
const { DEFAULTS } = require('../src/settings');
const reports = require('../src/reports');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-'));
let n = 0;
const test = async (name, fn) => { try { await fn(); n++; console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.stack.split('\n').slice(0, 4).join('\n     ')); process.exitCode = 1; } };

function fresh(file = 'a.json') {
	const db = new Store(path.join(tmp, file + Math.random()));
	db.d.settings.timezone = 'UTC';
	const sess = { isAdmin: () => true, touch() {}, login() {}, logout() {} };
	const desktop = createDesktop({ db, dataDir: tmp, secrets: { encrypt: () => null, decrypt: s => s }, version: 't' });
	const r = createRouter({ db, desktop });
	const call = async (m, p, b) => { const x = await r(m, p, b, sess); return x; };
	const ok = async (m, p, b) => { const x = await call(m, p, b); assert.strictEqual(x.status, 200, `${m} ${p} -> ${x.status} ${JSON.stringify(x.body)}`); return x.body; };
	return { db, call, ok, desktop };
}

(async () => {
	await test('settings defaults match the PHP server', () => {
		let php;
		try { php = execFileSync('php', ['-r', 'require $argv[1]; echo json_encode(OCA\\TimeClock\\Service\\SettingsService::DEFAULTS);', path.join(__dirname, '../../nextcloud-app/timeclock/lib/Service/SettingsService.php')]).toString(); }
		catch (e) { console.log('     (php not available – skipped)'); return; }
		const p = JSON.parse(php);
		assert.deepStrictEqual(Object.keys(DEFAULTS).sort(), Object.keys(p).sort());
		for (const k of Object.keys(p)) assert.ok(p[k] === DEFAULTS[k] || Number(p[k]) === Number(DEFAULTS[k]) && typeof p[k] === typeof DEFAULTS[k], `default differs for ${k}: ${p[k]} vs ${DEFAULTS[k]}`);
	});

	await test('admin lock: protected routes refuse without session', async () => {
		const db = new Store(path.join(tmp, 'lock.json'));
		const r = createRouter({ db, desktop: {} });
		const s = { isAdmin: () => false, touch() {}, login() {}, logout() {} };
		assert.strictEqual((await r('GET', '/api/entity/employees', null, s)).status, 403);
		assert.strictEqual((await r('GET', '/station/local/config', null, s)).status, 200);
	});

	await test('employee, PIN station punch in/out, job switch, audit', async () => {
		const { ok, call, db } = fresh();
		await ok('POST', '/apps/timeclock/api/entity/jobs', { name: 'Counter', code: 'C1' });
		await ok('POST', '/apps/timeclock/api/entity/jobs', { name: 'Kitchen', code: 'K1' });
		const e = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Ann', pin: '1234', hourly_rate: 20 });
		assert.strictEqual(e.pin, '1234');
		assert.strictEqual((await call('POST', '/station/local/login', { employee_id: 1, pin: '9999' })).status, 403);
		let v = await ok('POST', '/station/local/punch', { employee_id: 1, pin: '1234', job_id: 1 });
		assert.strictEqual(v.did, 'in'); assert.ok(v.open);
		await ok('POST', '/station/local/punch', { employee_id: 1, pin: '1234', action: 'switch', job_id: 2 });
		assert.strictEqual(db.all('punches').length, 2);
		v = await ok('POST', '/station/local/punch', { employee_id: 1, pin: '1234' });
		assert.strictEqual(v.did, 'out');
		assert.ok(db.all('audit').length >= 4);
		assert.strictEqual((await call('POST', '/station/local/punch', { employee_id: 1, pin: '1234', action: 'out' })).status, 400); // not clocked in
	});

	await test('PIN brute force is throttled', async () => {
		const { call } = fresh();
		await call('POST', '/apps/timeclock/api/entity/employees', { name: 'Bo', pin: '5555' });
		let last;
		for (let i = 0; i < 8; i++) last = await call('POST', '/station/local/login', { employee_id: 1, pin: '000' + i });
		assert.strictEqual(last.status, 429);
		assert.strictEqual((await call('POST', '/station/local/login', { employee_id: 1, pin: '5555' })).status, 429);
	});

	await test('shared PINs allowed (name picked first); badges unique; PIN must be digits', async () => {
		const { ok, call } = fresh();
		const a = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'A', pin: '1111', badge: 'X1' });
		const b = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'B', pin: '1111' });          // same PIN: fine
		assert.strictEqual((await ok('POST', '/station/local/login', { employee_id: b.id, pin: '1111' })).employee.name, 'B');
		assert.strictEqual((await ok('POST', '/station/local/login', { employee_id: a.id, pin: '1111' })).employee.name, 'A');
		assert.strictEqual((await call('POST', '/apps/timeclock/api/entity/employees', { name: 'D', badge: 'X1' })).status, 400);  // badge taken
		assert.strictEqual((await call('POST', '/apps/timeclock/api/entity/employees', { name: 'E', badge: '1111' })).status, 400); // badge = a PIN
		assert.strictEqual((await call('POST', '/apps/timeclock/api/entity/employees', { name: 'F', pin: 'X1' })).status, 400);    // PIN = a badge
		assert.strictEqual((await call('POST', '/apps/timeclock/api/entity/employees', { name: 'C', pin: 'abc' })).status, 400);
	});

	await test('time off: request, balance check, approve creates punches, cancel removes them', async () => {
		const { ok, call, db } = fresh();
		const e = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Cy', pin: '2222', hourly_rate: 10, hire_date: '2026-01-01' });
		await ok('PUT', `/apps/timeclock/api/employees/${e.id}/leave`, { rules: [{ type: 'vacation', method: 'annual', annual: 365 }] });
		const today = new Date().toISOString().slice(0, 10);
		const mon = (d, step = -1) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + step * 7); while (x.getUTCDay() !== 1) x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
		const start = mon(today);
		await ok('POST', '/apps/timeclock/api/entity/adjustments', { employee_id: e.id, type: 'vacation', date: '2026-01-01', hours: 100 });
		const tooBig = await call('POST', '/station/local/timeoff', { employee_id: e.id, pin: '2222', type: 'vacation', start_date: start, end_date: start, hours_per_day: 5000 });
		assert.strictEqual(tooBig.status, 400);
		await ok('POST', '/station/local/timeoff', { employee_id: e.id, pin: '2222', type: 'vacation', start_date: start, end_date: start, hours_per_day: 8 });
		const req = db.all('timeoff')[0];
		assert.strictEqual(req.status, 'pending');
		await ok('POST', `/apps/timeclock/api/timeoff/${req.id}/decide`, { approve: true });
		const leave = db.all('punches').filter(p => p.source === 'timeoff');
		assert.strictEqual(leave.length, 1);
		assert.strictEqual(leave[0].clock_out - leave[0].clock_in, 8 * 3600);
		const rep = await ok('GET', '/apps/timeclock/api/report/ledger?from=2026-01-01&to=2030-01-01');
		assert.ok(rep.rows.some(r => r.type === 'Vacation' && r.used >= 8));
		// leave booked for the future is "scheduled" and blocks over-booking
		const fut = mon(today, 1);
		await ok('POST', '/station/local/timeoff', { employee_id: e.id, pin: '2222', type: 'vacation', start_date: fut, end_date: fut, hours_per_day: 8 });
		await ok('POST', `/apps/timeclock/api/timeoff/${db.all('timeoff').find(r => r.start_date === fut).id}/decide`, { approve: true });
		const bal = (await ok('GET', `/apps/timeclock/api/timeoff?employee_id=${e.id}`)).balances;
		assert.strictEqual(bal.types.vacation.scheduled, 8);
		const huge = await call('POST', '/station/local/timeoff', { employee_id: e.id, pin: '2222', type: 'vacation', start_date: mon(today, 2), end_date: mon(today, 2), hours_per_day: bal.types.vacation.balance - 7 });
		assert.strictEqual(huge.status, 400); // would exceed balance once the scheduled 8 h is counted
		await ok('DELETE', `/apps/timeclock/api/timeoff/${req.id}`);
		assert.strictEqual(db.all('punches').filter(p => p.source === 'timeoff').length, 1); // the future booking remains
		await ok('DELETE', `/apps/timeclock/api/timeoff/${db.all('timeoff')[0].id}`);
		assert.strictEqual(db.all('punches').filter(p => p.source === 'timeoff').length, 0);
	});

	await test('leave: personal/floating/comp tracked with gained + used; used-only types; rules editor; reports', async () => {
		const { ok, call, db } = fresh();
		const e = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Pat', pin: '9191', hourly_rate: 20, hire_date: '2026-01-01' });
		let rules = (await ok('GET', `/apps/timeclock/api/employees/${e.id}/leave`)).rules;
		assert.deepStrictEqual(rules.map(r => r.type), ['vacation', 'sick', 'personal', 'floating', 'comp']);
		const bad = await call('PUT', `/apps/timeclock/api/employees/${e.id}/leave`, { rules: [{ type: 'personal', method: 'weekly' }] });
		assert.strictEqual(bad.status, 400);
		await ok('PUT', `/apps/timeclock/api/employees/${e.id}/leave`, { rules: [{ type: 'personal', method: 'grant', annual: 24 }, { type: 'floating', method: 'grant', annual: 8 }, { type: 'sick', method: 'annual', annual: 40, wait_days: 90 }] });
		await ok('POST', '/apps/timeclock/api/entity/adjustments', { employee_id: e.id, type: 'comp', date: '2026-03-01', hours: 6, note: 'Weekend event' });
		const b = (await ok('GET', `/apps/timeclock/api/timeoff?employee_id=${e.id}`)).balances;
		assert.strictEqual(b.types.personal.balance, 24); assert.strictEqual(b.types.personal.days, 3);
		assert.strictEqual(b.types.floating.balance, 8); assert.strictEqual(b.types.comp.balance, 6);
		assert.strictEqual(b.types.comp.gained, 6); assert.ok(b.types.sick.balance > 0 && b.types.sick.balance < 40);
		// request + approve personal & jury duty on a past weekday
		const x = new Date(); x.setUTCDate(x.getUTCDate() - 21); while (x.getUTCDay() !== 2) x.setUTCDate(x.getUTCDate() + 1);
		const d1 = x.toISOString().slice(0, 10); x.setUTCDate(x.getUTCDate() + 1); const d2 = x.toISOString().slice(0, 10);
		await ok('POST', '/station/local/timeoff', { employee_id: e.id, pin: '9191', type: 'personal', start_date: d1, end_date: d1, hours_per_day: 8 });
		await ok('POST', '/station/local/timeoff', { employee_id: e.id, pin: '9191', type: 'jury', start_date: d2, end_date: d2, hours_per_day: 8 });
		const [r1, r2] = db.all('timeoff');
		const over = await call('POST', '/station/local/timeoff', { employee_id: e.id, pin: '9191', type: 'comp', start_date: d1, end_date: d1, hours_per_day: 8 });
		assert.strictEqual(over.status, 400); // only 6 h of comp time
		await ok('POST', `/apps/timeclock/api/timeoff/${r1.id}/decide`, { approve: true }); await ok('POST', `/apps/timeclock/api/timeoff/${r2.id}/decide`, { approve: true });
		const a = (await ok('GET', `/apps/timeclock/api/timeoff?employee_id=${e.id}`)).balances;
		assert.strictEqual(a.types.personal.balance, 16); assert.strictEqual(a.types.personal.used, 8); assert.strictEqual(a.types.personal.gained, 24);
		assert.strictEqual(a.types.jury.used, 8); assert.strictEqual(a.types.jury.balance, null);
		const today = new Date().toISOString().slice(0, 10);
		const pay = await ok('GET', `/apps/timeclock/api/report/payperiod?from=${d1}&to=${d2}&employee_id=${e.id}`);
		assert.strictEqual(pay.rows[0].pers, 8); assert.strictEqual(pay.rows[0].oth, 8);
		const lv = await ok('GET', `/apps/timeclock/api/report/leave?from=2026-01-01&to=${today}`);
		assert.ok(lv.rows.some(r => r.type === 'Personal' && r.gained === 24 && r.used === 8 && r.balance === 16));
		assert.ok(lv.rows.some(r => r.type === 'Jury duty' && r.used === 8));
		const lg = await ok('GET', `/apps/timeclock/api/report/ledger?from=2026-01-01&to=${today}`);
		assert.ok(lg.rows.some(r => r.type === 'Comp time' && r.adjusted === 6));
	});

	await test('pay type: volunteer is unpaid and accrues no leave; exempt requires salary; salary non-exempt gets overtime', async () => {
		const { ok, call, db } = fresh();
		const vol = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Vera', pin: '1357', volunteer: 1, hourly_rate: 25, salaried: 1, weekly_salary: 900, hire_date: '2026-01-01' });
		assert.deepStrictEqual([vol.volunteer, vol.hourly_rate, vol.salaried, vol.weekly_salary], [1, 0, 0, 0]);
		const bad = await call('POST', '/apps/timeclock/api/entity/employees', { name: 'Ex', pin: '2468', hourly_rate: 20, ot_exempt: 1 });
		assert.strictEqual(bad.status, 400);
		const t = await call('POST', '/station/local/timeoff', { employee_id: vol.id, pin: '1357', type: 'vacation', start_date: '2026-12-14', end_date: '2026-12-14', hours_per_day: 8 });
		assert.strictEqual(t.status, 400);
		await ok('PUT', `/apps/timeclock/api/employees/${vol.id}/leave`, { rules: [{ type: 'vacation', method: 'annual', annual: 365 }] });
		const b = (await ok('GET', `/apps/timeclock/api/timeoff?balance_for=${vol.id}`)).balances;
		assert.strictEqual(b.types.vacation.balance, 0);
		await ok('POST', '/station/local/login', { employee_id: vol.id, pin: '1357' });
		const sal = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Sal', pin: '8642', salaried: 1, ot_exempt: 0, weekly_salary: 700, hire_date: '2026-01-01' });
		assert.strictEqual(sal.ot_exempt, 0);
		const rep = await ok('GET', '/apps/timeclock/api/report/payperiod?from=2026-12-14&to=2026-12-20');
		const cls = Object.fromEntries(rep.rows.map(r => [r.employee, r.class]));
		assert.deepStrictEqual(cls, { Sal: 'Salary · non-exempt', Vera: 'Volunteer (unpaid)' });
	});

	await test('station: name list is always shown, a PIN alone is refused, time change requests are approved by a manager', async () => {
		const { ok, call, db } = fresh();
		const ann = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Ann', pin: '1234', badge: 'B-77', hourly_rate: 20 });
		const ben = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Ben', pin: '4321', hourly_rate: 20 });
		const cfg = await ok('GET', '/station/local/config');
		assert.deepStrictEqual(cfg.employees.map(x => x.name), ['Ann', 'Ben']); assert.strictEqual(cfg.list, true);
		assert.strictEqual((await call('POST', '/station/local/login', { pin: '1234' })).status, 403);               // PIN alone: no
		assert.strictEqual((await call('POST', '/station/local/login', { employee_id: ben.id, pin: '1234' })).status, 403); // someone else's PIN: no
		await ok('POST', '/station/local/login', { employee_id: ann.id, pin: '1234' });
		await ok('POST', '/station/local/login', { pin: 'B-77' });                                                    // badge reader, no name needed
		const v = await ok('POST', '/station/local/punch', { employee_id: ann.id, pin: '1234' });                     // one tap, no form
		assert.strictEqual(v.did, 'in');
		// missed punch yesterday: request, then approve
		const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
		const bad = await call('POST', '/station/local/timechange', { employee_id: ben.id, pin: '4321', date: day, start: '09:00', end: '17:00', reason: '' });
		assert.strictEqual(bad.status, 400);
		await ok('POST', '/station/local/timechange', { employee_id: ben.id, pin: '4321', date: day, start: '09:00', end: '17:30', reason: 'Forgot to punch' });
		const req = db.all('timechange')[0];
		assert.strictEqual(req.status, 'pending');
		assert.strictEqual(db.all('punches').filter(p => p.employee_id === ben.id).length, 0);                       // nothing changes before approval
		const list = await ok('GET', '/apps/timeclock/api/timechange');
		assert.strictEqual(list.requests[0].employee, 'Ben');
		await ok('POST', `/apps/timeclock/api/timechange/${req.id}/decide`, { approve: true });
		const added = db.all('punches').filter(p => p.employee_id === ben.id);
		assert.strictEqual(added.length, 1); assert.strictEqual(added[0].clock_out - added[0].clock_in, 8.5 * 3600); assert.strictEqual(added[0].edited, 1);
		// correct an existing punch, overlapping punches are refused
		const p = added[0];
		await ok('POST', '/station/local/timechange', { employee_id: ben.id, pin: '4321', punch_id: p.id, date: day, start: '09:00', end: '16:00', reason: 'Left early' });
		const over = await call('POST', '/station/local/timechange', { employee_id: ben.id, pin: '4321', date: day, start: '10:00', end: '11:00', reason: 'x' });
		assert.strictEqual(over.status, 400);
		const req2 = db.all('timechange').find(r => r.punch_id === p.id);
		await ok('POST', `/apps/timeclock/api/timechange/${req2.id}/decide`, { approve: false });
		assert.strictEqual(db.one('punches', p.id).clock_out - db.one('punches', p.id).clock_in, 8.5 * 3600);       // denied: unchanged
		assert.ok(db.all('audit').some(a => a.action === 'timechange_approve'));
	});

	await test('manager edits need a reason, overlap and locks are enforced', async () => {
		const { ok, call } = fresh();
		const e = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Di', pin: '3333' });
		const base = Date.UTC(2026, 5, 1, 8) / 1000;
		assert.strictEqual((await call('POST', '/apps/timeclock/api/punches', { employee_id: e.id, clock_in: base, clock_out: base + 3600 })).status, 400);
		const p = await ok('POST', '/apps/timeclock/api/punches', { employee_id: e.id, clock_in: base, clock_out: base + 3600, reason: 'forgot' });
		assert.strictEqual((await call('POST', '/apps/timeclock/api/punches', { employee_id: e.id, clock_in: base + 1800, clock_out: base + 5400, reason: 'x' })).status, 400);
		await ok('POST', '/apps/timeclock/api/settings', { lock_through: '2026-06-30' });
		assert.strictEqual((await call('PUT', `/apps/timeclock/api/punches/${p.id}`, { clock_in: base, clock_out: base + 7200, reason: 'x' })).status, 403);
		await ok('POST', '/apps/timeclock/api/settings', { lock_through: '' });
		await ok('PUT', `/apps/timeclock/api/punches/${p.id}`, { clock_in: base, clock_out: base + 7200, reason: 'fix' });
	});

	await test('all report types run and CSV-friendly rows are returned', async () => {
		const { ok, db } = fresh();
		await ok('POST', '/apps/timeclock/api/entity/shifts', { name: 'Day', start_time: '08:00', end_time: '16:00' });
		const e = await ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Ed', pin: '4444', hourly_rate: 15, shift_id: 1, hire_date: '2026-01-01' });
		await ok('PUT', `/apps/timeclock/api/employees/${e.id}/leave`, { rules: [{ type: 'vacation', method: 'hourly', rate: 0.05 }] });
		await ok('POST', '/apps/timeclock/api/entity/holidays', { date: '2026-06-03', name: 'Test Day', hours: 8 });
		const t = Date.UTC(2026, 5, 2, 9, 30) / 1000;
		await ok('POST', '/apps/timeclock/api/punches', { employee_id: e.id, clock_in: t, clock_out: t + 10 * 3600, reason: 'seed' });
		for (const type of Object.keys(reports.TYPES)) {
			const r = await ok('GET', `/apps/timeclock/api/report/${type}?from=2026-06-01&to=2026-06-07`);
			assert.ok(Array.isArray(r.columns) && Array.isArray(r.rows), type);
		}
		const pp = (await ok('GET', '/apps/timeclock/api/report/payperiod?from=2026-06-01&to=2026-06-07')).rows[0];
		assert.strictEqual(pp.ot, 2); assert.strictEqual(pp.holiday, 8);
		const tardy = (await ok('GET', '/apps/timeclock/api/report/tardy?from=2026-06-01&to=2026-06-07')).rows;
		assert.strictEqual(tardy.length, 1); assert.strictEqual(tardy[0].late, 90);
	});

	await test('backup export → restore (replace) round trips; merge is idempotent', async () => {
		const a = fresh();
		const e = await a.ok('POST', '/apps/timeclock/api/entity/employees', { name: 'Flo', pin: '6666', uid: 'flo' });
		await a.ok('POST', '/apps/timeclock/api/punches', { employee_id: e.id, clock_in: 1780000000, clock_out: 1780003600, reason: 'seed' });
		await a.ok('POST', '/apps/timeclock/api/entity/holidays', { date: '2026-12-25', name: 'X', hours: 8 });
		const dump = await a.ok('GET', '/apps/timeclock/api/export');
		const b = fresh();
		await b.ok('POST', '/apps/timeclock/api/import', { data: dump, mode: 'replace' });
		assert.strictEqual(b.db.all('employees').length, 1); assert.strictEqual(b.db.all('punches').length, 1);
		const again = await b.ok('POST', '/apps/timeclock/api/import', { data: dump, mode: 'merge' });
		assert.strictEqual(again.punches.added, 0); assert.strictEqual(again.employees.skipped, 1);
		assert.strictEqual((await b.call('POST', '/apps/timeclock/api/import', { data: { nope: 1 }, mode: 'merge' })).status, 400);
	});

	await test('CSV import: employees, punches, adjustments with error reporting', async () => {
		const { ok, db } = fresh();
		let r = await ok('POST', '/apps/timeclock/api/import/rows', { entity: 'employees', rows: [
			{ Name: 'Gus', PIN: '7777', Department: 'Kitchen', Hourly_Rate: '$18.50', Salaried: 'no', Hire_Date: '2025-01-01', vacation_method: 'annual', vacation_annual: '80', personal_method: 'grant', personal_annual: '24' },
			{ name: '' }, { name: 'Hal', pin: 'xx' }] });
		assert.deepStrictEqual([r.added, r.errors.length], [1, 1]); // the blank row is ignored
		assert.strictEqual(db.all('departments')[0].name, 'Kitchen');
		assert.strictEqual(db.all('employees')[0].hourly_rate, 18.5);
		assert.deepStrictEqual(db.all('leave_rules').map(x => [x.type, x.method, x.annual]).sort(), [['personal', 'grant', 24], ['vacation', 'annual', 80]]);
		r = await ok('POST', '/apps/timeclock/api/import/rows', { entity: 'punches', rows: [{ employee: 'Gus', clock_in: '2026-03-02 08:00', clock_out: '2026-03-02 16:30' }, { employee: 'Nobody', clock_in: '2026-03-02 08:00' }, { employee: 'Gus', clock_in: '03/03/2026 8:00 AM', clock_out: '03/03/2026 4:00 PM' }] });
		assert.deepStrictEqual([r.added, r.errors.length], [2, 1]);
		r = await ok('POST', '/apps/timeclock/api/import/rows', { entity: 'punches', rows: [{ employee: 'Gus', clock_in: '2026-03-02 08:00', clock_out: '2026-03-02 16:30' }] });
		assert.strictEqual(r.skipped, 1);
		r = await ok('POST', '/apps/timeclock/api/import/rows', { entity: 'adjustments', rows: [{ employee: 'Gus', type: 'vacation', date: '2026-01-01', hours: '40' }, { employee: 'Gus', type: 'bogus', date: '2026-01-01', hours: '1' }] });
		assert.deepStrictEqual([r.added, r.errors.length], [1, 1]);
	});

	await test('sync client: initial merge, offline queue, id remapping, retry, idempotency', async () => {
		// A mock server that behaves like SyncService.php
		const server = new Store(path.join(tmp, 'server.json'));
		server.d.config.initial_done = false;
		const seen = new Set();
		let online = true, pushes = 0;
		const apply = (op, map) => {
			const res = id => (id < 0 ? map[op.e]?.[id] : id);
			const remap = d => { const o = Object.assign({}, d); for (const [col, ref] of Object.entries(require('../src/store').FK[op.e] || {})) if (o[col] < 0) o[col] = map[ref][o[col]]; return o; };
			if (op.t === 'insert') {
				if (op.cid && seen.has(op.cid)) return { id: [...server.d.tables[op.e]].find(r => r.cid === op.cid).id };
				const row = server.insert(op.e, Object.assign(remap(op.d), op.cid ? { cid: op.cid } : {}), { noSync: true, id: ++server.d.seq[op.e] });
				if (op.cid) seen.add(op.cid);
				(map[op.e] ||= {})[op.lid] = row.id; return { id: row.id };
			}
			if (op.t === 'update') { server.update(op.e, res(op.id), remap(op.d), { noSync: true }); return {}; }
			if (op.t === 'delete') { server.remove(op.e, res(op.id), { noSync: true }); return {}; }
			if (op.t === 'decide') { server.update('timeoff', op.id, { status: op.approve ? 'approved' : 'denied' }, { noSync: true }); return {}; }
			if (op.t === 'settings') { Object.assign(server.d.settings, op.d); return {}; }
			throw new Error('bad op');
		};
		const fetchImpl = async (url, opt) => {
			if (!online) { const e = new Error('fetch failed'); e.cause = { code: 'ENOTFOUND' }; throw e; }
			const p = url.split('/api')[1], body = opt.body ? JSON.parse(opt.body) : null;
			const reply = (o, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(o) });
			if (p === '/ping') return reply({ ok: true, user: 'admin', role: 'admin' });
			if (p === '/import') return reply(data.importAll(server, body.data, 'merge'));
			if (p === '/sync/push') { pushes++; const map = {}, results = body.ops.map((op, i) => { try { return Object.assign({ i, ok: true }, apply(op, map)); } catch (e) { return { i, ok: false, error: e.message }; } }); return reply({ results, map }); }
			if (p === '/sync/pull') { const tables = {}; for (const t of Object.keys(server.d.tables)) tables[t] = JSON.parse(JSON.stringify(server.d.tables[t])); return reply({ server_time: 1, settings: { kiosk_title: 'From server' }, tables }); }
			return reply({ error: 'nope' }, 404);
		};
		const db = new Store(path.join(tmp, 'client.json')); db.d.settings.timezone = 'UTC';
		const desktop = createDesktop({ db, dataDir: tmp, secrets: { encrypt: () => null, decrypt: s => s }, version: 't', fetchImpl });
		const r = createRouter({ db, desktop });
		const sess = { isAdmin: () => true, touch() {}, login() {}, logout() {} };
		const call = async (m, p, b) => (await r(m, p, b, sess));
		desktop.saveConfig({ url: 'https://cloud.example.com', user: 'admin', password: 'app-pass' });
		// local data created BEFORE the first sync (positive ids) is merged up
		await call('POST', '/api/entity/employees', { name: 'Ivy', pin: '1212', hourly_rate: 12 });
		await call('POST', '/api/punches', { employee_id: 1, clock_in: 1780000000, clock_out: 1780003600, reason: 'seed' });
		let s = await desktop.syncNow();
		assert.ok(s.ok); assert.strictEqual(server.all('employees').length, 1); assert.strictEqual(server.all('punches').length, 1);
		assert.strictEqual(db.settings.kiosk_title, 'From server');
		assert.strictEqual(desktop.status().initial_done, true);
		// now work "offline": new employee + punches referencing it (negative ids) + edit + delete
		online = false;
		const e2 = (await call('POST', '/api/entity/employees', { name: 'Jon', pin: '3434' })).body;
		assert.ok(e2.id < 0);
		await call('POST', '/station/local/punch', { employee_id: e2.id, pin: '3434' });
		await call('POST', '/station/local/punch', { employee_id: e2.id, pin: '3434' });
		await call('PUT', `/api/entity/employees/${e2.id}`, { hourly_rate: 30 }); // folds into the pending insert
		assert.ok(db.d.outbox.length >= 3);
		await assert.rejects(() => desktop.syncNow(), /offline|reach/);
		assert.ok(desktop.status().last_error);
		assert.strictEqual(db.all('employees').length, 2); // nothing lost
		online = true;
		s = await desktop.syncNow();
		assert.strictEqual(db.d.outbox.length, 0);
		assert.deepStrictEqual(db.all('employees').map(e => e.id).sort(), [1, 2]);
		assert.strictEqual(server.all('employees').find(e => e.name === 'Jon').hourly_rate, 30);
		const jon = server.all('employees').find(e => e.name === 'Jon');
		assert.strictEqual(server.all('punches').filter(p => p.employee_id === jon.id).length, 1);
		assert.strictEqual(server.all('punches').filter(p => p.employee_id === jon.id)[0].clock_out > 0, true);
		assert.ok(db.all('punches').every(p => p.employee_id > 0)); // remapped
		// a retried push of the same cid does not duplicate
		const before = server.all('punches').length;
		const op = { t: 'insert', e: 'punches', lid: -99, cid: 'dup-1', d: { employee_id: 1, clock_in: 5, clock_out: 6 } };
		const m = {}; apply(op, m); apply(op, m);
		assert.strictEqual(server.all('punches').length, before + 1);
		// rejected ops are kept for review
		db.record({ t: 'update', e: 'jobs', id: 12345, d: { name: 'x' } });
		const bad = { t: 'update', e: 'employees', id: 424242, d: { name: 'z' } };
		db.d.outbox.push(bad);
		const orig = server.update.bind(server);
		server.update = (t, id, d, o) => { if (id === 424242) throw new Error('Record no longer exists on the server'); if (id === 12345) throw new Error('Record no longer exists on the server'); return orig(t, id, d, o); };
		await desktop.syncNow();
		assert.strictEqual(desktop.status().failed.length, 2);
		assert.strictEqual(db.d.outbox.length, 0);
	});

	await test('statements: one section per person with hours and leave gained / used / balance', async () => {
		const { ok, call } = fresh();
		const a = await ok('POST', '/api/entity/employees', { name: 'Ann', pin: '1111', hourly_rate: 20, hire_date: '2026-01-01' });
		const b = await ok('POST', '/api/entity/employees', { name: 'Bob', pin: '2222', volunteer: 1 });
		await ok('PUT', `/api/employees/${a.id}/leave`, { rules: [{ type: 'vacation', method: 'hourly', rate: 0.05, annual: 0, cap: 0, carry: 0, wait_days: 0 }] });
		const day = Date.UTC(2026, 2, 3, 9) / 1000;
		await ok('POST', '/api/punches', { employee_id: a.id, clock_in: day, clock_out: day + 8 * 3600, reason: 't' });
		await ok('POST', '/api/punches', { employee_id: b.id, clock_in: day, clock_out: day + 4 * 3600, reason: 't' });
		const r = await ok('GET', `/api/statements?from=2026-03-01&to=2026-03-07&employee_ids=${a.id},${b.id},${a.id}`);
		assert.strictEqual(r.statements.length, 2); // duplicate id collapsed
		const sa = r.statements[0], sb = r.statements[1];
		assert.strictEqual(sa.employee.name, 'Ann');
		assert.strictEqual(Math.round(sa.summary.totals.total * 100) / 100, 8);
		assert.strictEqual(sa.punches.length, 1);
		assert.strictEqual(sa.leave.leave_year, 2026);
		assert.strictEqual(Math.round(sa.leave.types.vacation.balance * 100) / 100, 0.4); // 8 h x 0.05, as of the period end
		assert.strictEqual(sb.employee.volunteer, true);
		assert.strictEqual(sb.leave.types.vacation.balance, 0); // volunteers accrue nothing
		assert.strictEqual((await call('GET', '/api/statements?from=2026-03-01&to=2026-03-07')).status, 400); // nobody chosen
		assert.strictEqual((await call('GET', `/api/statements?from=2026-03-08&to=2026-03-01&employee_ids=${a.id}`)).status, 400);
	});

	await test('password fallback without OS keyring; plain http to a remote host is refused', async () => {
		const { desktop, db } = fresh();
		desktop.saveConfig({ url: 'https://x.example', user: 'u', password: 'secret' });
		assert.ok(db.d.config.pass.startsWith('plain:'));
		desktop.saveConfig({ url: 'http://remote.example' });
		await assert.rejects(() => desktop.test(), /https/);
	});

	console.log(`\nEngine: ${n} tests passed`);
})();
