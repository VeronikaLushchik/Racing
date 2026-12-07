import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';

import { TClientMessage, TServerMessage, TTelemetryFrame } from '@racing/shared';

import { listRecordings } from '../pipeline/recorder';
import { importFiles, listImports } from '../sources/fileImport/fileImport';
import { ImportError } from '../sources/fileImport/importTypings';
import { OpenF1Client } from '../sources/openf1/openf1Client';
import { isReportRequest, MAX_REPORT_BYTES, renderReportPdf } from '../report/pdfRenderer';
import { parseMultipart, readBody } from './multipartBody';
import { RelayHub } from './relayHub';

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type',
};

const sendJson = (res: http.ServerResponse, status: number, body: unknown): void => {
	res.writeHead(status, {
		'Content-Type': 'application/json',
		...CORS_HEADERS,
	});
	res.end(JSON.stringify(body));
};

/** Bytes a client may have queued before frames to it are dropped. */
const MAX_CLIENT_BUFFER = 8 * 1024 * 1024;
/** Longest a frame waits to go out with the next ones, ms: about one screen refresh. */
const FRAME_BATCH_MS = 16;

export const startRelayServer = (port: number, dataDir: string): http.Server => {
	const f1Client = new OpenF1Client(dataDir);
	const clients = new Set<WebSocket>();
	const send = (message: TServerMessage): void => {
		const payload = JSON.stringify(message);
		clients.forEach(client => {
			// Drop frames for slow clients instead of queueing them up. The limit holds a few
			// seconds of a x16 replay, so a page that stalls for a moment loses nothing.
			if (message.type === 'frames' && client.bufferedAmount > MAX_CLIENT_BUFFER) return;
			if (client.readyState === WebSocket.OPEN) client.send(payload);
		});
	};
	// Frames go out in batches: a x16 replay makes about 1000 a second, and one message each
	// keeps the page so busy that it falls behind and frames have to be dropped.
	let pending: TTelemetryFrame[] = [];
	let flushTimer: NodeJS.Timeout | null = null;
	const flush = (): void => {
		if (flushTimer) clearTimeout(flushTimer);
		flushTimer = null;
		if (pending.length === 0) return;
		const frames = pending;
		pending = [];
		send(
			frames.length === 1 ? { type: 'frame', frame: frames[0] } : { type: 'frames', frames },
		);
	};
	const broadcast = (message: TServerMessage): void => {
		if (message.type === 'frame') {
			pending.push(message.frame);
			flushTimer ??= setTimeout(flush, FRAME_BATCH_MS);
			return;
		}
		// Everything else (a lap end above all) must follow the frames sent before it.
		flush();
		send(message);
	};
	const hub = new RelayHub(broadcast, dataDir, f1Client);

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		try {
			if (req.method === 'OPTIONS') {
				res.writeHead(204, CORS_HEADERS);
				return res.end();
			}
			if (url.pathname === '/api/imports' && req.method === 'POST') {
				const body = await readBody(req);
				const files = parseMultipart(body, req.headers['content-type'] ?? '');
				return sendJson(res, 200, importFiles(dataDir, files));
			}
			if (url.pathname === '/api/imports' && req.method === 'GET') {
				return sendJson(res, 200, listImports(dataDir));
			}
			if (url.pathname === '/api/report/pdf' && req.method === 'POST') {
				// JSON only: a cross-site form or text/plain post cannot skip the CORS preflight.
				if (!req.headers['content-type']?.startsWith('application/json')) {
					return sendJson(res, 415, { messageKey: 'reportBadRequest' });
				}
				const body = await readBody(req, MAX_REPORT_BYTES);
				let request: unknown = null;
				try {
					request = JSON.parse(body.toString('utf8'));
				} catch {
					// Falls through to the bad request below.
				}
				if (!isReportRequest(request)) {
					return sendJson(res, 400, { messageKey: 'reportBadRequest' });
				}
				const pdf = await renderReportPdf(request);
				const name = request.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'report';
				res.writeHead(200, {
					'Content-Type': 'application/pdf',
					'Content-Length': pdf.length,
					'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(
						`${name}.pdf`,
					)}`,
					'Access-Control-Expose-Headers': 'Content-Disposition',
					...CORS_HEADERS,
				});
				return res.end(pdf);
			}
			if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true });
			if (url.pathname === '/api/recordings')
				return sendJson(res, 200, listRecordings(dataDir));
			if (url.pathname === '/api/f1/sessions') {
				const year = Number(url.searchParams.get('year') ?? new Date().getFullYear());
				const rows = await f1Client.get('sessions', { year, session_name: 'Race' });
				return sendJson(res, 200, rows);
			}
			if (url.pathname === '/api/f1/drivers') {
				const sessionKey = Number(url.searchParams.get('session_key'));
				const rows = await f1Client.get('drivers', { session_key: sessionKey });
				return sendJson(res, 200, rows);
			}
			return sendJson(res, 404, { messageKey: 'notFound' });
		} catch (error) {
			if (error instanceof ImportError) {
				const status = error.messageKey === 'importTooLarge' ? 413 : 400;
				return sendJson(res, status, { messageKey: error.messageKey });
			}
			const message = error instanceof Error ? error.message : String(error);
			return sendJson(res, 502, { messageKey: 'upstreamError', message });
		}
	});

	const wss = new WebSocketServer({ server, path: '/ws' });
	wss.on('connection', socket => {
		clients.add(socket);
		hub.welcome().forEach(message => socket.send(JSON.stringify(message)));
		socket.on('message', raw => {
			try {
				const message = JSON.parse(String(raw)) as TClientMessage;
				hub.handleClientMessage(message).catch(error => {
					broadcast({
						type: 'status',
						state: 'error',
						source: null,
						message: String(error),
					});
				});
			} catch {
				// Ignore malformed client messages.
			}
		});
		socket.on('close', () => clients.delete(socket));
	});

	server.listen(port);
	return server;
};
