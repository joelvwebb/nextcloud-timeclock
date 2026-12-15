'use strict';
/* Hours / overtime / holiday / leave calculations. Mirrors PayCalc.php and LeaveLedger.php. */
const U = require('./util');
const { UserError, round } = U;

const tz = db => { const t = db.settings.timezone; return t && U.validTz(t) ? t : U.systemTz(); };
const today = db => U.fmt(Math.floor(Date.now() / 1000), tz(db), 'Y-m-d');
const parseDate = (db, ymd) => { if (!U.isYmd(ymd)) throw new UserError('Invalid date: ' + ymd); return ymd; };

function weekStart(db, ymd) {
	return U.addDays(ymd, -((7 + U.dow(ymd) - (+db.settings.week_start || 0)) % 7));
}

function roundTs(db, ts) {
	const s = db.settings, m = +s.rounding_minutes;
	if (m <= 0) return ts;
	const step = m * 60;
	if (s.rounding_mode === 'up') return Math.ceil(ts / step) * step;
	if (s.rounding_mode === 'down') return Math.floor(ts / step) * step;
	return Math.round(ts / step) * step;
}

function isLocked(db, ts) {
	const lock = String(db.settings.lock_through || '');
	return lock !== '' && U.fmt(ts, tz(db), 'Y-m-d') <= lock;
}

