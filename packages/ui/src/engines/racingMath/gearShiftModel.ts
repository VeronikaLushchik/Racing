import type { TLapRecord } from '../../modules/telemetry/lapTypings';

/** Throttle at or above this counts as flat out. */
const FULL_THROTTLE = 0.9;
/** An upshift below this share of the shift point is early. */
const EARLY_RATIO = 0.9;
/** Revs at or above this share of the limiter count as on the limiter. */
const LIMITER_RATIO = 0.985;
/** When the source gives no limiter, the shift light is taken this far below the highest revs. */
const SHIFT_FROM_MAX = 0.94;
/** On the limiter in top gear for this long, m, means the gearing is too short. */
const TOP_GEAR_LIMITER_M = 40;
/** How far after the apex the driver is expected to be back on full throttle, m. */
const EXIT_WINDOW_M = 80;
/** Full throttle on the exit below this share of the shift point: the gear is too high. */
const LUGGING_RATIO = 0.55;
/** Grid points looked back at for the revs before an upshift. */
const PEAK_LOOKBACK = 3;

export interface TEngineLimits {
	/** Where the shift lights start, rpm (GT7 sends it); null to infer. */
	shiftRpm: number | null;
	/** Rev limiter, rpm; null to infer. */
	rpmLimit: number | null;
}

export interface TShiftAnalysis {
	/** The source gave the limiter; otherwise it is estimated and limiter findings are skipped. */
	hasLimits: boolean;
	shiftRpm: number;
	rpmLimit: number;
	/** Full-throttle upshifts over the laps compared. */
	upshifts: number;
	/** Mean revs just before a full-throttle upshift. */
	meanUpshiftRpm: number | null;
	/** Share of full-throttle upshifts made before EARLY_RATIO × the shift point. */
	earlyShare: number;
	/** Share of the full-throttle distance spent on the limiter. */
	limiterShare: number;
	/** Laps on the limiter in top gear for longer than TOP_GEAR_LIMITER_M. */
	topGearLimiterLaps: number;
	/** Corners (numbers) whose exit is usually driven flat out at low revs. */
	highGearCorners: number[];
}

const percentile = (values: number[], share: number): number => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
};

/** Shift point and limiter from the session, or estimated from the highest revs seen. */
const resolveLimits = (records: TLapRecord[], limits: TEngineLimits | null) => {
	const peaks = records.map(record => record.channels.rpm.reduce((a, b) => Math.max(a, b), 0));
	const observed = peaks.length ? percentile(peaks, 0.5) : 0;
	const rpmLimit = limits?.rpmLimit ?? (observed > 0 ? observed : null);
	if (!rpmLimit) {
		return null;
	}
	const shiftRpm = limits?.shiftRpm ?? rpmLimit * SHIFT_FROM_MAX;
	return {
		rpmLimit,
		shiftRpm: Math.min(shiftRpm, rpmLimit),
		hasLimits: Boolean(limits?.rpmLimit),
	};
};

/**
 * Gear changes and revs: early or late upshifts, time on the limiter, gearing too short for the
 * straight, and corners left in too high a gear. Gear and revs come from the distance grid, so
 * a change shows as one step of the rounded gear between two grid points.
 */
export const analyseShifts = (
	records: TLapRecord[],
	cornerApexes: { number: number; distance: number }[],
	limits: TEngineLimits | null,
): TShiftAnalysis | null => {
	const laps = records.filter(record => record.channels.rpm?.some(rpm => rpm > 0));
	const resolved = resolveLimits(laps, limits);
	if (!resolved || laps.length === 0) {
		return null;
	}
	const { shiftRpm, rpmLimit, hasLimits } = resolved;

	const upshiftRpms: number[] = [];
	let flatPoints = 0;
	let limiterPoints = 0;
	let topGearLimiterLaps = 0;
	const lowExitVotes = new Map<number, number>();

	laps.forEach(record => {
		const { gear, rpm, throttle } = record.channels;
		const gears = Array.from(gear, value => Math.round(value));
		const topGear = gears.reduce((a, b) => Math.max(a, b), 0);
		let topLimiterRun = 0;
		let longestTopLimiter = 0;

		for (let i = 0; i < gears.length; i += 1) {
			const isFlat = throttle[i] >= FULL_THROTTLE;
			const isOnLimiter = rpm[i] >= rpmLimit * LIMITER_RATIO;
			if (isFlat) {
				flatPoints += 1;
				if (isOnLimiter) limiterPoints += 1;
			}
			topLimiterRun = isFlat && isOnLimiter && gears[i] === topGear ? topLimiterRun + 1 : 0;
			longestTopLimiter = Math.max(longestTopLimiter, topLimiterRun);

			if (
				i > 0 &&
				gears[i - 1] >= 1 &&
				gears[i] === gears[i - 1] + 1 &&
				throttle[i - 1] >= FULL_THROTTLE
			) {
				let peak = 0;
				for (let k = Math.max(0, i - PEAK_LOOKBACK); k < i; k += 1)
					peak = Math.max(peak, rpm[k]);
				upshiftRpms.push(peak);
			}
		}
		if (topGear > 1 && longestTopLimiter * record.step >= TOP_GEAR_LIMITER_M) {
			topGearLimiterLaps += 1;
		}

		cornerApexes.forEach(corner => {
			const start = Math.round(corner.distance / record.step);
			const end = Math.min(gears.length, start + Math.round(EXIT_WINDOW_M / record.step));
			for (let i = Math.max(0, start); i < end; i += 1) {
				if (throttle[i] >= FULL_THROTTLE) {
					if (gears[i] >= 2 && rpm[i] < shiftRpm * LUGGING_RATIO) {
						lowExitVotes.set(corner.number, (lowExitVotes.get(corner.number) ?? 0) + 1);
					}
					return;
				}
			}
		});
	});

	const early = upshiftRpms.filter(value => value < shiftRpm * EARLY_RATIO).length;
	const majority = laps.length / 2;
	return {
		hasLimits,
		shiftRpm,
		rpmLimit,
		upshifts: upshiftRpms.length,
		meanUpshiftRpm: upshiftRpms.length
			? upshiftRpms.reduce((sum, value) => sum + value, 0) / upshiftRpms.length
			: null,
		earlyShare: upshiftRpms.length ? early / upshiftRpms.length : 0,
		limiterShare: flatPoints ? limiterPoints / flatPoints : 0,
		topGearLimiterLaps,
		highGearCorners: cornerApexes
			.filter(corner => (lowExitVotes.get(corner.number) ?? 0) > majority)
			.map(corner => corner.number),
	};
};
