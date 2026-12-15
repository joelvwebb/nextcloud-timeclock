'use strict';
/* Local "server": maps the same URLs the web UI uses onto the offline engine. */
const crypto = require('crypto');
const U = require('./util');
const calc = require('./calc');
const svc = require('./services');
const reports = require('./reports');
const data = require('./data');
const { normalize } = require('./settings');
const { UserError, round } = U;

const ENTITIES = ['employees', 'departments', 'jobs', 'shifts', 'holidays', 'messages', 'adjustments'];
const BLANK = {
	employees: { uid: '', name: '', email: '', pin: '', badge: '', department_id: 0, shift_id: 0, job_id: 0, hourly_rate: 0, salaried: 0, weekly_salary: 0, ot_exempt: 0, volunteer: 0, active: 1, hire_date: '', no_holiday: 0 },
	departments: { name: '' }, jobs: { code: '', name: '', active: 1 }, shifts: { name: '', start_time: '', end_time: '', pay_diff: 0 },
	holidays: { date: '', name: '', hours: 8, affects_ot: 0 }, messages: { employee_id: 0, text: '', active: 1 }, adjustments: { employee_id: 0, type: 'vacation', date: '', hours: 0, note: '' },
};
const ORDER = { employees: 'name', departments: 'name', jobs: 'name', shifts: 'name', holidays: 'date', messages: 'id', adjustments: 'date' };

function clean(entity, d) {
	const o = {};
	for (const [k, def] of Object.entries(BLANK[entity])) {
		if (d[k] === undefined) continue;
		o[k] = typeof def === 'number' ? (d[k] === true ? 1 : (Number(d[k]) || 0)) : String(d[k] ?? '');
	}
	return o;
}

function scryptHash(pw, salt) { return crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 32).toString('hex'); }

