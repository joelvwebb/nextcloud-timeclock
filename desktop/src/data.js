'use strict';
/* Backup export / restore and CSV row import. Same JSON format as DataService.php. */
const crypto = require('crypto');
const U = require('./util');
const calc = require('./calc');
const { TABLES, FK } = require('./store');
const { UserError } = U;

const strip = r => { const o = Object.assign({}, r); delete o.cid; return o; };

function exportAll(db) {
	const tables = {};
	for (const t of TABLES) tables[t] = db.all(t).map(strip);
	const set = Object.assign({}, db.settings); delete set.kiosk_token;
	return { app: 'timeclock', format: 1, exported_at: new Date().toISOString(), settings: set, tables };
}

const lower = v => String(v ?? '').toLowerCase();
/* Employees match on their Nextcloud user id OR their name (same as the server). */
function keysOf(t, r) {
	if (t !== 'employees') return [naturalKey(t, r)];
	const k = ['n:' + lower(String(r.name).trim().replace(/\s+/g, ' '))];
	if (r.uid) k.unshift('u:' + r.uid);
	return k;
}
function naturalKey(t, r) {
	switch (t) {
		case 'departments': case 'shifts': return lower(r.name);
		case 'jobs': return lower((r.code || '') + '|' + (r.name || ''));
		case 'holidays': return String(r.date);
		case 'leave_rules': return r.employee_id + '|' + r.type;
		case 'employees': return r.uid ? 'u:' + r.uid : 'n:' + lower(r.name);
		case 'timeoff': return [r.employee_id, r.type, r.start_date, r.end_date].join('|');
		case 'timechange': return r.employee_id + '|' + r.clock_in + '|' + r.clock_out;
		case 'punches': return r.employee_id + '|' + r.clock_in;
		case 'tips': return [r.employee_id, r.date, r.cash, r.card, r.paid_out].join('|');
		case 'adjustments': return [r.employee_id, r.type, r.date, r.hours].join('|');
		case 'messages': return r.employee_id + '|' + r.text;
		case 'audit': return [r.ts, r.actor, r.action, r.employee_id, crypto.createHash('md5').update(String(r.detail || '')).digest('hex')].join('|');
	}
}

const BLANK = {
	employees: { uid: '', name: '', email: '', pin: '', badge: '', department_id: 0, shift_id: 0, job_id: 0, hourly_rate: 0, salaried: 0, weekly_salary: 0, ot_exempt: 0, volunteer: 0, active: 1, hire_date: '', no_holiday: 0 },
	leave_rules: { employee_id: 0, type: '', method: 'none', rate: 0, annual: 0, cap: 0, carry: 0, wait_days: 0 },
	departments: { name: '' }, jobs: { code: '', name: '', active: 1 }, shifts: { name: '', start_time: '', end_time: '', pay_diff: 0 },
	holidays: { date: '', name: '', hours: 8, affects_ot: 0 },
	punches: { employee_id: 0, job_id: 0, clock_in: 0, clock_out: null, note: '', out_note: '', photo: '', lat: 0, lng: 0, source: 'web', force_ot: 0, timeoff_id: 0, created_by: '', edited: 0, edit_reason: '' },
	timeoff: { employee_id: 0, type: 'vacation', start_date: '', end_date: '', hours_per_day: 8, hours_total: 0, status: 'pending', note: '', decided_by: '', decided_at: 0, created: 0 },
	timechange: { employee_id: 0, punch_id: 0, clock_in: 0, clock_out: 0, orig_in: 0, orig_out: 0, reason: '', status: 'pending', decided_by: '', decided_at: 0, created: 0 },
	tips: { employee_id: 0, date: '', cash: 0, card: 0, paid_out: 0, note: '' }, adjustments: { employee_id: 0, type: 'vacation', date: '', hours: 0, note: '' },
	messages: { employee_id: 0, text: '', active: 1 }, audit: { ts: 0, actor: '', action: '', employee_id: 0, detail: '' },
};
const fill = (t, r) => { const o = Object.assign({}, BLANK[t]); for (const k of Object.keys(BLANK[t])) if (r[k] !== undefined) o[k] = r[k]; return o; };

