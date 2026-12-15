import markdown, re, sys, pathlib
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2])
text = src.read_text()
text = re.sub(r'^---\n.*?\n---\n', '', text, flags=re.S)
md = markdown.Markdown(extensions=['tables', 'attr_list', 'toc'], extension_configs={'toc': {'toc_depth': '1-2'}})
body = md.convert(text)
toc = md.toc
docs = src.parent.resolve().as_uri() + '/'
css = r'''
@page { size: Letter; margin: 0.75in 0.7in 0.8in 0.7in; }
* { box-sizing: border-box; }
body { font-family: "Inter", "Noto Sans", "DejaVu Sans", Arial, sans-serif; font-size: 10.2pt; line-height: 1.45; color: #1d2329; }
h1 { font-size: 20pt; color: #0b5fa5; border-bottom: 2px solid #0b5fa5; padding-bottom: 4px; margin: 0 0 12px; page-break-before: always; }
h2 { font-size: 13.5pt; color: #0b5fa5; margin: 20px 0 6px; page-break-after: avoid; }
h3 { font-size: 11.5pt; margin: 14px 0 4px; }
p { margin: 6px 0; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; font-size: 9.2pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th { background: #0b5fa5; color: #fff; text-align: left; padding: 5px 7px; font-weight: 600; }
td { padding: 4px 7px; border-bottom: 1px solid #dde3ea; vertical-align: top; }
tr:nth-child(even) td { background: #f4f7fb; }
code { font-family: "DejaVu Sans Mono", monospace; font-size: 8.6pt; background: #eef2f6; padding: 1px 4px; border-radius: 3px; }
img { display: block; max-width: 100%; max-height: 3.1in; margin: 10px auto 14px; border: 1px solid #c9d3dd; border-radius: 6px; box-shadow: 0 1px 4px rgba(0,0,0,.12); page-break-inside: avoid; }
img.narrow { max-height: 3.3in; }
ul, ol { margin: 6px 0 6px 0; padding-left: 22px; } li { margin: 2px 0; }
.dot { display: inline-block; width: 11px; height: 11px; border-radius: 50%; vertical-align: -1px; }
.dot.in { background: #2d9b4a; } .dot.out { background: #d23b33; } .dot.leave { background: #f08c00; }
.cover { height: 9.2in; display: flex; flex-direction: column; justify-content: center; }
.cover .band { background: #0b5fa5; color: #fff; padding: 34px 36px; border-radius: 10px; }
.cover .t { font-size: 32pt; font-weight: 700; margin: 0; line-height: 1.1; }
.cover .s { font-size: 15pt; margin-top: 8px; opacity: .92; }
.cover img { max-height: 3.6in; margin-top: 28px; }
.cover .meta { margin-top: 18px; color: #4a5560; font-size: 10.5pt; text-align: center; }
.tocpage { page-break-before: always; }
.tocpage h2 { font-size: 20pt; color: #0b5fa5; border-bottom: 2px solid #0b5fa5; padding-bottom: 4px; margin-top: 0; }
.toc > ul { columns: 2; column-gap: 28px; } .toc ul { list-style: none; padding-left: 0; } .toc > ul > li { break-inside: avoid; } .toc > ul > li { margin: 7px 0; font-weight: 600; }
.toc ul ul { padding-left: 20px; font-weight: 400; } .toc ul ul li { margin: 2px 0; }
.toc a { color: #1d2329; text-decoration: none; }
a { color: #0b5fa5; }
'''
html = f'''<!DOCTYPE html><html><head><meta charset="utf-8"><base href="{docs}"><title>Time Clock for Nextcloud — User manual</title><style>{css}</style></head><body>
<div class="cover"><div class="band"><p class="t">Time Clock for Nextcloud</p><p class="s">User manual · version 1.4 · with a guide for Timeclock MTS users</p></div>
<img src="screenshots/station-signin.png" alt="">
<div class="meta">Spero Pregnancy Center · December 2026</div></div>
<div class="tocpage"><h2>Contents</h2>{toc}</div>
{body}</body></html>'''
out.write_text(html)
print('html', len(html))
