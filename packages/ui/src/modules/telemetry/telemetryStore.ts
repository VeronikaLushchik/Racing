import {
	TFieldEntry,
	TLapSummary,
	TRelayState,
	TServerMessage,
	TSessionInfo,
	TSourceDescriptor,
	TSourceKind,
	TTelemetryFrame,
	TTrackStatus,
	TWeatherSample,
} from '@racing/shared';

import { computeDelta, LapTrace } from '~@engines/racingMath/deltaModel';
import {
	isPlausibleLap,
	isPlausibleRecord,
	referenceLapLength,
	withLapQuality,
} from '~@engines/racingMath/lapQuality';
import { SetupEvidenceCollector } from '~@engines/racingMath/setupAdvisorModel';

import { lapArchive } from './lapArchive';
import { LapRecorder } from './lapRecorder';
import { TelemetryRingBuffer } from './ringBuffer';

import { TLapRecord } from './lapTypings';

const BUFFER_SECONDS = 120;
const BUFFER_HZ = 60;
const MAX_LAP_RECORDS = 80;
/** About two hours of OpenF1 readings (one a minute), or 40 minutes of the demo. */
const MAX_WEATHER_SAMPLES = 120;
/** Shortest time between two meta notifications, ms. */
const META_NOTIFY_MS = 200;

export type TConnectionState = 'connecting' | 'open' | 'closed';

/** Low-frequency state that React renders. Replaced (never mutated) on change. */
export interface TTelemetryMeta {
	connection: TConnectionState;
	sources: TSourceDescriptor[];
	relayState: TRelayState;
	relaySource: TSourceKind | null;
	relayMessage: string | null;
	session: TSessionInfo | null;
	laps: TLapSummary[];
	/** Laps completed while this page was open, resampled by distance (analysis, strategy). */
	lapRecords: TLapRecord[];
	field: TFieldEntry[];
	bestLapMs: number | null;
	/** Readings the source sent for this session, oldest first. Empty for GT7. */
	weather: TWeatherSample[];
	/**
	 * When the stream stopped after laps were driven (Stop, end of a replay or recording, GT7
	 * gone silent), ms since epoch; null while streaming. The session report offers itself then.
	 */
	sessionEndedAt: number | null;
	/** Playback speed of a replayed source (replay, F1, demo); null for live GT7. */
	playbackRate: number | null;
	/** Race control now (safety car, VSC…); null when the source does not say. */
	trackStatus: TTrackStatus | null;
}

const initialMeta: TTelemetryMeta = {
	connection: 'connecting',
	sources: [],
	relayState: 'idle',
	relaySource: null,
	relayMessage: null,
	playbackRate: null,
	session: null,
	laps: [],
	lapRecords: [],
	field: [],
	bestLapMs: null,
	weather: [],
	sessionEndedAt: null,
	trackStatus: null,
};

type TListener = () => void;

/**
 * Framework-free store for the telemetry stream. High-rate frames go into a ring buffer that
 * charts read on their own timer; React only subscribes to `meta` and to throttled
 * selectors, so 60 Hz data never causes 60 Hz re-renders.
 */
export class TelemetryStore {
	readonly buffer = new TelemetryRingBuffer(BUFFER_SECONDS * BUFFER_HZ);
	latestFrame: TTelemetryFrame | null = null;
	/** Increments on every frame; loops compare it to skip redundant draws. */
	frameVersion = 0;
	/** Handling evidence for the setup advisor, gathered from every frame of the session. */
	readonly setupEvidence = new SetupEvidenceCollector();

	private meta: TTelemetryMeta = initialMeta;
	private readonly metaListeners = new Set<TListener>();
	private currentTrace: LapTrace | null = null;
	private previousTrace: LapTrace | null = null;
	private referenceTrace: LapTrace | null = null;
	private readonly lapRecorders = new Map<number, LapRecorder>();
	private notifyTimer: ReturnType<typeof setTimeout> | null = null;
	private lastNotifyAt = 0;

	getMeta = (): TTelemetryMeta => this.meta;

	subscribeMeta = (listener: TListener): (() => void) => {
		this.metaListeners.add(listener);
		return () => this.metaListeners.delete(listener);
	};

