/** Wheel order used everywhere: front-left, front-right, rear-left, rear-right. */
export type TWheelTuple<T> = [T, T, T, T];

/** Tyre tread zones (inside, middle, outside), °C. */
export interface TTyreZones {
	inner: number;
	middle: number;
	outer: number;
}

/**
 * One normalized telemetry sample. Every source (GT7, F1 historical data, mock, replay)
 * is converted to this shape on the relay, so the UI never knows which game produced it.
 * Fields a source cannot provide are `null`; see `TSourceCapabilities`.
 */
export interface TTelemetryFrame {
	/** Session clock, ms since the source started. */
	t: number;
	lap: number;
	/** Time since the current lap started, ms. */
	lapTimeMs: number;
	/** Distance travelled since the start of the lap, m. */
	lapDistance: number;
	/** km/h */
	speed: number;
	rpm: number;
	/** -1 reverse, 0 neutral, 1..8 */
	gear: number;
	/** 0..1 */
	throttle: number;
	/** 0..1 */
	brake: number;
	/** -1 (full left) .. 1 (full right) */
	steer: number | null;
	/** Lateral acceleration, G (positive = to the right). */
	gLat: number;
	/** Longitudinal acceleration, G (positive = accelerating). */
	gLong: number;
	/** World position, m (X/Z is the ground plane). */
	x: number;
	z: number;
	/** Average tyre temperature, °C. */
	tyreTemps: TWheelTuple<number> | null;
	tyreZones: TWheelTuple<TTyreZones> | null;
	brakeTemps: TWheelTuple<number> | null;
	/** Tyre wear 0 (new) .. 1 (gone). */
	tyreWear: TWheelTuple<number> | null;
	/** Litres. */
	fuel: number | null;
	position: number | null;
	/** Road speed of each wheel, km/h. Above the car speed: wheelspin; below: locking. */
	wheelSpeeds?: TWheelTuple<number> | null;
	/** Suspension height of each wheel, m (smaller = more compressed). */
	suspension?: TWheelTuple<number> | null;
	/** Coolant temperature, °C. */
	waterTemp?: number | null;
	/** Engine oil temperature, °C. */
	oilTemp?: number | null;
	/**
	 * Yaw rate, °/s, positive turning right (same sign as `gLat`: in a steady corner
	 * yawRate = gLat·g / v).
	 */
	yawRate?: number | null;
	/** Slip angle of each tyre, °; the sign is the source's, models use the size. */
	slipAngles?: TWheelTuple<number> | null;
	/** Vertical load on each tyre, N. */
	tyreLoads?: TWheelTuple<number> | null;
	/**
	 * Driver aids at work now, 0–1 (1 = intervening; a source with only on/off sends 0 or 1):
	 * ABS releasing the brakes, traction control cutting power, stability control (GT7 ASM)
	 * braking single wheels. Null when the source does not say.
	 */
	absActive?: number | null;
	tcActive?: number | null;
	stabilityActive?: number | null;
	/**
	 * Body slip angle β, °: the angle from where the car points to where it travels, + when the
	 * car travels to the right of its nose (the nose points left of the path, as in a slide in a
	 * right-hander). Needs the body heading and velocity (GT7); null otherwise.
	 */
	bodySlip?: number | null;
	/** Body attitude, °: roll + when the car leans right, pitch + nose up. */
	roll?: number | null;
	pitch?: number | null;
	/** Road under the car, °: grade + uphill, bank + when the road rises to the left. */
	roadGrade?: number | null;
	roadBank?: number | null;
	/** Height of the body above the road, m (GT7). */
	rideHeight?: number | null;
	/** 0..1 clutch pedal. */
	clutch?: number | null;
	/** Gear the game suggests now (GT7; null when it shows none). */
	suggestedGear?: number | null;
	/** Turbo boost, bar above atmospheric; oil pressure, bar. */
	boost?: number | null;
	oilPressure?: number | null;
	/** DRS: 0 closed, 1 available (in a zone, within a second), 2 open. */
	drs?: number | null;
	/** Tyre pressure of each tyre, kPa. */
	tyrePressures?: TWheelTuple<number> | null;
	/** Brake bias, share of braking on the front axle, 0..1. */
	brakeBias?: number | null;
	/** Hybrid battery charge, 0..1. */
	ersStore?: number | null;
	/** Body damage, 0 (none) .. 1. */
	damage?: number | null;
	/** Race control state now (OpenF1); null when the source does not say. */
	trackStatus?: TTrackStatus | null;
}

