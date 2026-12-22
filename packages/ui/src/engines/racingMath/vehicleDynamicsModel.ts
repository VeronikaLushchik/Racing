import type { TTelemetryFrame } from '@racing/shared';

/*
 * Vehicle models that grow with the data. Every source with steering and lateral G gets the
 * steady-state bicycle model of the setup advisor. On top of it:
 *
 * Dynamic bicycle model (yaw rate). Between two samples the yaw rate moves towards what the
 * steering asks for: ṙ = (g·δ − r) / τ. Regressing ṙ on r and δ, ṙ = p·r + q·δ, gives the yaw
 * response time τ = −1/p, one per speed band. A long τ is a lazy car on turn-in. With a real
 * G sensor the sideslip rate β̇ = a_y/v − r shows the rear stepping out: the car rotates faster
 * than its path bends. GT7 derives lateral G from the same gyro, so there β̇ is always zero and
 * the model only uses τ.
 *
 * Roll and pitch (suspension). Height difference left to right per G is the roll of each axle,
 * height change per G of braking or acceleration the pitch. Travel alone cannot split the load
 * transfer between the axles: a stiff chassis rolls the same angle at both ends, whatever the
 * springs. That split needs tyre loads.
 *
 * Tyre model (slip angles + tyre loads, full data). With loads the static weight W and the front
 * share f come from slow, straight driving (ΣFz = W + k·v², front: f·W + k_f·v²). In a steady
 * corner each axle carries its share of the side force, F_y,front = f·W·a_y/g, so the friction it
 * uses is μ = F_y / F_z,axle. Fitting a Magic Formula μ = D·sin(C·atan(B·α)) (C = 1.9, slick)
 * against the axle slip angle gives the peak friction D and the slip angle of the peak per axle;
 * the axle that runs past its peak more often is the one that limits the car. The real
 * understeer gradient is the slope of α_front − α_rear against lateral G, and the lateral load
 * transfer distribution (LLTD) is the front share of the load moved per G.
 */

const G = 9.81;
const RAD_TO_DEG = 180 / Math.PI;

/** 'motion': no steering (GT7), so only what the car's motion shows: body slip, attitude. */
export type TModelLevel = 'motion' | 'steering' | 'dynamic' | 'full';

/** Samples kept per buffer: a few minutes at 60 Hz. */
const BUFFER_SIZE = 6000;
/** Accepted gap between two frames for derivatives, s. */
const DT_RANGE: [number, number] = [0.008, 0.06];
const MIN_SPEED_KMH = 40;
/** Corner samples for the sideslip rate and the tyre model. */
const CORNER_G = 0.5;
const TYRE_MIN_G = 0.3;
/** Rear stepping out: the car yaws this much faster than its path, °/s. */
export const SNAP_DPS = 2;
/** Yaw response time that counts as a lazy turn-in, s. */
export const LAZY_TAU_S = 0.2;
/** Roll gradient that counts as soft, ° per G; front dive per G of braking that counts as soft, mm. */
export const SOFT_ROLL_DEG = 1.2;
export const SOFT_PITCH_MM = 25;
/** Rear stepping out, measured: body slip against the turn this far beyond mid-corner, °. */
export const SNAP_BETA_DEG = 3;
/** CG to rear axle for the rear slip angle from β: half a typical wheelbase, m. */
const REAR_ARM_M = 1.35;
/** A platform fit this far the wrong way (the body rising with speed) is noise, mm. */
const PLATFORM_NOISE_MM = 1;
/** Track width used to turn height difference into roll angle, m. */
const TRACK_WIDTH_M = 1.6;
/** Magic Formula shape factor (slick tyre). */
export const SHAPE_C = 1.9;
/** Share of hard-corner samples past the peak that limits the car. */
export const PAST_PEAK_GAP = 0.1;

export const MIN_DYNAMICS_SAMPLES = {
	yaw: 300,
	sideslip: 300,
	roll: 300,
	pitch: 200,
	weight: 200,
	tyre: 300,
} as const;

