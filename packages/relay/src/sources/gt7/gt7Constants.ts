/**
 * GT7 "Simulator Interface" packet layout. GT7 does not publish an official spec;
 * offsets follow the community reverse-engineering (gt7dashboard, gt7telemetry docs).
 * Verify against a real PS5 dump before trusting rarely used fields.
 */
export const GT7_KEY = new TextEncoder()
	.encode('Simulator Interface Packet GT7 ver 0.0')
	.slice(0, 32);
export const GT7_MAGIC = 0x47375330; // "0S7G" read as little-endian int32
export const GT7_IV_OFFSET = 0x40;

/** Heartbeat byte sent to the console and the XOR used to derive the nonce for that variant. */
export const GT7_HEARTBEATS = {
	A: { byte: 'A', xor: 0xdeadbeaf, size: 0x128 },
	B: { byte: 'B', xor: 0xdeadbeef, size: 0x13c },
	'~': { byte: '~', xor: 0x55fabb4f, size: 0x158 },
} as const;

export type TGt7Heartbeat = keyof typeof GT7_HEARTBEATS;

export const GT7_HEARTBEAT_INTERVAL_MS = 10_000;
export const GT7_SILENCE_TIMEOUT_MS = 2_000;

export const GT7_OFFSETS = {
	magic: 0x00,
	positionX: 0x04,
	positionY: 0x08,
	positionZ: 0x0c,
	velocityX: 0x10,
	velocityY: 0x14,
	velocityZ: 0x18,
	/** Body orientation as the x, y, z of a unit quaternion (w = √(1 − x² − y² − z²)). */
	rotationX: 0x1c,
	rotationY: 0x20,
	rotationZ: 0x24,
	angularVelocityX: 0x2c,
	angularVelocityY: 0x30,
	angularVelocityZ: 0x34,
	bodyHeight: 0x38,
	engineRpm: 0x3c,
	fuelLevel: 0x44,
	fuelCapacity: 0x48,
	speedMs: 0x4c,
	turboBoost: 0x50,
	oilPressure: 0x54,
	waterTemp: 0x58,
	oilTemp: 0x5c,
	tyreTempFL: 0x60,
	tyreTempFR: 0x64,
	tyreTempRL: 0x68,
	tyreTempRR: 0x6c,
	packetId: 0x70,
	currentLap: 0x74,
	totalLaps: 0x76,
	bestLapMs: 0x78,
	lastLapMs: 0x7c,
	timeOfDayMs: 0x80,
	racePosition: 0x84,
	carsInRace: 0x86,
	/** Shift light: starts at the first, flashes at the second (rpm). */
	rpmAlertMin: 0x88,
	rpmLimiter: 0x8a,
	/** Top speed the gearing allows, km/h. */
	calculatedMaxSpeed: 0x8c,
	flags: 0x8e,
	gears: 0x90,
	throttle: 0x91,
	brake: 0x92,
	/** Normal of the road plane under the car (unit vector) and its distance. */
	roadPlaneX: 0x94,
	roadPlaneY: 0x98,
	roadPlaneZ: 0x9c,
	roadPlaneDistance: 0xa0,
	/** Four floats each, wheel order FL, FR, RL, RR. */
	wheelRps: 0xa4,
	tyreRadius: 0xb4,
	suspensionHeight: 0xc4,
	clutchPedal: 0xf4,
	clutchEngagement: 0xf8,
	rpmClutchToGearbox: 0xfc,
	transmissionTopSpeed: 0x100,
	/** Eight floats: ratio of gears 1..8. */
	gearRatios: 0x104,
	carCode: 0x124,
	/** Packet B and later: steering wheel angle, radians. */
	wheelRotation: 0x128,
	/** Packet B: body accelerations, m/s² (sway = lateral, heave = vertical, surge = forward). */
	sway: 0x130,
	heave: 0x134,
	surge: 0x138,
} as const;

/** Bits of the `flags` field. */
export const GT7_FLAGS = {
	carOnTrack: 1 << 0,
	paused: 1 << 1,
	loadingOrProcessing: 1 << 2,
	inGear: 1 << 3,
	hasTurbo: 1 << 4,
	revLimiterAlert: 1 << 5,
	handBrake: 1 << 6,
	lights: 1 << 7,
	highBeam: 1 << 8,
	lowBeam: 1 << 9,
	/** Active stability management braking single wheels. */
	asmActive: 1 << 10,
	/** Traction control cutting power. */
	tcsActive: 1 << 11,
} as const;
