/* Time Clock for Nextcloud – main web app (vanilla JS, no build step). */
(function () {
	'use strict';
	const root = document.getElementById('tc-root');
	if (!root) return;
	// resilient to Nextcloud removing legacy globals: fall back to the web root and the token on <head>
	const genUrl = p => (window.OC && OC.generateUrl) ? OC.generateUrl(p) : ((window._oc_webroot || '') + '/index.php' + p);
	const API = genUrl('/apps/timeclock/api');
	const reqToken = () => document.head.getAttribute('data-requesttoken') || (window.OC && OC.requestToken) || '';

	/* ---------------- helpers ---------------- */
	function h(tag, attrs, ...kids) {
		const el = document.createElement(tag);
		let value, checked;
		for (const [k, v] of Object.entries(attrs || {})) {
			if (k === 'class') el.className = v;
			else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
			else if (k === 'value') value = v;
			else if (k === 'checked') checked = v;
			else if (v === true) el.setAttribute(k, '');
			else if (v !== false && v != null) el.setAttribute(k, v);
		}
		for (const k of kids.flat(Infinity)) {
			if (k == null || k === false) continue;
			el.append(k.nodeType ? k : document.createTextNode(k));
		}
		if (value !== undefined) el.value = value;
		if (checked !== undefined) el.checked = checked;
		return el;
	}

	/** replaceChildren that, like h(), flattens lists and skips null/false (the native one prints them as text). */
	function fill(el, ...kids) {
		el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false).map(k => (k.nodeType ? k : document.createTextNode(k))));
		return el;
	}

	async function api(method, path, data) {
		let url = API + path;
		const opt = { method, headers: { requesttoken: reqToken(), Accept: 'application/json' } };
		if (data) {
			if (method === 'GET') {
				const q = new URLSearchParams();
				Object.entries(data).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '' && v !== 0) q.set(k, v); });
				url += (url.includes('?') ? '&' : '?') + q;
			} else {
				opt.headers['Content-Type'] = 'application/json';
				opt.body = JSON.stringify(data);
			}
		}
		const r = await fetch(url, opt);
		let j = {};
		try { j = await r.json(); } catch (e) { /* ignore */ }
		if (!r.ok) throw new Error(j.error || j.message || ('Error ' + r.status));
		return j;
	}

	function toast(msg, err) {
		const t = h('div', { class: 'tc-toast' + (err ? ' err' : '') }, msg);
		document.body.append(t);
		setTimeout(() => t.remove(), err ? 6000 : 3000);
	}
	const safe = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

	const pad = n => String(n).padStart(2, '0');
	const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	const fmtH = n => (Math.round((+n || 0) * 100) / 100).toFixed(2);
	const money = n => (+n || 0).toFixed(2);
	const fmtDT = ts => ts ? new Date(ts * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '';
	const toLocalInput = ts => { if (!ts) return ''; const d = new Date(ts * 1000); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
	const fromLocalInput = s => s ? Math.floor(new Date(s).getTime() / 1000) : null;

	const addDays = (ymdStr, n) => { const [y, m, d] = ymdStr.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); };
	const dowOf = ymdStr => { const [y, m, d] = ymdStr.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
	/** Pay period containing `day` shifted by `offset` periods, per the pay-period settings. */
	function periodRange(st, day, offset) {
		const kind = st.pay_period || 'weekly';
		if (kind === 'semimonthly' || kind === 'monthly') {
			let [y, m, d] = day.split('-').map(Number);
			let half = kind === 'semimonthly' ? (d <= 15 ? 0 : 1) : 0;
			const per = kind === 'semimonthly' ? 2 : 1;
			let idx = (y * 12 + (m - 1)) * per + half + offset;
			y = Math.floor(idx / (12 * per)); const rem = idx - y * 12 * per; m = Math.floor(rem / per) + 1; half = rem % per;
			const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
			const p2 = n => String(n).padStart(2, '0');
			if (kind === 'monthly') return [`${y}-${p2(m)}-01`, `${y}-${p2(m)}-${p2(last)}`];
			return half === 0 ? [`${y}-${p2(m)}-01`, `${y}-${p2(m)}-15`] : [`${y}-${p2(m)}-16`, `${y}-${p2(m)}-${p2(last)}`];
		}
		const len = kind === 'biweekly' ? 14 : 7;
		let start;
		if (kind === 'biweekly' && /^\d{4}-\d{2}-\d{2}$/.test(st.pay_anchor || '')) {
			const diff = Math.floor((Date.parse(day + 'T00:00:00Z') - Date.parse(st.pay_anchor + 'T00:00:00Z')) / 86400000);
			start = addDays(st.pay_anchor, Math.floor(diff / 14) * 14);
		} else {
			start = addDays(day, -((7 + dowOf(day) - (+st.week_start || 0)) % 7));
		}
		start = addDays(start, offset * len);
		return [start, addDays(start, len - 1)];
	}

	function parseCSV(text) {
		const rows = []; let row = [], cell = '', q = false;
		text = text.replace(/^\ufeff/, '');
		for (let i = 0; i < text.length; i++) {
			const c = text[i];
			if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
			else if (c === '"') q = true;
			else if (c === ',') { row.push(cell); cell = ''; }
			else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
			else cell += c;
		}
		if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
		const head = (rows.shift() || []).map(x => x.trim());
		return rows.filter(r => r.some(x => x.trim() !== '')).map(r => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? '').trim()])));
	}

	function ranges(ws) {
		const t = new Date(); t.setHours(0, 0, 0, 0);
		const wsStart = d => { const x = new Date(d); x.setDate(x.getDate() - ((7 + x.getDay() - ws) % 7)); return x; };
		const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
		const tw = wsStart(t);
		const lw = add(tw, -7);
		const today = ymd(t);
		return {
			'This pay period': periodRange(me.settings, today, 0),
			'Last pay period': periodRange(me.settings, today, -1),
			'This week': [ymd(tw), ymd(add(tw, 6))],
			'Last week': [ymd(lw), ymd(add(lw, 6))],
			'This month': [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(new Date(t.getFullYear(), t.getMonth() + 1, 0))],
			'Last month': [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))],
			'Last 14 days': [ymd(add(t, -13)), ymd(t)],
		};
	}

	function modal(title, fields, values, onSave, saveLabel) {
		const inputs = {};
		const body = h('div', { class: 'fields' }, fields.map(f => {
			let el;
			const v = values[f.key];
			if (f.type === 'select') el = h('select', { value: String(v ?? '') }, f.options.map(([val, lab]) => h('option', { value: String(val) }, lab)));
			else if (f.type === 'textarea') el = h('textarea', { value: v ?? '' });
			else if (f.type === 'checkbox') el = h('input', { type: 'checkbox', checked: !!v });
			else el = h('input', { type: f.type || 'text', step: f.step, min: f.min, value: v ?? '', placeholder: f.placeholder });
			inputs[f.key] = el;
			return h('label', { class: f.type === 'checkbox' ? 'chk' : '' }, f.type === 'checkbox' ? [el, f.label] : [f.label, el], f.hint ? h('span', { class: 'muted' }, f.hint) : null);
		}));
		const bg = h('div', { class: 'tc-modal-bg' });
		const close = () => bg.remove();
		const save = safe(async () => {
			const out = {};
			for (const f of fields) {
				const el = inputs[f.key];
				let v = f.type === 'checkbox' ? el.checked : el.value;
				if (f.type === 'number') v = v === '' ? 0 : +v;
				if (f.type === 'select' && f.num) v = +v;
				if (f.type === 'datetime-local') v = fromLocalInput(v);
				out[f.key] = v;
			}
			await onSave(out);
			close();
		});
		bg.append(h('div', { class: 'tc-modal' }, h('h2', null, title), body,
			h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'primary', onclick: save }, saveLabel || 'Save'))));
		bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
		document.body.append(bg);
		return bg;
	}

	function askText(title, label) {
		return new Promise(resolve => {
			let done = false;
			const bg = modal(title, [{ key: 'v', label }], { v: '' }, async v => { done = true; resolve(v.v.trim()); });
			new MutationObserver((_, ob) => { if (!bg.isConnected) { ob.disconnect(); if (!done) resolve(''); } }).observe(document.body, { childList: true });
		});
	}

	function table(columns, rows, opts) {
		opts = opts || {};
		const sums = {};
		columns.forEach(c => { if (c[2]) sums[c[0]] = 0; });
		rows.forEach(r => Object.keys(sums).forEach(k => { sums[k] += +r[k] || 0; }));
		return h('div', { class: 'tablewrap' }, h('table', null,
			h('thead', null, h('tr', null, columns.map(c => h('th', null, c[1])), opts.actions ? h('th', null, '') : null)),
			h('tbody', null, rows.length ? rows.map(r => h('tr', null, columns.map(c => h('td', null, r[c[0]] ?? '')), opts.actions ? h('td', null, opts.actions(r)) : null))
				: h('tr', null, h('td', { colspan: columns.length + 1, class: 'muted' }, 'No data'))),
			Object.keys(sums).length && rows.length ? h('tfoot', null, h('tr', null, columns.map((c, i) => h('td', null, c[2] ? fmtH(sums[c[0]]) : (i === 0 ? 'Total' : ''))), opts.actions ? h('td') : null)) : null));
	}

	function downloadCSV(name, columns, rows) {
		const esc = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
		const lines = [columns.map(c => esc(c[1])).join(',')].concat(rows.map(r => columns.map(c => esc(r[c[0]])).join(',')));
		const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' })), download: name + '.csv' });
		document.body.append(a); a.click(); a.remove();
	}

	/* ---------------- state ---------------- */
	let me = null;
	let tab = 'clock';
	let lookups = {};
	const isMgr = () => me.role === 'admin' || me.role === 'manager';
	const isAdmin = () => me.role === 'admin';
	const isRep = () => isMgr() || me.role === 'reports';      // may run every report
	const reportOnly = () => me.role === 'reports';            // no clock, no edits
	let liveTimer = null;
	let idleTimer = null;

	async function loadLookups() {
		const [departments, jobs, shifts] = await Promise.all(['departments', 'jobs', 'shifts'].map(e => api('GET', '/entity/' + e)));
		lookups = { departments, jobs, shifts, employees: isRep() ? await api('GET', '/entity/employees') : [] };
	}
	const opts = (list, label, none) => [[0, none || '— none —']].concat(list.map(x => [x.id, label(x)]));

	/* ---------------- views ---------------- */
	let camStream = null;
	async function capture() {
		const s = me.settings;
		let photo = '', pos = {};
		if (s.capture_photo && navigator.mediaDevices) {
			try {
				if (!camStream) {
					camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
					camStream.v = h('video', { autoplay: true, playsinline: true, muted: true, style: 'display:none' });
					camStream.v.srcObject = camStream; document.body.append(camStream.v);
					await new Promise(r => setTimeout(r, 700));
				}
				const v = camStream.v, c = document.createElement('canvas');
				c.width = 240; c.height = Math.round(240 * v.videoHeight / v.videoWidth);
				c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
				photo = c.toDataURL('image/jpeg', 0.6);
			} catch (e) { if (s.require_photo) throw new Error('Camera access is required to clock in.'); }
		}
		if (s.capture_geo && navigator.geolocation) {
			pos = await new Promise(res => navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res({}), { timeout: 5000 }));
		}
		return Object.assign({ photo }, pos);
	}

	async function viewClock() {
		const ov = me.overview;
		if (!ov) return h('div', { class: 'card' }, 'Your account has no employee record yet. Ask an administrator to add you under People.');
		const clock = h('div', { class: 'big-clock' });
		const tick = () => { clock.textContent = new Date().toLocaleTimeString(); };
		tick(); clearInterval(liveTimer); liveTimer = setInterval(() => { if (!clock.isConnected) clearInterval(liveTimer); else tick(); }, 1000);
		const job = h('select', { value: String((ov.open && ov.open.job_id) || ov.employee.job_id || 0) },
			h('option', { value: '0' }, '— no job —'), ov.jobs.map(j => h('option', { value: String(j.id) }, j.name)));
		const note = h('textarea', { placeholder: me.settings.require_note ? 'Note (required)' : 'Note (optional)' });
		const act = (path, body) => safe(async () => {
			if (me.settings.require_note && path !== '/punch/out' && !note.value.trim()) throw new Error('A note is required.');
			const extra = path === '/punch/out' ? {} : await capture();
			me.overview = await api('POST', path, Object.assign({ note: note.value, job_id: +job.value }, extra, body || {}));
			toast('Done'); render();
		});
		const open = ov.open, w = ov.week, b = ov.balances;
		return h('div', null,
			h('div', { class: 'card' }, clock,
				open ? h('p', { class: 'status-in' }, 'Clocked IN since ' + fmtDT(open.since) + (open.job ? ' · ' + open.job : '')) : h('p', { class: 'status-out' }, 'Clocked out'),
				ov.messages.map(m => h('div', { class: 'msg' }, m)),
				h('div', { class: 'row' }, ov.jobs.length ? h('label', null, 'Job / task', job) : null, h('label', { style: 'flex:1' }, 'Note', note)),
				h('div', { class: 'row' },
					open ? h('button', { class: 'primary', onclick: act('/punch/out') }, '⏹ Clock out') : h('button', { class: 'primary', onclick: act('/punch/in') }, '▶ Clock in'),
					open && ov.jobs.length ? h('button', { class: 'btn', onclick: act('/punch/switch') }, '🔀 Switch to selected job') : null)),
			h('div', { class: 'grid' },
				[['Regular', w.reg], ['Overtime', w.ot + w.dt], ['Total this week', w.total]].map(([l, v]) =>
					h('div', { class: 'card' }, h('div', { class: 'stat' }, fmtH(v)), h('div', { class: 'stat-l' }, l + ' (h)')))),
			leaveCards(b),
			h('div', { class: 'card' }, h('h3', null, 'Recent punches'),
				table([['in', 'In'], ['out', 'Out'], ['job', 'Job'], ['source', 'Source'], ['note', 'Note']], ov.recent)));
	}

	async function viewTimesheet() {
		const rg = ranges(me.settings.week_start);
		const st = viewTimesheet.st || (viewTimesheet.st = { emp: me.desktop && lookups.employees[0] ? lookups.employees[0].id : 0, from: rg['This week'][0], to: rg['This week'][1] });
		const box = h('div');
		const load = safe(async () => {
			const d = await api('GET', '/punches', { employee_id: st.emp, from: st.from, to: st.to });
			const t = d.summary.totals;
			const jobs = lookups.jobs;
			const edit = p => modal(p ? 'Edit punch' : 'Add punch', [
				{ key: 'clock_in', label: 'Clock in', type: 'datetime-local' }, { key: 'clock_out', label: 'Clock out (blank = still in)', type: 'datetime-local' },
				{ key: 'job_id', label: 'Job', type: 'select', options: opts(jobs, j => j.name), num: true },
				{ key: 'note', label: 'Note' }, { key: 'force_ot', label: 'Force this punch as overtime', type: 'checkbox' },
				{ key: 'reason', label: 'Reason for change (audited)', placeholder: 'e.g. forgot to clock out' },
			], p ? Object.assign({}, p, { clock_in: toLocalInput(p.clock_in), clock_out: toLocalInput(p.clock_out), force_ot: !!p.force_ot, reason: '' }) : { clock_in: toLocalInput(Math.floor(Date.now() / 1000)), reason: '' },
			async v => {
				const body = Object.assign({}, v); // modal() already converted the datetime-local fields to unix time
				if (p) await api('PUT', '/punches/' + p.id, body); else await api('POST', '/punches', Object.assign(body, { employee_id: d.employee.id }));
				load();
			});
			const rows = d.punches.map(p => Object.assign({}, p, {
				in_s: fmtDT(p.clock_in), out_s: p.clock_out ? fmtDT(p.clock_out) : 'OPEN',
				hrs: fmtH(((p.clock_out || Date.now() / 1000) - p.clock_in) / 3600),
				flags: [p.force_ot ? 'forced OT' : '', p.edited ? 'edited' : ''].filter(Boolean).join(', '),
			}));
			fill(box,
				h('div', { class: 'grid' }, [['Regular', t.reg], ['Overtime', t.ot], ['Double time', t.dt], ['Holiday', t.holiday], ['Time off', t.leave], ['Total', t.total], ['Gross cost', t.cost]].map(([l, v]) =>
					h('div', { class: 'card' }, h('div', { class: 'stat' }, l === 'Gross cost' ? money(v) : fmtH(v)), h('div', { class: 'stat-l' }, l + (l === 'Gross cost' ? '' : ' (h)'))))),
				h('h3', null, 'Daily totals'),
				table([['date', 'Date'], ['reg', 'Regular', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['holiday', 'Holiday', 1], ['leave', 'Time off', 1], ['total', 'Total', 1], ['holiday_name', '']], Object.values(d.summary.days)),
				h('h3', null, 'Punches'),
				isMgr() ? h('button', { class: 'btn noprint', onclick: () => edit(null) }, '+ Add punch') : null,
				table([['in_s', 'In'], ['out_s', 'Out'], ['hrs', 'Hours', 1], ['job', 'Job'], ['source', 'Source'], ['note', 'Note'], ['flags', 'Flags']], rows, {
					actions: p => h('span', { class: 'noprint' },
						p.has_photo ? h('button', { class: 'btn small', onclick: safe(async () => { const r = await api('GET', `/punches/${p.id}/photo`); modal('Punch photo', [], {}, async () => {}, 'Close').querySelector('.fields').append(h('img', { class: 'thumb', src: r.photo })); }) }, '📷') : null, ' ',
						isMgr() && p.source !== 'timeoff' ? [h('button', { class: 'btn small', onclick: () => edit(p) }, 'Edit'), ' ',
							h('button', { class: 'btn small danger', onclick: safe(async () => { const reason = await askText('Delete punch', 'Reason for deleting this punch (audited)'); if (!reason) return; await api('DELETE', `/punches/${p.id}?reason=${encodeURIComponent(reason)}`); load(); }) }, 'Delete')] : null),
				}));
		});
		const rangeBtns = Object.entries(rg).map(([l, [f, t]]) => h('button', { class: 'btn small', onclick: () => { st.from = f; st.to = t; render(); } }, l));
		const body = h('div', null,
			h('div', { class: 'card noprint' }, h('div', { class: 'row' },
				isMgr() ? h('label', null, 'Employee', h('select', { value: String(st.emp), onchange: e => { st.emp = +e.target.value; load(); } },
					me.desktop ? null : h('option', { value: '0' }, 'Me'), lookups.employees.map(e => h('option', { value: String(e.id) }, e.name)))) : null,
				h('label', null, 'From', h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; load(); } })),
				h('label', null, 'To', h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; load(); } })),
				h('button', { class: 'btn', onclick: () => window.print() }, '🖨 Print / PDF')),
				h('div', { class: 'row' }, rangeBtns)),
			box);
		load();
		return body;
	}

	async function viewTimeoff() {
		const box = h('div');
		let forEmp = me.desktop ? (lookups.employees[0] || {}).id || 0 : 0;
		const load = safe(async () => {
			const d = await api('GET', '/timeoff', forEmp ? { balance_for: forEmp } : {});
			const b = d.balances;
			const decide = (r, approve) => safe(async () => { await api('POST', `/timeoff/${r.id}/decide`, { approve }); toast(approve ? 'Approved – punches created' : 'Denied'); load(); });
			const f = {};
			const inp = (k, el) => (f[k] = el);
			const sub = safe(async () => {
				await api('POST', '/timeoff', { type: f.type.value, start_date: f.start.value, end_date: f.end.value || f.start.value, hours_per_day: +f.hours.value, note: f.note.value, employee_id: f.emp ? +f.emp.value : 0 });
				toast('Request submitted'); load();
			});
			box.replaceChildren(
				leaveCards(b),
				h('div', { class: 'card' }, h('h3', null, 'Request time off'), h('div', { class: 'row' },
					isMgr() ? h('label', null, 'For', inp('emp', h('select', { value: String(forEmp), onchange: e => { forEmp = +e.target.value; load(); } }, me.desktop ? null : h('option', { value: '0' }, 'Me'), lookups.employees.map(e => h('option', { value: String(e.id) }, e.name))))) : null,
					h('label', null, 'Type', inp('type', h('select', null, timeoffOpts()))),
					h('label', null, 'First day', inp('start', h('input', { type: 'date', value: ymd(new Date()) }))),
					h('label', null, 'Last day', inp('end', h('input', { type: 'date' }))),
					h('label', null, 'Hours / day', inp('hours', h('input', { type: 'number', step: '0.25', value: 8 }))),
					h('label', { style: 'flex:1' }, 'Note', inp('note', h('input', { type: 'text' }))),
					h('button', { class: 'primary', onclick: sub }, 'Submit'))),
				h('h3', null, isMgr() ? 'All requests' : 'My requests'),
				table([['employee', 'Employee'], ['type', 'Type'], ['start_date', 'From'], ['end_date', 'To'], ['hours_total', 'Hours', 1], ['status_el', 'Status'], ['note', 'Note']],
					d.requests.map(r => Object.assign({}, r, { status_el: h('span', { class: 'pill ' + r.status }, r.status) })), {
					actions: r => h('span', null,
						isMgr() && r.status === 'pending' ? [h('button', { class: 'primary small', onclick: decide(r, true) }, 'Approve'), ' ', h('button', { class: 'btn small danger', onclick: decide(r, false) }, 'Deny'), ' '] : null,
						isMgr() || r.status === 'pending' ? h('button', { class: 'btn small', onclick: safe(async () => { if (!confirm('Cancel/delete this request' + (r.status === 'approved' ? ' and remove its time-off punches' : '') + '?')) return; await api('DELETE', '/timeoff/' + r.id); load(); }) }, 'Cancel') : null),
				}));
			// time-change requests (missed or wrong punches) – approve to add/correct the punch
			const tc = await api('GET', '/timechange', {});
			const decideTc = (r, approve) => safe(async () => { await api('POST', `/timechange/${r.id}/decide`, { approve }); toast(approve ? 'Approved – timesheet updated' : 'Denied'); load(); });
			box.append(h('div', { class: 'card' }, h('h3', null, isMgr() ? 'Time change requests' : 'My time change requests'),
				h('p', { class: 'muted' }, 'Staff request a missed or wrong punch from the PIN station. Nothing changes on the timesheet until you approve.'),
				table([['employee', 'Employee'], ['change', 'Requested change'], ['reason', 'Reason'], ['status_el', 'Status']],
					tc.requests.map(r => Object.assign({}, r, { status_el: h('span', { class: 'pill ' + r.status }, r.status), change: (r.punch_id ? `${r.was_in} – ${r.was_out || 'open'}  →  ` : 'Add: ') + `${r.in} – ${r.out}` })), {
					actions: r => h('span', null,
						isMgr() && r.status === 'pending' ? [h('button', { class: 'primary small', onclick: decideTc(r, true) }, 'Approve'), ' ', h('button', { class: 'btn small danger', onclick: decideTc(r, false) }, 'Deny'), ' '] : null,
						isMgr() || r.status === 'pending' ? h('button', { class: 'btn small', onclick: safe(async () => { if (!confirm('Delete this request?')) return; await api('DELETE', '/timechange/' + r.id); load(); }) }, 'Delete') : null) })));
		});
		load();
		return box;
	}

	async function viewTips() {
		const box = h('div');
		const st = viewTips.st || (viewTips.st = { emp: me.desktop && lookups.employees[0] ? lookups.employees[0].id : 0 });
		const load = safe(async () => {
			const t = await api('GET', '/tips', { employee_id: st.emp, from: ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)) });
			const f = {};
			const i = (k, el) => (f[k] = el);
			const add = safe(async () => {
				await api('POST', '/tips', { employee_id: st.emp, date: f.date.value, cash: +f.cash.value || 0, card: +f.card.value || 0, paid_out: +f.out.value || 0, note: f.note.value });
				load();
			});
			const num = k => h('label', null, k[1], i(k[0], h('input', { type: 'number', step: '0.01', min: '0' })));
			t.forEach(r => { r.net = fmtH(r.cash + r.card - r.paid_out); });
			box.replaceChildren(h('div', { class: 'card' }, h('h3', null, 'Tip diary (this month)'), h('div', { class: 'row' },
				isMgr() ? h('label', null, 'Employee', h('select', { value: String(st.emp), onchange: e => { st.emp = +e.target.value; load(); } }, me.desktop ? null : h('option', { value: '0' }, 'Me'), lookups.employees.map(e => h('option', { value: String(e.id) }, e.name)))) : null,
				h('label', null, 'Date', i('date', h('input', { type: 'date', value: ymd(new Date()) }))),
				num(['cash', 'Cash tips']), num(['card', 'Card tips']), num(['out', 'Paid out to others']),
				h('label', null, 'Note', i('note', h('input', { type: 'text' }))), h('button', { class: 'primary', onclick: add }, 'Add'))),
				table([['date', 'Date'], ['cash', 'Cash', 1], ['card', 'Card', 1], ['paid_out', 'Paid out', 1], ['net', 'Net', 1], ['note', 'Note']], t, {
					actions: r => h('button', { class: 'btn small danger', onclick: safe(async () => { await api('DELETE', '/tips/' + r.id); load(); }) }, 'Delete') }));
		});
		load();
		return box;
	}

	async function viewWhosin() {
		const box = h('div');
		const load = safe(async () => {
			const d = await api('GET', '/whosin');
			const rows = d.rows.map(r => Object.assign({}, r, { st: h('span', { class: r.status === 'IN' ? 'status-in' : 'status-out' }, r.status) }));
			const nIn = d.rows.filter(r => r.status === 'IN').length;
			box.replaceChildren(h('h2', null, `Who is in now (${nIn} of ${d.rows.length})`),
				table([['employee', 'Employee'], ['st', 'Status'], ['since', 'Since'], ['job', 'Job'], ['elapsed', 'Hours on clock']], rows, {
					actions: r => r.status === 'IN' ? h('button', { class: 'btn small', onclick: safe(async () => {
						const e = lookups.employees.find(x => x.name === r.employee);
						if (!confirm('Clock out ' + r.employee + ' now?')) return;
						await api('POST', '/punch/forceout', { employee_id: e.id }); load();
					}) }, 'Clock out') : null }));
		});
		load();
		const iv = setInterval(() => { if (!box.isConnected) clearInterval(iv); else load(); }, 30000);
		return box;
	}

	async function viewReports() {
		const rg = ranges(me.settings.week_start);
		const st = viewReports.st || (viewReports.st = { type: 'summary', from: rg['This week'][0], to: rg['This week'][1], emp: 0, dept: 0 });
		const out = h('div');
		let last = null;
		const run = safe(async () => {
			last = await api('GET', '/report/' + st.type, { from: st.from, to: st.to, employee_id: st.emp, department_id: st.dept });
			out.replaceChildren(h('h2', null, last.title), table(last.columns, last.rows));
		});
		const types = isRep() ? Object.entries(me.report_types) : Object.entries(me.report_types).filter(([k]) => ['summary', 'daily', 'punchcard', 'tips', 'leave', 'timecard', 'ledger', 'holiday'].includes(k));
		const body = h('div', null, h('div', { class: 'card noprint' },
			h('div', { class: 'row' },
				h('label', null, 'Report', h('select', { value: st.type, onchange: e => { st.type = e.target.value; run(); } }, types.map(([k, v]) => h('option', { value: k }, v)))),
				h('label', null, 'From', h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; run(); } })),
				h('label', null, 'To', h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; run(); } })),
				isRep() ? h('label', null, 'Employee', h('select', { value: String(st.emp), onchange: e => { st.emp = +e.target.value; run(); } }, h('option', { value: '0' }, 'All'), lookups.employees.map(e => h('option', { value: String(e.id) }, e.name)))) : null,
				isRep() ? h('label', null, 'Department', h('select', { value: String(st.dept), onchange: e => { st.dept = +e.target.value; run(); } }, h('option', { value: '0' }, 'All'), lookups.departments.map(d => h('option', { value: String(d.id) }, d.name)))) : null),
			h('div', { class: 'row' }, Object.entries(rg).map(([l, [f, t]]) => h('button', { class: 'btn small', onclick: () => { st.from = f; st.to = t; render(); } }, l)),
				h('button', { class: 'primary', onclick: run }, 'Run'),
				h('button', { class: 'btn', onclick: () => last && downloadCSV(`timeclock-${st.type}-${st.from}_${st.to}`, last.columns, last.rows) }, '⬇ Export CSV (Excel)'),
				h('button', { class: 'btn', onclick: () => window.print() }, '🖨 Print / PDF'))), out);
		run();
		return body;
	}

	/* ---- leave: balance cards and per-employee rules ---- */
	const METHOD_OPTS = [['none', 'No accrual'], ['hourly', 'Per hour worked'], ['annual', 'Fixed hours per year (accrues daily)'], ['grant', 'Lump sum each leave year']];
	function leaveCards(b) {
		if (!b || !b.types) return h('span');
		const cards = Object.entries(b.types).filter(([, t]) => t.tracked ? (t.method !== 'none' || t.balance || t.used || t.gained || t.pending || t.scheduled) : (t.used || t.scheduled || t.pending)).map(([k, t]) =>
			h('div', { class: 'card' },
				h('div', { class: 'stat' }, t.tracked ? fmtH(t.balance) + ' h' : fmtH(t.used) + ' h'),
				h('div', { class: 'stat-l' }, t.tracked ? `${t.label} balance · ${fmtH(t.days)} days` : `${t.label} used this year`),
				t.tracked ? h('div', { class: 'muted', style: 'font-size:.85em' }, `Gained ${fmtH(t.gained)} h (${fmtH(t.gained_days)} d) · Used ${fmtH(t.used)} h (${fmtH(t.used_days)} d)` + (t.forfeited ? ` · Lost ${fmtH(t.forfeited)} h` : '')) : null,
				(t.pending || t.scheduled) ? h('div', { class: 'muted', style: 'font-size:.85em' }, [t.pending ? `${fmtH(t.pending)} h pending` : '', t.scheduled ? `${fmtH(t.scheduled)} h scheduled` : ''].filter(Boolean).join(' · ')) : null));
		return cards.length ? h('div', { class: 'grid' }, cards) : h('span');
	}
	async function editLeaveRules(emp) {
		const { rules } = await api('GET', `/employees/${emp.id}/leave`);
		const rows = rules.map(r => {
			const ctl = {
				method: h('select', { value: r.method }, METHOD_OPTS.map(([v, l]) => h('option', { value: v }, l))),
				rate: h('input', { type: 'number', step: '0.0001', min: '0', value: r.rate }),
				annual: h('input', { type: 'number', step: '0.25', min: '0', value: r.annual }),
				cap: h('input', { type: 'number', step: '0.25', min: '0', value: r.cap }),
				carry: h('input', { type: 'number', step: '0.25', value: r.carry }),
				wait_days: h('input', { type: 'number', step: '1', min: '0', value: r.wait_days }),
			};
			return { r, ctl, el: h('div', { class: 'card' }, h('h3', null, r.label),
				h('div', { class: 'row rules' }, h('label', null, 'How it is earned', ctl.method), h('label', null, 'Hours per hour worked', ctl.rate), h('label', null, 'Hours per year / lump sum', ctl.annual)),
				h('div', { class: 'row rules' }, h('label', null, 'Balance cap (0 = none)', ctl.cap), h('label', null, 'Carry-over at year end (0 = all, -1 = none)', ctl.carry), h('label', null, 'Waiting period (days after hire)', ctl.wait_days))) };
		});
		const bg = h('div', { class: 'tc-modal-bg' });
		const close = () => bg.remove();
		const save = safe(async () => {
			await api('PUT', `/employees/${emp.id}/leave`, { rules: rows.map(x => ({ type: x.r.type, method: x.ctl.method.value, rate: +x.ctl.rate.value || 0, annual: +x.ctl.annual.value || 0, cap: +x.ctl.cap.value || 0, carry: +x.ctl.carry.value || 0, wait_days: +x.ctl.wait_days.value || 0 })) });
			toast('Leave rules saved'); close();
		});
		bg.append(h('div', { class: 'tc-modal', style: 'max-width:760px;max-height:90vh;overflow:auto' }, h('h2', null, `Leave rules – ${emp.name}`),
			emp.volunteer ? h('p', { class: 'muted' }, 'This person is a volunteer: they accrue no leave, so these rules are ignored.') : null,
			h('p', { class: 'muted' }, 'Hours are tracked per leave year (set in Setup). Bereavement, jury duty and unpaid/FMLA leave are tracked as used-only. Use Adjustments for opening balances, comp-time earned and cash-outs.'),
			rows.map(x => x.el), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'primary', onclick: save }, 'Save'))));
		bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
		document.body.append(bg);
	}
	const timeoffOpts = () => (me.timeoff_types || []).map(t => h('option', { value: t.key }, t.label));

	/* ---- generic CRUD ---- */
	function crud(entity, title, columns, fieldsFn, defaults, hint, decorate, extra) {
		const box = h('div', { class: 'card' });
		const load = safe(async () => {
			const rows = await api('GET', '/entity/' + entity);
			const edit = r => modal((r ? 'Edit ' : 'Add ') + title.toLowerCase(), fieldsFn(), r || defaults || {}, async v => {
				if (r) await api('PUT', `/entity/${entity}/${r.id}`, v); else await api('POST', '/entity/' + entity, v);
				await loadLookups(); load();
			});
			fill(box, h('div', { class: 'row' }, h('h3', { style: 'flex:1;margin:0' }, title), h('button', { class: 'primary', onclick: () => edit(null) }, '+ Add')),
				hint ? h('p', { class: 'muted' }, hint) : null,
				table(columns, rows.map(r => Object.assign({}, r, decorate ? decorate(r) : {}, { _r: r })), { actions: x => { const r = x._r; return [extra ? extra(r) : null, h('button', { class: 'btn small', onclick: () => edit(r) }, 'Edit'), ' ',
					h('button', { class: 'btn small danger', onclick: safe(async () => { if (!confirm('Delete?')) return; await api('DELETE', `/entity/${entity}/${r.id}`); await loadLookups(); load(); }) }, 'Delete')]; } }));
		});
		load();
		return box;
	}
	const yn = v => v ? 'Yes' : 'No';

	async function viewPeople() {
		const deptName = id => (lookups.departments.find(d => d.id === id) || {}).name || '';
		const box = h('div');
		const imp = me.desktop ? null : h('button', { class: 'btn', onclick: safe(async () => { const r = await api('POST', '/employees/import'); toast(`Imported ${r.added} user(s)`); render(); }) }, '⬇ Import all Nextcloud users');
		const card = crud('employees', 'Employees', [['name', 'Name'], ['uid', 'NC user'], ['pin', 'PIN'], ['badge', 'Badge'], ['dept', 'Department'], ['pay', 'Pay'], ['active_s', 'Active']],
			() => [
				{ key: 'name', label: 'Name' }, { key: 'uid', label: 'Nextcloud user ID', hint: 'Links to a login (optional – PIN-only staff can leave blank)' },
				{ key: 'email', label: 'Email', type: 'email' }, { key: 'pin', label: 'PIN (3–10 digits)' }, { key: 'badge', label: 'Badge / card / fob code', hint: 'Barcode, magstripe or RFID readers that type into a field' },
				{ key: 'department_id', label: 'Department', type: 'select', options: opts(lookups.departments, d => d.name), num: true },
				{ key: 'shift_id', label: 'Shift', type: 'select', options: opts(lookups.shifts, s => s.name), num: true },
				{ key: 'job_id', label: 'Default job', type: 'select', options: opts(lookups.jobs, j => j.name), num: true },
				{ key: 'volunteer', label: 'Worker type', type: 'select', num: true, options: [[0, 'Paid employee'], [1, 'Volunteer (hours tracked, unpaid, no leave)']] },
				{ key: 'salaried', label: 'Pay type', type: 'select', num: true, options: [[0, 'Hourly'], [1, 'Salary']], hint: 'Ignored for volunteers' },
				{ key: 'hourly_rate', label: 'Hourly rate', type: 'number', step: '0.01' },
				{ key: 'weekly_salary', label: 'Weekly salary', type: 'number', step: '0.01' },
				{ key: 'ot_exempt', label: 'FLSA overtime status', type: 'select', num: true, options: [[0, 'Non-exempt (overtime eligible)'], [1, 'Exempt (no overtime – salary required)']], hint: 'Salaried non-exempt staff get overtime on top of salary' },
				{ key: 'active', label: 'Active', type: 'checkbox' },
				{ key: 'hire_date', label: 'Hire date', type: 'date' },
				{ key: 'no_holiday', label: 'Not eligible for holiday pay', type: 'checkbox' },
			], { active: true, hourly_rate: 0, volunteer: 0, salaried: 0, ot_exempt: 0 }, 'PINs are used at the public station. Use “Leave rules” on each employee to set vacation, sick, personal, floating and comp-time accrual.', r => ({ dept: deptName(r.department_id), active_s: yn(r.active), pay: r.volunteer ? 'Volunteer' : (r.salaried ? `Salary ${r.weekly_salary}/wk` : `$${r.hourly_rate}/h`) + (r.volunteer ? '' : (r.ot_exempt ? ' · exempt' : ' · non-exempt')) }),
			r => [h('button', { class: 'btn small', onclick: () => editLeaveRules(r) }, 'Leave rules'), ' ']);
		// decorate rows after load: patch table via mutation observer is overkill; re-implement columns using lookups instead
		return h('div', null, h('div', { class: 'row noprint' }, imp), card);
	}

	const SETTINGS = [
		['General', [['timezone', 'Time zone (e.g. America/New_York; blank = server default)', 'text'], ['week_start', 'Week starts on', 'select', [[0, 'Sunday'], [1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday']]],
			['admin_users', 'Administrator users: Nextcloud user ids, comma separated (full access, same as a Nextcloud admin)', 'text'], ['report_users', 'Report-only users: Nextcloud user ids, comma separated (all reports and Who’s in; cannot edit anything)', 'text'], ['report_group', 'Report-only group (optional Nextcloud group id)', 'text'],
			['admin_group', 'Extra admin group (Nextcloud group id; NC admins are always admins)', 'text'], ['manager_group', 'Manager group (can edit times, approve requests, run reports)', 'text'],
			['employee_group', 'Employee web-access group (optional: may use the web clock for their own time only). Everyone else can only use the kiosk.', 'text'],
			['auto_enroll', 'Auto-create an employee record for users in the employee group when they open the app', 'checkbox'], ['employee_view_own', 'Employees may view their own timesheets and reports', 'checkbox'],
			['idle_logout_minutes', 'Auto-lock this page after N idle minutes (0 = off)', 'number']]],
		['Punching', [['require_note', 'Require a note when clocking in', 'checkbox'], ['capture_photo', 'Capture employee photo (webcam) at clock-in', 'checkbox'], ['require_photo', 'Require the photo', 'checkbox'],
			['capture_geo', 'Record GPS location at punch', 'checkbox'], ['early_punch_minutes', 'Early punch restriction: minutes before shift start (0 = off)', 'number'],
			['tardy_grace', 'Tardy grace period in minutes (0 = off: any late arrival counts as tardy)', 'number'], ['missed_punch_hours', 'Flag open punches longer than (hours)', 'number']]],
		['Overtime, rounding & breaks', [['daily_ot1', 'Daily overtime after (hours, 0 = off)', 'number'], ['daily_ot2', 'Daily double-time after (hours, 0 = off)', 'number'], ['weekly_ot', 'Weekly overtime after (hours, 0 = off)', 'number'],
			['seventh_day_ot', 'Seventh consecutive day overtime (8 h at OT, rest DT)', 'checkbox'], ['ot_mult', 'Overtime multiplier', 'number'], ['dt_mult', 'Double-time multiplier', 'number'],
			['rounding_minutes', 'Round punches to nearest N minutes (0 = off)', 'number'], ['rounding_mode', 'Rounding mode', 'select', [['nearest', 'Nearest'], ['up', 'Up'], ['down', 'Down']]],
			['break_auto', 'Automatically deduct a break', 'checkbox'], ['break_after_hours', '…when a day exceeds (hours)', 'number'], ['break_minutes', '…deduct (minutes)', 'number']]],
		['Pay periods & locking', [['pay_period', 'Pay period', 'select', [['weekly', 'Weekly'], ['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month (1–15, 16–end)'], ['monthly', 'Monthly']]],
			['pay_anchor', 'First day of any bi-weekly period (YYYY-MM-DD)', 'date'], ['lock_through', 'Lock punches through this date (closed pay periods can’t be edited)', 'date']]],
		['Holiday pay, minimums & leave math', [['holiday_mult', 'Pay multiplier for hours worked on a holiday (1 = none, 1.5 = time-and-a-half premium)', 'number'],
			['holiday_min_days', 'Employee must be employed this many days for holiday pay (0 = immediately)', 'number'],
			['min_paid_hours', 'Call-in / minimum pay: guarantee this many hours on any day worked (0 = off)', 'number'],
			['hours_per_day', 'Hours in a workday (converts leave hours to days)', 'number'], ['leave_year_start', 'Leave year starts (MM-DD)', 'text']]],
		['Time off', [['leave_days', 'Days counted for time off (0=Sun … 6=Sat, comma-separated)', 'text'], ['leave_start_time', 'Time of day for generated time-off punches', 'time']]],
		['Email alerts', [['alert_email', 'Send alerts to (comma-separated emails)', 'text'], ['alert_on_punch', 'Alert on every clock in/out', 'checkbox'], ['alert_on_timeoff', 'Alert on new time-off requests', 'checkbox'], ['alert_weekly_hours', 'Alert when weekly hours exceed (0 = off)', 'number']]],
		['Public PIN station', [['kiosk_enabled', 'Enable the public PIN station page', 'checkbox'], ['kiosk_title', 'Page title', 'text'], ['kiosk_allow_timeoff', 'Allow time-off requests from the station', 'checkbox'], ['kiosk_allow_timechange', 'Allow time-change (missed / wrong punch) requests from the station', 'checkbox'],
			['kiosk_allow_tips', 'Allow tip entry from the station', 'checkbox'], ['kiosk_show_hours', 'Show hours and balances at the station', 'checkbox']]],
	];

	async function viewSetup() {
		const box = h('div');
		const s = await api('GET', '/settings');
		const inputs = {};
		const sections = SETTINGS.map(([title, fields]) => h('div', { class: 'card' }, h('h3', null, title), h('div', { class: 'grid' }, fields.map(([k, label, type, options]) => {
			let el;
			if (type === 'checkbox') el = h('input', { type: 'checkbox', checked: !!s[k] });
			else if (type === 'select') el = h('select', { value: String(s[k]) }, options.map(([v, l]) => h('option', { value: String(v) }, l)));
			else el = h('input', { type, step: type === 'number' ? 'any' : null, value: s[k] ?? '' });
			inputs[k] = el;
			return h('label', { class: type === 'checkbox' ? 'chk' : '' }, type === 'checkbox' ? [el, label] : [label, el]);
		}))));
		const save = regen => safe(async () => {
			const body = {};
			Object.entries(inputs).forEach(([k, el]) => { body[k] = el.type === 'checkbox' ? el.checked : el.value; });
			if (regen) body.regen_kiosk = true;
			const r = await api('POST', '/settings', body);
			me.settings = r; const m = await api('GET', '/me'); me.station_url = m.station_url; toast(r._warnings && r._warnings.length ? 'Saved. Check: ' + r._warnings.join(' ') : 'Settings saved'); render();
		});
		const url = me.station_url ? location.origin + genUrl('/apps/timeclock/station/' + s.kiosk_token) : null;
		box.append(
			url ? h('div', { class: 'card' }, h('h3', null, 'Public PIN station link'),
				h('p', null, 'Open this on a tablet or shared computer at your site. Employees need only their PIN (or badge) – no Nextcloud login. Treat the link as a secret; regenerate it if it leaks.'),
				h('p', null, h('a', { href: url, target: '_blank' }, url)), h('button', { class: 'btn', onclick: save(true) }, 'Regenerate link (old link stops working)'))
				: h('div', { class: 'card' }, 'Tick "Enable the public PIN station page" below and save to get the station link.'),
			...sections, h('button', { class: 'primary', onclick: save(false) }, 'Save settings'),
			crud('departments', 'Departments', [['name', 'Name']], () => [{ key: 'name', label: 'Name' }]),
			crud('jobs', 'Jobs / tasks', [['code', 'Code'], ['name', 'Name'], ['active', 'Active']], () => [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'active', label: 'Active', type: 'checkbox' }], { active: true }, 'Employees can punch in to a job and switch jobs during the day. Reports show job cost.'),
			crud('shifts', 'Shifts', [['name', 'Name'], ['start_time', 'Start'], ['end_time', 'End'], ['pay_diff', 'Pay differential/h']], () => [{ key: 'name', label: 'Name' }, { key: 'start_time', label: 'Start', type: 'time' }, { key: 'end_time', label: 'End', type: 'time' }, { key: 'pay_diff', label: 'Shift pay differential ($/h)', type: 'number', step: '0.01' }], {}, 'Used for early-punch limits, tardy reports and shift pay loading.'),
			crud('holidays', 'Holidays', [['date', 'Date'], ['name', 'Name'], ['hours', 'Paid hours'], ['affects_ot', 'Counts toward OT']], () => [{ key: 'date', label: 'Date', type: 'date' }, { key: 'name', label: 'Name' }, { key: 'hours', label: 'Paid hours', type: 'number', step: '0.25' }, { key: 'affects_ot', label: 'Counts toward weekly overtime', type: 'checkbox' }], { hours: 8 }),
			crud('adjustments', 'Leave adjustments & payouts', [['emp', 'Employee'], ['type', 'Type'], ['date', 'Date'], ['hours', 'Hours (+/−)'], ['note', 'Note']],
				() => [{ key: 'employee_id', label: 'Employee', type: 'select', options: opts(lookups.employees, e => e.name, '— choose —'), num: true }, { key: 'type', label: 'Leave type', type: 'select', options: (me.timeoff_types || []).filter(t => t.tracked).map(t => [t.key, t.label]) },
					{ key: 'date', label: 'Effective date', type: 'date' }, { key: 'hours', label: 'Hours (negative to deduct / pay out)', type: 'number', step: '0.25' }, { key: 'note', label: 'Note' }],
				{ type: 'vacation', date: ymd(new Date()) }, 'Opening balances when migrating, bonuses, corrections, cash-outs (use a negative number).', r => ({ emp: (lookups.employees.find(e => e.id === r.employee_id) || {}).name || '' })),
			crud('messages', 'Punch messages', [['text', 'Message'], ['employee_id', 'Employee id (0 = everyone)'], ['active', 'Active']], () => [{ key: 'text', label: 'Message shown at punch time', type: 'textarea' }, { key: 'employee_id', label: 'Employee', type: 'select', options: opts(lookups.employees, e => e.name, 'Everyone'), num: true }, { key: 'active', label: 'Active', type: 'checkbox' }], { active: true }));
		return box;
	}


	/* ---------------- data: backup / restore / CSV import & export ---------------- */
	const TEMPLATES = {
		employees: ['name,uid,email,pin,badge,department,shift,job,hourly_rate,salaried,weekly_salary,ot_exempt,volunteer,no_holiday,active,hire_date,vacation_method,vacation_annual,vacation_cap,vacation_carry,sick_method,sick_rate,sick_cap,personal_method,personal_annual', 'Jane Doe,,jane@example.com,4821,,Kitchen,Day,,18.50,no,,no,no,no,yes,2025-03-01,annual,80,160,40,hourly,0.0333,40,grant,24'],
		punches: ['employee,clock_in,clock_out,job,note,force_ot', 'Jane Doe,2026-12-14 08:00,2026-12-14 16:30,,Imported,no'],
		leave_rules: ['employee,type,method,rate,annual,cap,carry,wait_days', 'Jane Doe,personal,grant,,24,24,0,90'],
		adjustments: ['employee,type,date,hours,note', 'Jane Doe,vacation,2026-01-01,40,Opening balance'],
		holidays: ['date,name,hours,affects_ot', '2026-12-25,Christmas Day,8,no'],
		jobs: ['code,name,active', 'J100,Front counter,yes'],
		departments: ['name', 'Kitchen'],
		shifts: ['name,start_time,end_time,pay_diff', 'Day,08:00,16:00,0'],
		tips: ['employee,date,cash,card,paid_out,note', 'Jane Doe,2026-12-14,25.00,40.00,5.00,'],
	};
	const saveFile = (name, text, type) => {
		const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: type || 'text/plain' })), download: name });
		document.body.append(a); a.click(); a.remove();
	};
	const readFile = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(file); });

	async function viewData() {
		const out = h('div');
		const showReport = (title, rep) => out.replaceChildren(h('div', { class: 'card' }, h('h3', null, title), rep));
		// --- backup
		const bk = h('div', { class: 'card' }, h('h3', null, 'Full backup & restore (JSON)'),
			h('p', { class: 'muted' }, 'A backup holds every employee, punch, time-off request, tip, holiday, adjustment and setting. The same file works in the desktop app and the Nextcloud app.'),
			h('div', { class: 'row' }, h('button', { class: 'primary', onclick: safe(async () => { const d = await api('GET', '/export'); saveFile(`timeclock-backup-${ymd(new Date())}.json`, JSON.stringify(d, null, 1), 'application/json'); toast('Backup downloaded'); }) }, '⬇ Download backup')));
		const rf = h('input', { type: 'file', accept: '.json,application/json' });
		const rmode = h('select', null, h('option', { value: 'merge' }, 'Merge (add what is missing, skip duplicates)'), h('option', { value: 'replace' }, 'Replace everything (wipes current data first)'));
		bk.append(h('div', { class: 'row' }, h('label', null, 'Backup file', rf), h('label', null, 'Mode', rmode),
			h('button', { class: 'btn', onclick: safe(async () => {
				if (!rf.files[0]) throw new Error('Choose a backup file first.');
				if (rmode.value === 'replace' && !confirm('REPLACE all current data with this backup? This cannot be undone.')) return;
				const rep = await api('POST', '/import', { data: JSON.parse(await readFile(rf.files[0])), mode: rmode.value });
				showReport('Restore result', table([['t', 'Table'], ['added', 'Added', 1], ['skipped', 'Skipped (already there)', 1]], Object.entries(rep).map(([t, v]) => ({ t, added: v.added, skipped: v.skipped }))));
				await loadLookups(); toast('Restore finished');
			}) }, 'Restore')));
		// --- CSV import
		const ent = h('select', { value: 'employees' }, Object.keys(TEMPLATES).map(k => h('option', { value: k }, k)));
		const cf = h('input', { type: 'file', accept: '.csv,text/csv' });
		let rows = null;
		const prev = h('div');
		cf.addEventListener('change', safe(async () => {
			rows = parseCSV(await readFile(cf.files[0]));
			const cols = Object.keys(rows[0] || {}).map(k => [k, k]);
			prev.replaceChildren(h('p', { class: 'muted' }, `${rows.length} row(s) found. Preview of the first 5:`), table(cols, rows.slice(0, 5)));
		}));
		const imp = h('div', { class: 'card' }, h('h3', null, 'Import from CSV / Excel'),
			h('p', { class: 'muted' }, 'Save your Excel sheet as CSV. The first row must be column names (download a template below). Existing records are updated or skipped, so re-importing is safe.'),
			h('div', { class: 'row' }, h('label', null, 'What to import', ent), h('label', null, 'CSV file', cf),
				h('button', { class: 'primary', onclick: safe(async () => {
					if (!rows || !rows.length) throw new Error('Choose a CSV file with at least one data row.');
					const r = await api('POST', '/import/rows', { entity: ent.value, rows });
					showReport(`Import result – ${ent.value}`, h('div', null, h('p', null, `Added ${r.added} · Updated ${r.updated} · Skipped ${r.skipped} · Errors ${r.errors.length}`),
						r.errors.length ? table([['row', 'Row'], ['error', 'Problem']], r.errors) : null));
					await loadLookups();
				}) }, 'Import')),
			prev,
			h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Templates:'), Object.entries(TEMPLATES).map(([k, [hd, ex]]) => h('button', { class: 'btn small', onclick: () => saveFile(`template-${k}.csv`, hd + '\n' + ex + '\n', 'text/csv') }, k))));
		// --- CSV export
		const exp = h('div', { class: 'card' }, h('h3', null, 'Export tables to CSV (opens in Excel)'),
			h('div', { class: 'row' }, ['employees', 'punches', 'timeoff', 'adjustments', 'holidays', 'jobs', 'departments', 'shifts', 'tips', 'audit'].map(e =>
				h('button', { class: 'btn', onclick: safe(async () => {
					let rows2 = await api('GET', '/entity/' + e);
					if (e === 'punches' || e === 'timeoff' || e === 'tips' || e === 'audit') {
						const all = await api('GET', '/report/' + ({ punches: 'punchcard', timeoff: 'leave', tips: 'tips', audit: 'audit' }[e]), { from: '2000-01-01', to: '2100-01-01' });
						downloadCSV(`timeclock-${e}`, all.columns, all.rows); return;
					}
					if (!rows2.length) throw new Error('Nothing to export.');
					const keys = Object.keys(rows2[0]).filter(k => !['photo', 'cid'].includes(k));
					downloadCSV('timeclock-' + e, keys.map(k => [k, k]), rows2);
				}) }, e))),
			h('p', { class: 'muted' }, 'For hours, pay codes and payroll files use Reports → Payroll register, then Export CSV.'));
		out.append(bk, imp, exp);
		return out;
	}

	/* ---------------- desktop only: Nextcloud sync ---------------- */
	async function viewSync() {
		const box = h('div');
		const load = safe(async () => {
			const st = await api('GET', '/desktop/status');
			const f = {};
			const i = (k, el) => (f[k] = el);
			const cfgBody = () => ({ url: f.url.value.trim(), user: f.user.value.trim(), password: f.pass.value, auto_minutes: +f.auto.value || 0 });
			const btn = (label, cls, fn) => h('button', { class: cls, onclick: safe(async () => { await fn(); load(); }) }, label);
			box.replaceChildren(
				h('div', { class: 'card' }, h('h3', null, 'Connection to your Nextcloud'),
					h('p', { class: 'muted' }, 'This desktop app works fully offline. When connected it exchanges data with the Time Clock app on your Nextcloud server. Use an administrator account and create an app password in Nextcloud → Settings → Security.'),
					h('div', { class: 'row' },
						h('label', { style: 'flex:2' }, 'Nextcloud address', i('url', h('input', { type: 'url', placeholder: 'https://cloud.example.com', value: st.url || '' }))),
						h('label', null, 'User', i('user', h('input', { type: 'text', value: st.user || '' }))),
						h('label', null, 'App password', i('pass', h('input', { type: 'password', placeholder: st.configured ? '(saved – leave blank to keep)' : '' }))),
						h('label', null, 'Auto-sync every (min, 0 = manual)', i('auto', h('input', { type: 'number', min: 0, value: st.auto_minutes || 0 })))),
					h('div', { class: 'row' },
						btn('Save', 'primary', async () => { await api('POST', '/desktop/config', cfgBody()); toast('Saved'); }),
						btn('Test connection', 'btn', async () => { await api('POST', '/desktop/config', cfgBody()); const r = await api('POST', '/desktop/test'); toast(`Connected as ${r.user} (${r.role})`); }))),
				h('div', { class: 'card' }, h('h3', null, 'Sync status'),
					h('div', { class: 'grid' },
						[[st.last_sync ? fmtDT(st.last_sync) : 'never', 'Last successful sync'], [st.pending, 'Changes waiting to upload'], [st.failed.length, 'Changes the server rejected']].map(([v, l]) =>
							h('div', null, h('div', { class: 'stat' }, v), h('div', { class: 'stat-l' }, l)))),
					st.last_error ? h('p', { class: 'status-out', style: 'color:var(--color-error)' }, 'Last error: ' + st.last_error) : null,
					h('div', { class: 'row' }, btn(st.syncing ? 'Syncing…' : '⇅ Sync now', 'primary', async () => { const r = await api('POST', '/desktop/sync'); toast(`Uploaded ${r.pushed}, downloaded ${r.pulled} records`); })),
					st.failed.length ? [h('h3', null, 'Rejected changes'), table([['desc', 'Change'], ['error', 'Reason']], st.failed), btn('Discard rejected changes', 'btn danger', async () => { await api('POST', '/desktop/discard-failed'); })] : null),
				h('div', { class: 'card' }, h('h3', null, 'This computer'),
					h('p', null, 'Data folder: ', h('code', null, st.data_dir), ' · version ', st.version),
					h('div', { class: 'row' }, btn('Back up now', 'btn', async () => { const r = await api('POST', '/desktop/backup'); toast('Backup saved: ' + r.file); }),
						h('label', null, 'New admin password', i('np', h('input', { type: 'password', autocomplete: 'new-password' }))),
						btn('Change admin password', 'btn', async () => { await api('POST', '/desktop/admin-password', { password: f.np.value }); toast('Password changed'); }))));
		});
		load();
		return box;
	}

	/* ---------------- shell ---------------- */
	const TABS = () => [
		['clock', 'Clock', viewClock, !me.desktop && !reportOnly()],
		['timesheet', 'Timesheet', viewTimesheet, !reportOnly()],
		['timeoff', 'Time off', viewTimeoff, !reportOnly()],
		['tips', 'Tips', viewTips, !reportOnly()],
		['whosin', "Who's in", viewWhosin, isRep()],
		['reports', 'Reports', viewReports, isRep() || me.settings.employee_view_own],
		['people', 'People', viewPeople, isAdmin()],
		['data', 'Data', viewData, isAdmin()],
		['setup', 'Setup', viewSetup, isAdmin()],
		['sync', 'Nextcloud sync', viewSync, !!me.desktop],
	].filter(t => t[3]);

	const content = h('div');
	async function render() {
		const tabs = TABS();
		if (!tabs.find(t => t[0] === tab)) tab = tabs[0][0];
		fill(root,
			me.desktop ? h('div', { class: 'row noprint' }, h('button', { class: 'btn', onclick: () => window.tcNav && window.tcNav.toStation() }, '← Back to PIN station'),
				h('span', { class: 'muted' }, 'Administrator mode (offline-capable)')) : null,
			h('div', { class: 'tabs noprint' }, tabs.map(([k, l]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; location.hash = k; render(); } }, l))),
			content);
		content.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
		try {
			content.replaceChildren(await tabs.find(t => t[0] === tab)[2]());
		} catch (e) { content.replaceChildren(h('div', { class: 'card' }, 'Error: ' + e.message)); }
	}

	function armIdle() {
		const m = +me.settings.idle_logout_minutes;
		if (!m || !isMgr()) return;
		const reset = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => { sessionStorage.setItem('tc-locked', '1'); location.reload(); }, m * 60000); };
		['click', 'keydown', 'mousemove', 'touchstart'].forEach(e => document.addEventListener(e, reset, { passive: true }));
		reset();
	}

	(async function init() {
		try {
			me = await api('GET', '/me');
			await loadLookups();
			if (location.hash.length > 1) tab = location.hash.slice(1);
			if (sessionStorage.getItem('tc-locked')) {
				sessionStorage.removeItem('tc-locked');
				root.replaceChildren(h('div', { class: 'card' }, h('h3', null, 'Locked after inactivity'), h('button', { class: 'primary', onclick: () => { render(); armIdle(); } }, 'Unlock')));
				return;
			}
			armIdle();
			render();
		} catch (e) {
			root.replaceChildren(h('div', { class: 'card' }, 'Could not load Time Clock: ' + e.message));
		}
	})();
})();