export type TYawBand = 'slow' | 'fast';
export const YAW_BANDS: TYawBand[] = ['slow', 'fast'];
const YAW_BAND_KMH = 130;

/** Ring buffer of number tuples. */
class TupleBuffer {
	private readonly data: Float64Array;
	private index = 0;
	count = 0;

	constructor(private readonly width: number) {
		this.data = new Float64Array(BUFFER_SIZE * width);
	}

	push(...values: number[]): void {
		this.data.set(values, this.index * this.width);
		this.index = (this.index + 1) % BUFFER_SIZE;
		this.count = Math.min(BUFFER_SIZE, this.count + 1);
	}

	/** Calls `fn` with each row; the row array is reused, so copy what must outlive the call. */
	forEach(fn: (row: Float64Array) => void): void {
		const row = new Float64Array(this.width);
		for (let i = 0; i < this.count; i += 1) {
			for (let j = 0; j < this.width; j += 1) row[j] = this.data[i * this.width + j];
			fn(row);
		}
	}

	clear(): void {
		this.index = 0;
		this.count = 0;
	}
}

/** Least squares y = a + b·x; null without spread in x. */
export const fitLine = (
	buffer: TupleBuffer,
	xIndex: number,
	yIndex: number,
): { a: number; b: number; n: number } | null => {
	let n = 0;
	let sx = 0;
	let sy = 0;
	let sxx = 0;
	let sxy = 0;
	buffer.forEach(row => {
		const x = row[xIndex];
		const y = row[yIndex];
		n += 1;
		sx += x;
		sy += y;
		sxx += x * x;
		sxy += x * y;
	});
	const det = n * sxx - sx * sx;
	if (n < 3 || det <= 1e-9 * n * n) return null;
	const b = (n * sxy - sx * sy) / det;
	return { a: (sy - b * sx) / n, b, n };
};

/**
 * Least squares y = c₀ + Σ cᵢ·xᵢ over the rows of a buffer (normal equations, Gauss–Jordan).
 * Returns the coefficients [c₀, c₁, …], or null when the regressors do not vary.
 */
export const fitLinear = (
	buffer: TupleBuffer,
	yIndex: number,
	xIndices: number[],
): { coef: number[]; n: number } | null => {
	const k = xIndices.length + 1;
	const ata = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0));
	let n = 0;
	const x = new Array<number>(k).fill(1);
	buffer.forEach(row => {
		xIndices.forEach((index, i) => {
			x[i + 1] = row[index];
		});
		const y = row[yIndex];
		n += 1;
		for (let i = 0; i < k; i += 1) {
			for (let j = 0; j < k; j += 1) ata[i][j] += x[i] * x[j];
			ata[i][k] += x[i] * y;
		}
	});
	if (n <= k) return null;
	for (let col = 0; col < k; col += 1) {
		let pivot = col;
		for (let r = col + 1; r < k; r += 1) {
			if (Math.abs(ata[r][col]) > Math.abs(ata[pivot][col])) pivot = r;
		}
		if (Math.abs(ata[pivot][col]) < 1e-12 * Math.max(1, Math.abs(ata[col][col]))) return null;
		[ata[col], ata[pivot]] = [ata[pivot], ata[col]];
		for (let r = 0; r < k; r += 1) {
			if (r === col) continue;
			const factor = ata[r][col] / ata[col][col];
			for (let c = col; c <= k; c += 1) ata[r][c] -= factor * ata[col][c];
		}
	}
	const coef = ata.map((row, i) => row[k] / row[i]);
	return coef.every(Number.isFinite) ? { coef, n } : null;
};

/** Magic Formula friction at slip angle `alpha` (°). */
export const magicFormula = (alpha: number, d: number, peakSlipDeg: number): number => {
	const b = Math.tan(Math.PI / (2 * SHAPE_C)) / peakSlipDeg;
	return d * Math.sin(SHAPE_C * Math.atan(b * alpha));
};

