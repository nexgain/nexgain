// Makes the web copies of NexGain's legal documents (docs/legal/*.html, shown
// next to the booking and quote pages on GitHub Pages) from the ONE place the
// text lives: src/constants/legal. Run it after editing the terms:
//
//   npm run legal-pages
//
// Also writes docs/legal/versions.js, which the public booking page reads so it
// saves which version of the Booking Terms a customer agreed to.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'constants', 'legal');
const OUT = path.join(ROOT, 'docs', 'legal');

// Compile the TypeScript files to a temporary folder and load them.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgain-legal-'));
for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.ts'))) {
  const source = fs.readFileSync(path.join(SRC, file), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
  fs.writeFileSync(path.join(tmp, file.replace(/\.ts$/, '.js')), js);
}
const legal = require(path.join(tmp, 'index.js'));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

/** The same simple format as the app: "## " headings, "- " bullets, blank lines between paragraphs. */
function toHtml(body) {
  return body
    .trim()
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines[0].startsWith('## ')) return `<h2>${inline(lines[0].slice(3))}</h2>`;
      if (lines.every((l) => l.startsWith('- '))) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    })
    .join('\n');
}

const STYLE = `
  :root { --text: #0f172a; --muted: #475569; --line: #e2e8f0; --accent: #0b63e5; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f8fafc; color: var(--text); font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 24px 18px 64px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 16px; padding: 22px 20px; }
  h1 { font-size: 26px; line-height: 1.25; margin: 8px 0 4px; }
  h2 { font-size: 18px; margin: 26px 0 6px; }
  p, li { color: var(--text); }
  ul { padding-left: 22px; }
  .meta { color: var(--muted); font-size: 14px; margin-bottom: 18px; }
  a { color: var(--accent); }
  nav { font-size: 14px; margin-bottom: 12px; }
  nav a { margin-right: 14px; }`;

function page(title, inner) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · NexGain</title>
<style>${STYLE}
</style>
</head>
<body>
<main>
<!-- Made by scripts/build-legal-pages.js from src/constants/legal. Edit the text there, not here. -->
${inner}
</main>
</body>
</html>
`;
}

fs.mkdirSync(OUT, { recursive: true });
const nav = `<nav>${legal.LEGAL_ORDER.map((id) => `<a href="${legal.LEGAL_DOCS[id].webFile}">${esc(legal.LEGAL_DOCS[id].title)}</a>`).join('')}</nav>`;
for (const id of legal.LEGAL_ORDER) {
  const d = legal.LEGAL_DOCS[id];
  fs.writeFileSync(
    path.join(OUT, d.webFile),
    page(d.title, `${nav}<div class="card"><h1>${esc(d.title)}</h1><div class="meta">Version ${esc(d.version)} · Last updated ${esc(d.updated)}</div>\n${toHtml(d.body)}\n</div>`),
  );
}
fs.writeFileSync(
  path.join(OUT, 'index.html'),
  page('Legal', `<div class="card"><h1>Legal</h1><ul>${legal.LEGAL_ORDER.map((id) => { const d = legal.LEGAL_DOCS[id]; return `<li><a href="${d.webFile}">${esc(d.title)}</a> · ${esc(d.audience)} · version ${esc(d.version)}, ${esc(d.updated)}</li>`; }).join('')}</ul></div>`),
);
const versions = Object.fromEntries(Object.values(legal.LEGAL_DOCS).map((d) => [d.id, d.version]));
fs.writeFileSync(path.join(OUT, 'versions.js'), `// Made by scripts/build-legal-pages.js. The current version of each legal document.\nwindow.NEXGAIN_LEGAL = ${JSON.stringify(versions)};\n`);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Wrote ${legal.LEGAL_ORDER.length} legal pages and versions.js to docs/legal`);
