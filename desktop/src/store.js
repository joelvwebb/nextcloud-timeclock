'use strict';
const fs = require('fs');
const path = require('path');
const { uuid } = require('./util');
const { DEFAULTS } = require('./settings');

const TABLES = ['departments', 'jobs', 'shifts', 'holidays', 'employees', 'leave_rules', 'timeoff', 'punches', 'timechange', 'tips', 'adjustments', 'messages', 'audit'];
const FK = {
	employees: { department_id: 'departments', shift_id: 'shifts', job_id: 'jobs' },
	leave_rules: { employee_id: 'employees' }, timeoff: { employee_id: 'employees' },
	punches: { employee_id: 'employees', job_id: 'jobs', timeoff_id: 'timeoff' },
	timechange: { employee_id: 'employees', punch_id: 'punches' },
	tips: { employee_id: 'employees' }, adjustments: { employee_id: 'employees' },
	messages: { employee_id: 'employees' }, audit: { employee_id: 'employees' },
};

/** Whole local database in one JSON file, written atomically. */
class Store {
	constructor(file) {
		this.file = file;
		this.timer = null;
		this.d = null;
		this.load();
	}

	fresh() {
		const tables = {}, seq = {};
		TABLES.forEach(t => { tables[t] = []; seq[t] = 0; });
		return {
			version: 1, tables, seq, lid: 0, settings: Object.assign({}, DEFAULTS), outbox: [], failed: [],
			config: { url: '', user: '', pass: '', auto_minutes: 0, last_sync: 0, last_error: '', initial_done: false },
			admin: null, deviceId: uuid(),
		};
	}

	load() {
		try {
			this.d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
			const f = this.fresh();
			for (const k of Object.keys(f)) if (!(k in this.d)) this.d[k] = f[k];
			TABLES.forEach(t => { this.d.tables[t] ||= []; this.d.seq[t] ||= 0; });
			this.d.settings = Object.assign({}, DEFAULTS, this.d.settings);
		} catch (e) {
			this.d = this.fresh();
		}
	}

	save() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.flush(), 250);
	}

	flush() {
		clearTimeout(this.timer);
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true });
			const tmp = this.file + '.tmp';
			fs.writeFileSync(tmp, JSON.stringify(this.d));
			fs.renameSync(tmp, this.file);
		} catch (e) { console.error('Could not save data:', e.message); }
	}

	get settings() { return this.d.settings; }
	get syncing() { return !!this.d.config.initial_done; }

	all(t, fn) { return fn ? this.d.tables[t].filter(fn) : this.d.tables[t].slice(); }
	one(t, id) { return this.d.tables[t].find(r => r.id === id) || null; }
	find(t, fn) { return this.d.tables[t].find(fn) || null; }
	openPunch(empId) { return this.find('punches', p => p.employee_id === empId && p.clock_out === null) || null; }

	newId(t) {
		if (this.syncing) return -(++this.d.lid);
		return ++this.d.seq[t];
	}

	/** Record a change for the next Nextcloud sync (only once the first sync has happened). */
	record(op) {
		if (!this.syncing) return;
		const ob = this.d.outbox;
		if (op.t === 'update' && op.id < 0) { // still local-only: fold into its pending insert
			const ins = ob.find(o => o.t === 'insert' && o.e === op.e && o.lid === op.id);
			if (ins) { Object.assign(ins.d, op.d); return; }
		}
		if (op.t === 'delete' && op.id < 0) { // never reached the server: forget it
			const k = ob.findIndex(o => o.t === 'insert' && o.e === op.e && o.lid === op.id);
			if (k >= 0) {
				this.d.outbox = ob.filter(o => !(o.e === op.e && (o.lid === op.id || o.id === op.id)) && !(o.t === 'decide' && (o.e || 'timeoff') === op.e && o.id === op.id));
				return;
			}
		}
		if (op.t === 'update') {
			const prev = ob.find(o => o.t === 'update' && o.e === op.e && o.id === op.id);
			if (prev) { Object.assign(prev.d, op.d); return; }
		}
		ob.push(op);
	}

	insert(t, row, opts = {}) {
		const id = opts.id ?? this.newId(t);
		const r = Object.assign({}, row, { id });
		this.d.tables[t].push(r);
		if (!opts.noSync) this.record({ t: 'insert', e: t, lid: id, cid: uuid(), d: Object.assign({}, row) });
		this.save();
		return r;
	}

	update(t, id, patch, opts = {}) {
		const r = this.one(t, id);
		if (!r) return null;
		Object.assign(r, patch);
		if (!opts.noSync) this.record({ t: 'update', e: t, id, d: Object.assign({}, patch) });
		this.save();
		return r;
	}

	remove(t, id, opts = {}) {
		const k = this.d.tables[t].findIndex(r => r.id === id);
		if (k < 0) return;
		this.d.tables[t].splice(k, 1);
		if (!opts.noSync) this.record({ t: 'delete', e: t, id });
		this.save();
	}

	/** Replace every table with a server snapshot. */
	replaceAll(tables) {
		for (const t of TABLES) {
			this.d.tables[t] = (tables[t] || []).map(r => Object.assign({}, r));
			this.d.seq[t] = Math.max(0, ...this.d.tables[t].map(r => r.id));
		}
		this.save();
	}

	/** After a push, swap temporary negative ids for real ones everywhere. */
	remapIds(map) {
		for (const [t, m] of Object.entries(map || {})) {
			for (const r of this.d.tables[t]) if (m[r.id] !== undefined) r.id = m[r.id];
			for (const [tt, cols] of Object.entries(FK)) {
				for (const [col, ref] of Object.entries(cols)) {
					if (ref !== t) continue;
					for (const r of this.d.tables[tt]) if (m[r[col]] !== undefined) r[col] = m[r[col]];
				}
			}
			for (const op of this.d.outbox) {
				if (op.e === t && m[op.id] !== undefined) op.id = m[op.id];
				if (op.t === 'decide' && t === (op.e || 'timeoff') && m[op.id] !== undefined) op.id = m[op.id];
				for (const [col, ref] of Object.entries(FK[op.e] || {})) if (ref === t && op.d && m[op.d[col]] !== undefined) op.d[col] = m[op.d[col]];
			}
		}
		this.save();
	}
}
module.exports = { Store, TABLES, FK };