export interface TTyreCurve {
	samples: number;
	/** Peak friction coefficient. */
	peakMu: number;
	/** Slip angle at the peak, °. */
	peakSlipDeg: number;
	/** Share of hard-corner samples past the peak. */
	pastPeakShare: number;
	/** Root mean square error of the fit, friction units. */
	rms: number;
}

/**
 * Fits μ = D·sin(C·atan(B·α)) to (α, μ) pairs: a grid over the peak slip angle, with D solved
 * in closed form for each (D = Σμ·s / Σs², s the shape).
 */
export const fitTyreCurve = (all: [number, number][]): TTyreCurve | null => {
	if (all.length < MIN_DYNAMICS_SAMPLES.tyre) return null;
	// A spread-out subset is plenty for two parameters and keeps the fit quick.
	const stride = Math.max(1, Math.floor(all.length / 1500));
	const points = stride > 1 ? all.filter((_, i) => i % stride === 0) : all;
	const tryPeak = (peak: number) => {
		let ms = 0;
		let ss = 0;
		const shapes = points.map(([alpha, mu]) => {
			const shape = magicFormula(alpha, 1, peak);
			ms += mu * shape;
			ss += shape * shape;
			return shape;
		});
		if (ss <= 0) return null;
		const d = ms / ss;
		let sse = 0;
		points.forEach(([, mu], i) => {
			const e = mu - d * shapes[i];
			sse += e * e;
		});
		return { d, peak, sse };
	};
	let best: { d: number; peak: number; sse: number } | null = null;
	const consider = (peak: number) => {
		const fit = tryPeak(peak);
		if (fit && (!best || fit.sse < best.sse)) best = fit;
	};
	for (let peak = 2; peak <= 16; peak += 0.5) consider(peak);
	const coarse = (best as { peak: number } | null)?.peak;
	if (coarse !== undefined) {
		for (let peak = coarse - 0.5; peak <= coarse + 0.5; peak += 0.05) {
			if (peak > 0.5) consider(peak);
		}
	}
	best = best as { d: number; peak: number; sse: number } | null;
	if (!best || best.d <= 0) return null;
	const hard = points.filter(([, mu]) => mu >= 0.6 * (best as { d: number }).d);
	const past = hard.filter(([alpha]) => alpha > (best as { peak: number }).peak).length;
	return {
		samples: all.length,
		peakMu: best.d,
		peakSlipDeg: Number(best.peak.toFixed(2)),
		pastPeakShare: hard.length ? past / hard.length : 0,
		rms: Math.sqrt(best.sse / points.length),
	};
};

export interface TYawResponse {
	samples: number;
	/** Yaw response time, s. */
	tauS: number;
}

export interface TDynamicsEvidence {
	level: TModelLevel;
	/** Yaw response time per speed band; null with too few samples or without yaw rate. */
	yaw: Record<TYawBand, TYawResponse | null>;
	/**
	 * Share of hard-corner samples with the rear stepping out, per phase. Measured from the body
	 * slip angle when the source sends one, else from yaw rate against a G sensor; null without.
	 */
	sideslip: {
		samples: number;
		entry: number;
		exit: number;
		isMeasured: boolean;
		/** Mean |body slip| in hard corners, °; null without a body slip angle. */
		meanBetaDeg: number | null;
	} | null;
	/** Body roll and pitch angles per G from the car's attitude (road slope taken out). */
	attitude: { samples: number; rollDegPerG: number; pitchDegPerG: number | null } | null;
	/** Aero platform: how far the body drops at 200 km/h from downforce, mm. */
	platform: { samples: number; dropAt200Mm: number } | null;
	/** Roll of each axle, ° per G (from suspension heights). */
	roll: { samples: number; frontDegPerG: number; rearDegPerG: number } | null;
	/** Front dive per G of braking and rear squat per G of acceleration, mm. */
	pitch: { samples: number; diveMmPerG: number; squatMmPerG: number } | null;
	/** Full data: weight, front share and aero. */
	weight: {
		samples: number;
		weightN: number;
		frontShare: number;
		/** Downforce at 200 km/h, N, and its front share; null when speed gives no spread. */
		downforce200N: number | null;
		aeroFrontShare: number | null;
	} | null;
	/** Full data: front share of the lateral load transfer. */
	lltdFront: number | null;
	/** Full data: understeer gradient from slip angles, ° per G. */
	slipGradientDegPerG: number | null;
	tyres: { front: TTyreCurve | null; rear: TTyreCurve | null } | null;
}

