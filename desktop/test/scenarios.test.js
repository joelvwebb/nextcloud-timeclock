'use strict';
// Runs the shared fixtures (also used by the PHP server tests) against the JS engine.
const assert = require('assert');
const path = require('path');
const { DEFAULTS } = require('../src/settings');
const calc = require('../src/calc');

const scenarios = require(path.join(__dirname, '../../tests/fixtures/scenarios.json'));
const ts = s => Date.parse(s.replace(' ', 'T') + ':00Z') / 1000;

function makeDb(sc) {
	const tables = {
		punches: sc.punches.map((p, i) => ({ id: i + 1, employee_id: 1, job_id: 0, clock_in: ts(p.in), clock_out: ts(p.out), source: p.source || 'web', force_ot: p.force_ot || 0, timeoff_id: p.timeoff_id || 0 })),
		timeoff: (sc.timeoff || []).map(t => ({ id: t.id, employee_id: 1, type: t.type, status: 'approved', hours_total: 8 })),
		leave_rules: Object.entries((sc.employee || {}).rules || {}).map(([type, r], i) => Object.assign({ id: i + 1, employee_id: 1, type, method: 'none', rate: 0, annual: 0, cap: 0, carry: 0, wait_days: 0 }, r)),
		holidays: sc.holidays || [], adjustments: (sc.adjustments || []).map(a => Object.assign({ employee_id: 1 }, a)), shifts: [],
	};
	return {
		settings: Object.assign({}, DEFAULTS, { timezone: 'UTC' }, sc.settings),
		all: (t, fn) => (fn ? (tables[t] || []).filter(fn) : (tables[t] || []).slice()),
		one: (t, id) => (tables[t] || []).find(r => r.id === id) || null,
	};
}
const base = { id: 1, shift_id: 0, hourly_rate: 10, salaried: 0, ot_exempt: 0, weekly_salary: 0, no_holiday: 0, hire_date: '' };

function check(exp, act, p, bad) {
	for (const [k, v] of Object.entries(exp)) {
		if (Array.isArray(v)) v.forEach((sub, i) => check(sub, (act[k] || [])[i] || {}, `${p}.${k}[${i}]`, bad));
		else if (v && typeof v === 'object') check(v, act[k] || {}, `${p}.${k}`, bad);
		else if (act[k] === undefined || Math.abs(act[k] - v) > 0.011) bad.push(`${p}.${k} expected ${v} got ${JSON.stringify(act[k])}`);
	}
}
let fails = 0;
for (const sc of scenarios) {
	const db = makeDb(sc), emp = Object.assign({}, base, Object.fromEntries(Object.entries(sc.employee || {}).filter(([k]) => k !== 'rules')));
	const got = sc.kind === 'pay' ? calc.compute(db, emp, sc.range[0], sc.range[1]).totals : calc.ledger(db, emp, sc.asOf);
	const bad = [];
	check(sc.expect, got, '', bad);
	if (bad.length) { fails++; console.log('FAIL', sc.name, bad.join('; ')); } else console.log('ok  ', sc.name);
}
console.log(`\nJS: ${scenarios.length - fails}/${scenarios.length} passed`);
assert.strictEqual(fails, 0);
