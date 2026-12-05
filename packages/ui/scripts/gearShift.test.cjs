const test = require('node:test');
const assert = require('node:assert/strict');

const { analyseShifts } = require('../.test-dist/ui/src/engines/racingMath/gearShiftModel');

const STEP = 2;

/** A lap on the 2 m grid from per-point gear, revs and throttle. */
const lap = (points, number = 1) => {
	const n = points.length;
	const channel = pick => Float32Array.from(points, pick);
	return {
		lap: number,
		lapTimeMs: 60000,
		step: STEP,
		distance: Float32Array.from({ length: n }, (_, i) => i * STEP),
		channels: {
			timeMs: new Float32Array(n),
			speed: new Float32Array(n),
			throttle: channel(p => p.throttle),
			brake: new Float32Array(n),
			gear: channel(p => p.gear),
			rpm: channel(p => p.rpm),
			gLat: new Float32Array(n),
			x: new Float32Array(n),
			z: new Float32Array(n),
		},
	};
};

/** Accelerates through the gears, shifting each time revs reach `shiftAt`. */
const run = (shiftAt, gears = 5, flatInTop = 0) => {
	const points = [];
	for (let gear = 1; gear <= gears; gear += 1) {
		for (let rpm = 4000; rpm <= shiftAt; rpm += 250) points.push({ gear, rpm, throttle: 1 });
	}
	for (let i = 0; i < flatInTop; i += 1) points.push({ gear: gears, rpm: 8800, throttle: 1 });
	return points;
};

const limits = { shiftRpm: 8200, rpmLimit: 8800 };

test('upshifts well before the shift light are early', () => {
	const result = analyseShifts([lap(run(6500))], [], limits);
	assert.equal(result.upshifts, 4);
	assert.equal(result.earlyShare, 1);
	assert.equal(result.topGearLimiterLaps, 0);
});

test('upshifts at the lights are not early', () => {
	const result = analyseShifts([lap(run(8250))], [], limits);
	assert.equal(result.earlyShare, 0);
	assert.ok(result.limiterShare < 0.05);
});

test('long limiter runs in top gear point to short gearing', () => {
	const result = analyseShifts([lap(run(8250, 5, 40))], [], limits);
	assert.equal(result.topGearLimiterLaps, 1);
	assert.ok(result.limiterShare > 0.2);
});

test('flat out at low revs after an apex flags the corner', () => {
	const points = [
		...Array.from({ length: 20 }, () => ({ gear: 4, rpm: 3000, throttle: 0 })),
		...Array.from({ length: 20 }, () => ({ gear: 4, rpm: 3500, throttle: 1 })),
	];
	const result = analyseShifts(
		[lap(points), lap(points, 2)],
		[{ number: 3, distance: 20 }],
		limits,
	);
	assert.deepEqual(result.highGearCorners, [3]);
});

test('without revs there is nothing to analyse', () => {
	const points = Array.from({ length: 10 }, () => ({ gear: 3, rpm: 0, throttle: 1 }));
	assert.equal(analyseShifts([lap(points)], [], null), null);
});