function compute(db, emp, from, to, nowTs) {
	const s = db.settings, zone = tz(db);
	parseDate(db, from); parseDate(db, to);
	if (to < from) throw new UserError('End date is before start date');
	const now = nowTs ?? Math.floor(Date.now() / 1000);
	const ws = +s.week_start;
	const wkStart = U.addDays(from, -((7 + U.dow(from) - ws) % 7));
	const wkEnd = U.addDays(to, 6 - ((7 + U.dow(to) - ws) % 7) + 1); // exclusive
	const keys = [];
	for (let d = wkStart; d < wkEnd; d = U.addDays(d, 1)) keys.push(d);
	const starts = keys.map(k => U.dayStart(k, zone));
	const endAll = U.dayStart(wkEnd, zone);
	const days = {};
	keys.forEach(k => { days[k] = { work: 0, forced: 0, leave: Object.fromEntries(Object.keys(LEAVE_TYPES).map(k => [k, 0])), punches: 0 }; });

	const leaveType = {};
	db.all('timeoff', r => r.employee_id === emp.id).forEach(r => { leaveType[r.id] = r.type; });

	let open = false;
	const punches = db.all('punches', p => p.employee_id === emp.id && p.clock_in >= starts[0] - 86400 && p.clock_in < endAll)
		.sort((a, b) => a.clock_in - b.clock_in);
	for (const p of punches) {
		const inn = roundTs(db, p.clock_in);
		let out;
		if (p.clock_out === null || p.clock_out === undefined) { open = true; out = now; } else out = roundTs(db, p.clock_out);
		if (out <= inn) continue;
		const isLeave = p.source === 'timeoff';
		const lt = isLeave ? (leaveType[p.timeoff_id] || 'vacation') : '';
		for (let i = 0; i < keys.length; i++) {
			const segEnd = Math.min(out, i + 1 < keys.length ? starts[i + 1] : endAll);
			const segStart = Math.max(inn, starts[i]);
			if (segEnd <= segStart) continue;
			const d = days[keys[i]];
			if (isLeave) d.leave[lt] = (d.leave[lt] || 0) + segEnd - segStart;
			else d[p.force_ot ? 'forced' : 'work'] += segEnd - segStart;
			d.punches++;
		}
	}

	const holidays = {};
	db.all('holidays').forEach(h => { holidays[h.date] = h; });
	const shift = emp.shift_id ? db.one('shifts', emp.shift_id) : null;
	const diff = shift ? +shift.pay_diff : 0;
	const rate = +emp.hourly_rate || 0;
	const volunteer = !!emp.volunteer;
	const salaried = !volunteer && !!emp.salaried;
	// FLSA: exempt staff are never paid overtime. Volunteers are unpaid, so no pay buckets apply to their hours.
	const exempt = volunteer || !!emp.ot_exempt;
	const d1 = +s.daily_ot1 > 0 ? +s.daily_ot1 : Infinity;
	const d2 = +s.daily_ot2 > 0 ? +s.daily_ot2 : Infinity;
	const wlim = +s.weekly_ot > 0 ? +s.weekly_ot : Infinity;
	const breakOn = !!s.break_auto;
	const minPaid = +s.min_paid_hours;
	const holMult = +s.holiday_mult;
	const hire = String(emp.hire_date || '');

	const K = ['reg', 'ot', 'dt', 'holiday', 'leave', 'vac', 'sick', 'pers', 'oth', 'callin', 'hol_worked', 'hol_prem', 'forced', 'total', 'cost'];
	const rows = {};
	const tot = {}; K.forEach(k => { tot[k] = 0; }); tot.days_worked = 0;

	for (let w0 = 0; w0 < keys.length; w0 += 7) {
		let weekReg = 0, daysWorkedBefore = 0;
		for (let i = 0; i < 7; i++) {
			const key = keys[w0 + i];
			const day = days[key];
			let w = day.work / 3600;
			if (breakOn && (w + day.forced / 3600) > +s.break_after_hours) w = Math.max(0, w - (+s.break_minutes) / 60);
			const forced = day.forced / 3600;
			const vac = day.leave.vacation / 3600, sick = day.leave.sick / 3600, pers = day.leave.personal / 3600;
			const oth = (day.leave.floating + day.leave.comp + day.leave.bereavement + day.leave.jury) / 3600;
			const leave = vac + sick + pers + oth;
			const h = holidays[key] || null;
			let hol = 0;
			if (h && !salaried && !volunteer && !emp.no_holiday) {
				let eligible = true;
				if (parseInt(s.holiday_min_days, 10) > 0 && hire !== '') eligible = U.daysBetween(hire, key) >= parseInt(s.holiday_min_days, 10);
				hol = eligible ? +h.hours : 0;
			}
			const worked = (w + forced) > 0;
			let callin = 0;
			if (minPaid > 0 && worked && (w + forced) < minPaid && !exempt && !salaried) callin = minPaid - (w + forced);

			let reg = 0, ot = 0, dt = 0;
			if (exempt) reg = w;
			else if (s.seventh_day_ot && i === 6 && daysWorkedBefore === 6 && w > 0) { ot = Math.min(w, 8); dt = Math.max(0, w - 8); }
			else { reg = Math.min(w, d1); ot = Math.max(0, Math.min(w, d2) - d1); dt = Math.max(0, w - d2); }
			if (!exempt) {
				const regBefore = reg;
				const holOt = (h && h.affects_ot) ? hol : 0;
				const over = Math.max(0, weekReg + reg + holOt - wlim);
				const move = Math.min(reg, over);
				reg -= move; ot += move;
				weekReg += regBefore + holOt;
				ot += forced;
			} else reg += forced;
			if (worked) daysWorkedBefore++;

			if (key >= from && key <= to) {
				const holWorked = h ? (w + forced) : 0;
				const prem = (h && !salaried && !volunteer && holMult > 1) ? holWorked * rate * (holMult - 1) : 0;
				const total = reg + ot + dt + hol + leave + callin;
				// salaried non-exempt: the salary covers regular hours; overtime is paid on top at the regular-rate equivalent
				const eq = (+emp.weekly_salary || 0) / (wlim < Infinity ? wlim : 40);
				const cost = volunteer ? 0 : salaried ? (+emp.weekly_salary || 0) / 7 + ot * eq * (+s.ot_mult) + dt * eq * (+s.dt_mult)
					: reg * rate + ot * rate * (+s.ot_mult) + dt * rate * (+s.dt_mult) + (hol + leave + callin) * rate + (reg + ot + dt) * diff + prem;
				const vals = { reg, ot, dt, holiday: hol, leave, vac, sick, pers, oth, callin, hol_worked: holWorked, hol_prem: prem, forced, total, cost };
				const row = { date: key, holiday_name: h ? h.name : '', punches: day.punches };
				for (const [k, v] of Object.entries(vals)) { row[k] = round(v, 2); tot[k] += row[k]; }
				rows[key] = row;
				if (worked) tot.days_worked++;
			}
		}
	}
	for (const k of Object.keys(tot)) if (k !== 'days_worked') tot[k] = round(tot[k], 2);
	tot.open = open;
	return { days: rows, totals: tot };
}

/* ------------------------------ leave ledger ------------------------------ */

