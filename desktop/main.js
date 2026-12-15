'use strict';
const { app, BrowserWindow, ipcMain, Menu, safeStorage, session, shell, dialog } = require('electron');
const path = require('path');
const { Store } = require('./src/store');
const { createRouter } = require('./src/router');
const { createDesktop } = require('./src/sync');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const dataDir = process.env.TIMECLOCK_DATA_DIR || app.getPath('userData');
const db = new Store(path.join(dataDir, 'timeclock-data.json'));
const secrets = {
	encrypt: s => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : null),
	decrypt: s => safeStorage.decryptString(Buffer.from(s, 'base64')),
};
const desktop = createDesktop({ db, dataDir, secrets, version: app.getVersion() });
const handle = createRouter({ db, desktop });

/* Administrator session lives only in memory and expires after 30 idle minutes. */
let adminUntil = 0;
const sess = {
	isAdmin: () => Date.now() < adminUntil,
	touch: () => { if (Date.now() < adminUntil) adminUntil = Date.now() + 30 * 60000; },
	login: () => { adminUntil = Date.now() + 30 * 60000; },
	logout: () => { adminUntil = 0; },
};

let win = null;
function page(name) { return path.join(__dirname, 'renderer', name); }

function createWindow() {
	win = new BrowserWindow({
		width: 1180, height: 820, minWidth: 900, minHeight: 640, title: 'Time Clock', backgroundColor: '#0082c9', autoHideMenuBar: true,
		webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
	});
	win.loadFile(page('station.html'));
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
	win.on('closed', () => { win = null; });
}

ipcMain.handle('tc:request', async (e, { method, path: p, body }) => {
	if (e.senderFrame && !e.senderFrame.url.startsWith('file://')) return { status: 403, body: { error: 'Forbidden' } };
	return handle(String(method).toUpperCase(), String(p), body, sess);
});
ipcMain.on('tc:nav', (e, target) => {
	if (!win) return;
	if (target === 'station') { sess.logout(); win.loadFile(page('station.html')); }
	else if (target === 'admin' && sess.isAdmin()) win.loadFile(page('admin.html'));
	else if (target === 'login') win.loadFile(page('login.html'));
});

app.whenReady().then(() => {
	session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && db.settings.capture_photo));
	session.defaultSession.webRequest.onHeadersReceived((details, cb) => cb({ responseHeaders: Object.assign({}, details.responseHeaders, {
		'Content-Security-Policy': ["default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'"],
	}) }));
	Menu.setApplicationMenu(Menu.buildFromTemplate([
		{ label: 'File', submenu: [
			{ label: 'Back up now', click: () => { try { const r = desktop.backup(); dialog.showMessageBox({ message: 'Backup saved', detail: r.file }); } catch (err) { dialog.showErrorBox('Backup failed', err.message); } } },
			{ label: 'Open data folder', click: () => shell.openPath(dataDir) },
			{ type: 'separator' }, { role: 'quit' }] },
		{ label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'reload' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }] },
	]));
	createWindow();
	try { desktop.dailyBackup(); } catch (err) { console.error('backup:', err.message); }
	setInterval(() => {
		const c = db.d.config;
		if (c.auto_minutes > 0 && c.initial_done && Date.now() / 1000 - (c.last_sync || 0) >= c.auto_minutes * 60) desktop.syncNow().catch(() => {});
	}, 30000);
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('before-quit', () => db.flush());
app.on('window-all-closed', () => app.quit());