/** Collects what the dynamic and tyre models need from live frames. */
export class DynamicsCollector {
	/** Lateral G comes from a sensor, not from the gyro: sideslip is meaningful. */
	measuredG = false;

	private hasSteer = false;
	private hasYaw = false;
	private hasTyres = false;
	private last: { t: number; yaw: number; steer: number; speed: number } | null = null;
	/** ṙ, r, δ per yaw band. */
	private readonly yawCorrelators: Record<TYawBand, YawCorrelator> = {
		slow: new YawCorrelator(),
		fast: new YawCorrelator(),
	};
	private sideslip = { samples: 0, entry: 0, exit: 0 };
	/** Phase (0 entry, 1 mid, 2 exit) and body slip against the turn (°), hard corners. */
	private readonly betaRows = new TupleBuffer(2);
	private betaSum = 0;
	private betaCount = 0;
	/** gLat, body roll against the road (°). */
	private readonly attitudeRollRows = new TupleBuffer(2);
	/** gLong, body pitch against the road (°). */
	private readonly attitudePitchRows = new TupleBuffer(2);
	/** v², gLong, body height (m). */
	private readonly platformRows = new TupleBuffer(3);
	/** gLat, front height diff, rear height diff (m). */
	private readonly rollRows = new TupleBuffer(3);
	/** v², gLong, front height, rear height (m); v² takes the aero squat out of the pitch. */
	private readonly pitchRows = new TupleBuffer(4);
	/** v², gLong, ΣFz, front Fz: the sum does not move with load transfer, the front does. */
	private readonly weightRows = new TupleBuffer(4);
	/** gLat, front transfer, rear transfer (N). */
	private readonly transferRows = new TupleBuffer(3);
	/** |gLat|, front |α|, rear |α|, front Fz, rear Fz (steady corners). */
	private readonly cornerRows = new TupleBuffer(5);

	reset(): void {
		this.hasSteer = false;
		this.hasYaw = false;
		this.hasTyres = false;
		this.last = null;
		this.sideslip = { samples: 0, entry: 0, exit: 0 };
		this.betaSum = 0;
		this.betaCount = 0;
		YAW_BANDS.forEach(band => this.yawCorrelators[band].clear());
		[
			this.rollRows,
			this.pitchRows,
			this.weightRows,
			this.transferRows,
			this.cornerRows,
			this.attitudeRollRows,
			this.attitudePitchRows,
			this.platformRows,
			this.betaRows,
		].forEach(buffer => buffer.clear());
	}