const LEAVE_TYPES = {
	vacation: { label: 'Vacation', paid: true, tracked: true, code: 'VAC' }, sick: { label: 'Sick', paid: true, tracked: true, code: 'SICK' },
	personal: { label: 'Personal', paid: true, tracked: true, code: 'PERS' }, floating: { label: 'Floating holiday', paid: true, tracked: true, code: 'FLT' },
	comp: { label: 'Comp time', paid: true, tracked: true, code: 'COMP' }, bereavement: { label: 'Bereavement', paid: true, tracked: false, code: 'OTH' },
	jury: { label: 'Jury duty', paid: true, tracked: false, code: 'OTH' }, unpaid: { label: 'Unpaid / FMLA', paid: false, tracked: false, code: 'UNP' },
};
const LEAVE_METHODS = ['none', 'hourly', 'annual', 'grant'];
const leaveMeta = () => Object.entries(LEAVE_TYPES).map(([key, t]) => Object.assign({ key }, t));

function leaveYearOf(db, ymd) {
	let md = String(db.settings.leave_year_start);
	if (!/^\d{2}-\d{2}$/.test(md)) md = '01-01';
	const y = +ymd.slice(0, 4);
	return ymd.slice(5) >= md ? y : y - 1;
}

function leaveDates(db, start, end) {
	const allowed = String(db.settings.leave_days).split(',').filter(x => x !== '').map(Number);
	const hol = db.all('holidays').map(h => h.date);
	const out = [];
	for (let d = start, i = 0; d <= end && i < 120; i++, d = U.addDays(d, 1)) if (allowed.includes(U.dow(d)) && !hol.includes(d)) out.push(d);
	return out;
}

function leaveRules(db, empId) {
	const o = {};
	db.all('leave_rules', r => r.employee_id === empId).forEach(r => { o[r.type] = r; });
	return o;
}

function ledger(db, emp, asOf) {
	const s = db.settings, zone = tz(db);
	const todayStr = asOf || today(db);
	const md = /^\d{2}-\d{2}$/.test(String(s.leave_year_start)) ? String(s.leave_year_start) : '01-01';
	const vol = !!emp.volunteer; // volunteers never accrue leave
	const rules = vol ? {} : leaveRules(db, emp.id);
	const worked = {}, used = Object.fromEntries(Object.keys(LEAVE_TYPES).map(k => [k, {}]));
	let first = null;
	const mark = d => { if (first === null || d < first) first = d; };
	const reqType = {};
	for (const r of db.all('timeoff', x => x.employee_id === emp.id)) {
		reqType[r.id] = r.type;
		if (r.status === 'approved' && LEAVE_TYPES[r.type] && !LEAVE_TYPES[r.type].paid) // unpaid leave makes no punches
			for (const d of leaveDates(db, r.start_date, r.end_date)) { used[r.type][d] = (used[r.type][d] || 0) + r.hours_per_day; mark(d); }
	}
	const now = Math.floor(Date.now() / 1000);
	for (const p of db.all('punches', x => x.employee_id === emp.id).sort((a, b) => a.clock_in - b.clock_in)) {
		const d = U.fmt(p.clock_in, zone, 'Y-m-d');
		if (p.source === 'timeoff') {
			if (p.clock_out === null) continue;
			const t = reqType[p.timeoff_id] || 'vacation';
			if (!used[t]) continue;
			used[t][d] = (used[t][d] || 0) + (p.clock_out - p.clock_in) / 3600; mark(d);
		} else { mark(d); worked[d] = (worked[d] || 0) + ((p.clock_out ?? now) - p.clock_in) / 3600; }
	}
	const adj = {};
	for (const a of (vol ? [] : db.all('adjustments', x => x.employee_id === emp.id))) { (adj[a.type] ||= {})[a.date] = ((adj[a.type] || {})[a.date] || 0) + a.hours; mark(a.date); }
	const hire = U.isYmd(emp.hire_date) ? emp.hire_date : null;
	let start = hire ?? first ?? todayStr;
	if (first !== null && first < start) start = first;
	if (start > todayStr) start = todayStr;
	const between = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
	const boundaryAfter = d => { const c = d.slice(0, 4) + '-' + md; return c > d ? c : (+d.slice(0, 4) + 1) + '-' + md; };

	const out = {};
	for (const [type, meta] of Object.entries(LEAVE_TYPES)) {
		if (!meta.tracked) {
			const byYear = {}; let taken = 0, sched = 0;
			for (const [d, h] of Object.entries(used[type])) { const y = leaveYearOf(db, d); byYear[y] = (byYear[y] || 0) + h; if (d > todayStr) sched += h; else taken += h; }
			const years = Object.keys(byYear).map(Number).sort((a, b) => a - b).map(y => ({ year: y, opening: 0, accrued: 0, adjusted: 0, used: round(byYear[y], 2), forfeited: 0, closing: null }));
			out[type] = { tracked: false, balance: null, scheduled: round(sched, 2), taken: round(taken, 2), years, method: 'none' };
			continue;
		}
		const rule = rules[type] || {};
		const method = rule.method || 'none';
		const rate = +rule.rate || 0, annual = +rule.annual || 0, cap = +rule.cap || 0, carry = +rule.carry || 0;
		const elig = U.addDays(start, +rule.wait_days || 0);
		let bal = 0;
		const years = [];
		let yr = { year: leaveYearOf(db, start), opening: 0, accrued: 0, adjusted: 0, used: 0, forfeited: 0 };
		const gain = a => {
			if (cap > 0) { const room = Math.max(0, cap - bal); if (a > room) { yr.forfeited += a - room; a = room; } }
			bal += a; yr.accrued += a;
		};
		for (let d = start; d <= todayStr; d = U.addDays(d, 1)) {
			const boundary = d.slice(5) === md;
			if (d !== start && boundary) {
				if (carry !== 0) { const allowed = carry < 0 ? 0 : carry; if (bal > allowed) { yr.forfeited += bal - allowed; bal = allowed; } }
				yr.closing = bal; years.push(yr);
				yr = { year: leaveYearOf(db, d), opening: bal, accrued: 0, adjusted: 0, used: 0, forfeited: 0 };
			}
			if (d < elig) { /* waiting period */ }
			else if (method === 'hourly') gain((worked[d] || 0) * rate);
			else if (method === 'annual') gain(annual / 365);
			else if (method === 'grant') {
				if (d === elig) {
					const next = boundaryAfter(d), prev = boundary ? d : (+next.slice(0, 4) - 1) + '-' + md;
					gain(annual * (boundary ? 1 : between(d, next) / Math.max(1, between(prev, next))));
				} else if (boundary && d !== start) gain(annual);
			}
			const ad = (adj[type] || {})[d];
			if (ad !== undefined) { bal += ad; yr.adjusted += ad; }
			if (used[type][d] !== undefined) { bal -= used[type][d]; yr.used += used[type][d]; }
		}
		yr.closing = bal; years.push(yr);
		const scheduled = Object.entries(used[type]).filter(([d]) => d > todayStr).reduce((a, [, h]) => a + h, 0);
		for (const y of years) for (const k of ['opening', 'accrued', 'adjusted', 'used', 'forfeited', 'closing']) y[k] = round(y[k], 2);
		out[type] = { tracked: true, balance: round(bal, 2), scheduled: round(scheduled, 2), years, method };
	}
	return out;
}

