const test = require('node:test');
const assert = require('node:assert/strict');

const { salsa20Xor } = require('../dist/sources/gt7/salsa20');
const {
	buildGt7Plain,
	decryptGt7,
	decryptGt7Any,
	encryptGt7,
	parseGt7,
} = require('../dist/sources/gt7/gt7Packet');
const { Gt7Normalizer } = require('../dist/sources/gt7/gt7Normalizer');

// Reference keystream generated with pycryptodome: Salsa20.new(key=bytes(range(32)), nonce=1..8)
const REFERENCE =
	'2d8626a68e241c92749dc7efa74b6ee4b86f375ea5fef57c0d7c5d431c17dc3cdc87684cf21de0336c440a48569906510c3524e9a11077ce75c23321ce4afcdc09aab4c3d031467ab246a5732bce5b2c486243475819666bf9a698f90d3cb64b4b482e5eed4d0323e7d6548d3445ed9a4db2326f14ddcbacee90caeb3a8a4bd660f1';

test('salsa20 matches the pycryptodome reference across block boundaries', () => {
	const key = Uint8Array.from({ length: 32 }, (_, i) => i);
	const nonce = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
	const out = salsa20Xor(key, nonce, new Uint8Array(130));
	assert.equal(Buffer.from(out).toString('hex'), REFERENCE);
});

test('GT7 packet survives encrypt → decrypt → parse', () => {
	const plain = buildGt7Plain({
		packetId: 42,
		speedMs: 50,
		rpm: 7200,
		gear: 4,
		throttle: 1,
		brake: 0,
		currentLap: 3,
		lastLapMs: 91234,
		tyreTemps: [81, 82, 79, 80],
		position: [10, 1, -20],
	});
	const encrypted = encryptGt7(plain, 0x12345678);
	assert.notEqual(Buffer.from(encrypted).readUInt32LE(0), Buffer.from(plain).readUInt32LE(0));

	const decrypted = decryptGt7(encrypted);
	assert.ok(decrypted, 'magic should match after decryption');
	const packet = parseGt7(decrypted);
	assert.equal(packet.packetId, 42);
	assert.equal(packet.gear, 4);
	assert.equal(packet.currentLap, 3);
	assert.equal(packet.lastLapMs, 91234);
	assert.ok(Math.abs(packet.speedMs - 50) < 1e-4);
	assert.ok(Math.abs(packet.throttle - 1) < 1e-6);
	assert.deepEqual(packet.tyreTemps, [81, 82, 79, 80]);
});

test('GT7 decrypt rejects data encrypted for another heartbeat variant', () => {
	const encrypted = encryptGt7(buildGt7Plain({}), 7, 'B');
	assert.equal(decryptGt7(encrypted, 'A'), null);
});

test('GT7 normalizer integrates lap distance and derives lateral G', () => {
	const normalizer = new Gt7Normalizer();
	let frame = null;
	// 40 m/s on a 163 m radius is 1 G; the path turns at +0.245 rad/s in GT7's yaw sign.
	const radius = 40 / 0.245;
	for (let i = 0; i <= 60; i += 1) {
		const angle = -0.245 * (i / 60);
		frame = normalizer.push(
			parseGt7(
				buildGt7Plain({
					speedMs: 40,
					angularVelocity: [0, 0.245, 0],
					currentLap: 1,
					position: [radius * Math.cos(angle), 0, radius * Math.sin(angle)],
					velocity: [40 * Math.sin(angle), 0, -40 * Math.cos(angle)],
				}),
			),
			1000 + (i * 1000) / 60,
		);
	}
	assert.ok(Math.abs(frame.lapDistance - 40) < 0.5, `distance ${frame.lapDistance}`);
	assert.ok(Math.abs(frame.gLat - 1) < 0.03, `gLat ${frame.gLat}`);
	assert.equal(frame.lapTimeMs, 1000);
});

test('GT7 normalizer: in a corner at speed β points out of the turn, against gLat', () => {
	const normalizer = new Gt7Normalizer();
	let frame = null;
	const radius = 40 / 0.245;
	for (let i = 0; i <= 60; i += 1) {
		const angle = -0.245 * (i / 60);
		// Travel heading, in the yaw sign the attitude test uses; the nose points 2° into the
		// turn, so the car travels to the outside of its nose, as a car at speed does. The
		// heading is kept within ±π so the packet's quaternion w stays positive.
		const travel = -Math.PI - angle;
		const yaw = travel + (2 * Math.PI) / 180;
		frame = normalizer.push(
			parseGt7(
				buildGt7Plain({
					speedMs: 40,
					angularVelocity: [0, 0.245, 0],
					currentLap: 1,
					rotation: [0, Math.sin(yaw / 2), 0],
					position: [radius * Math.cos(angle), 0, radius * Math.sin(angle)],
					velocity: [40 * Math.sin(angle), 0, -40 * Math.cos(angle)],
				}),
			),
			1000 + (i * 1000) / 60,
		);
	}
	assert.ok(frame.gLat > 0.9, `gLat ${frame.gLat}`);
	assert.ok(Math.abs(frame.bodySlip + 2) < 0.3, `β ${frame.bodySlip}`);
});

test('GT7 normalizer skips paused packets', () => {
	const normalizer = new Gt7Normalizer();
	assert.equal(normalizer.push(parseGt7(buildGt7Plain({ isPaused: true })), 0), null);
});

test('GT7 packet B carries wheels, suspension, engine temps and steering', () => {
	const plain = buildGt7Plain(
		{
			speedMs: 40,
			wheelRps: [100, 100, 125, -125],
			tyreRadius: [0.32, 0.32, 0.34, 0.34],
			suspensionHeight: [0.06, 0.061, 0.07, 0.071],
			waterTemp: 91,
			oilTemp: 104,
			wheelRotation: Math.PI / 8,
		},
		'B',
	);
	const packet = parseGt7(decryptGt7Any(encryptGt7(plain, 99, 'B')));
	assert.ok(Math.abs(packet.wheelRotation - Math.PI / 8) < 1e-6);
	assert.equal(parseGt7(buildGt7Plain({})).wheelRotation, null);

	const frame = new Gt7Normalizer().push(packet, 1000);
	// |rad/s| × radius → km/h: 100 × 0.32 × 3.6 = 115.2, 125 × 0.34 × 3.6 = 153.
	assert.ok(Math.abs(frame.wheelSpeeds[0] - 115.2) < 1e-3);
	assert.ok(Math.abs(frame.wheelSpeeds[3] - 153) < 1e-3);
	// GT7 sends compression; frames carry height around a fixed reference.
	assert.ok(Math.abs(frame.suspension[2] - (0.3 - 0.07)) < 1e-6);
	assert.ok(Math.abs(frame.waterTemp - 91) < 1e-6);
	assert.ok(Math.abs(frame.steer + 0.5) < 1e-6);
});

test('GT7 decryptAny falls back to A for short packets', () => {
	const encrypted = encryptGt7(buildGt7Plain({ packetId: 5 }), 3, 'A');
	assert.equal(parseGt7(decryptGt7Any(encrypted)).packetId, 5);
});
