'use strict';
// Runs the same engine behind a tiny local web server. Used for development, tests and README screenshots.
const http = require('http'), fs = require('fs'), path = require('path');
const { Store } = require('./store');
const { createRouter } = require('./router');
const { createDesktop } = require('./sync');

function start({ dataFile, port = 0, admin = true }) {
	const db = new Store(dataFile);
	const desktop = createDesktop({ db, dataDir: path.dirname(dataFile), secrets: { encrypt: () => null, decrypt: s => s }, version: 'dev' });
	const handle = createRouter({ db, desktop });
	let adminOn = admin;
	const sess = { isAdmin: () => adminOn, touch() {}, login: () => { adminOn = true; }, logout: () => { adminOn = admin; } };
	const root = path.join(__dirname, '..', 'renderer');
	const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
	const server = http.createServer((req, res) => {
		if (req.method === 'POST' && req.url === '/__rpc') {
			let b = ''; req.on('data', c => { b += c; });
			req.on('end', async () => { const { method, path: p, body } = JSON.parse(b); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(await handle(method, p, body, sess))); });
			return;
		}
		const f = path.join(root, req.url === '/' ? 'station.html' : req.url.split('?')[0]);
		if (!f.startsWith(root) || !fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
		res.setHeader('Content-Type', mime[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
	});
	return new Promise(r => server.listen(port, '127.0.0.1', () => r({ server, db, url: 'http://127.0.0.1:' + server.address().port })));
}
module.exports = { start };
if (require.main === module) start({ dataFile: process.argv[2] || path.join(require('os').tmpdir(), 'timeclock-dev.json'), port: +process.argv[3] || 8765 }).then(s => console.log('dev server', s.url));
