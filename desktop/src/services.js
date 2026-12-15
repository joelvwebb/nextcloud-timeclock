'use strict';
/* Clock, time-off, audit and overview logic. Mirrors ClockService.php / TimeOffService.php. */
const U = require('./util');
const calc = require('./calc');
const { UserError } = U;

const TYPES = Object.keys(calc.LEAVE_TYPES);
const now = () => Math.floor(Date.now() / 1000);

function audit(db, actor, action, empId, detail = '') {
	db.insert('audit', { ts: now(), actor, action, employee_id: empId || 0, detail });
}

function jobName(db, id) {
	if (!id) return '';
	const j = db.one('jobs', id);
	return j ? ((j.code ? j.code + ' ' : '') + j.name).trim() : '';
}

function messagesFor(db, empId) {
	return db.all('messages', m => m.active && (m.employee_id === 0 || m.employee_id === empId)).map(m => m.text);
}

function cleanPhoto(p) {
	return typeof p === 'string' && p.startsWith('data:image/jpeg;base64,') && p.length < 200000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p) ? p : '';
}

function clockIn(db, emp, o, actor, source) {
	const s = db.settings, zone = calc.tz(db);
	if (!emp.active) throw new UserError('This employee is not active.', 403);
	if (db.openPunch(emp.id)) throw new UserError('Already clocked in.');
	const t = now();
	if (source !== 'manager' && parseInt(s.early_punch_minutes, 10) > 0 && emp.shift_id) {
		const shift = db.one('shifts', emp.shift_id);
		const m = shift && /^(\d{1,2}):(\d{2})$/.exec(String(shift.start_time || ''));
		if (m) {
			const start = U.localToTs(calc.today(db), +m[1], +m[2], 0, zone);
			if (t < start - parseInt(s.early_punch_minutes, 10) * 60) throw new UserError('Too early to clock in. Your shift starts at ' + shift.start_time + '.');
		}
	}
	const note = String(o.note || '').trim();
	if (s.require_note && note === '' && source !== 'manager') throw new UserError('A note is required when clocking in.');
	const photo = cleanPhoto(o.photo);
	if (s.require_photo && photo === '' && source !== 'manager') throw new UserError('A photo is required to clock in. Allow camera access and try again.');
	let job = parseInt(o.job_id, 10) || emp.job_id || 0;
	if (job && !db.one('jobs', job)) job = 0;
	const p = db.insert('punches', {
		employee_id: emp.id, job_id: job, clock_in: t, clock_out: null, note: note.slice(0, 250), out_note: '', photo,
		lat: +o.lat || 0, lng: +o.lng || 0, source, force_ot: 0, timeoff_id: 0, created_by: actor, edited: 0, edit_reason: '',
	});
	audit(db, actor, 'clock_in', emp.id, `via ${source}` + (job ? ', job ' + jobName(db, job) : ''));
	return p;
}

function clockOut(db, emp, o, actor, source) {
	const p = db.openPunch(emp.id);
	if (!p) throw new UserError('Not clocked in.');
	db.update('punches', p.id, { clock_out: now(), out_note: String(o.note || '').trim().slice(0, 250) });
	audit(db, actor, 'clock_out', emp.id, `via ${source}`);
	return db.one('punches', p.id);
}

function switchJob(db, emp, o, actor, source) {
	if (db.openPunch(emp.id)) clockOut(db, emp, { note: '' }, actor, source);
	return clockIn(db, emp, o, actor, source);
}