	setConnection(connection: TConnectionState): void {
		this.updateMeta({ connection });
	}

	/** Live delta to the best valid lap, seconds. */
	currentDelta(): number | null {
		const frame = this.latestFrame;
		if (!frame) return null;
		return computeDelta(this.referenceTrace, frame.lapDistance, frame.lapTimeMs);
	}

	handleMessage(message: TServerMessage): void {
		switch (message.type) {
			case 'hello':
				this.updateMeta({ sources: message.sources });
				break;
			case 'status':
				this.updateMeta({
					relayState: message.state,
					relaySource: message.source,
					relayMessage: message.message,
					sessionEndedAt: this.sessionEndedAt(message.state),
				});
				break;
			case 'playback':
				this.updateMeta({ playbackRate: message.rate });
				break;
			case 'session':
				this.handleSession(message.session);
				break;
			case 'frame':
				this.handleFrame(message.frame);
				break;
			case 'frames':
				message.frames.forEach(frame => this.handleFrame(frame));
				break;
			case 'lap':
				this.handleLap(message.lap);
				break;
			case 'field':
				this.updateMeta({ field: message.entries });
				break;
			case 'weather':
				this.updateMeta({
					weather: [
						...this.meta.weather.filter(sample => sample.t < message.weather.t),
						message.weather,
					].slice(-MAX_WEATHER_SAMPLES),
				});
				break;
			default:
				break;
		}
	}

	/** A session ends when a stream that produced laps stops; streaming again reopens it. */
	private sessionEndedAt(state: TRelayState): number | null {
		if (state === 'streaming') {
			return null;
		}
		const wasStreaming = this.meta.relayState === 'streaming';
		if (wasStreaming && this.meta.lapRecords.length > 0) {
			return Date.now();
		}
		return this.meta.sessionEndedAt;
	}

	private handleSession(session: TSessionInfo): void {
		const isNewSession = this.meta.session?.sessionId !== session.sessionId;
		this.setupEvidence.setMeasuredG(session.capabilities.hasMeasuredG);
		if (isNewSession) {
			this.buffer.clear();
			this.latestFrame = null;
			this.currentTrace = null;
			this.previousTrace = null;
			this.referenceTrace = null;
			this.lapRecorders.clear();
			this.setupEvidence.reset();
			this.updateMeta({
				session,
				laps: [],
				lapRecords: [],
				field: [],
				bestLapMs: null,
				weather: [],
				sessionEndedAt: null,
				trackStatus: null,
			});
			void this.restoreLaps(session.sessionId);
		} else {
			this.updateMeta({ session });
		}
	}

	private handleFrame(frame: TTelemetryFrame): void {
		this.latestFrame = frame;
		this.frameVersion += 1;
		const trackStatus = frame.trackStatus ?? null;
		if (trackStatus !== this.meta.trackStatus) this.updateMeta({ trackStatus });
		this.setupEvidence.push(frame);
		this.buffer.push({
			t: frame.t,
			speed: frame.speed,
			throttle: frame.throttle,
			brake: frame.brake,
			gear: frame.gear,
			rpm: frame.rpm,
			gLat: frame.gLat,
			gLong: frame.gLong,
			lapDistance: frame.lapDistance,
			x: frame.x,
			z: frame.z,
		});
		if (!this.currentTrace || this.currentTrace.lap !== frame.lap) {
			this.previousTrace = this.currentTrace;
			this.currentTrace = new LapTrace(frame.lap);
		}
		this.currentTrace.push(frame.lapDistance, frame.lapTimeMs);

		let recorder = this.lapRecorders.get(frame.lap);
		if (!recorder) {
			recorder = new LapRecorder(frame.lap);
			this.lapRecorders.set(frame.lap, recorder);
			// The lap message for lap N arrives after lap N+1 started; older recorders are stale.
			this.lapRecorders.forEach((_, lap) => {
				if (lap < frame.lap - 1) this.lapRecorders.delete(lap);
			});
		}
		recorder.push(frame);
	}

