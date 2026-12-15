(async function () {
	'use strict';
	const $ = id => document.getElementById(id);
	const st = (await window.tcRpc('GET', '/auth/status')).body;
	const setup = !st.hasPassword;
	$('hint').textContent = setup ? 'First run: choose an administrator password (at least 6 characters).' : 'Enter the administrator password to manage employees, reports and sync.';
	$('go').textContent = setup ? 'Create password' : 'Unlock';
	$('pw2l').style.display = setup ? '' : 'none';
	async function go() {
		$('err').style.display = 'none';
		if (setup && $('pw').value !== $('pw2').value) { $('err').textContent = 'Passwords do not match.'; $('err').style.display = ''; return; }
		const r = await window.tcRpc('POST', setup ? '/auth/setup' : '/auth/login', { password: $('pw').value });
		if (r.status !== 200) { $('err').textContent = r.body.error || 'Failed'; $('err').style.display = ''; $('pw').value = ''; return; }
		window.tcNav.toAdmin();
	}
	$('go').addEventListener('click', go);
	$('pw').addEventListener('keydown', e => { if (e.key === 'Enter' && !setup) go(); });
	$('pw2').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
	$('back').addEventListener('click', () => window.tcNav.toStation());
})();