function overview(db, emp) {
	const today = calc.today(db), zone = calc.tz(db);
	const open = db.openPunch(emp.id);
	const week = calc.compute(db, emp, calc.weekStart(db, today), today);
	const recent = db.all('punches', p => p.employee_id === emp.id).sort((a, b) => b.clock_in - a.clock_in).slice(0, 8)
		.map(p => ({ in: U.fmt(p.clock_in, zone), out: p.clock_out ? U.fmt(p.clock_out, zone) : '', job: jobName(db, p.job_id), source: p.source, note: p.note }));
	const timeoff = db.all('timeoff', r => r.employee_id === emp.id).sort((a, b) => b.id - a.id).slice(0, 15);
	return {
		employee: { id: emp.id, name: emp.name, job_id: emp.job_id },
		open: open ? { id: open.id, since: open.clock_in, job: jobName(db, open.job_id), job_id: open.job_id } : null,
		week: week.totals, balances: calc.balances(db, emp), messages: messagesFor(db, emp.id),
		jobs: db.all('jobs', j => j.active).sort((a, b) => a.name.localeCompare(b.name)).map(j => ({ id: j.id, name: ((j.code ? j.code + ' ' : '') + j.name).trim() })),
		recent, timeoff, now: now(), today,
	};
}

/* ------------------------------ time off ------------------------------ */

const leaveDates = (db, s, e) => calc.leaveDates(db, s, e);

function requestTimeoff(db, emp, type, start, end, hpd, note, actor) {
	if (emp.volunteer) throw new UserError('Volunteers do not accrue or take paid leave.');
	if (!TYPES.includes(type)) throw new UserError('Invalid time off type.');
	if (!(hpd > 0) || hpd > 24) throw new UserError('Hours per day must be between 0 and 24.');
	if (!U.isYmd(start) || !U.isYmd(end || start)) throw new UserError('Choose valid dates.');
	end = end || start;
	const dates = leaveDates(db, start, end);
	if (!dates.length) throw new UserError('No working days in that date range.');
	const total = dates.length * hpd;
	if (calc.LEAVE_TYPES[type].tracked) {
		const bt = calc.balances(db, emp).types[type];
		const avail = bt.balance - bt.pending - bt.scheduled;
		if (avail < total) throw new UserError(`Not enough ${type} balance (${avail.toFixed(2)} h available, ${total.toFixed(2)} h requested).`);
	}
	const r = db.insert('timeoff', { employee_id: emp.id, type, start_date: start, end_date: end, hours_per_day: hpd, hours_total: total, status: 'pending', note: String(note || '').slice(0, 250), decided_by: '', decided_at: 0, created: now() });
	audit(db, actor, 'timeoff_request', emp.id, `${type} ${start}..${end} (${total}h)`);
	return r;
}

function decideTimeoff(db, id, approve, actor) {
	const r = db.one('timeoff', id);
	if (!r || r.status !== 'pending') throw new UserError('Request not found or already decided.', 404);
	if (approve && calc.LEAVE_TYPES[r.type].paid) {
		const zone = calc.tz(db), time = String(db.settings.leave_start_time || '09:00').split(':');
		for (const d of leaveDates(db, r.start_date, r.end_date)) {
			const ts = U.localToTs(d, +time[0] || 9, +time[1] || 0, 0, zone);
			db.insert('punches', { employee_id: r.employee_id, job_id: 0, clock_in: ts, clock_out: ts + Math.round(r.hours_per_day * 3600), note: calc.LEAVE_TYPES[r.type].label + ' (approved time off)', out_note: '', photo: '', lat: 0, lng: 0, source: 'timeoff', force_ot: 0, timeoff_id: id, created_by: actor, edited: 0, edit_reason: '' }, { noSync: true });
		}
	}
	db.update('timeoff', id, { status: approve ? 'approved' : 'denied', decided_by: actor, decided_at: now() }, { noSync: true });
	db.record({ t: 'decide', id, approve: !!approve });
	audit(db, actor, approve ? 'timeoff_approve' : 'timeoff_deny', r.employee_id, '#' + id);
	return db.one('timeoff', id);
}

function cancelTimeoff(db, id, actor) {
	const r = db.one('timeoff', id);
	if (!r) return;
	db.all('punches', p => p.timeoff_id === id).forEach(p => db.remove('punches', p.id, { noSync: true }));
	db.remove('timeoff', id);
	audit(db, actor, 'timeoff_cancel', r.employee_id, `#${id} ${r.status}`);
}

module.exports = { TYPES, audit, jobName, messagesFor, clockIn, clockOut, switchJob, overview, requestTimeoff, decideTimeoff, cancelTimeoff, leaveDates, now };
