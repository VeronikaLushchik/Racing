import { TTelemetryFrame, TWheelTuple } from '@racing/shared';

import { TGt7Packet } from './gt7Packet';

const G = 9.81;
const SMOOTHING = 0.25;
/** Steering angle mapped to full lock (±1). Not in any spec; check against a real wheel. */
const STEER_FULL_LOCK_RAD = Math.PI / 4;

const quadOf = (values: number[]): TWheelTuple<number> => values.slice(0, 4) as TWheelTuple<number>;

const RAD_TO_DEG = 180 / Math.PI;
/** Speed above which the body slip angle means something, m/s. */
const MIN_SLIP_SPEED_MS = 8;

type TVec = [number, number, number];

/** Rotates `v` by the unit quaternion (x, y, z, w). */
const rotate = (q: [number, number, number, number], v: TVec): TVec => {
	const [x, y, z, w] = q;
	// t = 2·(q × v); v' = v + w·t + q × t
	const tx = 2 * (y * v[2] - z * v[1]);
	const ty = 2 * (z * v[0] - x * v[2]);
	const tz = 2 * (x * v[1] - y * v[0]);
	return [
		v[0] + w * tx + (y * tz - z * ty),
		v[1] + w * ty + (z * tx - x * tz),
		v[2] + w * tz + (x * ty - y * tx),
	];
};

/** Candidate body axes for "forward": the spec does not say which one GT7 uses. */
const FORWARD_AXES: TVec[] = [
	[0, 0, 1],
	[0, 0, -1],
	[1, 0, 0],
	[-1, 0, 0],
];

/**
 * Body slip angle, attitude and the road plane from GT7's orientation quaternion, velocity and
 * road normal. Which body axis points forward is learnt from the data (the one the car travels
 * along at speed), so a wrong guess in the community spec cannot flip every angle by 90°. The
 * right-hand side is the map's: travelling +X, right is +Z.
 */
export class Gt7Attitude {
	private readonly alignment = FORWARD_AXES.map(() => 0);
	private samples = 0;

	push(packet: TGt7Packet): {
		bodySlip: number | null;
		roll: number;
		pitch: number;
		roadGrade: number | null;
		roadBank: number | null;
	} | null {
		const [qx, qy, qz] = packet.rotation;
		const norm2 = qx * qx + qy * qy + qz * qz;
		if (!Number.isFinite(norm2) || norm2 > 1.0001 || (qx === 0 && qy === 0 && qz === 0)) {
			return null;
		}
		const q: [number, number, number, number] = [qx, qy, qz, Math.sqrt(Math.max(0, 1 - norm2))];
		const [vx, , vz] = packet.velocity;
		const speed = Math.hypot(vx, vz);
		const axes = FORWARD_AXES.map(axis => rotate(q, axis));
		if (speed > MIN_SLIP_SPEED_MS) {
			axes.forEach((axis, i) => {
				const flat = Math.hypot(axis[0], axis[2]) || 1;
				this.alignment[i] += (axis[0] * vx + axis[2] * vz) / (flat * speed);
			});
			this.samples += 1;
		}
		const best = this.alignment.indexOf(Math.max(...this.alignment));
		const forward = axes[best];
		const flat = Math.hypot(forward[0], forward[2]) || 1;
		const fx = forward[0] / flat;
		const fz = forward[2] / flat;
		// Right of travel in the map's frame.
		const rx = -fz;
		const rz = fx;
		const up = rotate(q, [0, 1, 0]);
		const [nx, ny, nz] = packet.roadPlane;
		const hasRoad = Number.isFinite(ny) && ny > 0.5;
		return {
			bodySlip:
				speed > MIN_SLIP_SPEED_MS && this.samples >= 30
					? Math.atan2(vx * rx + vz * rz, vx * fx + vz * fz) * RAD_TO_DEG
					: null,
			roll: Math.atan2(up[0] * rx + up[2] * rz, up[1]) * RAD_TO_DEG,
			pitch: Math.asin(Math.max(-1, Math.min(1, forward[1]))) * RAD_TO_DEG,
			roadGrade: hasRoad ? Math.atan2(-(nx * fx + nz * fz), ny) * RAD_TO_DEG : null,
			roadBank: hasRoad ? Math.atan2(nx * rx + nz * rz, ny) * RAD_TO_DEG : null,
		};
	}
}