	push(frame: TTelemetryFrame, phase: 'entry' | 'mid' | 'exit'): void {
		const speedMs = frame.speed / 3.6;
		const yaw = frame.yawRate ?? null;
		if (frame.steer !== null) this.hasSteer = true;

		if (yaw !== null && frame.steer !== null) {
			this.hasYaw = true;
			const previous = this.last;
			const dt = previous ? (frame.t - previous.t) / 1000 : 0;
			const isUsable =
				previous !== null &&
				frame.speed >= MIN_SPEED_KMH &&
				dt >= DT_RANGE[0] &&
				dt <= DT_RANGE[1];
			if (isUsable && previous) {
				// At a given lock the car yaws faster the faster it goes (r ≈ v·δ/L), and a speed
				// change alone moves the yaw rate at once. So the input is v·δ̇ and the output
				// ṙ − r·v̇/v = v·κ̇, the part of the yaw change the steering caused.
				const steerRate = (speedMs * (frame.steer - previous.steer)) / dt;
				const yawAccel =
					(yaw - previous.yaw) / dt - (yaw * (speedMs - previous.speed)) / (speedMs * dt);
				const band: TYawBand = frame.speed < YAW_BAND_KMH ? 'slow' : 'fast';
				YAW_BANDS.forEach(other => {
					if (other !== band) this.yawCorrelators[other].breakRun();
				});
				this.yawCorrelators[band].push(steerRate, yawAccel, dt);
			} else {
				YAW_BANDS.forEach(band => this.yawCorrelators[band].breakRun());
			}
			this.last = { t: frame.t, yaw, steer: frame.steer, speed: speedMs };

			if (this.measuredG && speedMs > 10 && Math.abs(frame.gLat) >= CORNER_G) {
				const pathYaw = ((frame.gLat * G) / speedMs) * RAD_TO_DEG;
				const stepOut = (yaw - pathYaw) * Math.sign(frame.gLat);
				this.sideslip.samples += 1;
				if (stepOut > SNAP_DPS && phase === 'entry') this.sideslip.entry += 1;
				if (stepOut > SNAP_DPS && phase === 'exit') this.sideslip.exit += 1;
			}
		}

		// β > 0 when the car travels to the right of its nose. Turning right (gLat > 0) at speed
		// the car travels to the outside of its nose (β < 0), so β·sign(gLat) going more
		// negative is the rear sliding out.
		// A car at the limit always runs some rear slip angle, so the step-out is judged against
		// the body slip the same car holds mid-corner (see summary).
		const beta = frame.bodySlip ?? null;
		if (beta !== null && speedMs > 10 && Math.abs(frame.gLat) >= CORNER_G) {
			const phaseCode = phase === 'entry' ? 0 : phase === 'mid' ? 1 : 2;
			// Slip angle at the rear axle: the geometry alone points the CG into the turn by
			// b·κ (more at low speed), which is not the rear letting go.
			const curvature = Math.abs((frame.gLat * G) / (speedMs * speedMs));
			const rearSlip = REAR_ARM_M * curvature * RAD_TO_DEG - beta * Math.sign(frame.gLat);
			this.betaRows.push(phaseCode, rearSlip);
			this.betaSum += Math.abs(beta);
			this.betaCount += 1;
		}

		if (frame.speed >= MIN_SPEED_KMH) {
			const bank = frame.roadBank ?? 0;
			const grade = frame.roadGrade ?? 0;
			if (frame.roll != null && Math.abs(frame.gLong) < 0.2) {
				this.attitudeRollRows.push(frame.gLat, frame.roll - bank);
			}
			if (frame.pitch != null && Math.abs(frame.gLat) < 0.3) {
				this.attitudePitchRows.push(frame.gLong, frame.pitch - grade);
			}
			// The four wheel heights first: GT7's body height rises with speed on real data,
			// which no downforce can do, while its wheel heights drop as they should.
			const susp = frame.suspension;
			const height = susp ? (susp[0] + susp[1] + susp[2] + susp[3]) / 4 : frame.rideHeight;
			if (height != null && Math.abs(frame.gLat) < 0.3) {
				this.platformRows.push(speedMs * speedMs, frame.gLong, height);
			}
		}

		const susp = frame.suspension;
		if (susp && frame.speed >= MIN_SPEED_KMH) {
			if (Math.abs(frame.gLong) < 0.2) {
				this.rollRows.push(frame.gLat, susp[0] - susp[1], susp[2] - susp[3]);
			}
			if (Math.abs(frame.gLat) < 0.3) {
				this.pitchRows.push(
					speedMs * speedMs,
					frame.gLong,
					(susp[0] + susp[1]) / 2,
					(susp[2] + susp[3]) / 2,
				);
			}
		}

		const loads = frame.tyreLoads;
		const slips = frame.slipAngles;
		if (loads) {
			const front = loads[0] + loads[1];
			const rear = loads[2] + loads[3];
			if (frame.speed > 20) {
				this.weightRows.push(speedMs * speedMs, frame.gLong, front + rear, front);
			}
			if (Math.abs(frame.gLong) < 0.2 && frame.speed >= MIN_SPEED_KMH) {
				this.transferRows.push(
					frame.gLat,
					(loads[0] - loads[1]) / 2,
					(loads[2] - loads[3]) / 2,
				);
			}
			if (
				slips &&
				Math.abs(frame.gLat) >= TYRE_MIN_G &&
				Math.abs(frame.gLong) < 0.3 &&
				frame.speed >= MIN_SPEED_KMH
			) {
				this.hasTyres = true;
				this.cornerRows.push(
					Math.abs(frame.gLat),
					(Math.abs(slips[0]) + Math.abs(slips[1])) / 2,
					(Math.abs(slips[2]) + Math.abs(slips[3])) / 2,
					front,
					rear,
				);
			}
		}
	}

