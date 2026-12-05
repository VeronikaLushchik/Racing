import type { TLapRecord } from '../../modules/telemetry/lapTypings';

/*
 * The road and the driving lines on it. No source sends track limits, so the road is estimated
 * from the laps themselves: the centre is the mean path of the clean laps (they share a distance
 * grid), and at each point the road is as wide as the laps spread plus a margin, never narrower
 * than a typical circuit. A lap that wanders far from the others (through the pit lane, off the
 * track) is left out of the centre, and one lap alone cannot widen the road. Each lap's line is then its signed distance from that centre along
 * the right-hand normal: + right of the centre in the direction of travel, − left.
 */

/** Half the narrowest road drawn, m (a 12 m circuit). */
export const ROAD_MIN_HALF_WIDTH_M = 6;
/** Space kept between the widest lap and the edge, m. */
export const ROAD_MARGIN_M = 1.5;
/** Half the widest road drawn, m (a 20 m pit straight). */
export const ROAD_MAX_HALF_WIDTH_M = 10;
/** A lap this far from the centre anywhere (pit lane, off track) does not shape the road, m. */
const OFF_ROAD_M = 12;
/** One lap may be at most this many times further out than the typical lap and still count. */
const SPREAD_OUTLIER_RATIO = 2.5;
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

const meanPath = (laps: TLapRecord[], n: number): [Float32Array, Float32Array] => {
	const x = new Float32Array(n);
	const z = new Float32Array(n);
	laps.forEach(record => {
		for (let i = 0; i < n; i += 1) {
			x[i] += record.channels.x[i] / laps.length;
			z[i] += record.channels.z[i] / laps.length;
		}
	});
	return [x, z];
};

/** Fills the edges of a road from its centre, normals and half widths. */
const withEdges = (road: TRoad): TRoad => {
	for (let i = 0; i < road.centreX.length; i += 1) {
		const half = road.halfWidth[i];
		road.leftX[i] = road.centreX[i] - road.normalX[i] * half;
		road.leftZ[i] = road.centreZ[i] - road.normalZ[i] * half;
		road.rightX[i] = road.centreX[i] + road.normalX[i] * half;
		road.rightZ[i] = road.centreZ[i] + road.normalZ[i] * half;
	}
	return road;
};

const emptyRoad = (
	laps: number,
	step: number,
	centreX: Float32Array,
	centreZ: Float32Array,
): TRoad => {
	const n = centreX.length;
	const [normalX, normalZ] = normals(centreX, centreZ);
	return {
		laps,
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
};

/**
 * How far out the laps go at one point: the widest lap, unless it is much further out than the
 * typical one (a single lap through the run-off or the pit entry does not widen the road).
 */
const robustSpread = (offsets: number[]): number => {
	const sorted = offsets.map(Math.abs).sort((a, b) => a - b);
	const typical = sorted[Math.floor((sorted.length - 1) / 2)];
	const limit = Math.max(ROAD_MIN_HALF_WIDTH_M - ROAD_MARGIN_M, SPREAD_OUTLIER_RATIO * typical);
	let widest = 0;
	sorted.forEach(value => {
		if (value <= limit) widest = value;
	});
	return widest;
};

/** The estimated road under the laps; null without a lap. */
export const buildRoad = (records: TLapRecord[]): TRoad | null => {
	let laps = usableLaps(records);
	if (laps.length === 0) return null;
	const n = Math.min(...laps.map(record => record.distance.length));
	if (n < 2 * NORMAL_SPAN + 2) return null;
	const step = laps[0].step;

	// First pass: drop laps that leave the others (pit lane, a spin into the run-off).
	const first = emptyRoad(laps.length, step, ...meanPath(laps, n));
	const onRoad = laps.filter(record =>
		lateralOffset(record, first).every(offset => Math.abs(offset) <= OFF_ROAD_M),
	);
	if (onRoad.length > 0 && onRoad.length < laps.length) laps = onRoad;
	const road = emptyRoad(laps.length, step, ...meanPath(laps, n));

	const offsets = laps.map(record => lateralOffset(record, road));
	const spread = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		spread[i] = robustSpread(offsets.map(lap => lap[i]));
	}
	const radius = Math.max(1, Math.round(WIDTH_SMOOTHING_M / 2 / step));
	for (let i = 0; i < n; i += 1) {
		let widest = 0;
		for (let j = i - radius; j <= i + radius; j += 1) {
			widest = Math.max(widest, spread[(j + n) % n]);
		}
		road.halfWidth[i] = Math.min(
			ROAD_MAX_HALF_WIDTH_M,
			Math.max(ROAD_MIN_HALF_WIDTH_M, widest + ROAD_MARGIN_M),
		);
	}
	return withEdges(road);
};

/** Road width drawn on the map at the whole-track view, px. */
export const ROAD_DISPLAY_PX = 24;
/** Most the road is widened for display. */
export const MAX_DISPLAY_FACTOR = 8;
/** A widened road keeps its inner edge this share of the corner radius from the centre. */
const INNER_EDGE_SHARE = 0.8;
/** Span the corner radius is measured over, m. */
const RADIUS_SPAN_M = 20;