	private handleLap(incoming: TLapSummary): void {
		// A lap run partly behind a safety car, VSC or red flag says nothing about pace: it counts
		// as invalid for every model (pace, consistency, degradation, the ideal lap).
		const summary = incoming.isNeutralised ? { ...incoming, isValid: false } : incoming;
		const trackLength = this.meta.session?.trackLength ?? null;
		const recorded = this.lapRecorders.get(summary.lap)?.finish(summary, trackLength) ?? null;
		this.lapRecorders.delete(summary.lap);
		// A "lap" that did not go round the track (restart, reset, counter jump) is not valid.
		const reference = referenceLapLength(this.meta.lapRecords, trackLength);
		const isPlausible = recorded
			? isPlausibleRecord(recorded, reference)
			: isPlausibleLap(summary.lapTimeMs, null, reference);
		const lap = isPlausible ? summary : { ...summary, isValid: false };
		const record = isPlausible ? recorded : null;

		const laps = [...this.meta.laps.filter(l => l.lap !== lap.lap), lap].sort(
			(a, b) => a.lap - b.lap,
		);
		const isNewBest =
			lap.isValid && (this.meta.bestLapMs === null || lap.lapTimeMs < this.meta.bestLapMs);
		if (isNewBest) {
			const trace = [this.previousTrace, this.currentTrace].find(tr => tr?.lap === lap.lap);
			if (trace && trace.length > 10) this.referenceTrace = trace;
		}
		const sessionId = this.meta.session?.sessionId;
		if (record && sessionId) {
			void lapArchive.save(sessionId, record);
		}
		const lapRecords = record ? this.mergeLapRecords([record]) : this.meta.lapRecords;
		this.updateMeta({
			laps,
			lapRecords,
			bestLapMs: isNewBest ? lap.lapTimeMs : this.meta.bestLapMs,
		});
	}

	/** Brings back the laps of this session saved before the page was reloaded. */
	private async restoreLaps(sessionId: string): Promise<void> {
		const saved = await lapArchive.load(sessionId);
		if (saved.length === 0 || this.meta.session?.sessionId !== sessionId) {
			return;
		}
		// Laps recorded since the page opened win over their saved copies.
		const known = new Set(this.meta.lapRecords.map(record => record.lap));
		const lapRecords = this.mergeLapRecords(saved.filter(record => !known.has(record.lap)));
		const best = lapRecords
			.filter(record => record.isValid)
			.sort((a, b) => a.lapTimeMs - b.lapTimeMs)[0];
		// The restored best stays the best until a faster lap: a slower first lap after the
		// reload must not take over the delta reference.
		const isRestoredBest =
			!!best && (this.meta.bestLapMs === null || best.lapTimeMs < this.meta.bestLapMs);
		if (best && (isRestoredBest || !this.referenceTrace)) {
			// The record's grid is stretched to the track length; live frames are not.
			const scale = best.distanceScale || 1;
			this.referenceTrace = LapTrace.fromArrays(
				best.lap,
				scale === 1 ? best.distance : best.distance.map(d => d / scale),
				best.channels.timeMs,
			);
		}
		this.updateMeta({
			lapRecords,
			bestLapMs: isRestoredBest && best ? best.lapTimeMs : this.meta.bestLapMs,
		});
	}

	private mergeLapRecords(records: TLapRecord[]): TLapRecord[] {
		const laps = new Set(records.map(record => record.lap));
		return withLapQuality(
			[...this.meta.lapRecords.filter(record => !laps.has(record.lap)), ...records]
				.sort((a, b) => a.lap - b.lap)
				.slice(-MAX_LAP_RECORDS),
			this.meta.session?.trackLength ?? null,
		);
	}

	private updateMeta(patch: Partial<TTelemetryMeta>): void {
		this.meta = { ...this.meta, ...patch };
		// A fast replay changes meta (field, weather, laps) dozens of times a second, and every
		// change re-renders the analysis. Listeners hear about them at most every
		// META_NOTIFY_MS, always with the latest meta.
		if (this.notifyTimer !== null) return;
		const wait = Math.max(0, this.lastNotifyAt + META_NOTIFY_MS - Date.now());
		this.notifyTimer = setTimeout(() => {
			this.notifyTimer = null;
			this.lastNotifyAt = Date.now();
			this.metaListeners.forEach(listener => listener());
		}, wait);
	}
}
