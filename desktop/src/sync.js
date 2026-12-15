'use strict';
/* Nextcloud sync + local backups for the desktop app. */
const fs = require('fs');
const path = require('path');
const U = require('./util');
const data = require('./data');
const { DEFAULTS } = require('./settings');
const { UserError } = U;

function createDesktop({ db, dataDir, secrets, version, fetchImpl }) {
	const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
	let syncing = false;
	const cfg = () => db.d.config;

	const getPass = () => {
		const p = cfg().pass || '';
		if (!p) return '';
		const [kind, val] = [p.slice(0, p.indexOf(':')), p.slice(p.indexOf(':') + 1)];
		return kind === 'enc' ? secrets.decrypt(val) : Buffer.from(val, 'base64').toString('utf8');
	};
	const setPass = pw => {
		const enc = secrets.encrypt(pw);
		cfg().pass = enc ? 'enc:' + enc : 'plain:' + Buffer.from(pw, 'utf8').toString('base64');
	};

	function baseUrl() {
		let u = String(cfg().url || '').trim().replace(/\/+$/, '');
		if (!u) throw new UserError('Enter your Nextcloud address first.');
		if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
		let parsed;
		try { parsed = new URL(u); } catch (e) { throw new UserError('That does not look like a web address.'); }
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
		if (parsed.protocol !== 'https:' && !local) throw new UserError('Use an https:// address – your app password would otherwise travel unencrypted.');
		return u + '/index.php/apps/timeclock/api';
	}

	async function request(method, p, body) {
		if (!doFetch) throw new UserError('Networking is not available.');
		const c = cfg();
		if (!c.user || !getPass()) throw new UserError('Enter the user name and app password first.');
		let res;
		try {
			res = await doFetch(baseUrl() + p, {
				method,
				headers: { Authorization: 'Basic ' + Buffer.from(`${c.user}:${getPass()}`).toString('base64'), 'OCS-APIRequest': 'true', Accept: 'application/json', 'Content-Type': 'application/json' },
				body: body ? JSON.stringify(body) : undefined,
				signal: AbortSignal.timeout(120000),
			});
		} catch (e) {
			throw new UserError('Cannot reach the server (' + (e.cause?.code || e.message) + '). You are probably offline – your changes are kept.', 503);
		}
		const text = await res.text();
		let j = {};
		try { j = JSON.parse(text); } catch (e) { /* not json */ }
		if (res.status === 401) throw new UserError('Login failed – check the user name and app password.', 401);
		if (res.status === 404 && !j.error) throw new UserError('The Time Clock app was not found on that server. Is it installed and enabled?', 404);
		if (!res.ok) throw new UserError(j.error || j.message || `Server answered HTTP ${res.status}`, res.status);
		return j;
	}

	const describe = op => {
		if (op.t === 'decide') return `${op.approve ? 'Approve' : 'Deny'} ${op.e === 'timechange' ? 'time change' : 'time off'} #${op.id}`;
		if (op.t === 'settings') return 'Change settings';
		const d = op.d || {};
		const what = d.name || d.text || (d.clock_in ? 'punch ' + new Date(d.clock_in * 1000).toISOString().slice(0, 16).replace('T', ' ') : '') || d.date || (op.id ? '#' + op.id : '');
		return `${op.t} ${op.e} ${what}`.trim();
	};

	function status() {
		const c = cfg();
		return {
			configured: !!(c.url && c.user && c.pass), url: c.url, user: c.user, auto_minutes: c.auto_minutes || 0,
			last_sync: c.last_sync || 0, last_error: c.last_error || '', pending: db.d.outbox.length, syncing,
			failed: db.d.failed.map(op => ({ desc: describe(op), error: op.error })), data_dir: dataDir, version,
			initial_done: !!c.initial_done,
		};
	}

	function saveConfig(b) {
		const c = cfg();
		if (b.url !== undefined) c.url = String(b.url).trim();
		if (b.user !== undefined) c.user = String(b.user).trim();
		if (b.password) setPass(String(b.password));
		if (b.auto_minutes !== undefined) c.auto_minutes = Math.max(0, parseInt(b.auto_minutes, 10) || 0);
		db.save();
		return { ok: true };
	}

	async function test() {
		const r = await request('GET', '/ping');
		if (r.role !== 'admin') throw new UserError('This account is not a Nextcloud administrator (role: ' + r.role + '). Use an admin account.');
		return r;
	}

	async function syncNow() {
		if (syncing) throw new UserError('A sync is already running.');
		syncing = true;
		const c = cfg();
		try {
			const who = await test();
			let pushed = 0;
			if (!c.initial_done) {
				const local = data.exportAll(db);
				if (Object.values(local.tables).some(t => t.length)) { await request('POST', '/import', { data: local, mode: 'merge' }); pushed += Object.values(local.tables).reduce((a, t) => a + t.length, 0); }
			}
			let snap = null;
			for (let attempt = 0; attempt < 4; attempt++) {
				const pending = db.d.outbox.slice();
				if (pending.length) {
					const r = await request('POST', '/sync/push', { ops: pending });
					const done = new Set();
					r.results.forEach((res, i) => {
						const op = pending[i];
						done.add(op);
						if (res.ok) pushed++; else db.d.failed.push(Object.assign({}, op, { error: res.error || 'rejected' }));
					});
					db.d.outbox = db.d.outbox.filter(o => !done.has(o));
					db.remapIds(r.map);
				}
				snap = await request('GET', '/sync/pull');
				if (db.d.outbox.length) continue; // something changed while downloading: push it first, then re-pull
				const count = Object.values(snap.tables).reduce((a, t) => a + t.length, 0);
				db.replaceAll(snap.tables);
				db.d.settings = Object.assign({}, DEFAULTS, db.d.settings, snap.settings);
				c.initial_done = true; c.last_sync = Math.floor(Date.now() / 1000); c.last_error = '';
				db.save();
				return { ok: true, pushed, pulled: count, user: who.user };
			}
			throw new UserError('Data kept changing during sync. Try again.');
		} catch (e) {
			c.last_error = e.message; db.save();
			throw e;
		} finally { syncing = false; }
	}

	function discardFailed() { db.d.failed = []; db.save(); return { ok: true }; }

	function backup(tag = 'manual') {
		const dir = path.join(dataDir, 'backups');
		fs.mkdirSync(dir, { recursive: true });
		const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
		const file = path.join(dir, `timeclock-${stamp}-${tag}.json`);
		fs.writeFileSync(file, JSON.stringify(data.exportAll(db), null, 1));
		const all = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
		all.slice(0, Math.max(0, all.length - 30)).forEach(f => fs.unlinkSync(path.join(dir, f)));
		return { file };
	}

	function dailyBackup() {
		const dir = path.join(dataDir, 'backups'), day = new Date().toISOString().slice(0, 10);
		if (!fs.existsSync(dir) || !fs.readdirSync(dir).some(f => f.includes(day) && f.includes('auto'))) {
			if (db.all('employees').length) backup('auto');
		}
	}

	return { status, saveConfig, test, syncNow, discardFailed, backup, dailyBackup };
}
module.exports = { createDesktop };
