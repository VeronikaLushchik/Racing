import dgram from 'dgram';

import { GT7_RECEIVE_PORT, GT7_SEND_PORT, TSourceOptions } from '@racing/shared';

import { LapTracker, MIN_LAP_MS } from '../../pipeline/lapTracker';
import { TPathPoint, TrackPath } from '../../pipeline/trackPath';
import { TSourceSink, TTelemetrySource } from '../sourceTypings';
import { GT7_HEARTBEAT_INTERVAL_MS, GT7_HEARTBEATS, GT7_SILENCE_TIMEOUT_MS } from './gt7Constants';
import { Gt7Normalizer } from './gt7Normalizer';
import { decryptGt7Any, parseGt7, TGt7Packet } from './gt7Packet';

/** Packet B adds the steering angle to A; consoles that only know A still answer with A. */
const HEARTBEAT = 'B' as const;
/** A lap this far off the learnt track length does not belong to that track. */
const TRACK_CHANGE_SHARE = 0.15;
/** Enough points for a 30-minute lap at 60 packets a second. */
const MAX_LAP_POINTS = 120000;

/** Live Gran Turismo 7 telemetry from a PlayStation in the same local network. */
export class Gt7Source implements TTelemetrySource {
	private socket: dgram.Socket | null = null;
	private heartbeatTimer: NodeJS.Timeout | null = null;
	private watchdogTimer: NodeJS.Timeout | null = null;
	private readonly normalizer = new Gt7Normalizer();
	private lapTracker = new LapTracker(null);
	private lastPacketAt = 0;
	private lastPacketId = -1;
	private isStreaming = false;
	private trackLength: number | null = null;
	private sessionId = `gt7-${Date.now()}`;

	constructor(
		private readonly sink: TSourceSink,
		private readonly options: TSourceOptions,
	) {}

	async start(): Promise<void> {
		const consoleIp = this.options.consoleIp?.trim();
		if (!consoleIp) {
			this.sink.status(
				'error',
				'Enter the PlayStation IP address (Settings → Network on the PS5).',
			);
			return;
		}

		this.emitSession();
		this.sink.status('connecting', `Waiting for packets from ${consoleIp}…`);

		const socket = dgram.createSocket('udp4');
		this.socket = socket;
		socket.on('message', message => this.handleMessage(message));
		socket.on('error', error => this.sink.status('error', `UDP error: ${error.message}`));
		await new Promise<void>((resolve, reject) => {
			socket.once('error', reject);
			socket.bind(GT7_RECEIVE_PORT, () => {
				socket.off('error', reject);
				resolve();
			});
		});

		const sendHeartbeat = (): void => {
			socket.send(GT7_HEARTBEATS[HEARTBEAT].byte, GT7_SEND_PORT, consoleIp);
		};
		sendHeartbeat();
		this.heartbeatTimer = setInterval(sendHeartbeat, GT7_HEARTBEAT_INTERVAL_MS);
		this.watchdogTimer = setInterval(() => this.checkSilence(consoleIp), 500);
	}

	stop(): void {
		if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
		if (this.watchdogTimer) clearInterval(this.watchdogTimer);
		this.socket?.close();
		this.socket = null;
	}

	/** Starts with a known track (an import learns it in a first pass). */
	presetTrack(path: TrackPath): void {
		this.setTrack(path);
	}

	get learntTrackLength(): number | null {
		return this.trackLength;
	}

	get learntTrackPath(): TrackPath | null {
		return this.trackPath;
	}

	private setTrack(path: TrackPath | null): void {
		this.trackPath = path;
		this.trackLength = path ? Math.round(path.length) : null;
		this.lapTracker = new LapTracker(this.trackLength);
		this.normalizer.setTrackPath(path);
	}

	/** Announces the session as it stands (the live source does it on start). */
	emitSession(): void {
		this.sink.session({
			sessionId: this.sessionId,
			source: 'gt7',
			title: 'Gran Turismo 7 (live)',
			track: null,
			driver: 'You',
			trackLength: this.trackLength,
			...this.meta,
			capabilities: {
				isLive: true,
				hasSteering: true,
				hasTyreTemps: true,
				hasTyreZones: false,
				hasBrakeTemps: false,
				hasTyreWear: false,
				hasFuel: true,
				hasSectors: this.trackLength !== null,
				hasOpponents: false,
				hasMeasuredG: false,
				hasWheelSpeeds: true,
				hasSuspension: true,
				hasYawRate: true,
				hasTcActivity: true,
				hasStabilityActivity: true,
				hasEngineTemps: true,
				hasBodySlip: true,
				hasAttitude: true,
				hasRoadPlane: true,
				hasRideHeight: true,
				hasClutch: true,
			},
		});
	}

	/** Car and race facts from the packet; the session is sent again when they change. */
	private meta: {
		carId: string | null;
		fuelCapacity: number | null;
		totalLaps: number | null;
		shiftRpm: number | null;
		rpmLimit: number | null;
	} = { carId: null, fuelCapacity: null, totalLaps: null, shiftRpm: null, rpmLimit: null };

