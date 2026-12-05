import type { TWheelTuple } from '@racing/shared';

/*
 * What a data logger on a real car adds to the demo: tyre loads and slip angles. Loads come from
 * the weight, the downforce and the load the car moves from wheel to wheel when it brakes,
 * accelerates and corners. Slip angles come from a Magic Formula tyre per axle, read backwards:
 * the side force an axle must make (its share of mass × lateral acceleration) over the load it
 * carries gives the friction it uses, and the tyre curve gives the slip angle for it.
 */

const G = 9.81;
/** GT3 car with driver, empty tank, kg. */
const DRY_MASS_KG = 1300;
const FUEL_KG_PER_L = 0.75;
/** Share of the static weight on the front axle (also b/L, the front share of side force). */
export const FRONT_WEIGHT_SHARE = 0.47;
/** Downforce as a share of the weight per (m/s)², the same as the grip gain of the demo track. */
const DOWNFORCE_PER_V2 = 0.00007;
/** Share of the downforce on the front axle. */
const AERO_BALANCE_FRONT = 0.42;
const COG_HEIGHT_M = 0.45;
const WHEELBASE_M = 2.7;
const TRACK_WIDTH_M = 1.62;
/** Share of the lateral load transfer the front axle takes (front roll stiffness share). */
export const LLTD_FRONT = 0.56;
/** Magic Formula shape factor: a slick tyre. */
const SHAPE_C = 1.9;
/** Slip angle at peak side force, ° (front, rear). */
export const PEAK_SLIP_DEG: [number, number] = [7, 6];

export interface TChassisInput {
	/** m/s */
	speed: number;
	gLat: number;
	gLong: number;
	fuelL: number;
}

/** Vertical load on each tyre, N (FL, FR, RL, RR). Right-hand corners load the left side. */
export const tyreLoads = (input: TChassisInput): TWheelTuple<number> => {
	const mass = DRY_MASS_KG + input.fuelL * FUEL_KG_PER_L;
	const weight = mass * G;
	const downforce = weight * DOWNFORCE_PER_V2 * input.speed * input.speed;
	const longTransfer = (mass * input.gLong * G * COG_HEIGHT_M) / WHEELBASE_M;
	const latTransfer = (mass * input.gLat * G * COG_HEIGHT_M) / TRACK_WIDTH_M;
	const front = weight * FRONT_WEIGHT_SHARE + downforce * AERO_BALANCE_FRONT - longTransfer;
	const rear =
		weight * (1 - FRONT_WEIGHT_SHARE) + downforce * (1 - AERO_BALANCE_FRONT) + longTransfer;
	const frontShift = latTransfer * LLTD_FRONT;
	const rearShift = latTransfer * (1 - LLTD_FRONT);
	return [
		front / 2 + frontShift,
		front / 2 - frontShift,
		rear / 2 + rearShift,
		rear / 2 - rearShift,
	].map(load => Math.max(50, load)) as TWheelTuple<number>;
};

/** Slip angle that makes friction `mu` on a tyre with peak `peakMu`, °; past the peak: sliding. */
export const slipForFriction = (mu: number, peakMu: number, peakSlipDeg: number): number => {
	const b = Math.tan(Math.PI / (2 * SHAPE_C)) / peakSlipDeg;
	const used = Math.abs(mu) / peakMu;
	const slip =
		used >= 0.995
			? peakSlipDeg * (1 + 4 * (used - 0.995))
			: Math.tan(Math.asin(used) / SHAPE_C) / b;
	return Math.sign(mu) * slip;
};

/**
 * Slip angles of the four tyres, °, positive in a right-hand corner. `extraFrontDeg` is the
 * understeer the demo car adds on top of the tyre curve (under braking, on worn fronts), so that
 * the steering, which already carries it, and the slip angles tell the same story.
 */
export const slipAngles = (
	input: TChassisInput,
	loads: TWheelTuple<number>,
	peakMu: [number, number],
	extraFrontDeg: number,
): TWheelTuple<number> => {
	const mass = DRY_MASS_KG + input.fuelL * FUEL_KG_PER_L;
	const side = mass * input.gLat * G;
	const frontMu = (side * FRONT_WEIGHT_SHARE) / (loads[0] + loads[1]);
	const rearMu = (side * (1 - FRONT_WEIGHT_SHARE)) / (loads[2] + loads[3]);
	const rear = slipForFriction(rearMu, peakMu[1], PEAK_SLIP_DEG[1]);
	const front =
		slipForFriction(frontMu, peakMu[0], PEAK_SLIP_DEG[0]) +
		Math.sign(input.gLat) * extraFrontDeg;
	// The loaded outside tyre runs a touch less slip than the inside one (toe, compliance).
	// gLat > 0 is a right-hander, where the left wheels are on the outside.
	const split = 0.04 * (Math.sign(input.gLat) || 1);
	return [front * (1 - split), front * (1 + split), rear * (1 - split), rear * (1 + split)].map(
		value => Number(value.toFixed(3)),
	) as TWheelTuple<number>;
};
