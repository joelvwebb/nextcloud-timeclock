/* Time Clock – public PIN station. No Nextcloud login; every call is authorised by PIN/badge. */
(function () {
	'use strict';
	const root = document.getElementById('tc-station');
	if (!root) return;
	const base = window.TC_STATION_BASE || location.pathname.replace(/\/+$/, '');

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

	let cfg = null;
	let screen = 'login'; // login | menu | clockform | timeoff | tips | hours | done
	let sel = null; // selected employee id (list mode)
	let pin = '';
	let data = null; // overview of the logged-in employee
	let result = null; // {ok, text}
	let timer = null;
	let offset = 0; // server - client seconds
	let stream = null;
	let pendingAction = null;
	const draft = {};

	async function post(path, body) {
		const r = await fetch(base + path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
			body: JSON.stringify(Object.assign({}, body)),
		});
		let j = {};
		try { j = await r.json(); } catch (e) { /* ignore */ }
		if (!r.ok) throw new Error(j.error || (r.status === 429 ? 'Too many attempts. Please wait a minute.' : 'Error ' + r.status));
		return j;
	}
	const creds = () => ({ pin, employee_id: sel || 0 });

	function tzOpts() {
		return cfg && cfg.timezone ? { timeZone: cfg.timezone } : {};
	}
	function fmtDT(ts) {
		if (!ts) return '';
		try {
			return new Date(ts * 1000).toLocaleString([], Object.assign({ dateStyle: 'short', timeStyle: 'short' }, tzOpts()));
		} catch (e) { return new Date(ts * 1000).toLocaleString(); }
	}
	function nowSec() { return Date.now() / 1000 + offset; }
	function fmtH(n) { return (Math.round(n * 100) / 100).toFixed(2); }
	const ALL_TYPES = [['vacation', 'Vacation'], ['sick', 'Sick'], ['personal', 'Personal'], ['floating', 'Floating holiday'], ['comp', 'Comp time'], ['bereavement', 'Bereavement'], ['jury', 'Jury duty'], ['unpaid', 'Unpaid / FMLA']];
	function typeList(b) { return ALL_TYPES.filter(([k]) => !b || !b.types || !b.types[k] || !b.types[k].tracked || b.types[k].method !== 'none' || b.types[k].balance || b.types[k].gained); }
	/** One compact line per leave type that is in use: balance, and (detail) gained / used this year. */
	function balLine(b, detail) {
		if (!b || !b.types) return null;
		const rows = Object.values(b.types).filter(t => t.tracked && (t.method !== 'none' || t.balance || t.gained || t.used));
		if (!rows.length) return null;
		return h('div', { class: 'muted', style: 'text-align:center' }, rows.map(t => h('div', null,
			`${t.label}: ${fmtH(t.balance)} h (${fmtH(t.days)} d)` + (detail ? ` · gained ${fmtH(t.gained)} h · used ${fmtH(t.used)} h` + (t.pending ? ` · ${fmtH(t.pending)} h pending` : '') : ''))));
	}

	/* ---------- idle reset ---------- */
	function resetTimer(ms) {
		clearTimeout(timer);
		if (ms) timer = setTimeout(logout, ms);
	}
	const LEAVE_NAMES = { vacation: 'vacation', sick: 'sick leave', personal: 'personal time', floating: 'a floating holiday', comp: 'comp time', bereavement: 'bereavement leave', jury: 'jury duty', unpaid: 'unpaid leave' };
	const pipLabel = e => e.status === 'in' ? 'Clocked in' : (e.status === 'leave' ? 'On ' + (LEAVE_NAMES[e.leave] || 'time off') + ' today' : 'Clocked out');
	/** Re-read who is in / out / on leave and recolour the dots in place (no re-render, so the list keeps its scroll position). */
	async function refreshStatus() {
		try {
			const r = await fetch(base + '/config', { headers: { Accept: 'application/json' } });
			if (!r.ok) return;
			const c = await r.json();
			const known = new Set(cfg.employees.map(e => e.id));
			const same = c.employees.length === cfg.employees.length && c.employees.every(e => known.has(e.id));
			cfg.employees = c.employees;
			if (screen !== 'login') return;
			if (!same && !sel) { render(); return; }      // people added or removed: rebuild the list
			c.employees.forEach(e => {
				const dot = root.querySelector(`.namelist button[data-id="${e.id}"] .pip`);
				if (dot) { dot.className = 'pip pip-' + (e.status || 'out'); dot.title = pipLabel(e); }
			});
		} catch (e) { /* offline: keep the last known colours */ }
	}
	setInterval(refreshStatus, 30000);

	function logout() {
		pin = ''; sel = null; data = null; result = null; screen = 'login'; pendingAction = null; hrs = null;
		render();
		refreshStatus();   // show the new colour right after someone clocks in or out
	}
	['click', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => {
		if (screen !== 'login' && screen !== 'done') resetTimer(90000);
	}));

	/* ---------- camera / geo ---------- */
	async function startCamera() {
		if (!cfg.capture_photo || stream || !navigator.mediaDevices) return;
		try {
			stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false });
			const v = h('video', { autoplay: true, playsinline: true, muted: true });
			v.srcObject = stream;
			root.append(v);
			v.play().catch(() => {});
			stream.video = v;
		} catch (e) { stream = null; }
	}
	function snap() {
		if (!stream || !stream.video || !stream.video.videoWidth) return '';
		const c = document.createElement('canvas');
		c.width = 240; c.height = Math.round(240 * stream.video.videoHeight / stream.video.videoWidth);
		c.getContext('2d').drawImage(stream.video, 0, 0, c.width, c.height);
		return c.toDataURL('image/jpeg', 0.6);
	}
	function geo() {
		if (!cfg.capture_geo || !navigator.geolocation) return Promise.resolve({});
		return new Promise(res => navigator.geolocation.getCurrentPosition(
			p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res({}), { timeout: 5000, maximumAge: 60000 }));
	}

	/* ---------- actions ---------- */
	async function login() {
		try {
			if (!sel && !pin) throw new Error('Tap your name first.');
			data = await post('/login', creds());
			screen = 'menu'; result = null;
			resetTimer(90000);
		} catch (e) {
			pin = ''; result = { ok: false, text: e.message };
		}
		render();
	}

	async function doPunch(action, extra) {
		try {
			if (cfg.require_photo && !stream) throw new Error('A camera is required to clock in here.');
			const g = await geo();
			const photo = (action === 'in' || action === 'switch') ? snap() : '';
			const r = await post('/punch', Object.assign(creds(), { action }, extra || {}, g, { photo }));
			data = r;
			const label = r.did === 'in' ? 'Clocked IN' : r.did === 'out' ? 'Clocked OUT' : 'Switched job';
			result = { ok: true, text: label + ' – ' + data.employee.name };
			screen = 'done';
			resetTimer(0);
			setTimeout(() => { if (screen === 'done') logout(); }, 6000);
		} catch (e) {
			result = { ok: false, text: e.message };
			if (screen === 'login') pin = '';
		}
		render();
	}

	function startPunch(action) {
		// one tap in/out; ask only when a note is required, a job must be chosen (no default job) or the job is being switched
		const hasJobs = data.jobs && data.jobs.length, defJob = data.employee.job_id || 0;
		const needsForm = action === 'switch' || (action === 'in' && ((hasJobs && !defJob) || cfg.require_note));
		if (needsForm) {
			pendingAction = action;
			draft.job_id = (data.open && data.open.job_id) || data.employee.job_id || 0;
			draft.note = '';
			screen = 'clockform'; result = null;
			render();
		} else {
			doPunch(action, action === 'in' && defJob ? { job_id: defJob } : {});
		}
	}

	/* ---------- views ---------- */
	const clockEl = h('div', { class: 'big-clock' });
	const dateEl = h('div', { class: 'date' });
	function tick() {
		const d = new Date(nowSec() * 1000);
		let t, dt;
		try {
			t = d.toLocaleTimeString([], Object.assign({ hour: '2-digit', minute: '2-digit', second: '2-digit' }, tzOpts()));
			dt = d.toLocaleDateString([], Object.assign({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }, tzOpts()));
		} catch (e) { t = d.toLocaleTimeString(); dt = d.toLocaleDateString(); }
		clockEl.textContent = t; dateEl.textContent = dt;
	}
	setInterval(tick, 1000);

	function banner() {
		return result ? h('div', { class: 'result ' + (result.ok ? 'ok' : 'err') }, result.text) : null;
	}

	function viewLogin() {
		const pinInput = h('input', {
			class: 'pinbox', type: 'password', inputmode: 'numeric', autocomplete: 'off', value: pin,
			placeholder: 'PIN',
			oninput: e => { pin = e.target.value; },
			onkeydown: e => { if (e.key === 'Enter') { pin = e.target.value; login(); } },
		});
		const key = k => h('button', { class: 'btn', onclick: () => { pin += k; pinInput.value = pin; } }, k);
		const chosen = h('div', { class: 'chosen' });
		const nameOf = id => (cfg.employees.find(e => e.id === id) || {}).name;
		const showChosen = () => { chosen.textContent = sel ? 'Hello, ' + nameOf(sel) + ' – enter your PIN' : 'Tap your name, then enter your PIN'; };
		showChosen();
		// selecting a name must not re-render (that would scroll the list back to the top)
		const buttons = cfg.employees.map(e => {
			const btn = h('button', { class: 'btn' + (sel === e.id ? ' sel' : ''), 'data-id': String(e.id), onclick: () => {
				sel = e.id; result = null; pin = ''; pinInput.value = '';
				buttons.forEach(x => x.classList.toggle('sel', x.getAttribute('data-id') === String(e.id)));
				showChosen(); pinInput.focus({ preventScroll: true });
			} }, h('span', { class: 'pip pip-' + (e.status || 'out'), title: pipLabel(e) }), e.name);
			return btn;
		});
		const list = h('div', { class: 'namelist' }, buttons.length ? buttons : h('p', { class: 'muted' }, 'No employees have been set up yet.'));
		setTimeout(() => { const s2 = list.querySelector('.sel'); if (s2) s2.scrollIntoView({ block: 'nearest' }); }, 0);
		const legend = buttons.length ? h('div', { class: 'pip-legend' }, h('span', null, h('span', { class: 'pip pip-in' }), 'In'), h('span', null, h('span', { class: 'pip pip-out' }), 'Out'), h('span', null, h('span', { class: 'pip pip-leave' }), 'Time off today')) : null;
		// two columns on tablets / PCs (names left, PIN pad right, each fits the screen); stacked on phones
		return h('div', { class: 'panel login-split' },
			banner(),
			h('div', { class: 'login-names' }, legend, list),
			h('div', { class: 'login-pad' }, chosen, pinInput,
				h('div', { class: 'keypad' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9',
					h('button', { class: 'btn', onclick: () => { pin = ''; pinInput.value = ''; } }, 'Clear'), key('0'),
					h('button', { class: 'btn', onclick: () => { pin = pin.slice(0, -1); pinInput.value = pin; } }, '⌫')].map(k => typeof k === 'string' ? key(k) : k)),
				h('button', { class: 'primary wide', onclick: () => { pin = pinInput.value; login(); } }, 'Continue')));
	}

	function stat(v, l) { return h('div', null, h('div', { class: 'stat' }, v), h('div', { class: 'stat-l' }, l)); }

	function viewMenu() {
		const d = data, open = d.open;
		const acts = [h('button', { class: 'primary', onclick: () => startPunch(open ? 'out' : 'in') }, open ? '⏹ Clock OUT' : '▶ Clock IN')];
		if (open && d.jobs.length) acts.push(h('button', { class: 'btn', onclick: () => startPunch('switch') }, '🔀 Switch job'));
		if (cfg.allow_timeoff) acts.push(h('button', { class: 'btn', onclick: () => { screen = 'timeoff'; result = null; draft.type = 'vacation'; draft.start = d.today; draft.end = ''; draft.hours = 8; draft.note = ''; render(); } }, '🏖 Request time off'));
		if (cfg.allow_timechange) acts.push(h('button', { class: 'btn', onclick: () => { screen = 'timechange'; result = null; draft.tc_punch = 0; draft.tc_date = d.today; draft.tc_start = ''; draft.tc_end = ''; draft.tc_reason = ''; render(); } }, '✏️ Request time change'));
		if (cfg.allow_tips) acts.push(h('button', { class: 'btn', onclick: () => { screen = 'tips'; result = null; draft.date = d.today; draft.cash = ''; draft.card = ''; draft.out = ''; draft.note = ''; render(); } }, '💵 Enter tips'));
		acts.push(h('button', { class: 'btn', onclick: () => { screen = 'hours'; result = null; render(); } }, '📋 My hours & requests'));
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'Hello, ' + d.employee.name),
			h('p', { style: 'text-align:center' }, open
				? h('span', { class: 'status-in' }, 'IN since ' + fmtDT(open.since) + (open.job ? ' · ' + open.job : ''))
				: h('span', { class: 'status-out' }, 'Currently clocked out')),
			d.messages.map(m => h('div', { class: 'msg' }, m)),
			d.week ? h('div', { class: 'stat-row' }, stat(fmtH(d.week.total), 'hours this week'), stat(fmtH(d.week.ot + d.week.dt), 'overtime')) : null,
			h('div', { class: 'actions-grid' }, acts),
			h('button', { class: 'btn wide', onclick: logout }, 'Done'));
	}

	function viewClockForm() {
		const act = pendingAction;
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, act === 'switch' ? 'Switch job' : 'Clock in'),
			data.jobs.length ? h('label', null, 'Job / task',
				h('select', { value: String(draft.job_id), onchange: e => { draft.job_id = +e.target.value; } },
					h('option', { value: '0' }, '— none —'), data.jobs.map(j => h('option', { value: String(j.id) }, j.name)))) : null,
			h('label', null, 'Note' + (cfg.require_note ? ' (required)' : ' (optional)'),
				h('textarea', { rows: 2, value: draft.note, oninput: e => { draft.note = e.target.value; } })),
			h('button', { class: 'primary wide', onclick: () => {
				if (cfg.require_note && !draft.note.trim()) { result = { ok: false, text: 'Please enter a note.' }; return render(); }
				doPunch(act, { job_id: draft.job_id, note: draft.note });
			} }, 'Confirm'),
			h('button', { class: 'btn wide', onclick: () => { screen = 'menu'; result = null; render(); } }, 'Back'));
	}

	async function submitForm(path, body, okText) {
		try {
			data = await post(path, Object.assign(creds(), body));
			result = { ok: true, text: okText };
			screen = 'menu';
		} catch (e) { result = { ok: false, text: e.message }; }
		render();
	}

	function viewTimeoff() {
		const f = (label, el) => h('label', null, label, el);
		const b = data.balances;
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'Request time off'),
			balLine(b),
			f('Type', h('select', { value: draft.type, onchange: e => { draft.type = e.target.value; } },
				typeList(b).map(([k, l]) => h('option', { value: k }, l)))),
			f('First day', h('input', { type: 'date', value: draft.start, onchange: e => { draft.start = e.target.value; } })),
			f('Last day (leave blank for one day)', h('input', { type: 'date', value: draft.end, onchange: e => { draft.end = e.target.value; } })),
			f('Hours per day', h('input', { type: 'number', step: '0.25', min: '0.25', max: '24', value: draft.hours, oninput: e => { draft.hours = e.target.value; } })),
			f('Note', h('textarea', { rows: 2, value: draft.note, oninput: e => { draft.note = e.target.value; } })),
			h('button', { class: 'primary wide', onclick: () => submitForm('/timeoff', { type: draft.type, start_date: draft.start, end_date: draft.end || draft.start, hours_per_day: +draft.hours, note: draft.note }, 'Request submitted for approval.') }, 'Submit request'),
			h('button', { class: 'btn wide', onclick: () => { screen = 'menu'; result = null; render(); } }, 'Back'));
	}

	function viewTimechange() {
		const f = (label, el) => h('label', null, label, el);
		const pick = id => {
			draft.tc_punch = id;
			const p = (data.punches || []).find(x => x.id === id);
			if (p) { draft.tc_date = p.date; draft.tc_start = p.start; draft.tc_end = p.end; }
			render();
		};
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'Request a time change'),
			h('p', { class: 'muted', style: 'text-align:center' }, 'A manager must approve it before your timesheet changes.'),
			f('What needs to change?', h('select', { value: String(draft.tc_punch), onchange: e => pick(+e.target.value) },
				h('option', { value: '0' }, 'I forgot to punch – add a shift'),
				(data.punches || []).map(p => h('option', { value: String(p.id) }, `Fix: ${p.in} – ${p.out || 'still in'}`)))),
			f('Day the shift started', h('input', { type: 'date', value: draft.tc_date, onchange: e => { draft.tc_date = e.target.value; } })),
			f('Correct start time', h('input', { type: 'time', value: draft.tc_start, onchange: e => { draft.tc_start = e.target.value; } })),
			f('Correct end time', h('input', { type: 'time', value: draft.tc_end, onchange: e => { draft.tc_end = e.target.value; } })),
			f('Reason (required)', h('textarea', { rows: 2, value: draft.tc_reason, oninput: e => { draft.tc_reason = e.target.value; } })),
			h('button', { class: 'primary wide', onclick: () => {
				if (!draft.tc_start || !draft.tc_end) { result = { ok: false, text: 'Enter the start and end times.' }; return render(); }
				submitForm('/timechange', { punch_id: draft.tc_punch, date: draft.tc_date, start: draft.tc_start, end: draft.tc_end, reason: draft.tc_reason }, 'Time change submitted for approval.');
			} }, 'Submit request'),
			h('button', { class: 'btn wide', onclick: () => { screen = 'menu'; result = null; render(); } }, 'Back'));
	}

	function viewTips() {
		const f = (label, el) => h('label', null, label, el);
		const num = k => h('input', { type: 'number', step: '0.01', min: '0', value: draft[k], oninput: e => { draft[k] = e.target.value; } });
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'Tip diary'),
			f('Date', h('input', { type: 'date', value: draft.date, onchange: e => { draft.date = e.target.value; } })),
			f('Cash tips', num('cash')), f('Credit / debit card tips', num('card')), f('Tips paid out to others', num('out')),
			f('Note', h('input', { type: 'text', value: draft.note, oninput: e => { draft.note = e.target.value; } })),
			h('button', { class: 'primary wide', onclick: () => submitForm('/tip', { date: draft.date, cash: +draft.cash || 0, card: +draft.card || 0, paid_out: +draft.out || 0, note: draft.note }, 'Tips saved.') }, 'Save'),
			h('button', { class: 'btn wide', onclick: () => { screen = 'menu'; result = null; render(); } }, 'Back'));
	}

	/* ---- "My hours": pick a period, totals + daily hours + punches in a scrolling box ---- */
	const addDays = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
	const dowOf = ymd => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
	const monthRange = (ymd, off) => { const [y, m] = ymd.split('-').map(Number); const a = new Date(Date.UTC(y, m - 1 + off, 1)); const z = new Date(Date.UTC(y, m + off, 0)); return [a.toISOString().slice(0, 10), z.toISOString().slice(0, 10)]; };
	function payRange(day, off) {
		const kind = cfg.pay_period || 'weekly';
		if (kind === 'monthly') return monthRange(day, off);
		if (kind === 'semimonthly') {
			let [y, m, d] = day.split('-').map(Number);
			let idx = (y * 12 + m - 1) * 2 + (d <= 15 ? 0 : 1) + off;
			y = Math.floor(idx / 24); const rem = idx - y * 24; m = Math.floor(rem / 2) + 1;
			const p2 = n => String(n).padStart(2, '0'), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
			return rem % 2 === 0 ? [`${y}-${p2(m)}-01`, `${y}-${p2(m)}-15`] : [`${y}-${p2(m)}-16`, `${y}-${p2(m)}-${p2(last)}`];
		}
		const len = kind === 'biweekly' ? 14 : 7;
		let start = kind === 'biweekly' && /^\d{4}-\d{2}-\d{2}$/.test(cfg.pay_anchor || '')
			? addDays(cfg.pay_anchor, Math.floor(Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(cfg.pay_anchor + 'T00:00:00Z')) / 86400000) / 14) * 14)
			: addDays(day, -((7 + dowOf(day) - (+cfg.week_start || 0)) % 7));
		start = addDays(start, off * len);
		return [start, addDays(start, len - 1)];
	}
	const todayYmd = () => cfg.today || new Date(Date.now() + offset * 1000).toISOString().slice(0, 10);
	const PERIODS = [
		['week0', 'This week', d => { const s = addDays(d, -((7 + dowOf(d) - (+cfg.week_start || 0)) % 7)); return [s, addDays(s, 6)]; }],
		['week1', 'Last week', d => { const s = addDays(d, -((7 + dowOf(d) - (+cfg.week_start || 0)) % 7) - 7); return [s, addDays(s, 6)]; }],
		['pay0', 'This pay period', d => payRange(d, 0)],
		['pay1', 'Last pay period', d => payRange(d, -1)],
		['month0', 'This month', d => monthRange(d, 0)],
		['month1', 'Last month', d => monthRange(d, -1)],
		['year0', 'This year', d => [d.slice(0, 4) + '-01-01', d.slice(0, 4) + '-12-31']],
		['custom', 'Choose dates…', null],
	];
	let hrs = null;   // { period, from, to, data, err, loading } – reset on logout
	async function loadHours() {
		hrs.loading = true; hrs.err = ''; render();
		try { hrs.data = await post('/hours', Object.assign(creds(), { from: hrs.from, to: hrs.to })); } catch (e) { hrs.err = e.message; hrs.data = null; }
		hrs.loading = false; render();
	}
	function setPeriod(key) {
		const p = PERIODS.find(x => x[0] === key);
		hrs.period = key;
		if (p[2]) { [hrs.from, hrs.to] = p[2](todayYmd()); loadHours(); } else render();
	}
	function hoursReport() {
		const d = hrs.data, t = d.totals;
		return {
			title: 'Hours – ' + (data.employee ? data.employee.name : ''), subtitle: d.from + ' to ' + d.to,
			summary: [['Regular', t.reg], ['Overtime', (t.ot || 0) + (t.dt || 0)], ['Holiday', t.holiday], ['Time off', t.leave], ['Total', t.total]].map(([l, v]) => [l, fmtH(v || 0)]),
			tables: [
				{ title: 'Daily totals', columns: ['Date', 'Regular', 'OT', 'Holiday', 'Time off', 'Total'], rows: d.days.map(x => [x.date + (x.holiday_name ? ' (' + x.holiday_name + ')' : ''), fmtH(x.reg), fmtH((x.ot || 0) + (x.dt || 0)), fmtH(x.holiday), fmtH(x.leave), fmtH(x.total)]) },
				{ title: 'Punches', columns: ['In', 'Out', 'Hours', 'Job'], rows: d.punches.map(p => [p.in, p.out || 'still in', p.hours == null ? '' : fmtH(p.hours), p.source === 'timeoff' ? 'Time off' : p.job]) },
			],
		};
	}
	function viewHours() {
		const d = data, b = d.balances, w = d.week;
		if (w && !hrs) { hrs = { period: 'week0' }; queueMicrotask(() => setPeriod('week0')); }
		const sel2 = hrs ? h('select', { value: hrs.period, onchange: e => setPeriod(e.target.value) }, PERIODS.map(([k, l]) => h('option', { value: k }, l))) : null;
		if (sel2) sel2.value = hrs.period;
		const custom = hrs && hrs.period === 'custom' ? h('div', { class: 'row' },
			h('label', null, 'From', h('input', { type: 'date', value: hrs.from || '', onchange: e => { hrs.from = e.target.value; } })),
			h('label', null, 'To', h('input', { type: 'date', value: hrs.to || '', onchange: e => { hrs.to = e.target.value; } })),
			h('button', { class: 'primary', onclick: () => { if (hrs.from && hrs.to) loadHours(); } }, 'Show')) : null;
		const hd = hrs && hrs.data;
		const period = hrs ? h('div', { class: 'hours-box' },
			h('div', { class: 'row hours-head' }, h('label', null, 'Period', sel2),
				hd ? h('button', { class: 'btn', onclick: () => window.TCPdf && TCPdf.save(hoursReport(), 'hours-' + hd.from + '_' + hd.to + '.pdf') }, '⬇ Save as PDF') : null),
			custom,
			hrs.loading ? h('p', { class: 'muted' }, 'Loading…') : null,
			hrs.err ? h('div', { class: 'result err' }, hrs.err) : null,
			hd ? h('div', { class: 'hours-scroll' },
				h('p', { class: 'muted' }, hd.from + ' to ' + hd.to),
				h('div', { class: 'stat-row' }, stat(fmtH(hd.totals.reg), 'regular'), stat(fmtH((hd.totals.ot || 0) + (hd.totals.dt || 0)), 'overtime'), stat(fmtH(hd.totals.leave || 0), 'time off'), stat(fmtH(hd.totals.total), 'total')),
				h('h3', null, 'Daily totals'),
				hd.days.length ? h('table', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Regular'), h('th', null, 'OT'), h('th', null, 'Time off'), h('th', null, 'Total')),
					hd.days.map(x => h('tr', null, h('td', null, x.date, x.holiday_name ? h('div', { class: 'muted' }, x.holiday_name) : null), h('td', null, fmtH(x.reg)), h('td', null, fmtH((x.ot || 0) + (x.dt || 0))), h('td', null, fmtH(x.leave)), h('td', null, fmtH(x.total))))) : h('p', { class: 'muted' }, 'No hours in this period.'),
				h('h3', null, 'Punches'),
				hd.punches.length ? h('table', null, h('tr', null, h('th', null, 'In'), h('th', null, 'Out'), h('th', null, 'Hours'), h('th', null, 'Job')),
					hd.punches.map(p => h('tr', null, h('td', null, p.in), h('td', null, p.out || '…'), h('td', null, p.hours == null ? '' : fmtH(p.hours)), h('td', null, p.source === 'timeoff' ? 'Time off' : p.job)))) : h('p', { class: 'muted' }, 'No punches in this period.')) : null) : null;
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'My hours'),
			period,
			hrs ? null : h('h3', null, 'Recent punches'),
			hrs ? null : h('table', null, h('tr', null, h('th', null, 'In'), h('th', null, 'Out'), h('th', null, 'Job')),
				d.recent.map(p => h('tr', null, h('td', null, p.in), h('td', null, p.out || '…'), h('td', null, p.job)))),
			balLine(b, true),
			h('h3', null, 'Time off requests'),
			d.timeoff.length ? h('table', null, d.timeoff.map(r => h('tr', null,
				h('td', null, r.type), h('td', null, r.start_date + (r.end_date !== r.start_date ? ' → ' + r.end_date : '')), h('td', null, r.status),
				h('td', null, r.status === 'pending' ? h('button', { class: 'btn', onclick: () => submitForm('/timeoff/cancel', { id: r.id }, 'Request cancelled.') }, 'Cancel') : '')))) : h('p', { class: 'muted' }, 'None'),
			h('h3', null, 'Time change requests'),
			(d.timechanges || []).length ? h('table', null, d.timechanges.map(r => h('tr', null,
				h('td', null, (r.punch_id ? 'Fix ' : 'Add ') + r.in + ' – ' + r.out), h('td', null, r.status),
				h('td', null, r.status === 'pending' ? h('button', { class: 'btn', onclick: () => submitForm('/timechange/cancel', { id: r.id }, 'Request cancelled.') }, 'Cancel') : '')))) : h('p', { class: 'muted' }, 'None'),
			h('button', { class: 'btn wide', onclick: () => { screen = 'menu'; result = null; render(); } }, 'Back'));
	}


	function viewDone() {
		const d = data, open = d.open;
		return h('div', { class: 'panel' },
			banner(),
			h('p', { style: 'text-align:center;font-size:18px' }, open ? 'You are on the clock since ' + fmtDT(open.since) + '.' : 'You are clocked out. See you next time!'),
			d.messages.map(m => h('div', { class: 'msg' }, m)),
			h('button', { class: 'btn wide', onclick: logout }, 'OK'));
	}

	function render() {
		const views = { login: viewLogin, menu: viewMenu, clockform: viewClockForm, timeoff: viewTimeoff, timechange: viewTimechange, tips: viewTips, hours: viewHours, done: viewDone };
		root.replaceChildren(...[
			// a Back button that stays at the top while the page scrolls (the one at the bottom is far away on long lists)
			screen !== 'login' && screen !== 'menu' && screen !== 'done' ? h('div', { class: 'topbar' }, h('button', { class: 'btn', onclick: () => { screen = 'menu'; result = null; render(); window.scrollTo(0, 0); } }, '← Back')) : null,
			h('div', { class: 'panel' }, h('h1', null, cfg.title), clockEl, dateEl),
			views[screen](),
		].filter(Boolean));
		if (stream && stream.video) root.append(stream.video);
		tick();
	}

	(async function init() {
		try {
			const r = await fetch(base + '/config', { headers: { Accept: 'application/json' } });
			if (!r.ok) throw new Error('This station is not available.');
			cfg = await r.json();
			offset = cfg.now - Date.now() / 1000;
			document.title = cfg.title;
			startCamera();
			render();
		} catch (e) {
			root.replaceChildren(h('div', { class: 'panel' }, h('h1', null, e.message)));
		}
	})();
})();
