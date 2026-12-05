import fs from 'fs';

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

/** Chrome or Chromium installed the usual way, for when Puppeteer's own download is missing. */
const SYSTEM_CHROMES = [
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/Applications/Chromium.app/Contents/MacOS/Chromium',
	'/usr/bin/google-chrome',
	'/usr/bin/google-chrome-stable',
	'/usr/bin/chromium',
	'/usr/bin/chromium-browser',
	'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
	'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

/**
 * Starts headless Chrome: Puppeteer's own (or PUPPETEER_EXECUTABLE_PATH), else the Chrome
 * installed on the computer. `npm install` can skip Puppeteer's download (offline, a proxy,
 * --ignore-scripts), and most machines have Chrome anyway.
 */
const launchBrowser = async (): Promise<Browser> => {
	const { default: puppeteer } = await import('puppeteer');
	const options = {
		headless: true,
		// Chrome's sandbox cannot start as root (containers); elsewhere keep it on.
		args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
	};
	try {
		return await puppeteer.launch(options);
	} catch (error) {
		const installed = SYSTEM_CHROMES.find(path => fs.existsSync(path));
		if (!installed) throw error;
		console.warn(`Puppeteer's Chrome did not start, using ${installed}`);
		return puppeteer.launch({ ...options, executablePath: installed });
	}
};

/** One headless browser for the life of the relay, started on the first report. */
const getBrowser = async (): Promise<Browser> => {
	if (!browserPromise) {
		browserPromise = launchBrowser().catch(error => {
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

/**
 * The document arrives over HTTP, so it is untrusted: it may load nothing but inline data
 * (charts are data: URLs) and web fonts. No page on the network, the LAN or this machine can be
 * fetched into the PDF.
 */
const isAllowedResource = (url: string): boolean =>
	/^(data|blob|about):/.test(url) || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url);

/** Renders the report document to an A4 PDF with page numbers in the footer. */
export const renderReportPdf = async (request: TReportRequest): Promise<Buffer> => {
	const browser = await getBrowser();
	const page = await browser.newPage();
	try {
		await page.setJavaScriptEnabled(false);
		await page.setRequestInterception(true);
		page.on('request', request => {
			if (request.isInterceptResolutionHandled()) return;
			if (isAllowedResource(request.url())) void request.continue();
			else void request.abort('blockedbyclient');
		});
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
		// A crashed page fails to close too; keep the original error.
		await page.close().catch(() => undefined);
	}
};

/** Closes the browser when the relay stops. */
export const closeReportBrowser = async (): Promise<void> => {
	const pending = browserPromise;
	browserPromise = null;
	if (pending) await (await pending.catch(() => null))?.close();
};
