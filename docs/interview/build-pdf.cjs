// Prints the interview guides (project-guide.en.md, project-guide.uk.md) to PDF next to them.
// Formulas are rendered with KaTeX on the server; the mermaid diagram is replaced by an HTML one.
// Usage, from the repository root:
//   npm install --no-save katex@0.16.11 marked@12.0.2 && node docs/interview/build-pdf.cjs
// Needs Playwright with Chromium and the Inter and JetBrains Mono (or DejaVu Sans Mono) fonts.
const fs = require('fs');
const path = require('path');
const katex = require('katex');
const { marked } = require('marked');
const { chromium } = require('playwright');

const ROOT = __dirname;
const KATEX_CSS = fs
	.readFileSync(require.resolve('katex/dist/katex.min.css'), 'utf8')
	.replace(
		/url\(fonts\//g,
		`url(file://${path.dirname(require.resolve('katex/dist/katex.min.css'))}/fonts/`,
	);

const GUIDES = [
	{
		file: 'project-guide.en.md',
		lang: 'en',
		subtitle: 'Architecture, formulas, constants and the reasons behind them',
		flow: {
			ps5: 'PS5 / GT7',
			f1: 'OpenF1 REST',
			files: 'CSV / RTLG / packets.bin',
			relay: 'Node relay',
			relayNote: 'sources → normaliser → lap tracker',
			ui: 'React UI',
			uiNote: 'ring buffer → lap records → models',
			disk: 'data/sessions (ndjson.gz)',
			pdf: 'Puppeteer PDF',
		},
	},
	{
		file: 'project-guide.uk.md',
		lang: 'uk',
		subtitle: 'Архітектура, формули, константи і чому вони саме такі',
		flow: {
			ps5: 'PS5 / GT7',
			f1: 'OpenF1 REST',
			files: 'CSV / RTLG / packets.bin',
			relay: 'Node relay',
			relayNote: 'джерела → нормалізатор → трекер кіл',
			ui: 'React UI',
			uiNote: 'кільцевий буфер → записи кіл → моделі',
			disk: 'data/sessions (ndjson.gz)',
			pdf: 'Puppeteer PDF',
		},
	},
];

const slug = text =>
	text
		.toLowerCase()
		.replace(/<[^>]+>/g, '')
		.replace(/[^\p{L}\p{N}\s-]/gu, '')
		.trim()
		.replace(/\s/g, '-');

const flowDiagram = f => `
<div class="flow">
	<div class="col">
		<div class="box">${f.ps5}<small>UDP 33740 · Salsa20<br/>heartbeat → 33739</small></div>
		<div class="box">${f.f1}<small>cached JSON</small></div>
		<div class="box">${f.files}<small>POST /api/imports</small></div>
	</div>
	<div class="arrow">→</div>
	<div class="col">
		<div class="box main">${f.relay}<small>${f.relayNote}</small></div>
		<div class="box">${f.disk}</div>
	</div>
	<div class="arrow">→<small>WebSocket JSON<br/>60 Hz</small></div>
	<div class="col">
		<div class="box main">${f.ui}<small>${f.uiNote}</small></div>
		<div class="box">${f.pdf}<small>POST HTML → PDF</small></div>
	</div>
</div>`;

/** Takes the formulas out before Markdown sees them, renders them with KaTeX, puts them back. */
const renderMarkdown = (source, flow) => {
	const formulas = [];
	const keep = (tex, displayMode) => {
		formulas.push(katex.renderToString(tex.trim(), { displayMode, throwOnError: true }));
		return `@@F${formulas.length - 1}@@`;
	};
	let text = source.replace(/```mermaid[\s\S]*?```/, () => '@@FLOW@@');
	text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => `\n\n${keep(tex, true)}\n\n`);
	text = text.replace(/\$([^$\n]+?)\$/g, (_, tex) => keep(tex, false));
	const renderer = new marked.Renderer();
	renderer.heading = (html, level) => `<h${level} id="${slug(html)}">${html}</h${level}>\n`;
	// Links to the other language's Markdown file mean nothing inside a PDF.
	renderer.link = (href, title, html) =>
		href.endsWith('.md') ? html : `<a href="${href}">${html}</a>`;
	let html = marked.parse(text, { renderer, gfm: true });
	html = html.replace(/<p>@@FLOW@@<\/p>|@@FLOW@@/, flowDiagram(flow));
	return html.replace(/@@F(\d+)@@/g, (_, i) => formulas[Number(i)]);
};

