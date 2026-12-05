const test = require('node:test');
const assert = require('node:assert/strict');

const {
	buildRoad,
	lateralOffset,
	lineDifferences,
	ROAD_MIN_HALF_WIDTH_M,
	ROAD_MAX_HALF_WIDTH_M,
	widenRoad,
	widenPath,
	displayFactor,
} = require('../.test-dist/ui/src/engines/racingMath/racingLineModel');

/** A lap around a circle of radius 200 m, `offset` metres outside the centre line. */
const circleLap = (lap, offset = 0, extra = {}) => {
	const n = 600;
	const x = new Float32Array(n);
	const z = new Float32Array(n);
	for (let i = 0; i < n; i += 1) {
		const angle = (2 * Math.PI * i) / n;
		const radius = 200 + (typeof offset === 'function' ? offset(i) : offset);
		x[i] = radius * Math.cos(angle);
		z[i] = radius * Math.sin(angle);
	}
	return {
		lap,
		lapTimeMs: 90000,
		sectorsMs: [],
		isValid: true,
		isPitLap: false,
		compound: null,
		step: 2,
		distanceScale: 1,
		distance: new Float32Array(n).map((_, i) => i * 2),
		channels: { x, z },
		tyreTempAvg: null,
		tyreWearEnd: null,
		fuelStart: null,
		fuelEnd: null,
		...extra,
	};
};

test('one lap: road of the minimum width around it', () => {
	const road = buildRoad([circleLap(1)]);
	assert.equal(road.laps, 1);
	road.halfWidth.forEach(half => assert.equal(half, ROAD_MIN_HALF_WIDTH_M));
	const edge = Math.hypot(road.rightX[0] - road.leftX[0], road.rightZ[0] - road.leftZ[0]);
	assert.ok(Math.abs(edge - 2 * ROAD_MIN_HALF_WIDTH_M) < 0.01);
});

test('the road widens where the laps spread and skips pit laps', () => {
	const road = buildRoad([
		circleLap(1, 6),
		circleLap(2, -6),
		circleLap(3, 40, { isPitLap: true }),
	]);
	assert.equal(road.laps, 2);
	road.halfWidth.forEach(half => assert.ok(half >= 7.4 && half <= 7.6));
});

test('offsets are signed and differences found', () => {
	const road = buildRoad([circleLap(1, 0), circleLap(2, 0)]);
	// Angle growing in X/Z with Z drawn downwards: a left-hand circle, outside is on the left.
	const wide = lateralOffset(circleLap(3, 3), road);
	const tight = lateralOffset(circleLap(4, -3), road);
	assert.ok(Math.abs(wide[100] + 3) < 0.05);
	assert.ok(Math.abs(tight[100] - 3) < 0.05);
	const gap = lateralOffset(
		circleLap(5, i => (i > 200 && i < 220 ? 4 : 0)),
		road,
	);
	const found = lineDifferences(gap, new Float32Array(gap.length), 2);
	assert.equal(found.length, 1);
	assert.ok(found[0].distance > 400 && found[0].distance < 440);
	assert.ok(Math.abs(found[0].gapM + 4) < 0.1);
});

test('a lap through the pit lane does not shape or widen the road', () => {
	const pit = circleLap(4, i => (i < 80 ? -25 : 0));
	const road = buildRoad([circleLap(1), circleLap(2, 1), circleLap(3, -1), pit]);
	assert.equal(road.laps, 3);
	road.halfWidth.forEach(half => assert.ok(half <= ROAD_MAX_HALF_WIDTH_M));
	assert.ok(road.halfWidth[40] < 8, String(road.halfWidth[40]));
});

test('the widened road keeps each line at the same share of its width', () => {
	const road = buildRoad([circleLap(1, 3), circleLap(2, -3)]);
	const factor = displayFactor(road, 0.3);
	assert.ok(factor > 1);
	const display = widenRoad(road, factor);
	const outside = circleLap(1, 3);
	const [x, z] = widenPath(outside.channels.x, outside.channels.z, display);
	for (const i of [0, 150, 300]) {
		const real = lateralOffset(outside, road)[i] / road.halfWidth[i];
		const shown =
			((x[i] - road.centreX[i]) * road.normalX[i] +
				(z[i] - road.centreZ[i]) * road.normalZ[i]) /
			display.road.halfWidth[i];
		assert.ok(Math.abs(real - shown) < 1e-3, `${real} vs ${shown}`);
	}
	// A 200 m radius circle: the widened inner edge stays clear of the centre of the circle.
	display.road.halfWidth.forEach(half => assert.ok(half < 200));
});