/** Green running, a yellow flag, safety car, virtual safety car or red flag. */
export type TTrackStatus = 'green' | 'yellow' | 'sc' | 'vsc' | 'red';

export interface TLapSummary {
	lap: number;
	lapTimeMs: number;
	sectorsMs: number[];
	isValid: boolean;
	isPitLap: boolean;
	compound: string | null;
	/** Part of the lap ran under a safety car, VSC or red flag: not a pace lap. */
	isNeutralised?: boolean;
}

export interface TFieldEntry {
	id: string;
	name: string;
	position: number;
	lap: number;
	/** Seconds behind the leader; null for the leader or when unknown. */
	gapToLeaderS: number | null;
	/** Seconds to the car ahead. */
	intervalS: number | null;
	compound: string | null;
	tyreAgeLaps: number | null;
	isPlayer: boolean;
}

export type TSourceKind = 'mock' | 'gt7' | 'f1' | 'replay';

export interface TSourceCapabilities {
	isLive: boolean;
	hasSteering: boolean;
	hasTyreTemps: boolean;
	hasTyreZones: boolean;
	hasBrakeTemps: boolean;
	hasTyreWear: boolean;
	hasFuel: boolean;
	hasSectors: boolean;
	hasOpponents: boolean;
	/** Real G-sensor data; false when G is derived from speed/yaw. */
	hasMeasuredG: boolean;
	hasWheelSpeeds?: boolean;
	hasSuspension?: boolean;
	hasEngineTemps?: boolean;
	/** Yaw rate is measured (gyro), not derived. */
	hasYawRate?: boolean;
	/** Tyre slip angles and vertical loads: enough for the tyre model. */
	hasSlipAngles?: boolean;
	hasTyreLoads?: boolean;
	/** The source says when ABS, traction control or stability control intervene. */
	hasAbsActivity?: boolean;
	hasTcActivity?: boolean;
	hasStabilityActivity?: boolean;
	/** Body slip angle and attitude from heading and velocity; road grade and bank. */
	hasBodySlip?: boolean;
	hasAttitude?: boolean;
	hasRoadPlane?: boolean;
	hasRideHeight?: boolean;
	hasClutch?: boolean;
	hasDrs?: boolean;
	hasTyrePressures?: boolean;
	hasTrackStatus?: boolean;
	/** The source reports weather (`weather` messages). GT7 does not: the driver enters it. */
	hasWeather?: boolean;
}

/**
 * Track conditions at one moment. OpenF1 reports them about once a minute; the demo source
 * makes them up; GT7 has none, so the UI asks the driver instead.
 */
export interface TWeatherSample {
	/** Session clock, ms (same clock as `TTelemetryFrame.t`). */
	t: number;
	/** °C */
	airTempC: number;
	/** °C */
	trackTempC: number;
	/** Relative humidity, %. */
	humidity: number | null;
	/** Air pressure, hPa. */
	pressureHpa: number | null;
	/** Rain is falling. */
	isRaining: boolean;
	/** m/s */
	windSpeedMs: number | null;
	/** Direction the wind comes from, degrees (0 = north). */
	windDirectionDeg: number | null;
}

export interface TSessionInfo {
	sessionId: string;
	source: TSourceKind;
	title: string;
	track: string | null;
	driver: string | null;
	trackLength: number | null;
	capabilities: TSourceCapabilities;
	/** Car the source names (GT7 car code as text, a recorder's car name); null when unknown. */
	carId?: string | null;
	/** Fuel tank, litres; race length, laps (0 or null for a timed race or unknown). */
	fuelCapacity?: number | null;
	totalLaps?: number | null;
	/** Engine: shift light and rev limit, rpm. */
	shiftRpm?: number | null;
	rpmLimit?: number | null;
}
