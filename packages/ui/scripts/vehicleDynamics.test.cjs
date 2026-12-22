const test = require('node:test');
const assert = require('node:assert/strict');

const {
	DynamicsCollector,
	fitTyreCurve,
	magicFormula,
} = require('../.test-dist/ui/src/engines/racingMath/vehicleDynamicsModel');

const G = 9.81;

const baseFrame = (t, extra) => ({
	t,
	lap: 1,
	lapTimeMs: t,
	lapDistance: 0,
	speed: 100,
	rpm: 6000,
	gear: 4,
	throttle: 0.3,
	brake: 0,
	steer: 0,
	gLat: 0,
	gLong: 0,
	x: 0,
	z: 0,
	tyreTemps: null,
	tyreZones: null,
	brakeTemps: null,
	tyreWear: null,
	fuel: null,
	position: null,
	...extra,
});

/** Random smooth steering, yaw following it with a first-order lag `tau`. */
const yawRun = (collector, tau, speedKmh, seconds = 60) => {
	const dt = 1 / 60;
	const v = speedKmh / 3.6;
	let steer = 0;
	let target = 0;
	let yaw = 0;
	let seed = 7;
	const random = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	for (let i = 0; i < seconds * 60; i += 1) {
		if (i % 20 === 0) target = (random() - 0.5) * 0.4;
		steer += (target - steer) * 0.15;
		const steady = ((v * steer * 0.3) / 2.7) * (180 / Math.PI);
		yaw += (steady - yaw) * (dt / tau);
		const gLat = ((yaw * Math.PI) / 180) * (v / G);
		collector.push(
			baseFrame(Math.round(i * dt * 1000), { speed: speedKmh, steer, yawRate: yaw, gLat }),
			'mid',
		);
	}
};

test('yaw response time follows a first-order lag', () => {
	[0.08, 0.15, 0.3].forEach(tau => {
		const collector = new DynamicsCollector();
		yawRun(collector, tau, 100);
		const response = collector.summary().yaw.slow;
		assert.ok(response, 'has a response');
		assert.ok(Math.abs(response.tauS - tau) < 0.3 * tau + 0.02, `τ ${response.tauS} vs ${tau}`);
	});
});

test('level grows with the data', () => {
	const collector = new DynamicsCollector();
	collector.push(baseFrame(0), 'mid');
	assert.equal(collector.summary().level, 'steering');
	collector.push(baseFrame(16, { yawRate: 1 }), 'mid');
	assert.equal(collector.summary().level, 'dynamic');
});

test('a source with no steering (GT7) is the motion level, not the steering one', () => {
	const collector = new DynamicsCollector();
	collector.push(baseFrame(0, { steer: null, yawRate: 1 }), 'mid');
	assert.equal(collector.summary().level, 'motion');
});

test('sideslip is only measured with a G sensor', () => {
	const run = measured => {
		const collector = new DynamicsCollector();
		collector.measuredG = measured;
		for (let i = 0; i < 400; i += 1) {
			const v = 100 / 3.6;
			const gLat = 1;
			const path = ((gLat * G) / v) * (180 / Math.PI);
			collector.push(
				baseFrame(i * 16, { gLat, throttle: 0.9, steer: 0.1, yawRate: path + 4 }),
				'exit',
			);
		}
		return collector.summary().sideslip;
	};
	assert.equal(run(false), null);
	assert.ok(run(true).exit > 0.9);
});

test('tyre curve fit recovers peak friction and slip angle', () => {
	const points = [];
	for (let i = 0; i < 600; i += 1) {
		const alpha = 0.5 + (i % 120) * 0.1;
		points.push([alpha, magicFormula(alpha, 1.6, 7) + ((i % 7) - 3) * 0.005]);
	}
	const curve = fitTyreCurve(points);
	assert.ok(Math.abs(curve.peakMu - 1.6) < 0.03);
	assert.ok(Math.abs(curve.peakSlipDeg - 7) < 0.3);
	assert.ok(curve.pastPeakShare > 0.3);
});

test('tyre loads give weight, aero balance and LLTD', () => {
	const collector = new DynamicsCollector();
	const weight = 13000;
	for (let i = 0; i < 2000; i += 1) {
		const v = 20 + (i % 50);
		const gLong = ((i % 13) - 6) / 10;
		const gLat = ((i % 17) - 8) / 8;
		const down = 0.5 * v * v;
		const front = 0.47 * weight + 0.4 * down - 2000 * gLong;
		const rear = weight + down - front;
		const lat = 3500 * gLat;
		const loads = [
			front / 2 + 0.6 * lat,
			front / 2 - 0.6 * lat,
			rear / 2 + 0.4 * lat,
			rear / 2 - 0.4 * lat,
		];
		collector.push(baseFrame(i * 16, { speed: v * 3.6, gLat, gLong, tyreLoads: loads }), 'mid');
	}
	const summary = collector.summary();
	assert.ok(Math.abs(summary.weight.weightN - weight) < 50);
	assert.ok(Math.abs(summary.weight.frontShare - 0.47) < 0.005);
	assert.ok(Math.abs(summary.weight.aeroFrontShare - 0.4) < 0.01);
	assert.ok(Math.abs(summary.lltdFront - 0.6) < 0.01);
});

test('measured body slip against the turn on exit counts as the rear stepping out', () => {
	const collector = new DynamicsCollector();
	// Mid-corner the car holds 1° of rear slip: that is the baseline, not a step-out.
	for (let i = 0; i < 100; i += 1) {
		collector.push(baseFrame(i * 16, { gLat: 1, bodySlip: -1 }), 'mid');
	}
	for (let i = 0; i < 400; i += 1) {
		// Turning right (gLat > 0); on exit the travel points left of the nose: β < 0.
		collector.push(
			baseFrame(i * 16, { gLat: 1, bodySlip: i % 2 ? -5 : 1, throttle: 1 }),
			'exit',
		);
	}
	const { sideslip } = collector.summary();
	assert.equal(sideslip.isMeasured, true);
	assert.ok(Math.abs(sideslip.exit - 200 / 500) < 0.01);
	assert.equal(sideslip.entry, 0);
	assert.ok(Math.abs(sideslip.meanBetaDeg - (100 + 200 * 5 + 200) / 500) < 0.01);
});

test('body roll from attitude takes the road bank out, the platform drop comes from speed', () => {
	const collector = new DynamicsCollector();
	for (let i = 0; i < 600; i += 1) {
		const gLat = ((i % 40) - 20) / 20;
		const bank = (i % 7) - 3;
		const speed = 80 + (i % 50) * 3;
		const v = speed / 3.6;
		collector.push(
			baseFrame(i * 16, {
				speed,
				gLat: i % 3 === 0 ? gLat : 0.1,
				roll: -1.5 * (i % 3 === 0 ? gLat : 0.1) + bank,
				roadBank: bank,
				// 30 mm lower at 200 km/h.
				rideHeight: 0.08 - 0.03 * (v / (200 / 3.6)) ** 2,
			}),
			'mid',
		);
	}
	const { attitude, platform } = collector.summary();
	assert.ok(Math.abs(attitude.rollDegPerG - 1.5) < 0.01, `roll ${attitude.rollDegPerG}`);
	assert.ok(Math.abs(platform.dropAt200Mm - 30) < 0.5, `drop ${platform.dropAt200Mm}`);
});
