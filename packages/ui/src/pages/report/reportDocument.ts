/*
 * Turns the on-screen report into one self-contained HTML document for the relay's Puppeteer:
 * the page's own style sheets inlined, the theme variables on <html>, and every chart canvas
 * swapped for a PNG of itself (Puppeteer gets markup, not the running app).
 */

const collectStyles = (): string =>
	Array.from(document.styleSheets)
		.map(sheet => {
			try {
				return Array.from(sheet.cssRules)
					.map(rule => rule.cssText)
					.join('\n');
			} catch {
				// A cross-origin sheet (a web font) cannot be read; link it instead.
				return sheet.href ? `@import url("${sheet.href}");` : '';
			}
		})
		.join('\n');

/**
 * The report's fonts with their Cyrillic and Greek glyphs (β, μ, α), so the PDF looks the same
 * on any machine instead of falling back to a system font that may miss some of them. The
 * relay lets the PDF page load these two hosts and nothing else; offline, the system fonts
 * are used.
 */
const REPORT_FONTS =
	'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=block';

const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

/** The report element as a full HTML document, with `themeVars` as CSS variables. */
export const buildReportDocument = (
	paper: HTMLElement,
	themeVars: Record<string, string>,
	title: string,
): string => {
	const copy = paper.cloneNode(true) as HTMLElement;
	const sources = paper.querySelectorAll('canvas');
	copy.querySelectorAll('canvas').forEach((canvas, index) => {
		const source = sources[index];
		const image = document.createElement('img');
		image.src = source.toDataURL('image/png');
		image.style.width = source.style.width || `${source.clientWidth}px`;
		image.style.height = source.style.height || `${source.clientHeight}px`;
		image.style.display = 'block';
		canvas.replaceWith(image);
	});
	const vars = Object.entries(themeVars)
		.map(([name, value]) => `${name}: ${value};`)
		.join(' ');
	return `<!doctype html>
<html lang="${document.documentElement.lang || 'en'}" style="${vars}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${REPORT_FONTS}" />
<style>${collectStyles()}</style>
<style>html, body { margin: 0; background: #ffffff; }</style>
</head>
<body>${copy.outerHTML}</body>
</html>`;
};

/** Saves a blob under `fileName` through a temporary link. */
export const saveBlob = (blob: Blob, fileName: string): void => {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = fileName;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 10000);
};
