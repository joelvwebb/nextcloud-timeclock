'use strict';
// Copies the shared web UI (single source of truth, lives in the Nextcloud app) into renderer/.
const fs = require('fs'), path = require('path');
const app = path.join(__dirname, '..', '..', 'nextcloud-app', 'timeclock');
const out = path.join(__dirname, '..', 'renderer');
for (const [src, dst] of [['js/timeclock.js', 'timeclock.js'], ['js/station.js', 'station.js'], ['js/pdf.js', 'pdf.js'], ['css/style.css', 'style.css']]) {
	fs.copyFileSync(path.join(app, src), path.join(out, dst));
}
let css = fs.readFileSync(path.join(out, 'style.css'), 'utf8');
css += `
/* desktop-only */
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #fff; color: #222; }
body:has(#tc-station) { background: #0082c9; min-height: 100vh; }
.admin-body #tc-root { padding-top: 16px; }
:root { --color-main-background:#fff; --color-main-text:#222; --color-background-hover:#f5f5f5; --color-background-darker:#e4e4e4; --color-border:#ddd; --color-text-maxcontrast:#6b6b6b;
 --color-primary-element:#0082c9; --color-primary-element-text:#fff; --color-primary-element-light:#e6f2fa; --color-success:#2d7b41; --color-error:#c9302c; --color-warning:#f0b400; --border-radius-large:12px; }
button, .btn, input, select, textarea { font: inherit; }
button, .btn { padding: 8px 14px; border: 1px solid var(--color-border); border-radius: 10px; background: #fff; color: #222; }
button.primary { background: var(--color-primary-element); color: #fff; border-color: var(--color-primary-element); }
input, select, textarea { padding: 7px 9px; border: 1px solid #bbb; border-radius: 8px; background: #fff; color: #222; }
#admin-link { position: fixed; right: 14px; bottom: 10px; color: #fff; opacity: .8; text-decoration: none; font-size: 13px; }
#admin-link:hover { opacity: 1; }
`;
fs.writeFileSync(path.join(out, 'style.css'), css);
console.log('UI copied to renderer/');
