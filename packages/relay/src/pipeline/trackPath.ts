/*
 * The racing line of one clean lap, used to measure how far round the lap a car is from where it
 * is, not from how far it has driven. A distance integrated from speed only works when the lap
 * starts on the line: GT7 starts the first lap of a run wherever the start is (on Vlad's track
 * 120 m past the line), and a rewind or a reset moves the car without driving there. Either one
 * shifts every brake point of that lap against the other laps.
 */

/** Points of the path, m apart. */
export const TRACK_PATH_STEP_M = 2;
/** A car further than this from the path is off it (another track, a teleport), m. */
const MAX_OFFSET_M = 25;
/** Points searched behind and ahead of the last match. */
const SEARCH_BEHIND = 5;
const SEARCH_AHEAD = 60;

export interface TPathPoint {
	x: number;
	z: number;
}

export interface TPathMatch {
	/** Distance from the line along the path, m. */
	distance: number;
	/** How far the car is from the path, m. */
	offsetM: number;
	index: number;
}

export class TrackPath {
	private constructor(
		private readonly xs: Float64Array,
		private readonly zs: Float64Array,
		/** Length of the lap: the path plus the gap that closes it at the line, m. */
		readonly length: number,
	) {}

	/**
	 * The path of a lap driven from the line to the line again, resampled every
	 * TRACK_PATH_STEP_M. Null when the points do not make a lap.
	 */
	static fromLap(points: TPathPoint[]): TrackPath | null {
		if (points.length < 50) return null;
		const cumulative = [0];
		for (let i = 1; i < points.length; i += 1) {
			const step = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
			cumulative.push(cumulative[i - 1] + step);
		}
		const driven = cumulative[cumulative.length - 1];
		const last = points[points.length - 1];
		const gap = Math.hypot(last.x - points[0].x, last.z - points[0].z);
		// A lap ends where it started: a big gap means it was cut short or joined midway.
		if (driven < 400 || gap > MAX_OFFSET_M) return null;
		const count = Math.floor(driven / TRACK_PATH_STEP_M) + 1;
		const xs = new Float64Array(count);
		const zs = new Float64Array(count);
		let j = 0;
		for (let i = 0; i < count; i += 1) {
			const s = i * TRACK_PATH_STEP_M;
			while (j < cumulative.length - 2 && cumulative[j + 1] < s) j += 1;
			const span = cumulative[j + 1] - cumulative[j];
			const k = span > 0 ? Math.min(1, (s - cumulative[j]) / span) : 0;
			xs[i] = points[j].x + (points[j + 1].x - points[j].x) * k;
			zs[i] = points[j].z + (points[j + 1].z - points[j].z) * k;
		}
		return new TrackPath(xs, zs, driven + gap);
	}

	/**
	 * Where (x, z) is along the lap. `hint` is the index of the last match: the search stays
	 * near it, so a car that passes close to another part of the track keeps its place. Without
	 * a hint, or when the car is far from the path near the hint, the whole path is searched.
	 */
	locate(x: number, z: number, hint: number | null): TPathMatch {
		if (hint !== null) {
			const near = this.nearest(
				x,
				z,
				Math.max(0, hint - SEARCH_BEHIND),
				Math.min(this.xs.length - 1, hint + SEARCH_AHEAD),
			);
			if (near.offsetM <= MAX_OFFSET_M) return near;
		}
		return this.nearest(x, z, 0, this.xs.length - 1);
	}

	get pointCount(): number {
		return this.xs.length;
	}

	private nearest(x: number, z: number, from: number, to: number): TPathMatch {
		let best = from;
		let bestD2 = Infinity;
		for (let i = from; i <= to; i += 1) {
			const d2 = (this.xs[i] - x) ** 2 + (this.zs[i] - z) ** 2;
			if (d2 < bestD2) {
				bestD2 = d2;
				best = i;
			}
		}
		// Between this point and its better neighbour, so the distance does not step by 2 m.
		const next = best + 1 < this.xs.length ? best + 1 : best;
		const segX = this.xs[next] - this.xs[best];
		const segZ = this.zs[next] - this.zs[best];
		const segLength2 = segX * segX + segZ * segZ;
		const k =
			segLength2 > 0
				? Math.max(
						0,
						Math.min(
							1,
							((x - this.xs[best]) * segX + (z - this.zs[best]) * segZ) / segLength2,
						),
					)
				: 0;
		return {
			distance: (best + k) * TRACK_PATH_STEP_M,
			offsetM: Math.sqrt(bestD2),
			index: best,
		};
	}
}
