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
	function logout() {
		pin = ''; sel = null; data = null; result = null; screen = 'login'; pendingAction = null;
		render();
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
			} }, e.name);
			return btn;
		});
		const list = h('div', { class: 'namelist' }, buttons.length ? buttons : h('p', { class: 'muted' }, 'No employees have been set up yet.'));
		setTimeout(() => { const s2 = list.querySelector('.sel'); if (s2) s2.scrollIntoView({ block: 'nearest' }); }, 0);
		return h('div', { class: 'panel' },
			banner(),
			list, chosen, pinInput,
			h('div', { class: 'keypad' }, ['1', '2', '3', '4', '5', '6', '7', '8', '9',
				h('button', { class: 'btn', onclick: () => { pin = ''; pinInput.value = ''; } }, 'Clear'), key('0'),
				h('button', { class: 'btn', onclick: () => { pin = pin.slice(0, -1); pinInput.value = pin; } }, '⌫')].map(k => typeof k === 'string' ? key(k) : k)),
			h('button', { class: 'primary wide', onclick: () => { pin = pinInput.value; login(); } }, 'Continue'));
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

	function viewHours() {
		const d = data, b = d.balances, w = d.week;
		return h('div', { class: 'panel' },
			banner(),
			h('h1', null, 'My hours'),
			w ? h('div', { class: 'stat-row' }, stat(fmtH(w.reg), 'regular'), stat(fmtH(w.ot + w.dt), 'overtime'), stat(fmtH(w.total), 'total (week)')) : null,
			balLine(b, true),
			h('h3', null, 'Recent punches'),
			h('table', null, h('tr', null, h('th', null, 'In'), h('th', null, 'Out'), h('th', null, 'Job')),
				d.recent.map(p => h('tr', null, h('td', null, p.in), h('td', null, p.out || '…'), h('td', null, p.job)))),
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
		root.replaceChildren(
			h('div', { class: 'panel' }, h('h1', null, cfg.title), clockEl, dateEl),
			views[screen](),
		);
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
