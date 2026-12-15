'use strict';
/* All reports. Mirrors ReportService.php so desktop and server show identical numbers. */
const U = require('./util');
const calc = require('./calc');
const svc = require('./services');
const { UserError, round } = U;

const payClass = e => e.volunteer ? 'Volunteer (unpaid)' : (e.salaried ? 'Salary' : 'Hourly') + (e.ot_exempt ? ' · exempt' : ' · non-exempt');
const TYPES = {
	payperiod: 'Payroll register (by pay code)', summary: 'Payroll summary (hours & cost)', timecard: 'Timecards (printable)', overtime: 'Overtime analysis',
	holiday: 'Holiday pay', ledger: 'Leave ledger by year (gained / used / forfeited)', exceptions: 'Exceptions & edits',
	daily: 'Daily hours detail', punchcard: 'Detailed punchcard', attendance: 'Attendance summary', tardy: 'Tardy / late arrivals', jobcost: 'Job cost',
	department: 'Department cost', whosin: 'Who is in now', missed: 'Missed punches (open too long)', tips: 'Tip diary', leave: 'Leave balances (gained & used this leave year)', audit: 'Audit trail',
};

function run(db, type, p) {
	if (!TYPES[type]) throw new UserError('Unknown report', 404);
	const zone = calc.tz(db), s = db.settings;
	const from = p.from || calc.weekStart(db, calc.today(db)), to = p.to || calc.today(db);
	if (!U.isYmd(from) || !U.isYmd(to)) throw new UserError('Invalid date');
	const fromTs = U.dayStart(from, zone), toTs = U.dayStart(U.addDays(to, 1), zone);
	const nowTs = Math.floor(Date.now() / 1000);
	let emps = db.all('employees', e => (!p.employee_id || e.id === +p.employee_id) && (!p.department_id || e.department_id === +p.department_id))
		.sort((a, b) => a.name.localeCompare(b.name));
	emps = emps.filter(e => e.active || p.employee_id || p.inactive || db.settings.hide_inactive === false);
	const empById = {}; db.all('employees').forEach(e => { empById[e.id] = e; });
	const dept = id => (id && (db.one('departments', id) || {}).name) || '';
	const comp = e => calc.compute(db, e, from, to);
	const punchesOf = e => db.all('punches', x => x.employee_id === e.id && x.clock_in >= fromTs && x.clock_in < toTs).sort((a, b) => a.clock_in - b.clock_in);
	let cols = [], rows = [], title = `${TYPES[type]} (${from} – ${to})`;

	switch (type) {
		case 'summary': case 'department': {
			cols = [['employee', 'Employee'], ['department', 'Department'], ['class', 'Pay class'], ['reg', 'Regular', 1], ['ot', 'Overtime', 1], ['dt', 'Double time', 1], ['callin', 'Min. pay', 1], ['holiday', 'Holiday', 1], ['leave', 'Time off', 1], ['total', 'Total hrs', 1], ['rate', 'Rate'], ['cost', 'Gross cost', 1]];
			for (const e of emps) {
				const t = comp(e).totals;
				rows.push({ employee: e.name, department: dept(e.department_id), class: payClass(e), reg: t.reg, ot: t.ot, dt: t.dt, callin: t.callin, holiday: t.holiday, leave: t.leave, total: t.total, rate: e.volunteer ? 'volunteer' : e.salaried ? `salary ${e.weekly_salary}/wk` : e.hourly_rate, cost: t.cost });
			}
			if (type === 'department') {
				const g = {};
				for (const r of rows) { const k = r.department || '(none)'; g[k] ||= { department: k, employees: 0, total: 0, cost: 0 }; g[k].employees++; g[k].total += r.total; g[k].cost += r.cost; }
				cols = [['department', 'Department'], ['employees', 'Employees', 1], ['total', 'Total hrs', 1], ['cost', 'Gross cost', 1]];
				rows = Object.values(g);
			}
			break;
		}
		case 'daily':
			cols = [['employee', 'Employee'], ['date', 'Date'], ['reg', 'Regular', 1], ['ot', 'Overtime', 1], ['dt', 'Double time', 1], ['holiday', 'Holiday', 1], ['vac', 'Vacation', 1], ['sick', 'Sick', 1], ['pers', 'Personal', 1], ['oth', 'Other leave', 1], ['total', 'Total', 1], ['cost', 'Cost', 1], ['note', 'Note']];
			for (const e of emps) for (const d of Object.values(comp(e).days)) if (d.total > 0 || d.punches) rows.push({ employee: e.name, date: d.date, reg: d.reg, ot: d.ot, dt: d.dt, holiday: d.holiday, vac: d.vac, sick: d.sick, pers: d.pers, oth: d.oth, total: d.total, cost: d.cost, note: d.holiday_name });
			break;
		case 'punchcard':
			cols = [['employee', 'Employee'], ['in', 'Clock in'], ['out', 'Clock out'], ['hours', 'Hours', 1], ['job', 'Job'], ['source', 'Source'], ['note', 'Note'], ['flags', 'Flags']];
			for (const e of emps) for (const x of punchesOf(e)) {
				const end = x.clock_out ?? nowTs;
				rows.push({ employee: e.name, in: U.fmt(x.clock_in, zone), out: x.clock_out ? U.fmt(x.clock_out, zone) : '', hours: round((end - x.clock_in) / 3600, 2), job: svc.jobName(db, x.job_id), source: x.source, note: `${x.note || ''} ${x.out_note || ''}`.trim(), flags: [x.clock_out === null ? 'OPEN' : '', x.force_ot ? 'forced OT' : '', x.edited ? 'edited' : ''].filter(Boolean).join(', ') });
			}
			break;
		case 'attendance': {
			cols = [['employee', 'Employee'], ['days', 'Days worked', 1], ['total', 'Total hrs', 1], ['avg', 'Avg hrs/day'], ['late', 'Late arrivals', 1]];
			const late = tardyRows(db, emps, fromTs, toTs, zone);
			for (const e of emps) { const t = comp(e).totals; rows.push({ employee: e.name, days: t.days_worked, total: t.total, avg: t.days_worked ? round(t.total / t.days_worked, 2) : 0, late: late.filter(l => l.employee === e.name).length }); }
			break;
		}
		case 'tardy':
			cols = [['employee', 'Employee'], ['date', 'Date'], ['shift', 'Shift start'], ['in', 'Clocked in'], ['late', 'Minutes late', 1]];
			rows = tardyRows(db, emps, fromTs, toTs, zone);
			break;
		case 'jobcost': {
			cols = [['job', 'Job'], ['employee', 'Employee'], ['hours', 'Hours', 1], ['cost', 'Est. cost (base rate)', 1]];
			const g = {};
			for (const e of emps) for (const x of punchesOf(e)) {
				if (x.source === 'timeoff') continue;
				const h = ((x.clock_out ?? nowTs) - x.clock_in) / 3600, k = (svc.jobName(db, x.job_id) || '(no job)') + '|' + e.name;
				g[k] ||= { job: k.split('|')[0], employee: e.name, hours: 0, cost: 0 }; g[k].hours += h; g[k].cost += h * e.hourly_rate;
			}
			rows = Object.keys(g).sort().map(k => ({ job: g[k].job, employee: g[k].employee, hours: round(g[k].hours, 2), cost: round(g[k].cost, 2) }));
			break;
		}
		case 'whosin':
			cols = [['employee', 'Employee'], ['status', 'Status'], ['since', 'Since'], ['job', 'Job'], ['elapsed', 'Hours on clock']];
			title = 'Who is in now';
			for (const e of emps) { const o = db.openPunch(e.id); rows.push({ employee: e.name, status: o ? 'IN' : 'out', since: o ? U.fmt(o.clock_in, zone) : '', job: o ? svc.jobName(db, o.job_id) : '', elapsed: o ? round((nowTs - o.clock_in) / 3600, 2) : '' }); }
			break;
		case 'missed': {
			cols = [['employee', 'Employee'], ['in', 'Clocked in'], ['hours', 'Hours open', 1], ['job', 'Job']];
			const lim = +s.missed_punch_hours;
			for (const e of emps) { const o = db.openPunch(e.id); if (o && (nowTs - o.clock_in) / 3600 >= lim) rows.push({ employee: e.name, in: U.fmt(o.clock_in, zone), hours: round((nowTs - o.clock_in) / 3600, 2), job: svc.jobName(db, o.job_id) }); }
			break;
		}
		case 'tips':
			cols = [['employee', 'Employee'], ['date', 'Date'], ['cash', 'Cash tips', 1], ['card', 'Card tips', 1], ['paid_out', 'Tips paid out', 1], ['net', 'Net tips', 1], ['note', 'Note']];
			for (const e of emps) for (const t of db.all('tips', x => x.employee_id === e.id && x.date >= from && x.date <= to).sort((a, b) => a.date.localeCompare(b.date)))
				rows.push({ employee: e.name, date: t.date, cash: t.cash, card: t.card, paid_out: t.paid_out, net: round(t.cash + t.card - t.paid_out, 2), note: t.note });
			break;
		case 'leave':
			cols = [['employee', 'Employee'], ['type', 'Leave type'], ['opening', 'Carried in (h)'], ['gained', 'Gained (h)', 1], ['gained_days', 'Gained (days)', 1], ['used', 'Used (h)', 1], ['used_days', 'Used (days)', 1], ['forfeited', 'Forfeited (h)', 1], ['balance', 'Balance (h)'], ['days', 'Balance (days)'], ['scheduled', 'Scheduled (h)', 1], ['pending', 'Pending (h)', 1]];
			for (const e of emps) {
				for (const t of Object.values(calc.balances(db, e).types)) {
					const idle = !t.used && !t.scheduled && !t.pending;
					if (!t.tracked && idle) continue;
					if (t.tracked && t.method === 'none' && !t.balance && idle && !t.gained) continue;
					rows.push({ employee: e.name, type: t.label, opening: t.opening, gained: t.gained, gained_days: t.gained_days, used: t.used, used_days: t.used_days, forfeited: t.forfeited, balance: t.balance, days: t.days, scheduled: t.scheduled, pending: t.pending });
				}
			}
			break;
		case 'ledger': {
			const hpd = Math.max(0.01, +s.hours_per_day);
			cols = [['employee', 'Employee'], ['type', 'Type'], ['year', 'Leave year'], ['opening', 'Opening (h)'], ['accrued', 'Accrued (h)', 1], ['adjusted', 'Adjusted (h)', 1], ['used', 'Used (h)', 1], ['forfeited', 'Forfeited (h)', 1], ['closing', 'Closing (h)'], ['days', 'Closing (days)']];
			const y1 = calc.leaveYearOf(db, from), y2 = calc.leaveYearOf(db, to);
			for (const e of emps) { const l = calc.ledger(db, e); for (const type of Object.keys(calc.LEAVE_TYPES)) for (const y of l[type].years) if (y.year >= y1 && y.year <= y2) rows.push({ employee: e.name, type: calc.LEAVE_TYPES[type].label, year: y.year, opening: y.opening, accrued: y.accrued, adjusted: y.adjusted, used: y.used, forfeited: y.forfeited, closing: y.closing, days: y.closing === null ? null : round(y.closing / hpd, 2) }); }
			break;
		}
		case 'payperiod':
			cols = [['employee', 'Employee'], ['code', 'ID'], ['class', 'Pay class'], ['reg', 'REG', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['callin', 'MIN', 1], ['holiday', 'HOL', 1], ['hol_worked', 'HOL worked', 1], ['vac', 'VAC', 1], ['sick', 'SICK', 1], ['pers', 'PERS', 1], ['oth', 'OTH (float/comp/other)', 1], ['total', 'Paid hrs', 1], ['hol_prem', 'Holiday premium $', 1], ['cost', 'Gross $', 1]];
			for (const e of emps) { const t = comp(e).totals; rows.push({ employee: e.name, code: e.uid || e.id, class: payClass(e), reg: t.reg, ot: t.ot, dt: t.dt, callin: t.callin, holiday: t.holiday, hol_worked: t.hol_worked, vac: t.vac, sick: t.sick, pers: t.pers, oth: t.oth, total: t.total, hol_prem: t.hol_prem, cost: t.cost }); }
			break;
		case 'overtime': {
			cols = [['employee', 'Employee'], ['reg', 'Regular', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['forced', 'Forced OT', 1], ['pct', 'OT % of hours'], ['premium', 'OT premium $', 1]];
			for (const e of emps) { const t = comp(e).totals, worked = t.reg + t.ot + t.dt; rows.push({ employee: e.name, reg: t.reg, ot: t.ot, dt: t.dt, forced: t.forced, pct: worked > 0 ? round((t.ot + t.dt) / worked * 100, 1) + '%' : '0%', premium: e.salaried ? 0 : round(t.ot * e.hourly_rate * (+s.ot_mult - 1) + t.dt * e.hourly_rate * (+s.dt_mult - 1), 2) }); }
			break;
		}
		case 'holiday':
			cols = [['employee', 'Employee'], ['date', 'Date'], ['holiday', 'Holiday'], ['paid', 'Holiday pay hrs', 1], ['worked', 'Hours worked', 1], ['premium', 'Premium $', 1], ['pay', 'Holiday pay $', 1], ['note', 'Note']];
			for (const e of emps) for (const d of Object.values(comp(e).days)) {
				if (d.holiday_name === '') continue;
				rows.push({ employee: e.name, date: d.date, holiday: d.holiday_name, paid: d.holiday, worked: d.hol_worked, premium: d.hol_prem, pay: round(d.holiday * e.hourly_rate + d.hol_prem, 2), note: e.salaried ? 'salaried' : (e.no_holiday ? 'not eligible' : (d.holiday <= 0 ? 'not yet eligible' : '')) });
			}
			break;
		case 'timecard':
			cols = [['employee', 'Employee'], ['date', 'Date'], ['times', 'Punches'], ['reg', 'Reg', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['holiday', 'Hol', 1], ['leave', 'Leave', 1], ['total', 'Total', 1], ['note', 'Notes']];
			for (const e of emps) {
				const by = {};
				for (const x of punchesOf(e)) (by[U.fmt(x.clock_in, zone, 'Y-m-d')] ||= []).push(U.fmt(x.clock_in, zone, 'H:i') + '–' + (x.clock_out ? U.fmt(x.clock_out, zone, 'H:i') : 'OPEN') + (x.source === 'timeoff' ? ' (leave)' : ''));
				for (const d of Object.values(comp(e).days)) if (d.total > 0 || by[d.date]) rows.push({ employee: e.name, date: d.date, times: (by[d.date] || []).join('; '), reg: d.reg, ot: d.ot, dt: d.dt, holiday: d.holiday, leave: d.leave, total: d.total, note: d.holiday_name });
			}
			break;
		case 'exceptions': {
			cols = [['employee', 'Employee'], ['date', 'Date'], ['issue', 'Issue'], ['detail', 'Detail']];
			const lim = +s.missed_punch_hours;
			for (const e of emps) for (const x of punchesOf(e)) {
				const d = U.fmt(x.clock_in, zone, 'Y-m-d'), hrs = ((x.clock_out ?? nowTs) - x.clock_in) / 3600;
				if (x.clock_out === null && hrs >= lim) rows.push({ employee: e.name, date: d, issue: 'Missed clock-out', detail: 'Open for ' + round(hrs, 1) + ' h' });
				else if (hrs > 12 && x.source !== 'timeoff') rows.push({ employee: e.name, date: d, issue: 'Very long shift', detail: round(hrs, 1) + ' h' });
				if (x.edited) rows.push({ employee: e.name, date: d, issue: 'Edited / manual punch', detail: `${x.source}: ${x.edit_reason || ''}`.trim() });
				if (x.force_ot) rows.push({ employee: e.name, date: d, issue: 'Forced overtime', detail: round(hrs, 2) + ' h' });
			}
			rows.sort((a, b) => (a.employee + a.date).localeCompare(b.employee + b.date));
			break;
		}
		case 'audit': {
			cols = [['ts', 'When'], ['actor', 'By'], ['action', 'Action'], ['employee', 'Employee'], ['detail', 'Detail']];
			const a = db.all('audit', x => x.ts >= fromTs && x.ts < toTs && (!p.employee_id || x.employee_id === +p.employee_id)).sort((x, y) => y.ts - x.ts).slice(0, 2000);
			rows = a.map(x => ({ ts: U.fmt(x.ts, zone, 'Y-m-d H:i:s'), actor: x.actor, action: x.action, employee: (empById[x.employee_id] || {}).name || '', detail: x.detail }));
			break;
		}
	}
	return { type, title, columns: cols, rows };
}

function tardyRows(db, emps, fromTs, toTs, zone) {
	const grace = parseInt(db.settings.tardy_grace, 10) || 0, rows = [];
	for (const e of emps) {
		const shift = e.shift_id ? db.one('shifts', e.shift_id) : null;
		const m = shift && /^(\d{1,2}):(\d{2})$/.exec(String(shift.start_time || ''));
		if (!m) continue;
		const seen = {};
		for (const x of db.all('punches', p => p.employee_id === e.id && p.clock_in >= fromTs && p.clock_in < toTs && p.source !== 'timeoff').sort((a, b) => a.clock_in - b.clock_in)) {
			const d = U.fmt(x.clock_in, zone, 'Y-m-d');
			if (seen[d]) continue; seen[d] = 1;
			const late = Math.floor((x.clock_in - U.localToTs(d, +m[1], +m[2], 0, zone)) / 60);
			if (late > grace) rows.push({ employee: e.name, date: d, shift: shift.start_time, in: U.fmt(x.clock_in, zone, 'H:i'), late });
		}
	}
	return rows;
}

module.exports = { TYPES, run };