function importAll(db, data, mode) {
	if (!data || data.app !== 'timeclock' || !data.tables) throw new UserError('This is not a Time Clock backup file.');
	if ((data.format || 0) > 1) throw new UserError('This backup was made by a newer version.');
	if (mode === 'replace') {
		if (db.syncing) throw new UserError('“Replace” is not available while connected to Nextcloud. Use “Merge”, or restore on the server.');
		for (const t of [...TABLES].reverse()) { db.d.tables[t] = []; db.d.seq[t] = 0; }
		db.d.outbox = [];
	}
	const map = {}, report = {};
	for (const t of TABLES) {
		const existing = {};
		if (mode !== 'replace') db.all(t).forEach(r => { keysOf(t, r).forEach(k => { if (existing[k] === undefined) existing[k] = r.id; }); });
		report[t] = { added: 0, skipped: 0 };
		map[t] = {};
		for (const raw of data.tables[t] || []) {
			const old = +raw.id || 0;
			const row = fill(t, raw);
			for (const [col, ref] of Object.entries(FK[t] || {})) if (row[col]) row[col] = map[ref][row[col]] || 0;
			const keys = keysOf(t, row);
			const hit = keys.map(k => existing[k]).find(v => v !== undefined);
			if (hit !== undefined) { map[t][old] = hit; report[t].skipped++; continue; }
			const inserted = db.insert(t, row);
			keys.forEach(k => { existing[k] = inserted.id; }); map[t][old] = inserted.id; report[t].added++;
		}
	}
	if (mode === 'replace' && data.settings) {
		const { normalize } = require('./settings');
		db.d.settings = normalize(data.settings, db.d.settings);
	}
	db.save();
	return report;
}

/* ------------------------------ CSV rows ------------------------------ */

const normRow = row => { const o = {}; for (const [k, v] of Object.entries(row)) o[String(k).trim().toLowerCase().replace(/[ -]/g, '_')] = typeof v === 'string' ? v.trim() : v; return o; };
const bool = (v, def = false) => (v === undefined || v === null || v === '' ? (def ? 1 : 0) : (['1', 'y', 'yes', 'true', 'x'].includes(lower(v)) ? 1 : 0));
const num = v => parseFloat(String(v ?? '').replace(/[$,]/g, '')) || 0;

function parseTs(db, v) {
	v = String(v).trim();
	if (/^\d{9,11}$/.test(v)) return +v;
	const zone = calc.tz(db);
	let m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v);
	if (m) return U.localToTs(`${m[1]}-${U.p2(m[2])}-${U.p2(m[3])}`, +m[4], +m[5], +(m[6] || 0), zone);
	m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/.exec(v);
	if (m) {
		let h = +m[4]; const ap = lower(m[6]);
		if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
		return U.localToTs(`${m[3]}-${U.p2(m[1])}-${U.p2(m[2])}`, h, +m[5], 0, zone);
	}
	throw new UserError(`Cannot read date/time '${v}' (use YYYY-MM-DD HH:MM)`);
}

function randomPin(db) {
	let pin;
	do { pin = String(1000 + crypto.randomInt(9000)); } while (db.find('employees', e => e.pin === pin || e.badge === pin));
	return pin;
}

function findEmployee(db, ref) {
	ref = String(ref || '').trim();
	if (!ref) return null;
	const hit = db.find('employees', e => lower(e.name) === lower(ref) || (e.uid && lower(e.uid) === lower(ref)));
	if (hit) return hit;
	const byPin = db.all('employees', e => e.pin && e.pin === ref);   // a PIN identifies someone only if nobody else shares it
	return byPin.length === 1 ? byPin[0] : null;
}

function lookup(db, table, ref, create) {
	if (!ref) return 0;
	const r = db.find(table, x => lower(x.name) === lower(ref) || (table === 'jobs' && x.code && lower(x.code) === lower(ref)));
	if (r) return r.id;
	if (!create) return 0;
	return db.insert(table, table === 'jobs' ? { name: ref, code: '', active: 1 } : { name: ref }).id;
}

function importRows(db, entity, rows) {
	const res = { added: 0, updated: 0, skipped: 0, errors: [] };
	if (!['employees', 'leave_rules', 'departments', 'jobs', 'shifts', 'holidays', 'punches', 'adjustments', 'tips'].includes(entity)) throw new UserError('Unsupported import type.');
	rows.forEach((raw, i) => {
		try {
			const r = normRow(raw || {});
			if (!Object.values(r).some(v => v !== '' && v !== null && v !== undefined)) return;
			importOne(db, entity, r, res);
		} catch (e) {
			if (!(e instanceof UserError)) throw e;
			res.errors.push({ row: i + 2, error: e.message });
		}
	});
	return res;
}