	/** Share of entry and exit samples sliding further than the mid-corner body slip. */
	private betaStepOut(): { samples: number; entry: number; exit: number; meanBetaDeg: number } {
		const mid: number[] = [];
		const all: number[] = [];
		this.betaRows.forEach(row => {
			all.push(row[1]);
			if (row[0] === 1) mid.push(row[1]);
		});
		const pool = (mid.length >= 30 ? mid : all).sort((a, b) => a - b);
		const baseline = pool[Math.floor(pool.length / 2)];
		let entry = 0;
		let exit = 0;
		this.betaRows.forEach(row => {
			if (row[1] <= baseline + SNAP_BETA_DEG) return;
			if (row[0] === 0) entry += 1;
			if (row[0] === 2) exit += 1;
		});
		const samples = this.betaRows.count;
		return {
			samples,
			entry: entry / samples,
			exit: exit / samples,
			meanBetaDeg: this.betaSum / this.betaCount,
		};
	}

	summary(): TDynamicsEvidence {
		const yaw = YAW_BANDS.reduce(
			(acc, band) => {
				acc[band] = this.yawCorrelators[band].response();
				return acc;
			},
			{} as Record<TYawBand, TYawResponse | null>,
		);

		const rollFit = (index: number) => fitLine(this.rollRows, 0, index);
		const rollF = rollFit(1);
		const rollR = rollFit(2);
		const toDeg = (slopeM: number) => Math.atan(Math.abs(slopeM) / TRACK_WIDTH_M) * RAD_TO_DEG;
		const roll =
			rollF && rollR && rollF.n >= MIN_DYNAMICS_SAMPLES.roll
				? { samples: rollF.n, frontDegPerG: toDeg(rollF.b), rearDegPerG: toDeg(rollR.b) }
				: null;

		// Height = h₀ + a·v² + p·gLong: braking (negative G) lowers the front, so p_front > 0.
		const frontPitch = fitLinear(this.pitchRows, 2, [0, 1]);
		const rearPitch = fitLinear(this.pitchRows, 3, [0, 1]);
		const pitch =
			frontPitch && rearPitch && frontPitch.n >= MIN_DYNAMICS_SAMPLES.pitch
				? {
						samples: frontPitch.n,
						diveMmPerG: Math.max(0, frontPitch.coef[2] * 1000),
						squatMmPerG: Math.max(0, -rearPitch.coef[2] * 1000),
					}
				: null;

		// ΣFz = W + k·v²; front Fz = f·W + k_f·v² − (transfer)·gLong.
		const total = fitLinear(this.weightRows, 2, [0]);
		const frontLoad = fitLinear(this.weightRows, 3, [0, 1]);
		let weight: TDynamicsEvidence['weight'] = null;
		if (total && frontLoad && total.n >= MIN_DYNAMICS_SAMPLES.weight && total.coef[0] > 0) {
			const [w, k] = total.coef;
			const hasAero = k > 0 && k * 55 * 55 > 0.02 * w;
			const v200 = (200 / 3.6) ** 2;
			weight = {
				samples: total.n,
				weightN: w,
				frontShare: frontLoad.coef[0] / w,
				downforce200N: hasAero ? k * v200 : null,
				aeroFrontShare: hasAero ? frontLoad.coef[1] / k : null,
			};
		}

		const transferF = fitLine(this.transferRows, 0, 1);
		const transferR = fitLine(this.transferRows, 0, 2);
		const lltdFront =
			transferF &&
			transferR &&
			transferF.n >= MIN_DYNAMICS_SAMPLES.roll &&
			Math.abs(transferF.b) + Math.abs(transferR.b) > 0
				? Math.abs(transferF.b) / (Math.abs(transferF.b) + Math.abs(transferR.b))
				: null;

		let tyres: TDynamicsEvidence['tyres'] = null;
		let slipGradientDegPerG: number | null = null;
		if (this.hasTyres && weight) {
			const front: [number, number][] = [];
			const rear: [number, number][] = [];
			const balance = new TupleBuffer(2);
			const f = weight.frontShare;
			this.cornerRows.forEach(row => {
				const [gLat, alphaF, alphaR, loadF, loadR] = row;
				const side = weight ? weight.weightN * gLat : 0;
				front.push([alphaF, (side * f) / loadF]);
				rear.push([alphaR, (side * (1 - f)) / loadR]);
				balance.push(gLat, alphaF - alphaR);
			});
			tyres = { front: fitTyreCurve(front), rear: fitTyreCurve(rear) };
			const gradient = fitLine(balance, 0, 1);
			slipGradientDegPerG =
				gradient && gradient.n >= MIN_DYNAMICS_SAMPLES.tyre ? gradient.b : null;
		}

		const level: TModelLevel = this.hasTyres
			? 'full'
			: this.hasYaw
				? 'dynamic'
				: this.hasSteer
					? 'steering'
					: 'motion';
		// The measured body slip angle beats the yaw-rate estimate when the source sends it.
		const sideslip: TDynamicsEvidence['sideslip'] =
			this.betaRows.count > 0
				? { ...this.betaStepOut(), isMeasured: true }
				: this.measuredG && this.hasYaw && this.sideslip.samples > 0
					? {
							samples: this.sideslip.samples,
							entry: this.sideslip.entry / this.sideslip.samples,
							exit: this.sideslip.exit / this.sideslip.samples,
							isMeasured: false,
							meanBetaDeg: null,
						}
					: null;

		const attitudeRoll = fitLine(this.attitudeRollRows, 0, 1);
		const attitudePitch = fitLine(this.attitudePitchRows, 0, 1);
		const attitude =
			attitudeRoll && attitudeRoll.n >= MIN_DYNAMICS_SAMPLES.roll
				? {
						samples: attitudeRoll.n,
						rollDegPerG: Math.abs(attitudeRoll.b),
						pitchDegPerG:
							attitudePitch && attitudePitch.n >= MIN_DYNAMICS_SAMPLES.pitch
								? Math.abs(attitudePitch.b)
								: null,
					}
				: null;

		// Height = h₀ + a·v² + p·gLong: a·v² at 200 km/h is the drop from downforce.
		// Without braking and acceleration in the samples, height against v² alone.
		const platformFit = fitLinear(this.platformRows, 2, [0, 1]);
		const speedOnly = platformFit ? null : fitLine(this.platformRows, 0, 2);
		const aeroSlope = platformFit ? platformFit.coef[1] : (speedOnly?.b ?? null);
		const platformSamples = platformFit?.n ?? speedOnly?.n ?? 0;
		// A body that rises with speed is not downforce at work (GT7's rear rises 8–15 mm by
		// 200 km/h on real data): no platform figure rather than a "0 mm" that reads as stiff.
		const dropAt200Mm = aeroSlope === null ? null : -aeroSlope * (200 / 3.6) ** 2 * 1000;
		const platform =
			dropAt200Mm !== null &&
			dropAt200Mm >= -PLATFORM_NOISE_MM &&
			platformSamples >= MIN_DYNAMICS_SAMPLES.pitch
				? { samples: platformSamples, dropAt200Mm: Math.max(0, dropAt200Mm) }
				: null;

		return {
			level,
			yaw,
			sideslip,
			attitude,
			platform,
			roll,
			pitch,
			weight,
			lltdFront,
			slipGradientDegPerG,
			tyres,
		};
	}
}

