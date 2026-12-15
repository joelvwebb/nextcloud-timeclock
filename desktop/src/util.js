'use strict';
/* Date/time helpers (time-zone aware without external libraries) and shared small utilities. */

class UserError extends Error {
	constructor(message, code = 400) { super(message); this.code = code; }
}

const fmtCache = new Map();
function formatter(tz) {
	let f = fmtCache.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
		fmtCache.set(tz, f);
	}
	return f;
}

function validTz(tz) {
	try { formatter(tz); return true; } catch (e) { return false; }
}

function systemTz() {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; }
}

function parts(ts, tz) {
	const o = {};
	for (const p of formatter(tz).formatToParts(new Date(ts * 1000))) o[p.type] = p.value;
	return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second };
}

const p2 = n => String(n).padStart(2, '0');

/** Format like PHP date(): supports Y-m-d, H:i, H:i:s tokens. */
function fmt(ts, tz, f = 'Y-m-d H:i') {
	if (ts === null || ts === undefined) return '';
	const q = parts(ts, tz);
	return f.replace(/Y|m|d|H|i|s/g, t => ({ Y: String(q.y), m: p2(q.mo), d: p2(q.d), H: p2(q.h), i: p2(q.mi), s: p2(q.s) })[t]);
}

function offsetAt(ts, tz) {
	const q = parts(ts, tz);
	return Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s) / 1000 - Math.floor(ts);
}

/** Unix timestamp of a wall-clock time in a zone. */
function localToTs(ymd, h, mi, s, tz) {
	const [y, m, d] = ymd.split('-').map(Number);
	const guess = Date.UTC(y, m - 1, d, h, mi, s) / 1000;
	let ts = guess - offsetAt(guess, tz);
	ts = guess - offsetAt(ts, tz);
	return ts;
}

const dayStart = (ymd, tz) => localToTs(ymd, 0, 0, 0, tz);

function addDays(ymd, n) {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function dow(ymd) {
	const [y, m, d] = ymd.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const isYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** PHP-compatible round() (half away from zero, decimal-safe). */
function round(x, dec = 2) {
	if (!isFinite(x)) return x;
	const sign = x < 0 ? -1 : 1;
	return sign * Number(Math.round(Number(Math.abs(x) + 'e' + dec)) + 'e-' + dec);
}

function uuid() {
	return require('crypto').randomUUID();
}

module.exports = { UserError, validTz, systemTz, parts, fmt, localToTs, dayStart, addDays, dow, daysBetween, isYmd, round, uuid, p2, offsetAt };
