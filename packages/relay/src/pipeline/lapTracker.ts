import { TLapSummary, TTelemetryFrame } from '@racing/shared';

/** No circuit is lapped faster than this, ms: a shorter "lap" is a restart or a reset. */
export const MIN_LAP_MS = 20000;
/** No circuit is shorter than this, m. */
export const MIN_LAP_M = 400;
/** A lap that starts further than this past the line was not timed from the line, m. */
export const MAX_START_GAP_M = 50;
/** The most a recording hole over the line can hide: 5 s at 250 km/h, m. */
export const MAX_LINE_HOLE_M = 350;
/**
 * Share of the track length a lap has to cover. GT7's standing or rolling start begins 3% short
 * of a lap on Vlad's track (3 800 of 3 918 m), so the bar sits above that.
 */
export const FULL_LAP_SHARE = 0.98;

/**
 * Builds lap summaries for sources that only stream frames (GT7, mock).
 * Sectors are split by distance into `sectorCount` equal parts when the track length is known.
 */
export class LapTracker {
	private currentLap = -1;
	private lastFrame: TTelemetryFrame | null = null;
	private sectorStarts: number[] = [];
	private hasPitted = false;
	private isCut = false;
	private lapStartDistance = 0;

	constructor(
		private readonly trackLength: number | null,
		private readonly sectorCount = 3,
	) {}

	markPit(): void {
		this.hasPitted = true;
	}

	/** The current lap broke the track limits: it is timed but does not count. */
	markInvalid(): void {
		this.isCut = true;
	}

	/**
	 * Feeds a frame; returns the summary of the lap that just ended, if any. `isAbandoned` says
	 * the lap counter moved without the car crossing the line (a restart): that lap was never
	 * finished, so it has no time and no summary.
	 */
	push(
		frame: TTelemetryFrame,
		lastLapTimeMs?: number | null,
		isAbandoned = false,
	): TLapSummary | null {
		const previous = this.lastFrame;
		this.lastFrame = frame;

		if (this.currentLap === -1) {
			this.startLap(frame);
			return null;
		}

		if (frame.lap !== this.currentLap && isAbandoned) {
			this.startLap(frame);
			return null;
		}

		if (frame.lap !== this.currentLap && previous) {
			const lapTimeMs =
				lastLapTimeMs && lastLapTimeMs > 0 ? lastLapTimeMs : previous.lapTimeMs;
			// Lap 0 is the run to the line before the first timed lap; it is not a lap.
			const summary = this.currentLap > 0 ? this.finishLap(previous, lapTimeMs) : null;
			this.startLap(frame, this.isLineInHole(previous, frame));
			return summary;
		}

		this.trackSectors(frame);
		return null;
	}

	/**
	 * The recording lost the packets over the line (a hole of 1–2 s on Vlad's recorder): the
	 * previous lap ran to its end and the next one picks up a little past the line. The lap
	 * was still driven from the line, and GT7 times it, so it is not a lap started on the move.
	 */
	private isLineInHole(previous: TTelemetryFrame, frame: TTelemetryFrame): boolean {
		return (
			this.trackLength !== null &&
			frame.lap === this.currentLap + 1 &&
			previous.lapDistance >= this.trackLength * FULL_LAP_SHARE &&
			frame.lapDistance <= MAX_LINE_HOLE_M
		);
	}

	private startLap(frame: TTelemetryFrame, isFromLine = false): void {
		this.currentLap = frame.lap;
		this.lapStartDistance = isFromLine ? 0 : frame.lapDistance;
		this.sectorStarts = [0];
		this.hasPitted = false;
		this.isCut = false;
	}

	private trackSectors(frame: TTelemetryFrame): void {
		if (!this.trackLength) return;
		const sectorLength = this.trackLength / this.sectorCount;
		const sectorIndex = Math.min(
			this.sectorCount - 1,
			Math.floor(frame.lapDistance / sectorLength),
		);
		while (this.sectorStarts.length <= sectorIndex) {
			this.sectorStarts.push(frame.lapTimeMs);
		}
	}

	private finishLap(lastFrame: TTelemetryFrame, lapTimeMs: number): TLapSummary {
		const sectorsMs: number[] = [];
		if (this.trackLength && this.sectorStarts.length === this.sectorCount) {
			const bounds = [...this.sectorStarts, lapTimeMs];
			for (let i = 0; i < this.sectorCount; i += 1) {
				sectorsMs.push(bounds[i + 1] - bounds[i]);
			}
		}
		// A lap counts only if we saw it from the line to the line again. Without a track
		// length, at least it has to be long enough to be a lap at all.
		const covered = lastFrame.lapDistance - this.lapStartDistance;
		const isLongEnough = lapTimeMs >= MIN_LAP_MS && covered >= MIN_LAP_M;
		const isComplete = this.trackLength
			? isLongEnough &&
				this.lapStartDistance <= MAX_START_GAP_M &&
				lastFrame.lapDistance >= this.trackLength * FULL_LAP_SHARE &&
				covered >= this.trackLength * FULL_LAP_SHARE
			: isLongEnough;

		return {
			lap: this.currentLap,
			lapTimeMs: Math.round(lapTimeMs),
			sectorsMs: sectorsMs.map(Math.round),
			isValid: isComplete && !this.hasPitted && !this.isCut,
			isPitLap: this.hasPitted,
			compound: null,
		};
	}
}