/** Current leave-year summary per type, with day equivalents (same shape as the PHP LeaveLedger::balances). */
function balances(db, emp, asOf) {
	const l = ledger(db, emp, asOf);
	const pending = {};
	db.all('timeoff', r => r.employee_id === emp.id && r.status === 'pending').forEach(r => { pending[r.type] = (pending[r.type] || 0) + r.hours_total; });
	const hpd = Math.max(0.01, +db.settings.hours_per_day);
	const thisYear = leaveYearOf(db, asOf || today(db));
	const types = {};
	for (const [k, meta] of Object.entries(LEAVE_TYPES)) {
		const cur = l[k].years.find(y => y.year === thisYear) || { opening: 0, accrued: 0, adjusted: 0, used: 0, forfeited: 0 };
		const gained = cur.accrued + Math.max(0, cur.adjusted), usedY = cur.used + Math.max(0, -cur.adjusted), bal = l[k].balance;
		types[k] = { label: meta.label, tracked: meta.tracked, paid: meta.paid, method: l[k].method, balance: bal, days: bal === null ? null : round(bal / hpd, 2),
			pending: round(pending[k] || 0, 2), scheduled: l[k].scheduled, opening: cur.opening, gained: round(gained, 2), gained_days: round(gained / hpd, 2),
			used: round(usedY, 2), used_days: round(usedY / hpd, 2), forfeited: cur.forfeited };
	}
	return { types, hours_per_day: hpd, leave_year: thisYear };
}

module.exports = { LEAVE_TYPES, LEAVE_METHODS, leaveMeta, leaveDates, leaveRules, tz, today, weekStart, roundTs, isLocked, compute, ledger, balances, leaveYearOf };