/** Lags either side of the centre, samples (about 0.6 s at 60 Hz). */
const MAX_LAG = 36;
const WINDOW = 2 * MAX_LAG + 1;

/**
 * Cross-correlation of the steering rate (input) with the yaw response (output) at lags −K..K,
 * plus the autocorrelation of the input. For a linear system the cross-correlation is the
 * impulse response convolved with the input autocorrelation, c = h ∗ R. With a first-order lag,
 * h(j) = (1 − a)·aʲ and a = e^(−Δt/τ), so τ is the value whose predicted c fits the measured
 * one best (a grid over τ, the scale solved in closed form). Gains that change with speed only
 * scale c, which keeps the estimate steady where a regression on the gain would not.
 */
class YawCorrelator {
	private readonly input = new Float64Array(WINDOW);
	private readonly output = new Float64Array(WINDOW);
	private readonly cross = new Float64Array(WINDOW);
	private readonly auto = new Float64Array(WINDOW);
	private head = 0;
	private run = 0;
	private samples = 0;
	private dtSum = 0;

	push(input: number, output: number, dt: number): void {
		const newest = this.head;
		this.input[newest] = input;
		this.output[newest] = output;
		this.head = (this.head + 1) % WINDOW;
		this.run += 1;
		if (this.run < WINDOW) return;
		for (let m = 0; m < WINDOW; m += 1) {
			this.auto[m] += input * this.input[(newest - m + WINDOW) % WINDOW];
		}
		// The oldest sample of the window is t − 2K; the centre is t − K.
		const centre = (this.head + MAX_LAG) % WINDOW;
		const u = this.input[centre];
		for (let k = -MAX_LAG; k <= MAX_LAG; k += 1) {
			this.cross[k + MAX_LAG] += u * this.output[(centre + k + WINDOW) % WINDOW];
		}
		this.samples += 1;
		this.dtSum += dt;
	}

