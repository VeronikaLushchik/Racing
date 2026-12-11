import { TWheelTuple } from '@racing/shared';

export const LAP_CHANNELS = [
	'timeMs',
	'speed',
	'throttle',
	'brake',
	'gear',
	'rpm',
	'gLat',
	'x',
	'z',
] as const;

export type TLapChannel = (typeof LAP_CHANNELS)[number];

/** A completed lap resampled onto a fixed distance grid, the base for analysis and strategy. */
export interface TLapRecord {
	lap: number;
	lapTimeMs: number;
	sectorsMs: number[];
	isValid: boolean;
	isPitLap: boolean;
	/** Run partly behind a safety car, VSC or red flag (and so invalid for pace). */
	isNeutralised?: boolean;
	compound: string | null;
	/** Grid step, m. */
	step: number;
	/** Factor the measured distance was stretched by to match the track length (1 = untouched). */
	distanceScale: number;
	/** Distance of each grid point, m. */
	distance: Float32Array;
	/**
	 * Stretches of the lap with no frames, [from, to] in m on the grid: the recording lost them,
	 * and the grid there is drawn straight across. Corner analysis skips a corner that has one.
	 */
	holes?: [number, number][];
	channels: Record<TLapChannel, Float32Array>;
	/** Mean tyre temperature over the lap, °C. */
	tyreTempAvg: TWheelTuple<number> | null;
	/** Tyre wear (0..1) when the lap ended. */
	tyreWearEnd: TWheelTuple<number> | null;
	fuelStart: number | null;
	fuelEnd: number | null;
}
