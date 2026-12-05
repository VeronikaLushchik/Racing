import type { Browser } from 'puppeteer';

/*
 * Session report to PDF with Puppeteer. The browser sends the finished report as one HTML
 * document (styles inlined, charts already turned into images), so the relay does not need the
 * session data: it only lays the page out in headless Chrome and prints it to A4.
 */

/** Largest report the relay accepts, bytes (charts are inlined as PNG). */
export const MAX_REPORT_BYTES = 40 * 1024 * 1024;

export interface TReportRequest {
	title: string;
	html: string;
	/** Text for the page footer, e.g. the track and the date. */
	footer: string;
}

let browserPromise: Promise<Browser> | null = null;

/** One headless browser for the life of the relay, started on the first report. */
const getBrowser = async (): Promise<Browser> => {
	if (!browserPromise) {
		browserPromise = import('puppeteer')
			.then(({ default: puppeteer }) =>
				puppeteer.launch({ headless: true, args: ['--no-sandbox'] }),
			)
			.catch(error => {
				browserPromise = null;
				throw error;
			});
	}
	const browser = await browserPromise;
	if (!browser.connected) {
		browserPromise = null;
		return getBrowser();
	}
	return browser;
};

const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

export const isReportRequest = (value: unknown): value is TReportRequest => {
	const body = value as Partial<TReportRequest> | null;
	return (
		!!body &&
		typeof body.title === 'string' &&
		typeof body.html === 'string' &&
		typeof body.footer === 'string'
	);
};

/** Renders the report document to an A4 PDF with page numbers in the footer. */
export const renderReportPdf = async (request: TReportRequest): Promise<Buffer> => {
	const browser = await getBrowser();
	const page = await browser.newPage();
	try {
		await page.setContent(request.html, { waitUntil: 'load', timeout: 60000 });
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const pdf = await page.pdf({
			format: 'A4',
			printBackground: true,
			preferCSSPageSize: true,
			displayHeaderFooter: true,
			headerTemplate: '<span></span>',
			footerTemplate: `<div style="width:100%;padding:0 14mm;font:8px sans-serif;color:#8a949e;display:flex;justify-content:space-between"><span>${escapeHtml(
				request.footer,
			)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
		});
		return Buffer.from(pdf);
	} finally {
		await page.close();
	}
};

/** Closes the browser when the relay stops. */
export const closeReportBrowser = async (): Promise<void> => {
	const pending = browserPromise;
	browserPromise = null;
	if (pending) await (await pending.catch(() => null))?.close();
};