function upsert(db, res, table, ex, d) {
	if (ex) { db.update(table, ex.id, d); res.updated++; } else { db.insert(table, fill(table, d)); res.added++; }
}

/** Pay-type consistency: volunteers are unpaid; FLSA exempt status requires a salary. Returns the (possibly adjusted) fields. */
function payRules(d, current = {}) {
	const m = Object.assign({}, current, d);
	if (m.volunteer) return Object.assign(d, { salaried: 0, ot_exempt: 0, hourly_rate: 0, weekly_salary: 0, volunteer: 1 });
	if (m.ot_exempt && !m.salaried) throw new UserError('Overtime-exempt (FLSA) employees must be paid a salary. Choose Salary, or set the status to Non-exempt.');
	return d;
}

function validateRule(r) {
	if (!calc.LEAVE_METHODS.includes(r.method || 'none')) throw new UserError('Accrual method must be one of: ' + calc.LEAVE_METHODS.join(', '));
	for (const k of ['rate', 'annual', 'cap', 'wait_days']) if ((+r[k] || 0) < 0) throw new UserError(k + ' cannot be negative');
}
function saveRule(db, empId, type, rule) {
	const d = { employee_id: empId, type, method: rule.method || 'none', rate: +rule.rate || 0, annual: +rule.annual || 0, cap: +rule.cap || 0, carry: +rule.carry || 0, wait_days: Math.round(+rule.wait_days || 0) };
	validateRule(d);
	const ex = db.find('leave_rules', x => x.employee_id === empId && x.type === type);
	if (ex) db.update('leave_rules', ex.id, d); else db.insert('leave_rules', d);
}