function createRouter({ db, desktop }) {
	const routes = [];
	const add = (method, pattern, fn, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, public: !!opts.public });
	const now = () => Math.floor(Date.now() / 1000);
	const zone = () => calc.tz(db);
	const ACTOR = 'admin';
	const emp = id => { const e = db.one('employees', +id); if (!e) throw new UserError(+id ? 'Employee not found.' : 'Choose an employee.', 404); return e; };

	/* ---------------- auth ---------------- */
	add('GET', '/auth/status', () => ({ hasPassword: !!db.d.admin }), { public: true });
	add('POST', '/auth/setup', (q, b, s) => {
		if (db.d.admin) throw new UserError('Password already set.', 403);
		if (String(b.password || '').length < 6) throw new UserError('Use at least 6 characters.');
		const salt = crypto.randomBytes(16).toString('hex');
		db.d.admin = { salt, hash: scryptHash(b.password, salt) }; db.save(); s.login();
		return { ok: true };
	}, { public: true });
	add('POST', '/auth/login', (q, b, s) => {
		if (!db.d.admin) throw new UserError('No admin password set yet.', 400);
		throttle('admin');
		const ok = crypto.timingSafeEqual(Buffer.from(scryptHash(String(b.password || ''), db.d.admin.salt), 'hex'), Buffer.from(db.d.admin.hash, 'hex'));
		if (!ok) { fail('admin'); throw new UserError('Wrong password.', 403); }
		s.login();
		return { ok: true };
	}, { public: true });
	add('POST', '/auth/logout', (q, b, s) => { s.logout(); return { ok: true }; }, { public: true });

	const attempts = {};
	function throttle(key) {
		const a = attempts[key];
		if (a && a.n >= 5 && Date.now() < a.until) throw new UserError('Too many attempts. Please wait a minute.', 429);
	}
	function fail(key) {
		const a = attempts[key] = attempts[key] || { n: 0, until: 0 };
		a.n++; if (a.n >= 5) { a.until = Date.now() + 60000; if (a.n > 5) a.n = 5; }
		setTimeout(() => { if (attempts[key] === a && Date.now() >= a.until) delete attempts[key]; }, 61000).unref?.();
	}
	const ok = key => { delete attempts[key]; };

	/* ---------------- public PIN station ---------------- */
	function stationAuth(b) {
		// staff pick their name and type their PIN; a badge code works for the chosen person or alone (card reader)
		const pin = String(b.pin || '').trim(), id = +b.employee_id || 0;
		throttle('pin');
		let e = null;
		if (pin) {
			if (id !== 0) { // offline-created employees have negative local ids
				const c = db.one('employees', id);
				if (c && c.active && ((c.pin && c.pin === pin) || (c.badge && c.badge === pin))) e = c;
			} else e = db.find('employees', x => x.active && x.badge && x.badge === pin);
		}
		if (!e) { fail('pin'); throw new UserError('Invalid PIN.', 403); }
		ok('pin');
		return e;
	}
	const stationView = e => {
		const o = svc.overview(db, e);
		if (!db.settings.kiosk_show_hours) { o.week = null; o.balances = null; }
		return o;
	};
	add('GET', '/station/:t/config', () => {
		const s = db.settings;
		return {
			title: s.kiosk_title, list: true, employees: (() => {
				// dot colours on the station list: in = clocked in, leave = approved time off today, out = everyone else
				const day = calc.today(db);
				const leave = new Map(db.all('timeoff', t => t.status === 'approved' && t.start_date <= day && t.end_date >= day).map(t => [t.employee_id, t.type]));
				return db.all('employees', e => e.active).sort((a, b) => a.name.localeCompare(b.name)).map(e => {
					const o = db.openPunch(e.id);
					const status = o && o.source !== 'timeoff' ? 'in' : (leave.has(e.id) ? 'leave' : 'out');
					return leave.has(e.id) ? { id: e.id, name: e.name, status, leave: leave.get(e.id) } : { id: e.id, name: e.name, status };
				});
			})(),
			allow_timechange: s.kiosk_allow_timechange, capture_photo: s.capture_photo, require_photo: s.require_photo, capture_geo: s.capture_geo, require_note: s.require_note,
			allow_timeoff: s.kiosk_allow_timeoff, allow_tips: s.kiosk_allow_tips, show_hours: s.kiosk_show_hours, now: now(), timezone: s.timezone || calc.tz(db),
			today: calc.today(db), week_start: +s.week_start || 0, pay_period: s.pay_period || 'weekly', pay_anchor: s.pay_anchor || '',
		};
	}, { public: true });
	add('POST', '/station/:t/login', (q, b) => stationView(stationAuth(b)), { public: true });
	add('POST', '/station/:t/punch', (q, b) => {
		const e = stationAuth(b), actor = 'station:' + e.name;
		const o = { job_id: b.job_id, note: b.note, photo: b.photo, lat: b.lat, lng: b.lng };
		let action = b.action || 'auto';
		if (action === 'auto') action = db.openPunch(e.id) ? 'out' : 'in';
		if (action === 'in') svc.clockIn(db, e, o, actor, 'station');
		else if (action === 'out') svc.clockOut(db, e, o, actor, 'station');
		else if (action === 'switch') svc.switchJob(db, e, o, actor, 'station');
		else throw new UserError('Unknown action.');
		const v = stationView(e); v.did = action; return v;
	}, { public: true });
	add('POST', '/station/:t/timeoff', (q, b) => {
		if (!db.settings.kiosk_allow_timeoff) throw new UserError('Time off requests are not available here.');
		const e = stationAuth(b);
		svc.requestTimeoff(db, e, b.type || 'vacation', b.start_date, b.end_date || b.start_date, +b.hours_per_day || 8, b.note, 'station:' + e.name);
		return stationView(e);
	}, { public: true });
	add('POST', '/station/:t/timechange', (q, b) => {
		if (!db.settings.kiosk_allow_timechange) throw new UserError('Time change requests are not available here.');
		const e = stationAuth(b);
		svc.requestTimechange(db, e, +b.punch_id || 0, b.date, b.start, b.end, b.reason, 'station:' + e.name);
		return stationView(e);
	}, { public: true });
	add('POST', '/station/:t/timechange/cancel', (q, b) => {
		const e = stationAuth(b), r = db.one('timechange', +b.id);
		if (!r || r.employee_id !== e.id || r.status !== 'pending') throw new UserError('Only your own pending requests can be cancelled.');
		svc.cancelTimechange(db, r.id, 'station:' + e.name);
		return stationView(e);
	}, { public: true });
	add('POST', '/station/:t/timeoff/cancel', (q, b) => {
		const e = stationAuth(b), r = db.one('timeoff', +b.id);
		if (!r || r.employee_id !== e.id || r.status !== 'pending') throw new UserError('Only your own pending requests can be cancelled.');
		svc.cancelTimeoff(db, r.id, 'station:' + e.name);
		return stationView(e);
	}, { public: true });
	add('POST', '/station/:t/hours', (q, b) => {
		if (!db.settings.kiosk_show_hours) throw new UserError('Hours are not shown at this station.');
		return svc.hoursFor(db, stationAuth(b), String(b.from || ''), String(b.to || ''));
	}, { public: true });
	add('POST', '/station/:t/tip', (q, b) => {
		if (!db.settings.kiosk_allow_tips) throw new UserError('Tip entry is not available here.');
		const e = stationAuth(b), cash = +b.cash || 0, card = +b.card || 0, out = +b.paid_out || 0;
		if (cash < 0 || card < 0 || out < 0 || cash + card + out <= 0) throw new UserError('Enter a tip amount.');
		db.insert('tips', { employee_id: e.id, date: b.date || calc.today(db), cash, card, paid_out: out, note: String(b.note || '').slice(0, 250) });
		svc.audit(db, 'station:' + e.name, 'tip', e.id, `cash ${cash} card ${card} out ${out}`);
		return stationView(e);
	}, { public: true });

	/* ---------------- admin API ---------------- */
	add('GET', '/api/me', () => ({ uid: 'admin', role: 'admin', overview: null, settings: db.settings, report_types: reports.TYPES, timeoff_types: calc.leaveMeta(), station_url: null, desktop: true }));

	add('POST', '/api/punch/in', (q, b) => { const e = emp(b.employee_id); svc.clockIn(db, e, b, ACTOR, 'manager'); return svc.overview(db, e); });
	add('POST', '/api/punch/out', (q, b) => { const e = emp(b.employee_id); svc.clockOut(db, e, b, ACTOR, 'manager'); return svc.overview(db, e); });
	add('POST', '/api/punch/switch', (q, b) => { const e = emp(b.employee_id); svc.switchJob(db, e, b, ACTOR, 'manager'); return svc.overview(db, e); });
	add('POST', '/api/punch/forceout', (q, b) => { svc.clockOut(db, emp(b.employee_id), { note: 'Clocked out by manager' }, ACTOR, 'manager'); return { ok: true }; });
	add('GET', '/api/whosin', () => reports.run(db, 'whosin', {}));

	add('GET', '/api/punches', q => {
		const e = emp(q.employee_id), from = q.from || calc.weekStart(db, calc.today(db)), to = q.to || calc.today(db);
		const f = U.dayStart(from, zone()), t = U.dayStart(U.addDays(to, 1), zone());
		const punches = db.all('punches', p => p.employee_id === e.id && p.clock_in >= f && p.clock_in < t).sort((a, b) => b.clock_in - a.clock_in)
			.map(p => { const o = Object.assign({}, p, { has_photo: !!p.photo, job: svc.jobName(db, p.job_id) }); delete o.photo; return o; });
		return { employee: { id: e.id, name: e.name }, punches, summary: calc.compute(db, e, from, to) };
	});
	add('GET', '/api/statements', q => {
		const from = q.from || calc.weekStart(db, calc.today(db)), to = q.to || calc.today(db);
		if (to < from) throw new UserError('The end date is before the start date.');
		const ids = [...new Set(String(q.employee_ids || '').split(',').map(x => +x).filter(Boolean))];
		if (!ids.length) throw new UserError('Choose at least one employee.');
		const f = U.dayStart(from, zone()), t = U.dayStart(U.addDays(to, 1), zone());
		const statements = ids.map(id => db.one('employees', id)).filter(Boolean).map(e => ({
			employee: { id: e.id, name: e.name, volunteer: !!e.volunteer },
			punches: db.all('punches', p => p.employee_id === e.id && p.clock_in >= f && p.clock_in < t).sort((a, b) => a.clock_in - b.clock_in)
				.map(p => ({ clock_in: p.clock_in, clock_out: p.clock_out, job: svc.jobName(db, p.job_id), source: p.source, note: p.note, edited: p.edited })),
			summary: calc.compute(db, e, from, to), leave: calc.balances(db, e, to),
		}));
		return { from, to, statements };
	});
	add('GET', '/api/punches/:id/photo', q => { const p = db.one('punches', +q.id); if (!p) throw new UserError('Not found', 404); return { photo: p.photo }; });

	const checkLock = ts => { if (calc.isLocked(db, ts)) throw new UserError(`This pay period is locked (through ${db.settings.lock_through}). Change the lock date in Setup to edit it.`, 403); };
	function validatePunch(employeeId, b, ignoreId) {
		const inn = +b.clock_in || 0, out = b.clock_out === null || b.clock_out === undefined || b.clock_out === '' ? null : +b.clock_out;
		if (inn <= 0) throw new UserError('Clock-in time is required.');
		if (out !== null && out <= inn) throw new UserError('Clock-out must be after clock-in.');
		checkLock(inn);
		if (ignoreId) { const old = db.one('punches', ignoreId); if (old) checkLock(old.clock_in); }
		if (!String(b.reason || '').trim()) throw new UserError('Please give a reason for this change (it is recorded in the audit trail).');
		for (const p of db.all('punches', x => x.employee_id === employeeId)) {
			if (p.id === ignoreId) continue;
			if (inn < (p.clock_out ?? Infinity) && (out ?? Infinity) > p.clock_in) throw new UserError(`This overlaps another punch (${U.fmt(p.clock_in, zone())}).`);
		}
		return { clock_in: inn, clock_out: out };
	}
	add('POST', '/api/punches', (q, b) => {
		const e = emp(b.employee_id), t = validatePunch(e.id, b, null), fz = ts => U.fmt(ts, zone());
		const p = db.insert('punches', Object.assign({ employee_id: e.id, job_id: +b.job_id || 0, note: b.note || '', out_note: '', photo: '', lat: 0, lng: 0, force_ot: b.force_ot ? 1 : 0, timeoff_id: 0, source: 'manager', created_by: ACTOR, edited: 1, edit_reason: b.reason }, t));
		svc.audit(db, ACTOR, 'punch_add', e.id, `#${p.id} ${fz(t.clock_in)} → ${t.clock_out ? fz(t.clock_out) : ''}: ${b.reason}`);
		return p;
	});
	add('PUT', '/api/punches/:id', (q, b) => {
		const p = db.one('punches', +q.id); if (!p) throw new UserError('Punch not found.', 404);
		const t = validatePunch(p.employee_id, b, p.id), fz = ts => (ts ? U.fmt(ts, zone()) : '');
		const before = { clock_in: p.clock_in, clock_out: p.clock_out }; // update() mutates the stored row
		db.update('punches', p.id, Object.assign({ job_id: +b.job_id || 0, note: b.note || '', force_ot: b.force_ot ? 1 : 0, edited: 1, edit_reason: b.reason }, t));
		svc.audit(db, ACTOR, 'punch_edit', p.employee_id, `#${p.id} was ${fz(before.clock_in)} → ${fz(before.clock_out)}; now ${fz(t.clock_in)} → ${fz(t.clock_out)}: ${b.reason}`);
		return db.one('punches', p.id);
	});
	add('DELETE', '/api/punches/:id', (q, b) => {
		const p = db.one('punches', +q.id); if (!p) throw new UserError('Punch not found.', 404);
		const reason = String(q.reason || b.reason || '').trim();
		if (!reason) throw new UserError('Please give a reason for deleting this punch.');
		checkLock(p.clock_in);
		db.remove('punches', p.id);
		svc.audit(db, ACTOR, 'punch_delete', p.employee_id, `#${p.id} ${U.fmt(p.clock_in, zone())} → ${p.clock_out ? U.fmt(p.clock_out, zone()) : ''}: ${reason}`);
		return { ok: true };
	});

	add('GET', '/api/timeoff', q => {
		const names = {}; db.all('employees').forEach(e => { names[e.id] = e.name; });
		let rows = db.all('timeoff', r => (!q.employee_id || r.employee_id === +q.employee_id) && (!q.status || r.status === q.status)).sort((a, b) => b.id - a.id).slice(0, 300);
		rows = rows.map(r => Object.assign({}, r, { employee: names[r.employee_id] || '?' }));
		return { requests: rows, balances: (q.balance_for || q.employee_id) ? calc.balances(db, emp(q.balance_for || q.employee_id)) : null };
	});
	add('GET', '/api/timechange', q => {
		const zone = calc.tz(db), names = {}; db.all('employees').forEach(e => { names[e.id] = e.name; });
		return { requests: db.all('timechange', r => (!q.employee_id || r.employee_id === +q.employee_id) && (!q.status || r.status === q.status)).sort((a, b) => b.id - a.id).slice(0, 300)
			.map(r => Object.assign({}, r, { employee: names[r.employee_id] || '?', in: U.fmt(r.clock_in, zone), out: U.fmt(r.clock_out, zone), was_in: r.orig_in ? U.fmt(r.orig_in, zone) : '', was_out: r.orig_out ? U.fmt(r.orig_out, zone) : '' })) };
	});
	add('POST', '/api/timechange/:id/decide', (q, b) => svc.decideTimechange(db, +q.id, !!b.approve, ACTOR));
	add('DELETE', '/api/timechange/:id', q => { svc.cancelTimechange(db, +q.id, ACTOR); return { ok: true }; });
	add('POST', '/api/timeoff', (q, b) => svc.requestTimeoff(db, emp(b.employee_id), b.type, b.start_date, b.end_date || b.start_date, +b.hours_per_day || 8, b.note, ACTOR));
	add('POST', '/api/timeoff/:id/decide', (q, b) => svc.decideTimeoff(db, +q.id, !!b.approve, ACTOR));
	add('DELETE', '/api/timeoff/:id', q => { svc.cancelTimeoff(db, +q.id, ACTOR); return { ok: true }; });

	add('GET', '/api/tips', q => {
		const e = emp(q.employee_id), from = q.from || calc.today(db).slice(0, 8) + '01', to = q.to || calc.today(db);
		return db.all('tips', t => t.employee_id === e.id && t.date >= from && t.date <= to).sort((a, b) => b.date.localeCompare(a.date));
	});
	add('POST', '/api/tips', (q, b) => {
		const e = emp(b.employee_id), cash = +b.cash || 0, card = +b.card || 0, out = +b.paid_out || 0;
		if (cash < 0 || card < 0 || out < 0 || cash + card + out <= 0) throw new UserError('Enter a tip amount.');
		const t = db.insert('tips', { employee_id: e.id, date: b.date || calc.today(db), cash, card, paid_out: out, note: b.note || '' });
		svc.audit(db, ACTOR, 'tip', e.id, `cash ${cash} card ${card} out ${out}`);
		return t;
	});
	add('DELETE', '/api/tips/:id', q => { db.remove('tips', +q.id); return { ok: true }; });

	add('GET', '/api/report/:type', q => reports.run(db, q.type, { from: q.from, to: q.to, employee_id: +q.employee_id || 0, department_id: +q.department_id || 0, inactive: q.inactive === 'true' }));

	/* entities */
	const ent = e => { if (!ENTITIES.includes(e)) throw new UserError('Unknown entity', 404); return e; };
	function checkEmployee(d, id) {
		// PINs may be shared (the station asks for the name first); badges sign in without a name, so they stay unique.
		for (const [k, against] of [['badge', ['pin', 'badge']], ['pin', ['badge']]]) if (d[k]) for (const k2 of against) {
			const other = db.find('employees', x => x[k2] === String(d[k]));
			if (other && other.id !== id) throw new UserError(k === 'pin' ? `That PIN is the badge code of ${other.name}. Choose another PIN.` : `That badge code is already used by ${other.name}.`);
		}
		if (d.pin && !/^\d{3,10}$/.test(String(d.pin))) throw new UserError('PIN must be 3–10 digits.');
		if (d.name !== undefined && String(d.name).trim() === '') throw new UserError('Name is required.');
		data.payRules(d, id ? db.one('employees', id) || {} : {});
	}
	add('GET', '/api/entity/:entity', q => {
		const e = ent(q.entity), k = ORDER[e];
		return db.all(e).sort((a, b) => (typeof a[k] === 'number' ? a[k] - b[k] : String(a[k]).localeCompare(String(b[k]))) || a.id - b.id);
	});
	add('POST', '/api/entity/:entity', (q, b) => {
		const e = ent(q.entity); let d = clean(e, b);
		if (e === 'employees') {
			checkEmployee(d, null);
			d = Object.assign({ active: 1, hire_date: new Date().toISOString().slice(0, 10) }, d);
			if (!d.pin) d.pin = data.randomPin(db);
		}
		return db.insert(e, Object.assign({}, BLANK[e], d));
	});
	add('PUT', '/api/entity/:entity/:id', (q, b) => {
		const e = ent(q.entity), id = +q.id;
		if (!db.one(e, id)) throw new UserError('Not found', 404);
		const d = clean(e, b);
		if (e === 'employees') checkEmployee(d, id);
		return db.update(e, id, d);
	});
	add('DELETE', '/api/entity/:entity/:id', q => {
		const e = ent(q.entity), id = +q.id;
		if (e === 'employees' && db.find('punches', p => p.employee_id === id)) throw new UserError('This employee has punches. Mark them inactive instead of deleting.');
		db.remove(e, id);
		if (e === 'employees') db.all('leave_rules', r => r.employee_id === id).forEach(r => db.remove('leave_rules', r.id));
		return { ok: true };
	});
	add('GET', '/api/employees/:id/leave', q => {
		const e = emp(q.id), have = calc.leaveRules(db, e.id);
		return { rules: Object.entries(calc.LEAVE_TYPES).filter(([, t]) => t.tracked).map(([k, t]) => { const r = have[k] || {}; return { type: k, label: t.label, method: r.method || 'none', rate: r.rate || 0, annual: r.annual || 0, cap: r.cap || 0, carry: r.carry || 0, wait_days: r.wait_days || 0 }; }) };
	});
	add('PUT', '/api/employees/:id/leave', (q, b) => {
		const e = emp(q.id);
		for (const r of b.rules || []) {
			if (!calc.LEAVE_TYPES[r.type] || !calc.LEAVE_TYPES[r.type].tracked) throw new UserError('Unknown leave type');
			data.saveRule(db, e.id, r.type, r);
		}
		return { ok: true };
	});
	add('POST', '/api/employees/import', () => { throw new UserError('Not available in the desktop app. Use Data → CSV import, or sync with Nextcloud (which has your user list).'); });

	add('GET', '/api/settings', () => db.settings);
	add('POST', '/api/settings', (q, b) => {
		db.d.settings = normalize(b, db.settings);
		db.record({ t: 'settings', d: Object.assign({}, db.d.settings) });
		db.save();
		return db.settings;
	});

	add('GET', '/api/export', () => data.exportAll(db));
	add('POST', '/api/import', (q, b) => data.importAll(db, b.data, b.mode === 'replace' ? 'replace' : 'merge'));
	add('POST', '/api/import/rows', (q, b) => data.importRows(db, String(b.entity || ''), Array.isArray(b.rows) ? b.rows : []));

	/* desktop-only */
	add('GET', '/api/desktop/status', () => desktop.status());
	add('POST', '/api/desktop/config', async (q, b) => desktop.saveConfig(b));
	add('POST', '/api/desktop/test', async () => desktop.test());
	add('POST', '/api/desktop/sync', async () => desktop.syncNow());
	add('POST', '/api/desktop/discard-failed', () => desktop.discardFailed());
	add('POST', '/api/desktop/backup', () => desktop.backup());
	add('POST', '/api/desktop/admin-password', (q, b) => {
		if (String(b.password || '').length < 6) throw new UserError('Use at least 6 characters.');
		const salt = crypto.randomBytes(16).toString('hex');
		db.d.admin = { salt, hash: scryptHash(b.password, salt) }; db.save();
		return { ok: true };
	});

	return async function handle(method, rawPath, body, session) {
		try {
			const [path, qs] = rawPath.split('?');
			const query = Object.fromEntries(new URLSearchParams(qs || ''));
			const clean2 = path.replace(/^\/apps\/timeclock/, '');
			for (const r of routes) {
				if (r.method !== method) continue;
				const m = r.re.exec(clean2);
				if (!m) continue;
				if (!r.public && !session.isAdmin()) return { status: 403, body: { error: 'Administrator login required.', locked: true } };
				if (!r.public) session.touch();
				const params = Object.assign({}, query, m.groups || {});
				return { status: 200, body: await r.fn(params, body || {}, session) };
			}
			return { status: 404, body: { error: 'Not found: ' + clean2 } };
		} catch (e) {
			if (e instanceof UserError) return { status: e.code || 400, body: { error: e.message } };
			console.error(e);
			return { status: 500, body: { error: 'Internal error: ' + e.message } };
		}
	};
}
module.exports = { createRouter };
