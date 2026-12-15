/* Makes the shared web UI talk to the local engine instead of a Nextcloud server. */
(function () {
	'use strict';
	window.OC = { generateUrl: p => p, requestToken: 'local' };
	window.TC_STATION_BASE = '/station/local';
	const realFetch = window.fetch.bind(window);
	const rpc = window.tcBridge
		? (m, p, b) => window.tcBridge.request(m, p, b)
		: async (m, p, b) => (await realFetch('/__rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: m, path: p, body: b }) })).json();
	window.tcNav = {
		toStation: () => { if (window.tcBridge) window.tcBridge.nav('station'); else { rpc('POST', '/auth/logout'); location.href = 'station.html'; } },
		toAdmin: () => { if (window.tcBridge) window.tcBridge.nav('admin'); else location.href = 'admin.html'; },
		toLogin: () => { if (window.tcBridge) window.tcBridge.nav('login'); else location.href = 'login.html'; },
	};
	window.tcRpc = rpc;
	window.fetch = async function (url, opt) {
		const u = String(url);
		if (u.startsWith('/apps/timeclock/') || u.startsWith('/station/') || u.startsWith('/auth/')) {
			opt = opt || {};
			let body;
			if (opt.body) { try { body = JSON.parse(opt.body); } catch (e) { body = undefined; } }
			const r = await rpc((opt.method || 'GET').toUpperCase(), u, body);
			if (r.status === 403 && r.body && r.body.locked && /admin\.html$/.test(location.pathname)) { window.tcNav.toLogin(); }
			return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
		}
		return realFetch(url, opt);
	};
})();
