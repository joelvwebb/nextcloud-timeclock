const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const [src, dst] = process.argv.slice(-2);
app.whenReady().then(async () => {
	const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
	await w.loadFile(src);
	await new Promise(r => setTimeout(r, 1500));
	const pdf = await w.webContents.printToPDF({ pageSize: 'Letter', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
		headerTemplate: '<div></div>',
		footerTemplate: '<div style="font-size:8px;width:100%;padding:0 0.7in;color:#777;display:flex;justify-content:space-between;font-family:Arial"><span>Time Clock for Nextcloud — User manual</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>' });
	fs.writeFileSync(dst, pdf); console.log('pdf', pdf.length); app.quit();
});
