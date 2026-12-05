export type TTempState = 'cold' | 'optimal' | 'hot';

export const temperatureState = (
	value: number,
	window: { min: number; max: number },
): TTempState => {
	if (value < window.min) return 'cold';
	if (value > window.max) return 'hot';
	return 'optimal';
};

/** 0..1 position of a temperature on a scale that spans 30 °C beyond each edge of the window. */
export const temperatureRatio = (value: number, window: { min: number; max: number }): number => {
	const span = window.max - window.min;
	const low = window.min - span;
	const high = window.max + span;
	return Math.min(1, Math.max(0, (value - low) / (high - low)));
};

export type TSlipState = 'lock' | 'grip' | 'spin';

/** Below this the slip ratio is too noisy to mean anything, km/h. */
export const MIN_SLIP_SPEED_KMH = 20;
/** Slip ratio beyond which a wheel counts as locking or spinning. */
export const SLIP_THRESHOLD = 0.05;

/** (wheel − car) / car: negative when the wheel turns slower (locking), positive when faster. */
export const slipRatio = (wheelKmh: number, carKmh: number): number | null =>
	carKmh < MIN_SLIP_SPEED_KMH ? null : (wheelKmh - carKmh) / carKmh;

export const slipState = (ratio: number | null): TSlipState => {
	if (ratio === null) return 'grip';
	if (ratio <= -SLIP_THRESHOLD) return 'lock';
	if (ratio >= SLIP_THRESHOLD) return 'spin';
	return 'grip';
};

/** Oil pressure below this with the engine above IDLE_RPM is a warning, bar. */
export const OIL_PRESSURE_LOW_BAR = 1;
const IDLE_RPM = 2500;

/** 'cold' (too low: shown as a warning), 'optimal' otherwise. */
export const oilPressureState = (bar: number, rpm: number): TTempState =>
	rpm > IDLE_RPM && bar < OIL_PRESSURE_LOW_BAR ? 'cold' : 'optimal';

/** Body slip that means the car is sliding, not just turning, deg. */
export const SLIDE_DEG = 6;

export interface TBodyReading {
	key: string;
	text: string;
	state?: TTempState;
}

const degrees = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(1)}°`;

/** Attitude, road plane and condition values the frame carries, in display order. */
export const bodyReadings = (frame: {
	bodySlip?: number | null;
	roll?: number | null;
	pitch?: number | null;
	rideHeight?: number | null;
	roadGrade?: number | null;
	roadBank?: number | null;
	drs?: number | null;
	ersStore?: number | null;
	damage?: number | null;
}): TBodyReading[] => {
	const readings: TBodyReading[] = [];
	if (frame.bodySlip != null) {
		readings.push({
			key: 'slip',
			text: degrees(frame.bodySlip),
			state: Math.abs(frame.bodySlip) >= SLIDE_DEG ? 'hot' : 'optimal',
		});
	}
	if (frame.roll != null) readings.push({ key: 'roll', text: degrees(frame.roll) });
	if (frame.pitch != null) readings.push({ key: 'pitch', text: degrees(frame.pitch) });
	if (frame.rideHeight != null) {
		readings.push({ key: 'height', text: `${Math.round(frame.rideHeight * 1000)} mm` });
	}
	if (frame.roadGrade != null) readings.push({ key: 'grade', text: degrees(frame.roadGrade) });
	if (frame.roadBank != null) readings.push({ key: 'bank', text: degrees(frame.roadBank) });
	if (frame.drs != null) {
		readings.push({
			key: 'drs',
			text: frame.drs >= 2 ? 'OPEN' : frame.drs >= 1 ? 'ARMED' : '—',
			state: frame.drs >= 2 ? 'optimal' : undefined,
		});
	}
	if (frame.ersStore != null) {
		readings.push({ key: 'ers', text: `${Math.round(frame.ersStore * 100)}%` });
	}
	if (frame.damage != null) {
		readings.push({
			key: 'damage',
			text: `${Math.round(frame.damage * 100)}%`,
			state: frame.damage > 0.05 ? 'hot' : 'optimal',
		});
	}
	return readings;
};
