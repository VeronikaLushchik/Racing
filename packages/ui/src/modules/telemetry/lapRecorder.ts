import { TLapSummary, TTelemetryFrame, TWheelTuple } from '@racing/shared';

import {
	buildDistanceGrid,
	lapDistanceScale,
	resampleByDistance,
} from '~@engines/racingMath/distanceResampling';

import { LAP_CHANNELS, TLapChannel, TLapRecord } from './lapTypings';

export const LAP_GRID_STEP_M = 2;
const MIN_SAMPLE_GAP_M = 0.25;
/** A lap whose first sample is further than this from the line was joined mid-lap, m. */
const MAX_START_GAP_M = 50;
/**
 * Frames missing for longer than this, ms, are a hole: the resampling draws a straight line
 * through it, so apex speeds, brake points and G there are not measured. The lap is kept and the
 * hole is marked; corner analysis leaves out the corners a hole touches. It happens when the
 * page falls behind a fast replay, or when a recorder loses packets (Vlad's GT7 recording of
 * 2026-12-11 misses 1.1–2.1 s every 17 s, about 11% of every lap); OpenF1's ~4 Hz stays well
 * inside it.
 */
export const MAX_FRAME_GAP_MS = 1500;
/** A lap missing more than this share of its time is not analysed at all. */
export const MAX_HOLE_SHARE = 0.25;
/** A single hole longer than this, ms, hides a whole corner or more: the lap is not analysed. */
export const MAX_HOLE_MS = 5000;
/** Share of the drive time to the first frame the lap clock must show for a lap timed from the line. */
const HEAD_TIME_SHARE = 0.8;

/** Collects the frames of one lap and turns them into a `TLapRecord` when the lap ends. */
export class LapRecorder {
	private readonly distance: number[] = [];
	private readonly raw: Record<TLapChannel, number[]> = LAP_CHANNELS.reduce(
		(acc, channel) => ({ ...acc, [channel]: [] }),
		{} as Record<TLapChannel, number[]>,
	);
	private tyreTempSum: number[] | null = null;
	private tyreTempCount = 0;
	private tyreWearEnd: TWheelTuple<number> | null = null;
	private fuelStart: number | null = null;
	private fuelEnd: number | null = null;
	private lastFrameMs: number | null = null;
	private lastFrameDistance: number | null = null;
	/** Holes as [from, to] in measured distance, m, and their total time, ms. */
	private readonly holes: [number, number][] = [];
	private holeMs = 0;
	private longestHoleMs = 0;

	constructor(readonly lap: number) {}

	get sampleCount(): number {
		return this.distance.length;
	}

	push(frame: TTelemetryFrame): void {
		if (this.fuelStart === null) {
			this.fuelStart = frame.fuel;
		}
		this.fuelEnd = frame.fuel;
		if (this.lastFrameMs !== null && frame.lapTimeMs - this.lastFrameMs > MAX_FRAME_GAP_MS) {
			const gapMs = frame.lapTimeMs - this.lastFrameMs;
			this.holes.push([this.lastFrameDistance ?? 0, frame.lapDistance]);
			this.holeMs += gapMs;
			this.longestHoleMs = Math.max(this.longestHoleMs, gapMs);
		}
		this.lastFrameMs = frame.lapTimeMs;
		this.lastFrameDistance = frame.lapDistance;
		this.tyreWearEnd = frame.tyreWear;
		if (frame.tyreTemps) {
			this.tyreTempSum ??= [0, 0, 0, 0];
			frame.tyreTemps.forEach((value, i) => {
				(this.tyreTempSum as number[])[i] += value;
			});
			this.tyreTempCount += 1;
		}

		const last = this.distance[this.distance.length - 1];
		// Distance must grow strictly so the lap can be resampled.
		if (last !== undefined && frame.lapDistance < last + MIN_SAMPLE_GAP_M) {
			return;
		}
		this.distance.push(frame.lapDistance);
		this.raw.timeMs.push(frame.lapTimeMs);
		this.raw.speed.push(frame.speed);
		this.raw.throttle.push(frame.throttle);
		this.raw.brake.push(frame.brake);
		this.raw.gear.push(frame.gear);
		this.raw.rpm.push(frame.rpm);
		this.raw.gLat.push(frame.gLat);
		this.raw.x.push(frame.x);
		this.raw.z.push(frame.z);
	}