	breakRun(): void {
		this.run = 0;
	}

	clear(): void {
		this.cross.fill(0);
		this.auto.fill(0);
		this.run = 0;
		this.samples = 0;
		this.dtSum = 0;
	}

	response(): TYawResponse | null {
		if (this.samples < MIN_DYNAMICS_SAMPLES.yaw || this.auto[0] <= 0) return null;
		const dt = this.dtSum / this.samples;
		const autoAt = (lag: number): number =>
			Math.abs(lag) < WINDOW ? this.auto[Math.abs(lag)] : 0;
		let cc = 0;
		this.cross.forEach(value => {
			cc += value * value;
		});
		let best: { tauS: number; sse: number } | null = null;
		for (let tauS = 0.02; tauS <= 1; tauS += 0.005) {
			const a = Math.exp(-dt / tauS);
			let cp = 0;
			let pp = 0;
			// P(k) = Σⱼ (1 − a)·aʲ·R(k − j) = (1 − a)·R(k) + a·P(k − 1), from where R starts.
			let predicted = 0;
			for (let k = -2 * MAX_LAG - MAX_LAG; k <= MAX_LAG; k += 1) {
				predicted = (1 - a) * autoAt(k) + a * predicted;
				if (k < -MAX_LAG) continue;
				cp += this.cross[k + MAX_LAG] * predicted;
				pp += predicted * predicted;
			}
			if (pp <= 0 || cp <= 0) continue;
			const sse = cc - (cp * cp) / pp;
			if (!best || sse < best.sse) best = { tauS, sse };
		}
		return best ? { samples: this.samples, tauS: best.tauS } : null;
	}
}
