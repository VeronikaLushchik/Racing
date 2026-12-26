import { TClientMessage, TServerMessage, TSourceDescriptor, TSourceOptions } from '@racing/shared';
import { MockSource } from '@racing/demo';

import { TelemetryStore } from 'src/modules/telemetry/telemetryStore';

const BROWSER_SOURCES: TSourceDescriptor[] = [
	{ kind: 'gt7', isAvailable: false, note: 'Needs the relay on your computer' },
	{ kind: 'f1', isAvailable: false, note: 'Needs the relay on your computer' },
	{ kind: 'mock', isAvailable: true, note: 'Runs in this browser tab' },
	{ kind: 'replay', isAvailable: false, note: 'Needs the relay on your computer' },
];

/**
 * Stands in for the relay when the dashboard is hosted as static files (GitHub Pages): the demo
 * race runs right in the tab and speaks the same messages as the WebSocket. Every other source
 * needs UDP, files or the OpenF1 cache, so only the relay on the user's machine can serve it.
 */
export class BrowserRelay {
	private source: MockSource | null = null;

	constructor(private readonly store: TelemetryStore) {}

	connect(): void {
		this.store.setConnection('open');
		this.deliver({ type: 'hello', protocolVersion: 1, sources: BROWSER_SOURCES });
		this.deliver({ type: 'status', state: 'idle', source: null, message: null });
		this.deliver({ type: 'playback', rate: null });
	}

	send(message: TClientMessage): void {
		if (message.type === 'selectSource') {
			this.stopCurrent();
			if (message.source !== 'mock') {
				this.deliver({
					type: 'status',
					state: 'error',
					source: message.source,
					message: 'This source needs the relay on your computer: npm run relay',
				});
				return;
			}
			this.startDemo(message.options ?? {});
		} else if (message.type === 'setRate') {
			if (this.source && Number.isFinite(message.rate)) {
				this.deliver({ type: 'playback', rate: this.source.setRate(message.rate) });
			}
		} else if (message.type === 'stopSource') {
			this.stopCurrent();
			this.deliver({ type: 'status', state: 'idle', source: null, message: null });
		}
	}

	close(): void {
		this.stopCurrent();
	}

	private startDemo(options: TSourceOptions): void {
		const source: MockSource = new MockSource(
			{
				session: session => isCurrent() && this.deliver({ type: 'session', session }),
				frame: frame => isCurrent() && this.deliver({ type: 'frame', frame }),
				lap: lap => isCurrent() && this.deliver({ type: 'lap', lap }),
				field: entries => isCurrent() && this.deliver({ type: 'field', entries }),
				weather: weather => isCurrent() && this.deliver({ type: 'weather', weather }),
				status: (state, message) =>
					isCurrent() && this.deliver({ type: 'status', state, source: 'mock', message }),
			},
			options,
		);
		const isCurrent = (): boolean => this.source === source;
		this.source = source;
		this.deliver({ type: 'playback', rate: source.setRate(options.rate ?? 1) });
		this.deliver({ type: 'status', state: 'connecting', source: 'mock', message: null });
		void source.start();
	}

	private stopCurrent(): void {
		this.source?.stop();
		this.source = null;
		this.deliver({ type: 'playback', rate: null });
	}

	private deliver(message: TServerMessage): void {
		this.store.handleMessage(message);
	}
}