	/**
	 * Resamples the lap onto the distance grid. With `trackLength` the lap is first stretched to
	 * exactly that length, so laps with integrated distance (GT7) line up to the end.
	 */
	finish(summary: TLapSummary, trackLength: number | null = null): TLapRecord | null {
		if (this.distance.length < 10) return null;
		// The start of the lap missing. When the lap clock already ran for about as long as
		// the car needs to the first frame, the lap was timed from the line and the recording
		// lost the frames over it: that is a hole. A clock that starts at the first frame far
		// past the line is a lap joined late, which would line up wrongly with full ones.
		const headMs = this.raw.timeMs[0];
		const headDriveMs = (this.distance[0] / Math.max(this.raw.speed[0] / 3.6, 1)) * 1000;
		const isTimedFromLine = headMs >= headDriveMs * HEAD_TIME_SHARE;
		if (this.distance[0] > MAX_START_GAP_M && !isTimedFromLine) return null;
		const isHeadHole = headMs > MAX_FRAME_GAP_MS;
		const last = this.distance.length - 1;
		// The end of the lap missing counts as a hole too.
		const tailMs = summary.lapTimeMs - this.raw.timeMs[last];
		const isTailHole = tailMs > MAX_FRAME_GAP_MS;
		const holeMs = this.holeMs + (isHeadHole ? headMs : 0) + (isTailHole ? tailMs : 0);
		const longestMs = Math.max(
			this.longestHoleMs,
			isHeadHole ? headMs : 0,
			isTailHole ? tailMs : 0,
		);
		// Too much of the lap would be invented by the resampling.
		if (holeMs > summary.lapTimeMs * MAX_HOLE_SHARE || longestMs > MAX_HOLE_MS) {
			return null;
		}
		const scale = lapDistanceScale(
			{
				lastDistance: this.distance[last],
				lastTimeMs: this.raw.timeMs[last],
				lastSpeedKmh: this.raw.speed[last],
				lapTimeMs: summary.lapTimeMs,
			},
			trackLength,
		);
		const distance = scale === 1 ? this.distance : this.distance.map(d => d * scale);
		const grid = buildDistanceGrid(
			scale === 1 || !trackLength ? distance[last] : trackLength,
			LAP_GRID_STEP_M,
		);
		const channels = LAP_CHANNELS.reduce(
			(acc, channel) => ({
				...acc,
				[channel]: resampleByDistance(distance, this.raw[channel], grid),
			}),
			{} as Record<TLapChannel, Float32Array>,
		);
		this.extrapolateStartTime(distance, grid, channels.timeMs);
		this.extrapolateEndTime(distance, grid, channels.timeMs);
		const tyreTempAvg = this.tyreTempSum
			? (this.tyreTempSum.map(sum => sum / this.tyreTempCount) as TWheelTuple<number>)
			: null;

		const holes: [number, number][] = this.holes.map(([from, to]) => [
			from * scale,
			to * scale,
		]);
		if (isHeadHole) holes.unshift([0, distance[0]]);
		if (isTailHole) holes.push([distance[last], grid[grid.length - 1]]);

		return {
			...summary,
			step: LAP_GRID_STEP_M,
			distanceScale: scale,
			distance: grid,
			holes,
			channels,
			tyreTempAvg,
			tyreWearEnd: this.tyreWearEnd,
			fuelStart: this.fuelStart,
			fuelEnd: this.fuelEnd,
		};
	}

	/**
	 * The first frame of a lap arrives a little after the line, so grid points before it would
	 * copy its time. Extrapolating back at the first sample's speed puts 0 m at about 0 ms and
	 * keeps one frame of jitter out of the delta between two laps.
	 */
	private extrapolateStartTime(
		distance: number[],
		grid: Float32Array,
		timeMs: Float32Array,
	): void {
		const firstDistance = distance[0];
		const speedMs = this.raw.speed[0] / 3.6;
		if (speedMs <= 0) {
			return;
		}
		for (let i = 0; i < grid.length && grid[i] < firstDistance; i += 1) {
			timeMs[i] = Math.max(
				0,
				this.raw.timeMs[0] - ((firstDistance - grid[i]) / speedMs) * 1000,
			);
		}
	}

	/** Same at the line: grid points after the last sample would otherwise copy its time. */
	private extrapolateEndTime(distance: number[], grid: Float32Array, timeMs: Float32Array): void {
		const last = distance.length - 1;
		const lastDistance = distance[last];
		const speedMs = this.raw.speed[last] / 3.6;
		if (speedMs <= 0) {
			return;
		}
		for (let i = grid.length - 1; i >= 0 && grid[i] > lastDistance; i -= 1) {
			timeMs[i] = this.raw.timeMs[last] + ((grid[i] - lastDistance) / speedMs) * 1000;
		}
	}
}