const page = (body, lang, title, subtitle) => `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title><style>
${KATEX_CSS}
@page { size: A4; margin: 18mm 16mm 18mm 16mm; }
body { font-family: Inter, 'DejaVu Sans', sans-serif; font-size: 10pt; line-height: 1.5; color: #1d1f22; }
.cover { border-left: 6px solid #00a19c; padding: 4mm 0 4mm 6mm; margin-bottom: 8mm; }
.cover h1 { font-size: 22pt; margin: 0 0 2mm; border: 0; }
.cover p { margin: 0; color: #5b5e63; font-size: 11pt; }
h1 { font-size: 18pt; }
h2 { font-size: 14pt; color: #00807c; border-bottom: 1.5px solid #00a19c; padding-bottom: 1mm;
	margin-top: 8mm; break-after: avoid; }
h3 { font-size: 11.5pt; margin-top: 5mm; break-after: avoid; }
h1 + p, h2 + p, h3 + p { break-before: avoid; }
a { color: #00807c; text-decoration: none; }
code { font-family: 'JetBrains Mono', 'DejaVu Sans Mono', monospace; font-size: 8.6pt;
	background: #eef2f2; padding: 0 3px; border-radius: 3px; }
table { border-collapse: collapse; width: 100%; margin: 3mm 0; font-size: 8.8pt; }
th { background: #e6f4f3; text-align: left; }
th, td { border: 1px solid #c8d3d3; padding: 3px 5px; vertical-align: top; }
tr { break-inside: avoid; }
hr { border: 0; border-top: 1px solid #d5dbdb; margin: 6mm 0; }
.katex-display { margin: 3mm 0; overflow: hidden; break-inside: avoid; }
.katex { font-size: 1.05em; }
ul { padding-left: 6mm; }
li { margin: 0.6mm 0; }
.flow { display: flex; align-items: center; gap: 3mm; margin: 4mm 0; break-inside: avoid; }
.flow .col { display: flex; flex-direction: column; gap: 2mm; flex: 1; }
.flow .box { border: 1.2px solid #a7a9ac; border-radius: 4px; padding: 2mm; text-align: center;
	font-weight: 600; font-size: 9pt; }
.flow .box.main { border-color: #00a19c; background: #e6f4f3; }
.flow small { display: block; font-weight: 400; font-size: 7.5pt; color: #5b5e63; }
.flow .arrow { font-size: 16pt; color: #00a19c; text-align: center; }
</style></head><body>
<div class="cover"><h1>${title}</h1><p>${subtitle}</p></div>
${body}
</body></html>`;

(async () => {
	const browser = await chromium.launch();
	const tab = await browser.newPage();
	for (const guide of GUIDES) {
		const source = fs.readFileSync(path.join(ROOT, guide.file), 'utf8');
		const [, title] = source.match(/^# (.+)$/m);
		const body = renderMarkdown(
			source.replace(/^# .+\n/, '').replace(/^\[[^\]]+\]\([^)]+\.md\)\n/m, ''),
			guide.flow,
		);
		const htmlPath = path.join(ROOT, `.${guide.lang}.html`);
		fs.writeFileSync(htmlPath, page(body, guide.lang, title, guide.subtitle));
		await tab.goto(`file://${htmlPath}`);
		await tab.pdf({
			path: path.join(ROOT, guide.file.replace(/\.md$/, '.pdf')),
			format: 'A4',
			printBackground: true,
			displayHeaderFooter: true,
			headerTemplate: '<span></span>',
			footerTemplate:
				'<div style="width:100%;font-size:7pt;color:#8a8d91;text-align:center;font-family:Inter,sans-serif">' +
				'<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
			margin: { top: '16mm', bottom: '16mm', left: '16mm', right: '16mm' },
		});
		fs.unlinkSync(htmlPath);
	}
	await browser.close();
})().catch(error => {
	console.error(error);
	process.exit(1);
});
