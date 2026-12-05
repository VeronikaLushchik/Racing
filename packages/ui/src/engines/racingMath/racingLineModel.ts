import type { TLapRecord } from '../../modules/telemetry/lapTypings';

/*
 * The road and the driving lines on it. No source sends track limits, so the road is estimated
 * from the laps themselves: the centre is the mean path of the clean laps (they share a distance
 * grid), and at each point the road is as wide as the laps spread plus a margin, never narrower
 * than a typical circuit. Each lap's line is then its signed distance from that centre along
 * the right-hand normal: + right of the centre in the direction of travel, − left.
 */

/** Half the narrowest road drawn, m (a 12 m circuit). */
export const ROAD_MIN_HALF_WIDTH_M = 6;
/** Space kept between the widest lap and the edge, m. */
export const ROAD_MARGIN_M = 1.5;
/** Window the road width is smoothed over, m. */
const WIDTH_SMOOTHING_M = 60;
/** Points either side used for the direction of travel. */
const NORMAL_SPAN = 4;

export interface TRoad {
	/** Laps the road was built from. */
	laps: number;
	step: number;
	centreX: Float32Array;
	centreZ: Float32Array;
	/** Right-hand unit normal at each point. */
	normalX: Float32Array;
	normalZ: Float32Array;
	halfWidth: Float32Array;
	leftX: Float32Array;
	leftZ: Float32Array;
	rightX: Float32Array;
	rightZ: Float32Array;
}

const usableLaps = (records: TLapRecord[]): TLapRecord[] => {
	const clean = records.filter(record => record.isValid && !record.isPitLap);
	const pool = clean.length > 0 ? clean : records;
	if (pool.length === 0) return [];
	const longest = Math.max(...pool.map(record => record.distance.length));
	// Laps much shorter than the rest (cut short, restarts) would shift the grid.
	return pool.filter(record => record.distance.length >= 0.97 * longest);
};

/**
 * Right-hand normal of a path in X/Z. The map draws Z downwards, so this is the driver's right:
 * travelling +X, right is +Z.
 */
const normals = (x: Float32Array, z: Float32Array): [Float32Array, Float32Array] => {
	const n = x.length;
	const nx = new Float32Array(n);
	const nz = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		const a = Math.max(0, i - NORMAL_SPAN);
		const b = Math.min(n - 1, i + NORMAL_SPAN);
		const dx = x[b] - x[a];
		const dz = z[b] - z[a];
		const length = Math.hypot(dx, dz) || 1;
		nx[i] = -dz / length;
		nz[i] = dx / length;
	}
	return [nx, nz];
};

/** Signed distance of a path from the road centre, m (+ right, − left). */
export const lateralOffset = (path: Pick<TLapRecord, 'channels'>, road: TRoad): Float32Array => {
	const n = Math.min(path.channels.x.length, road.centreX.length);
	const offsets = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		offsets[i] =
			(path.channels.x[i] - road.centreX[i]) * road.normalX[i] +
			(path.channels.z[i] - road.centreZ[i]) * road.normalZ[i];
	}
	return offsets;
};

/** The estimated road under the laps; null without a lap. */
export const buildRoad = (records: TLapRecord[]): TRoad | null => {
	const laps = usableLaps(records);
	if (laps.length === 0) return null;
	const n = Math.min(...laps.map(record => record.distance.length));
	if (n < 2 * NORMAL_SPAN + 2) return null;
	const step = laps[0].step;

	const centreX = new Float32Array(n);
	const centreZ = new Float32Array(n);
	laps.forEach(record => {
		for (let i = 0; i < n; i += 1) {
			centreX[i] += record.channels.x[i] / laps.length;
			centreZ[i] += record.channels.z[i] / laps.length;
		}
	});
	const [normalX, normalZ] = normals(centreX, centreZ);
	const partial: TRoad = {
		laps: laps.length,
		step,
		centreX,
		centreZ,
		normalX,
		normalZ,
		halfWidth: new Float32Array(n),
		leftX: new Float32Array(n),
		leftZ: new Float32Array(n),
		rightX: new Float32Array(n),
		rightZ: new Float32Array(n),
	};

	const spread = new Float32Array(n);
	laps.forEach(record => {
		lateralOffset(record, partial).forEach((offset, i) => {
			spread[i] = Math.max(spread[i], Math.abs(offset));
		});
	});
	const radius = Math.max(1, Math.round(WIDTH_SMOOTHING_M / 2 / step));
	for (let i = 0; i < n; i += 1) {
		let widest = 0;
		for (let j = i - radius; j <= i + radius; j += 1) {
			widest = Math.max(widest, spread[(j + n) % n]);
		}
		const half = Math.max(ROAD_MIN_HALF_WIDTH_M, widest + ROAD_MARGIN_M);
		partial.halfWidth[i] = half;
		partial.leftX[i] = centreX[i] - normalX[i] * half;
		partial.leftZ[i] = centreZ[i] - normalZ[i] * half;
		partial.rightX[i] = centreX[i] + normalX[i] * half;
		partial.rightZ[i] = centreZ[i] + normalZ[i] * half;
	}
	return partial;
};

export interface TLineDifference {
	/** Distance where the two lines are furthest apart, m. */
	distance: number;
	/** Lap minus reference offset there, m (+ right of the reference line). */
	gapM: number;
}

/**
 * Where the lap's line is furthest from the reference line, one place per stretch of `windowM`
 * metres, at least `minGapM` apart; strongest first.
 */
export const lineDifferences = (
	lap: Float32Array,
	reference: Float32Array,
	step: number,
	minGapM = 1.5,
	windowM = 150,
	limit = 6,
): TLineDifference[] => {
	const n = Math.min(lap.length, reference.length);
	const found: TLineDifference[] = [];
	const window = Math.max(1, Math.round(windowM / step));
	for (let start = 0; start < n; start += window) {
		let bestIndex = -1;
		let bestGap = 0;
		for (let i = start; i < Math.min(n, start + window); i += 1) {
			const gap = lap[i] - reference[i];
			if (Math.abs(gap) > Math.abs(bestGap)) {
				bestGap = gap;
				bestIndex = i;
			}
		}
		if (bestIndex >= 0 && Math.abs(bestGap) >= minGapM) {
			found.push({ distance: bestIndex * step, gapM: bestGap });
		}
	}
	return found.sort((a, b) => Math.abs(b.gapM) - Math.abs(a.gapM)).slice(0, limit);
};