function importOne(db, entity, r, res) {
	switch (entity) {
		case 'departments':
			if (!r.name) throw new UserError('name is required');
			if (lookup(db, 'departments', r.name, false)) res.skipped++; else { db.insert('departments', { name: r.name }); res.added++; }
			return;
		case 'jobs': {
			if (!r.name && !r.code) throw new UserError('code or name is required');
			const ex = db.find('jobs', j => (r.code ? lower(j.code) === lower(r.code) : lower(j.name) === lower(r.name)));
			upsert(db, res, 'jobs', ex, { code: r.code || '', name: r.name || r.code, active: bool(r.active, true) });
			return;
		}
		case 'shifts': {
			if (!r.name) throw new UserError('name is required');
			upsert(db, res, 'shifts', db.find('shifts', s => s.name === r.name), { name: r.name, start_time: r.start_time || r.start || '', end_time: r.end_time || r.end || '', pay_diff: num(r.pay_diff) });
			return;
		}
		case 'holidays': {
			if (!U.isYmd(r.date)) throw new UserError('date must be YYYY-MM-DD');
			upsert(db, res, 'holidays', db.find('holidays', h => h.date === r.date), { date: r.date, name: r.name || 'Holiday', hours: r.hours === undefined || r.hours === '' ? 8 : num(r.hours), affects_ot: bool(r.affects_ot) });
			return;
		}
		case 'employees': {
			if (!r.name) throw new UserError('name is required');
			const ex = db.find('employees', e => (r.uid ? e.uid === r.uid : lower(e.name) === lower(r.name)));
			const d = { name: r.name };
			for (const k of ['uid', 'email', 'badge', 'hire_date']) if (r[k] !== undefined) d[k] = r[k];
			for (const k of ['hourly_rate', 'weekly_salary']) if (r[k] !== undefined && r[k] !== '') d[k] = num(r[k]);
			for (const k of ['salaried', 'ot_exempt', 'no_holiday', 'volunteer']) if (r[k] !== undefined) d[k] = bool(r[k]);
			if (r.active !== undefined) d.active = bool(r.active, true);
			if (r.pin) { if (!/^\d{3,10}$/.test(r.pin)) throw new UserError('pin must be 3–10 digits'); d.pin = String(r.pin); }
			if (r.department !== undefined) d.department_id = lookup(db, 'departments', r.department, true);
			if (r.shift !== undefined) d.shift_id = lookup(db, 'shifts', r.shift, false);
			if (r.job !== undefined) d.job_id = lookup(db, 'jobs', r.job, false);
			payRules(d, ex || {});
			if (!ex) Object.assign(d, { active: d.active ?? 1, pin: d.pin || randomPin(db), hire_date: d.hire_date || new Date().toISOString().slice(0, 10) });
			upsert(db, res, 'employees', ex, d);
			const saved = ex || db.find('employees', e => (r.uid ? e.uid === r.uid : lower(e.name) === lower(r.name)));
			for (const lt of Object.keys(calc.LEAVE_TYPES)) { // optional per-type columns, e.g. vacation_method, personal_annual
				const rule = {};
				for (const f of ['method', 'rate', 'annual', 'cap', 'carry', 'wait_days']) {
					const v = r[lt + '_' + f]; if (v === undefined || v === '') continue;
					rule[f] = f === 'method' ? lower(v) : num(v);
				}
				if (Object.keys(rule).length && calc.LEAVE_TYPES[lt].tracked) saveRule(db, saved.id, lt, rule);
			}
			return;
		}
		case 'leave_rules': {
			const e = findEmployee(db, r.employee || r.name);
			if (!e) throw new UserError('employee not found');
			const type = lower(r.type);
			if (!calc.LEAVE_TYPES[type] || !calc.LEAVE_TYPES[type].tracked) throw new UserError('type must be one of: ' + Object.keys(calc.LEAVE_TYPES).filter(k => calc.LEAVE_TYPES[k].tracked).join(', '));
			const rule = { method: lower(r.method || 'none') };
			for (const f of ['rate', 'annual', 'cap', 'carry', 'wait_days']) rule[f] = num(r[f]);
			saveRule(db, e.id, type, rule); res.updated++;
			return;
		}
		case 'punches': {
			const e = findEmployee(db, r.employee || r.name);
			if (!e) throw new UserError('employee not found: ' + (r.employee || r.name || ''));
			const inn = parseTs(db, r.clock_in || r.in || '');
			const outRaw = String(r.clock_out || r.out || '');
			const out = outRaw === '' ? null : parseTs(db, outRaw);
			if (out !== null && out <= inn) throw new UserError('clock_out must be after clock_in');
			if (db.find('punches', p => p.employee_id === e.id && p.clock_in === inn)) { res.skipped++; return; }
			db.insert('punches', fill('punches', { employee_id: e.id, job_id: lookup(db, 'jobs', r.job || '', false), clock_in: inn, clock_out: out, note: r.note || '', source: 'import', force_ot: bool(r.force_ot), created_by: 'import', edited: 1, edit_reason: 'CSV import' }));
			res.added++;
			return;
		}
		case 'adjustments': {
			const e = findEmployee(db, r.employee || r.name);
			if (!e) throw new UserError('employee not found');
			const type = lower(r.type);
			if (!calc.LEAVE_TYPES[type]) throw new UserError('type must be one of: ' + Object.keys(calc.LEAVE_TYPES).join(', '));
			if (!U.isYmd(r.date)) throw new UserError('date must be YYYY-MM-DD');
			if (r.hours === undefined || r.hours === '' || isNaN(Number(r.hours))) throw new UserError('hours must be a number (negative to deduct)');
			if (db.find('adjustments', a => a.employee_id === e.id && a.type === type && a.date === r.date && a.hours === Number(r.hours))) { res.skipped++; return; }
			db.insert('adjustments', { employee_id: e.id, type, date: r.date, hours: Number(r.hours), note: r.note || '' });
			res.added++;
			return;
		}
		case 'tips': {
			const e = findEmployee(db, r.employee || r.name);
			if (!e) throw new UserError('employee not found');
			if (!U.isYmd(r.date)) throw new UserError('date must be YYYY-MM-DD');
			const d = { employee_id: e.id, date: r.date, cash: num(r.cash), card: num(r.card), paid_out: num(r.paid_out), note: r.note || '' };
			if (db.find('tips', t => t.employee_id === e.id && t.date === d.date && t.cash === d.cash && t.card === d.card)) { res.skipped++; return; }
			db.insert('tips', d);
			res.added++;
		}
	}
}

module.exports = { payRules, saveRule, exportAll, importAll, importRows, randomPin, findEmployee };
