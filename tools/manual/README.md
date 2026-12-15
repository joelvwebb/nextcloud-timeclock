# Building the user manual PDF

The manual source is [`docs/USER-MANUAL.md`](../../docs/USER-MANUAL.md); the PDF is `docs/Time-Clock-User-Manual.pdf`.

```bash
python3 tools/manual/build.py docs/USER-MANUAL.md /tmp/manual.html        # needs python3-markdown
cd desktop && ./node_modules/.bin/electron ../tools/manual/pdf.js /tmp/manual.html ../docs/Time-Clock-User-Manual.pdf
```
Screenshots come from `docs/screenshots/` and use sample data only.
