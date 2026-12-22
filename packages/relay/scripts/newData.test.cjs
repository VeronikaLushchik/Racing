const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const { parseGt7, buildGt7Plain } = require('../dist/sources/gt7/gt7Packet');
const { Gt7Attitude } = require('../dist/sources/gt7/gt7Normalizer');
const { trackStatusChanges, drsState } = require('../dist/sources/openf1/openf1Timeline');
const { importFiles } = require('../dist/sources/fileImport/fileImport');

const DEG = Math.PI / 180;

/** A GT7 packet for a car whose nose points along `yaw` (radians about the vertical). */
const packetAt = ({ yaw, travel, speed = 30, roadPlane = [0, 1, 0] }) =>
	parseGt7(
		buildGt7Plain({
			rotation: [0, Math.sin(yaw / 2), 0],
			velocity: [speed * Math.sin(travel), 0, speed * Math.cos(travel)],
			roadPlane,
		}),
	);

test('GT7 attitude: body slip is positive when the car travels right of its nose', () => {
	const attitude = new Gt7Attitude();
	const yaw = 0.3;
	for (let i = 0; i < 40; i += 1) attitude.push(packetAt({ yaw, travel: yaw }));
	// The right of the nose, in the map's frame, is (fz, −fx), the side gLat is positive to:
	// a larger angle here.
	const right = attitude.push(packetAt({ yaw, travel: yaw + 5 * DEG }));
	const left = attitude.push(packetAt({ yaw, travel: yaw - 5 * DEG }));
	assert.ok(Math.abs(right.bodySlip - 5) < 0.2, `right ${right.bodySlip}`);
	assert.ok(Math.abs(left.bodySlip + 5) < 0.2, `left ${left.bodySlip}`);
	assert.ok(Math.abs(right.roll) < 0.1 && Math.abs(right.pitch) < 0.1);
});

test('GT7 attitude: a road tilted to the right of travel is a positive bank', () => {
	const attitude = new Gt7Attitude();
	const yaw = 0.001;
	for (let i = 0; i < 40; i += 1) attitude.push(packetAt({ yaw, travel: yaw }));
	// Nose along +Z, right of it is (1, 0, 0) in x.
	const bank = 4 * DEG;
	const result = attitude.push(
		packetAt({ yaw, travel: yaw, roadPlane: [Math.sin(bank), Math.cos(bank), 0] }),
	);
	assert.ok(Math.abs(result.roadBank - 4) < 0.2, `bank ${result.roadBank}`);
	assert.ok(Math.abs(result.roadGrade) < 0.2);
});

test('OpenF1 race control: safety car, VSC and red flag become track states', () => {
	const at = s => new Date(Date.UTC(2024, 0, 1, 12, 0, s)).toISOString();
	const changes = trackStatusChanges([
		{
			date: at(10),
			category: 'SafetyCar',
			flag: null,
			scope: 'Track',
			message: 'SAFETY CAR DEPLOYED',
			lap_number: 5,
		},
		{
			date: at(20),
			category: 'Flag',
			flag: 'GREEN',
			scope: 'Track',
			message: 'TRACK CLEAR',
			lap_number: 7,
		},
		{
			date: at(30),
			category: 'SafetyCar',
			flag: null,
			scope: 'Track',
			message: 'VIRTUAL SAFETY CAR DEPLOYED',
			lap_number: 9,
		},
		{
			date: at(40),
			category: 'SafetyCar',
			flag: null,
			scope: 'Track',
			message: 'VIRTUAL SAFETY CAR ENDING',
			lap_number: 9,
		},
		{
			date: at(50),
			category: 'Flag',
			flag: 'RED',
			scope: 'Track',
			message: 'RED FLAG',
			lap_number: 12,
		},
	]);
	assert.deepEqual(
		changes.map(change => change.status),
		['sc', 'green', 'vsc', 'green', 'red'],
	);
});

test('OpenF1 DRS: 10, 12 and 14 are open, 8 is armed, the rest closed', () => {
	assert.deepEqual([0, 1, 8, 10, 12, 14].map(drsState), [0, 0, 1, 2, 2, 2]);
});

test('import: tyre pressures in psi become kPa, brake bias in % a share', () => {
	const rows = [
		'time_s,lap,speed_kmh,x,z,tyre_pressure_fl,tyre_pressure_fr,tyre_pressure_rl,tyre_pressure_rr,brake_bias',
	];
	const radius = 150;
	const v = 30;
	for (let i = 0; i < 6000; i += 1) {
		const t = i / 20;
		const a = (v * t) / radius;
		const lap = 1 + Math.floor(a / (2 * Math.PI));
		rows.push(
			[
				t,
				lap,
				v * 3.6,
				radius * Math.sin(a),
				radius * Math.cos(a),
				27.5,
				27.5,
				26,
				26,
				56.5,
			].join(','),
		);
	}
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pressure-import-'));
	const result = importFiles(dir, [
		{ name: 'pressures.csv', data: Buffer.from(rows.join('\n')) },
	]);
	assert.ok(result.channels.includes('tyrePressures'));
	assert.ok(result.channels.includes('brakeBias'));
	const frame = zlib
		.gunzipSync(fs.readFileSync(path.join(dir, 'sessions', result.file)))
		.toString()
		.split('\n')
		.filter(Boolean)
		.map(line => JSON.parse(line))
		.find(message => message.type === 'frame').frame;
	assert.ok(Math.abs(frame.tyrePressures[0] - 189.6) < 0.5, `fl ${frame.tyrePressures[0]}`);
	assert.ok(Math.abs(frame.brakeBias - 0.565) < 1e-6);
});