/**
 * How much to widen the road so it is about ROAD_DISPLAY_PX wide at `pixelsPerMetre`: a 12 m road
 * on a 4 km circuit is three pixels, too thin to see a line on it.
 */
export const displayFactor = (road: TRoad, pixelsPerMetre: number): number => {
	let total = 0;
	road.halfWidth.forEach(half => {
		total += half;
	});
	const width = (2 * total) / Math.max(1, road.halfWidth.length);
	return Math.min(
		MAX_DISPLAY_FACTOR,
		Math.max(1, ROAD_DISPLAY_PX / Math.max(1e-6, width * pixelsPerMetre)),
	);
};

/** Corner radius along the centre line, m (Infinity on a straight). */
const cornerRadius = (road: TRoad): Float32Array => {
	const n = road.centreX.length;
	const span = Math.max(1, Math.round(RADIUS_SPAN_M / 2 / road.step));
	const radius = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		const a = (i - span + n) % n;
		const b = (i + span) % n;
		const turn = Math.abs(
			Math.atan2(
				road.normalX[a] * road.normalZ[b] - road.normalZ[a] * road.normalX[b],
				road.normalX[a] * road.normalX[b] + road.normalZ[a] * road.normalZ[b],
			),
		);
		radius[i] = turn > 1e-4 ? (2 * span * road.step) / turn : Infinity;
	}
	return radius;
};

export interface TDisplayRoad {
	road: TRoad;
	/** Widening at each point (lateral offsets are multiplied by it). */
	factor: Float32Array;
}

/**
 * The road widened `factor` times about its centre for the map, with each lap placed at the same
 * share of the road as on the real one, so the line stays readable. In tight corners the widening
 * is held back so the inner edge does not fold over itself.
 */
export const widenRoad = (road: TRoad, factor: number): TDisplayRoad => {
	const n = road.centreX.length;
	const radius = cornerRadius(road);
	const window = Math.max(1, Math.round(WIDTH_SMOOTHING_M / 2 / road.step));
	const scale = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		let tightest = Infinity;
		for (let j = i - window; j <= i + window; j += 1) {
			tightest = Math.min(tightest, radius[(j + n) % n]);
		}
		const half = road.halfWidth[i];
		const widened = Math.min(half * factor, INNER_EDGE_SHARE * tightest);
		scale[i] = Math.max(1, widened / half);
	}
	const wide: TRoad = {
		...road,
		halfWidth: road.halfWidth.map((half, i) => half * scale[i]),
		leftX: new Float32Array(n),
		leftZ: new Float32Array(n),
		rightX: new Float32Array(n),
		rightZ: new Float32Array(n),
	};
	return { road: withEdges(wide), factor: scale };
};

/** A lap's path on the widened road; points past the road grid stay where they are. */
export const widenPath = (
	x: ArrayLike<number>,
	z: ArrayLike<number>,
	display: TDisplayRoad,
): [Float32Array, Float32Array] => {
	const { road, factor } = display;
	const n = road.centreX.length;
	const outX = Float32Array.from(x);
	const outZ = Float32Array.from(z);
	for (let i = 0; i < Math.min(n, x.length); i += 1) {
		const offset =
			(x[i] - road.centreX[i]) * road.normalX[i] + (z[i] - road.centreZ[i]) * road.normalZ[i];
		const along = [x[i] - road.normalX[i] * offset, z[i] - road.normalZ[i] * offset];
		outX[i] = along[0] + road.normalX[i] * offset * factor[i];
		outZ[i] = along[1] + road.normalZ[i] * offset * factor[i];
	}
	return [outX, outZ];
};

/** Index of the road point nearest (x, z), searched around `hint` first. */
export const nearestRoadIndex = (road: TRoad, x: number, z: number, hint = -1): number => {
	const n = road.centreX.length;
	const distance = (i: number) => (road.centreX[i] - x) ** 2 + (road.centreZ[i] - z) ** 2;
	const search = (from: number, to: number): number => {
		let best = -1;
		let bestDistance = Infinity;
		for (let k = from; k <= to; k += 1) {
			const i = (k + n) % n;
			const d = distance(i);
			if (d < bestDistance) {
				bestDistance = d;
				best = i;
			}
		}
		return best;
	};
	if (hint >= 0) {
		const near = search(hint - 30, hint + 30);
		// Trust the local search only while the car is close to the road there.
		if (distance(near) <= (3 * ROAD_MAX_HALF_WIDTH_M) ** 2) return near;
	}
	return search(0, n - 1);
};

/** One point (the live car) moved onto the widened road. */
export const widenPoint = (
	display: TDisplayRoad,
	x: number,
	z: number,
	index: number,
): [number, number] => {
	const { road, factor } = display;
	const offset =
		(x - road.centreX[index]) * road.normalX[index] +
		(z - road.centreZ[index]) * road.normalZ[index];
	const shift = offset * (factor[index] - 1);
	return [x + road.normalX[index] * shift, z + road.normalZ[index] * shift];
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
