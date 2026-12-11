const test = require('node:test');
const assert = require('node:assert/strict');

const { buildGt7Plain, parseGt7 } = require('../dist/sources/gt7/gt7Packet');
const { buildGt7PacketSession } = require('../dist/sources/fileImport/gt7Packets');
const { Gt7Normalizer, GT7_PACKET_HZ } = require('../dist/sources/gt7/gt7Normalizer');

/*
 * A run like the ones on Vlad's GT7 recording of 2026-12-09: GT7 starts lap 1 on the move
 * 120 m past the line, the next laps are flying laps with GT7's own times, and a restart a few
 * seconds before the line puts the counter back to 0 without finishing the lap.
 */
const LENGTH = 1000;
const RADIUS = LENGTH / (2 * Math.PI);
const SPEED = 36;
const TICK_S = 1 / GT7_PACKET_HZ;

const buildRun = (state, { flyingLaps, abortAtShare, officialMs }) => {
	const at = distance => {
		const angle = (distance / LENGTH) * 2 * Math.PI;
		return {
			position: [RADIUS * Math.cos(angle), 0, RADIUS * Math.sin(angle)],
			velocity: [-SPEED * Math.sin(angle), 0, SPEED * Math.cos(angle)],
		};
	};
	const push = (fields, distance) => {
		state.id += 1;
		state.packets.push(
			parseGt7(
				buildGt7Plain({
					packetId: state.id,
					speedMs: SPEED,
					rpm: 6000,
					gear: 4,
					throttle: 1,
					fuelLevel: 50,
					fuelCapacity: 100,
					...at(distance),
					...fields,
				}),
			),
		);
	};
	// Loading, then standing on the grid in lap 0.
	push({ currentLap: 0, isLoading: true, speedMs: 0 }, 60);
	for (let i = 0; i < 30; i += 1) push({ currentLap: 0, speedMs: 0 }, 60);
	// Lap 1 starts 120 m past the line and ends on it.
	let lap = 1;
	let lastLapMs = -1;
	let distance = 120;
	const drive = (until, lapNumber) => {
		while (distance < until) {
			push({ currentLap: lapNumber, lastLapMs }, distance % LENGTH);
			distance += SPEED * TICK_S;
		}
	};
	drive(LENGTH, lap);
	for (let n = 0; n < flyingLaps; n += 1) {
		lastLapMs = officialMs[state.official.length];
		state.official.push({ lap: lap, ms: lastLapMs });
		lap += 1;
		distance -= LENGTH;
		drive(LENGTH, lap);
	}
	lastLapMs = officialMs[state.official.length];
	state.official.push({ lap, ms: lastLapMs });
	lap += 1;
	distance -= LENGTH;
	// The last lap is given up a few seconds before the line.
	drive(LENGTH * abortAtShare, lap);
};

const runSession = () => {
	const state = { id: 0, packets: [], official: [] };
	buildRun(state, { flyingLaps: 1, abortAtShare: 0.95, officialMs: [30500, 27900, 0, 0] });
	buildRun(state, { flyingLaps: 1, abortAtShare: 0.5, officialMs: [0, 0, 30600, 27800] });
	return { ...state, session: buildGt7PacketSession(state.packets, null, 'test') };
};

test('a restart before the line is not a lap, and start laps do not count as flying laps', () => {
	const { session } = runSession();
	const laps = session.messages.filter(m => m.type === 'lap').map(m => m.lap);
	// Per run: the start lap and one flying lap (laps 1, 2 then 4, 5; 3 and 6 were given up).
	assert.deepEqual(
		laps.map(lap => lap.lap),
		[1, 2, 4, 5],
	);
	assert.deepEqual(
		laps.filter(lap => lap.isValid).map(lap => lap.lapTimeMs),
		[27900, 27800],
	);
	assert.equal(session.bestLapMs, 27800);
	// The start laps keep GT7's time, but they began 120 m past the line.
	assert.deepEqual(
		laps.filter(lap => !lap.isValid).map(lap => lap.lapTimeMs),
		[30500, 30600],
	);
	assert.ok(Math.abs(session.trackLength - LENGTH) < 5, `track ${session.trackLength}`);
});

test('lap distance comes from the place on the track, so a start lap lines up with the others', () => {
	const { session } = runSession();
	const frames = session.messages.filter(m => m.type === 'frame').map(m => m.frame);
	const firstOf = lap => frames.find(frame => frame.lap === lap);
	assert.ok(Math.abs(firstOf(1).lapDistance - 120) < 3, `start lap ${firstOf(1).lapDistance}`);
	assert.ok(firstOf(2).lapDistance < 3, `flying lap ${firstOf(2).lapDistance}`);
	assert.ok(Math.abs(firstOf(4).lapDistance - 120) < 3, `second run ${firstOf(4).lapDistance}`);
	// The same place on the circle has the same distance on every lap.
	const near = (lap, d) =>
		frames.filter(frame => frame.lap === lap).find(frame => frame.lapDistance >= d);
	const a = near(1, 500);
	const b = near(5, 500);
	assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 2);
});

test('a rewind in the middle of a lap leaves its time but not its validity', () => {
	const state = { id: 0, packets: [], official: [] };
	buildRun(state, { flyingLaps: 2, abortAtShare: 0.3, officialMs: [30500, 27900, 28100] });
	// The second flying lap: a load in the middle, then the car is put back 40 m.
	const lap3 = state.packets.filter(packet => packet.currentLap === 3);
	const mid = state.packets.indexOf(lap3[Math.floor(lap3.length / 2)]);
	const back = state.packets[mid - 70];
	state.packets.splice(
		mid,
		0,
		{ ...state.packets[mid], isLoading: true },
		{ ...back, packetId: state.packets[mid].packetId },
	);
	for (let i = mid + 1; i < state.packets.length; i += 1) state.packets[i].packetId += 1;
	const session = buildGt7PacketSession(state.packets, null, 'test');
	const laps = session.messages.filter(m => m.type === 'lap').map(m => m.lap);
	const rewound = laps.find(lap => lap.lap === 3);
	assert.equal(rewound.lapTimeMs, 28100);
	assert.equal(rewound.isValid, false);
	assert.equal(laps.find(lap => lap.lap === 2).isValid, true);
});

test('lateral G follows the path, not the yaw rate, so a spin does not read 7 G', () => {
	const normalizer = new Gt7Normalizer();
	let frame = null;
	// 40 m/s round a 160 m radius: 1.02 G. The car spins at 3 rad/s while doing it, which the
	// old speed × yaw rate read as 12 G. The path turns at −v/R in GT7's yaw convention, so the
	// G keeps the sign the yaw-rate formula gave in a clean corner: negative here.
	const radius = 160;
	for (let i = 0; i <= 120; i += 1) {
		const angle = (40 / radius) * i * TICK_S;
		frame = normalizer.push(
			parseGt7(
				buildGt7Plain({
					packetId: i + 1,
					currentLap: 1,
					speedMs: 40,
					position: [radius * Math.cos(angle), 0, radius * Math.sin(angle)],
					velocity: [-40 * Math.sin(angle), 0, 40 * Math.cos(angle)],
					angularVelocity: [0, 3, 0],
				}),
			),
			1000 + i * 3,
		);
	}
	assert.ok(Math.abs(frame.gLat + (40 * 40) / radius / 9.81) < 0.03, `gLat ${frame.gLat}`);
	// The clock is the packet id, not the bursty arrival time (3 ms apart here).
	assert.ok(Math.abs(frame.lapTimeMs - 2000 * (60 / GT7_PACKET_HZ)) < 2, `${frame.lapTimeMs}`);
});
