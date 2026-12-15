/* Time Clock – tiny dependency-free PDF writer for reports (web app, PIN station, desktop and Android).
 *
 * TCPdf.save(report, filename)   builds the PDF and downloads / shares it
 * TCPdf.build(report) -> Uint8Array
 *
 * report = {
 *   title, subtitle?,                          // heading lines
 *   summary?: [[label, value], ...],           // small key/value block under the heading
 *   tables: [{ title?, columns: [..], rows: [[..], ..], align?: ['l'|'r', ..] }],
 *   landscape?: bool                           // default: automatic when a table has more than 7 columns
 * }
 * Standard Helvetica fonts, US Letter, page numbers and a "generated" footer on every page.
 */
(function () {
	'use strict';
	// Helvetica glyph widths (1/1000 em) for ASCII 32..126, from the Adobe AFM.
	const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
		1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
		333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
	const MAP = { '–': '-', '—': '-', '→': '->', '…': '...', '‘': "'", '’': "'", '“': '"', '”': '"', '•': '-', ' ': ' ', '▲': '', '▼': '' };
	const clean = v => String(v ?? '').replace(/[–—→…‘’“”• ▲▼]/g, c => MAP[c]).replace(/[^\x20-\x7e\xa1-\xff]/g, '');
	const width = (s, size, bold) => { let w = 0; for (const ch of s) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? W[c - 32] : 556; } return w * size / 1000 * (bold ? 1.06 : 1); };
	const esc = s => s.replace(/[\\()]/g, m => '\\' + m).replace(/[\xa1-\xff]/g, c => '\\' + c.charCodeAt(0).toString(8));
	function fit(s, max, size, bold) {
		if (width(s, size, bold) <= max) return s;
		while (s.length > 1 && width(s + '...', size, bold) > max) s = s.slice(0, -1);
		return s + '...';
	}
	const isNum = s => /^-?[$]?[\d,]+(\.\d+)?%?$/.test(s);

	function build(rep0) {
		let rep = rep0;
		const secs = rep.sections && rep.sections.length ? rep.sections : [rep]; // several sections = one page break between each
		const maxCols = Math.max(0, ...secs.flatMap(sc => (sc.tables || []).map(t => t.columns.length)));
		const land = rep.landscape ?? maxCols > 7;
		const PW = land ? 792 : 612, PH = land ? 612 : 792, M = 40, BOTTOM = 46;
		const pages = [];
		let ops = null, y = 0;
		const newPage = () => { ops = []; pages.push(ops); y = PH - M; };
		const text = (x, yy, s, size, bold, gray) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${gray ? '0.35 g' : '0 g'} ${x.toFixed(2)} ${yy.toFixed(2)} Td (${esc(s)}) Tj ET`);
		const line = (x1, y1, x2, y2, g) => ops.push(`${g ?? 0.75} G 0.6 w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
		const fillRect = (x, yy, w, hh, g) => ops.push(`${g} g ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${hh.toFixed(2)} re f 0 g`);
		const need = hh => { if (y - hh < BOTTOM) { newPage(); return true; } return false; };

		secs.forEach((rep, si) => {
		newPage();
		text(M, y - 16, fit(clean(rep.title || 'Report'), PW - 2 * M, 16, true), 16, true); y -= 24;
		if (rep.subtitle) { text(M, y - 11, fit(clean(rep.subtitle), PW - 2 * M, 10), 10, false, true); y -= 18; }
		if (rep.summary && rep.summary.length) {
			y -= 4;
			const items = rep.summary.map(([l, v]) => [clean(l), clean(v)]);
			let x = M;
			for (const [l, v] of items) {
				const w = Math.max(width(v, 13, true), width(l, 8)) + 22;
				if (x + w > PW - M) { x = M; y -= 34; }
				text(x, y - 13, v, 13, true); text(x, y - 25, l, 8, false, true);
				x += w;
			}
			y -= 38;
		}
		for (const t of rep.tables || []) {
			const cols = t.columns.map(clean);
			const rows = (t.rows || []).map(r => r.map(clean));
			const size = cols.length > 9 ? 7 : 8.5, rh = size + 6;
			// column widths from content (first 400 rows), scaled to the page
			const avail = PW - 2 * M;
			let ws = cols.map((c, i) => Math.max(width(c, size, true), ...rows.slice(0, 400).map(r => width(r[i] || '', size))) + 8);
			const total = ws.reduce((a, b) => a + b, 0);
			if (total > avail) { const min = 30; const k = (avail - min * ws.length) / Math.max(1, total - min * ws.length); ws = ws.map(w => min + Math.max(0, (w - min) * k)); }
			const tw = Math.min(avail, ws.reduce((a, b) => a + b, 0));
			const align = t.align || cols.map((c, i) => (rows.length && rows.slice(0, 50).every(r => !r[i] || isNum(r[i])) ? 'r' : 'l'));
			const head = () => {
				fillRect(M, y - rh, tw, rh, 0.92);
				let x = M;
				cols.forEach((c, i) => { const s = fit(c, ws[i] - 6, size, true); text(align[i] === 'r' ? x + ws[i] - 4 - width(s, size, true) : x + 4, y - rh + 4.5, s, size, true); x += ws[i]; });
				y -= rh;
			};
			need((t.title ? 22 : 0) + rh * 3);
			if (t.title) { y -= 6; text(M, y - 12, fit(clean(t.title), avail, 11, true), 11, true); y -= 18; }
			head();
			if (!rows.length) { text(M + 4, y - rh + 4.5, 'No data', size, false, true); y -= rh; }
			rows.forEach((r, ri) => {
				if (need(rh)) head();
				if (ri % 2) fillRect(M, y - rh, tw, rh, 0.97);
				let x = M;
				cols.forEach((c, i) => { const s = fit(r[i] || '', ws[i] - 6, size); text(align[i] === 'r' ? x + ws[i] - 4 - width(s, size) : x + 4, y - rh + 4.5, s, size); x += ws[i]; });
				y -= rh;
			});
			line(M, y, M + tw, y);
			y -= 14;
		}
		});
		// footers
		const stamp = 'Generated ' + new Date().toLocaleString();
		pages.forEach((p, i) => {
			ops = p;
			line(M, 32, PW - M, 32, 0.8);
			text(M, 20, clean(stamp), 7.5, false, true);
			const pg = `Page ${i + 1} of ${pages.length}`;
			text(PW - M - width(pg, 7.5), 20, pg, 7.5, false, true);
		});

		// assemble the file
		const objs = [];
		const add = s => { objs.push(s); return objs.length; };
		const fontR = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
		const fontB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
		const pagesId = objs.length + 1; objs.push(null);
		const kids = [];
		for (const p of pages) {
			const body = p.join('\n');
			const c = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
			kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${fontR} 0 R /F2 ${fontB} 0 R >> >> /Contents ${c} 0 R >>`));
		}
		objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
		const info = add(`<< /Title (${esc(clean(rep.title || 'Report'))}) /Producer (Time Clock for Nextcloud) >>`);
		const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
		let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
		const offs = [];
		objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
		const xref = out.length;
		out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
		out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
		const bytes = new Uint8Array(out.length);
		for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
		return bytes;
	}

	function save(rep, filename) {
		const bytes = build(rep);
		filename = (filename || 'report.pdf').replace(/[^\w.-]+/g, '_');
		// a download link; the Android app intercepts these and saves the file to Downloads
		const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
		const a = document.createElement('a');
		a.href = url; a.download = filename;
		document.body.append(a); a.click(); a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 60000);
	}

	window.TCPdf = { build, save };
})();