	private updateMeta(packet: TGt7Packet): void {
		const next = {
			carId: packet.carCode > 0 ? `gt7:${packet.carCode}` : null,
			// Electric cars report 100 (a battery share), not litres.
			fuelCapacity: packet.fuelCapacity > 0 ? packet.fuelCapacity : null,
			totalLaps: packet.totalLaps > 0 ? packet.totalLaps : null,
			shiftRpm: packet.rpmAlertMin > 0 ? packet.rpmAlertMin : null,
			rpmLimit: packet.rpmLimiter > 0 ? packet.rpmLimiter : null,
		};
		const changed = (Object.keys(next) as (keyof typeof next)[]).some(
			key => next[key] !== this.meta[key],
		);
		if (changed) {
			// Another car is another session: its laps, track length and setup evidence must not
			// mix with the last car's (GT7 sends no event for leaving a race).
			const isNewCar =
				this.meta.carId !== null && next.carId !== null && next.carId !== this.meta.carId;
			if (isNewCar) this.resetSession();
			this.meta = next;
			this.emitSession();
		}
	}

	private handleMessage(message: Buffer): void {
		const plain = decryptGt7Any(new Uint8Array(message));
		if (!plain) return;
		this.handlePacket(parseGt7(plain), Date.now());
	}

	/**
	 * One decrypted packet, received at `receivedAtMs`. Live packets come from the socket; a
	 * recorder's packets.bin is fed through here too, so an imported GT7 session gets exactly
	 * the laps and lap times (GT7's own last-lap time) the live dashboard showed.
	 */
	handlePacket(packet: TGt7Packet, receivedAtMs: number): void {
		if (packet.packetId === this.lastPacketId) return;
		this.lastPacketId = packet.packetId;
		this.lastPacketAt = receivedAtMs;

		if (!this.isStreaming) {
			this.isStreaming = true;
			this.sink.status('streaming', null);
		}

		// A load in the middle of a lap that goes on with the same lap counter is a rewind: the
		// car is put back somewhere, so the lap was not driven as timed.
		if (packet.isLoading && packet.currentLap === this.rawLap && this.rawLap >= 1) {
			this.lapTracker.markInvalid();
			this.isLapClean = false;
		}

		const frame = this.normalizer.push(packet, this.lastPacketAt);
		if (!frame) return;
		this.updateMeta(packet);
		this.sink.frame(frame);
		if (this.normalizer.takeJump() && packet.currentLap === this.rawLap) {
			this.lapTracker.markInvalid();
			this.isLapClean = false;
		}

		const previousRaw = this.rawLap;
		const isLapChange = packet.currentLap !== previousRaw;
		// Only the counter going up by one means the car crossed the line. Back to 0 or to 1 is a
		// restart: the lap in progress was never finished, and its time so far is not a lap time.
		const isAdvance = isLapChange && previousRaw >= 1 && packet.currentLap === previousRaw + 1;
		const officialMs = isAdvance && packet.lastLapMs > 0 ? packet.lastLapMs : null;
		const lap = this.lapTracker.push(frame, officialMs, isLapChange && !isAdvance);
		if (lap && this.checkTrackChange(lap.lapTimeMs)) {
			this.resetSession();
			this.emitSession();
			this.lapTracker.push(frame);
		} else if (lap) {
			this.sink.lap(lap);
			// The track is learnt from the first lap driven from the line to the line without a
			// rewind: the first lap of a run starts wherever GT7 puts the car, not on the line.
			if (
				!this.trackPath &&
				this.isLapClean &&
				this.lapStartedOnLine &&
				lap.lapTimeMs >= MIN_LAP_MS
			) {
				const path = TrackPath.fromLap(this.lapPoints);
				if (path) {
					this.setTrack(path);
					this.lapTracker.push(frame);
					this.emitSession();
				}
			}
		}
		if (isLapChange) {
			this.rawLap = packet.currentLap;
			this.lapStartedOnLine = isAdvance;
			this.isLapClean = true;
			this.lapPoints = [];
		}
		if (!this.trackPath && this.lapPoints.length < MAX_LAP_POINTS) {
			this.lapPoints.push({ x: frame.x, z: frame.z });
		}
		this.lastLapDistance = frame.lapDistance;
	}

	private trackPath: TrackPath | null = null;
	/** GT7's own lap counter as the last packet had it. */
	private rawLap = -1;
	/** The lap in progress began by crossing the line (not by a start or a restart). */
	private lapStartedOnLine = false;
	/** No rewind or teleport in the lap in progress. */
	private isLapClean = true;
	/** Where the car went in the lap in progress, until the track is known. */
	private lapPoints: TPathPoint[] = [];
	private lastLapDistance: number | null = null;
	/** Laps in a row whose length did not match the learnt track length. */
	private lengthMismatches = 0;

	/** Forgets the car's laps and the track: a new car or a new track. */
	private resetSession(): void {
		this.sessionId = `gt7-${Date.now()}`;
		this.setTrack(null);
		this.lastLapDistance = null;
		this.lengthMismatches = 0;
		this.lapPoints = [];
	}

	/**
	 * Two full-length laps in a row that do not match the track length mean another track:
	 * GT7 does not say which track it is, so the length is learnt again in a new session.
	 */
	private checkTrackChange(lapTimeMs: number): boolean {
		const length = this.trackLength;
		const covered = this.lastLapDistance;
		if (!length || covered === null || lapTimeMs < MIN_LAP_MS) return false;
		const isOff = Math.abs(covered - length) > length * TRACK_CHANGE_SHARE;
		this.lengthMismatches = isOff ? this.lengthMismatches + 1 : 0;
		return this.lengthMismatches >= 2;
	}

	private checkSilence(consoleIp: string): void {
		if (this.isStreaming && Date.now() - this.lastPacketAt > GT7_SILENCE_TIMEOUT_MS) {
			this.isStreaming = false;
			this.sink.status(
				'connecting',
				`No packets from ${consoleIp}. Is GT7 running and on track?`,
			);
		}
	}
}