/**
 * Converts raw GT7 packets into normalized frames. GT7 has no lap distance, no G sensor and
 * no lap timer, so they are derived here:
 * - lap distance integrates speed since the lap counter changed;
 * - longitudinal G is the smoothed derivative of speed;
 * - lateral G is speed × yaw rate (sign verified against the fake console, check on a real PS5).
 */
export class Gt7Normalizer {
	private lap = -1;
	private lapStartMs = 0;
	private lapDistance = 0;
	private lastTimeMs: number | null = null;
	private lastSpeed = 0;
	private gLong = 0;
	private gLat = 0;
	private startMs: number | null = null;
	private readonly attitude = new Gt7Attitude();

	/** Returns null for packets that should not be shown (paused, loading, in menus). */
	push(packet: TGt7Packet, receivedAtMs: number): TTelemetryFrame | null {
		if (packet.isPaused || packet.isLoading || !packet.isOnTrack) {
			this.lastTimeMs = null;
			return null;
		}
		if (this.startMs === null) this.startMs = receivedAtMs;

		const dt = this.lastTimeMs === null ? 0 : (receivedAtMs - this.lastTimeMs) / 1000;
		this.lastTimeMs = receivedAtMs;

		if (packet.currentLap !== this.lap) {
			this.lap = packet.currentLap;
			this.lapStartMs = receivedAtMs;
			this.lapDistance = 0;
		}

		if (dt > 0 && dt < 0.5) {
			this.lapDistance += ((packet.speedMs + this.lastSpeed) / 2) * dt;
			const rawLong = (packet.speedMs - this.lastSpeed) / dt / G;
			this.gLong += (rawLong - this.gLong) * SMOOTHING;
		}
		const rawLat = (packet.speedMs * packet.angularVelocity[1]) / G;
		this.gLat += (rawLat - this.gLat) * SMOOTHING;
		this.lastSpeed = packet.speedMs;
		const body = this.attitude.push(packet);

		return {
			t: Math.round(receivedAtMs - this.startMs),
			lap: Math.max(0, packet.currentLap),
			lapTimeMs: Math.round(receivedAtMs - this.lapStartMs),
			lapDistance: this.lapDistance,
			speed: packet.speedMs * 3.6,
			rpm: Math.round(packet.rpm),
			gear: packet.gear === 15 ? 0 : packet.gear,
			throttle: packet.throttle,
			brake: packet.brake,
			steer:
				packet.wheelRotation === null
					? null
					: Math.max(-1, Math.min(1, -packet.wheelRotation / STEER_FULL_LOCK_RAD)),
			gLat: this.gLat,
			gLong: this.gLong,
			x: packet.position[0],
			z: packet.position[2],
			tyreTemps: packet.tyreTemps.slice() as TWheelTuple<number>,
			tyreZones: null,
			brakeTemps: null,
			tyreWear: null,
			fuel: packet.fuelLevel,
			position: packet.racePosition > 0 ? packet.racePosition : null,
			// The same gyro that gives lateral G: positive turning right.
			yawRate: (packet.angularVelocity[1] * 180) / Math.PI,
			// GT7 flags when TCS and ASM intervene; it says nothing about ABS.
			absActive: null,
			tcActive: packet.isTcsActive ? 1 : 0,
			stabilityActive: packet.isAsmActive ? 1 : 0,
			wheelSpeeds: quadOf(
				packet.wheelRps.map((rps, i) => Math.abs(rps) * packet.tyreRadius[i] * 3.6),
			),
			suspension: quadOf(packet.suspensionHeight),
			waterTemp: packet.waterTemp,
			oilTemp: packet.oilTemp,
			bodySlip: body?.bodySlip ?? null,
			roll: body?.roll ?? null,
			pitch: body?.pitch ?? null,
			roadGrade: body?.roadGrade ?? null,
			roadBank: body?.roadBank ?? null,
			rideHeight: packet.bodyHeight,
			clutch: packet.clutchPedal,
			// 15 means the game shows no suggestion.
			suggestedGear:
				packet.suggestedGear > 0 && packet.suggestedGear < 15 ? packet.suggestedGear : null,
			// GT7 reports 1 + boost.
			boost: packet.turboBoost > 0 ? packet.turboBoost - 1 : null,
			oilPressure: packet.oilPressure,
		};
	}
}
