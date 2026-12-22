import { TTelemetryFrame, TWheelTuple } from '@racing/shared';

import { TrackPath } from '../../pipeline/trackPath';
import { TGt7Packet } from './gt7Packet';

const G = 9.81;
const SMOOTHING = 0.25;
/**
 * GT7 sends one packet per simulation tick, 59.94 a second: on Vlad's recording 5405 packet ids
 * span GT7's 1:30.167 lap. The packet id is a steadier clock than the time a packet arrived:
 * the recorder stamps packets in bursts (a quarter of them 0–1 ms after the one before), and
 * dividing a speed change by 1 ms made 5 G "spikes" of longitudinal G.
 */
export const GT7_PACKET_HZ = 59.94;
/** No car brakes, accelerates or corners harder than this; more is a reset or a crash, G. */
const MAX_PLAUSIBLE_G = 8;
/** A packet id gap larger than this is a pause or a lost stretch, not a tick. */
const MAX_PACKET_GAP = 30;
/** Steering angle mapped to full lock (±1). Not in any spec; check against a real wheel. */
const STEER_FULL_LOCK_RAD = Math.PI / 4;

/**
 * GT7's "suspension height" grows when the spring is compressed: on real data it rose 20 mm per G
 * of braking at the front and with downforce at speed. Frames carry heights (lower = closer to
 * the road), so it is turned around this reference. Only differences mean anything, m.
 */
export const GT7_SUSPENSION_REF_M = 0.3;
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
		// Right of travel in the map's frame, the same right as gLat and the yaw rate. It was
		// (−fz, fx) before, which on real data put β, roll and bank on the other side: β had the
		// sign of gLat in 99.9% of corners and the car leaned into every corner, so the rear
		// slip angle took β off instead of adding it and no step-out was ever seen.
		const rx = fz;
		const rz = -fx;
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
 * - the clock is the packet id (GT7_PACKET_HZ), so the lap timer and the derivatives do not
 *   jitter with the network or the recorder;
 * - lap distance is the place on the track path once it is known (see TrackPath), before that
 *   it integrates speed since the lap counter changed;
 * - longitudinal G is the smoothed derivative of speed;
 * - lateral G is how fast the velocity vector turns (v²/R). Speed × yaw rate gave the same
 *   numbers in a clean corner, but in a slide or a spin the car rotates faster than its path
 *   bends: it showed 7.1 G on a spin where the car really pulled 1.8 G.
 */
export class Gt7Normalizer {
	private lap = -1;
	private lapStartMs = 0;
	private lapDistance = 0;
	private lastClockMs: number | null = null;
	private lastPacketId: number | null = null;
	private lastSpeed = 0;
	private lastVelocity: [number, number] | null = null;
	private gLong = 0;
	private gLat = 0;
	private startMs: number | null = null;
	private readonly attitude = new Gt7Attitude();
	private path: TrackPath | null = null;
	private pathIndex: number | null = null;
	private lastPosition: [number, number] | null = null;
	private jumped = false;

	/** Measures lap distance along this path from now on (null: integrate speed again). */
	setTrackPath(path: TrackPath | null): void {
		this.path = path;
		this.pathIndex = null;
	}

	/**
	 * Whether the car moved further than it could drive since the last call (a rewind or a
	 * reset put it somewhere else): the lap it happened in is not a lap.
	 */
	takeJump(): boolean {
		const jumped = this.jumped;
		this.jumped = false;
		return jumped;
	}

	/** Returns null for packets that should not be shown (paused, loading, in menus). */
	push(packet: TGt7Packet, receivedAtMs: number): TTelemetryFrame | null {
		if (packet.isPaused || packet.isLoading || !packet.isOnTrack) {
			this.lastClockMs = null;
			this.lastVelocity = null;
			return null;
		}
		if (this.startMs === null) this.startMs = receivedAtMs;

		const clockMs = this.clockOf(packet, receivedAtMs);
		const previousClockMs = this.lastClockMs;
		const dt = this.lastClockMs === null ? 0 : (clockMs - this.lastClockMs) / 1000;
		this.lastClockMs = clockMs;

		const [x, , z] = packet.position;
		let isJump = false;
		if (this.lastPosition) {
			const moved = Math.hypot(x - this.lastPosition[0], z - this.lastPosition[1]);
			const reach =
				Math.max(packet.speedMs, this.lastSpeed) * Math.max(dt, 1 / GT7_PACKET_HZ);
			// A speed change no tyre can make in one tick is a reset too (a rewind stops the car).
			const kick = dt > 0 ? Math.abs(packet.speedMs - this.lastSpeed) / dt / G : 0;
			isJump = moved > reach * 3 + 5 || kick > MAX_PLAUSIBLE_G;
		}
		if (isJump) this.jumped = true;
		this.lastPosition = [x, z];

		const isNewLap = packet.currentLap !== this.lap;
		const previousSpeed = this.lastSpeed;
		let isAdvance = false;
		if (isNewLap) {
			// Crossing the line by driving keeps the place on the path; any other change of the
			// counter (a restart, the first lap of a run) looks for it again.
			isAdvance = this.lap >= 1 && packet.currentLap === this.lap + 1;
			this.pathIndex = isAdvance ? 0 : null;
			this.lap = packet.currentLap;
			this.lapStartMs = clockMs;
			this.lapDistance = 0;
		}

		if (isJump) {
			this.lastVelocity = null;
		} else if (dt > 0 && dt < 0.5) {
			this.lapDistance += ((packet.speedMs + this.lastSpeed) / 2) * dt;
			const rawLong = (packet.speedMs - this.lastSpeed) / dt / G;
			this.gLong += (rawLong - this.gLong) * SMOOTHING;
			const [vx, , vz] = packet.velocity;
			if (this.lastVelocity && packet.speedMs > 1) {
				const ax = (vx - this.lastVelocity[0]) / dt;
				const az = (vz - this.lastVelocity[1]) / dt;
				// Positive to the right of travel, like the yaw rate (+X ahead means +Z right).
				const rawLat = (ax * vz - az * vx) / Math.hypot(vx, vz) / G;
				if (Number.isFinite(rawLat)) this.gLat += (rawLat - this.gLat) * SMOOTHING;
			}
		}
		this.lastVelocity = [packet.velocity[0], packet.velocity[2]];
		this.lastSpeed = packet.speedMs;
		const body = this.attitude.push(packet);

		const lapDistance = this.distanceOnPath(x, z, isNewLap);
		if (isAdvance && previousClockMs !== null && this.path) {
			// The recording lost the packets over the line: the lap started before its first
			// packet. Back-date the start by the distance already driven, at the average speed,
			// but not to before the last packet of the previous lap.
			const speedMs = (packet.speedMs + previousSpeed) / 2;
			if (speedMs > 1 && lapDistance > 0) {
				this.lapStartMs = Math.max(
					previousClockMs,
					clockMs - (lapDistance / speedMs) * 1000,
				);
			}
		}

		return {
			t: Math.round(receivedAtMs - this.startMs),
			lap: Math.max(0, packet.currentLap),
			lapTimeMs: Math.round(clockMs - this.lapStartMs),
			lapDistance,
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
			suspension: quadOf(
				packet.suspensionHeight.map(travel => GT7_SUSPENSION_REF_M - travel),
			),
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

	/**
	 * The packet's time on GT7's own clock, ms: one tick per packet id, or the arrival time
	 * across a gap in the ids (a pause, a lost stretch).
	 */
	private clockOf(packet: TGt7Packet, receivedAtMs: number): number {
		const gap = this.lastPacketId === null ? 0 : packet.packetId - this.lastPacketId;
		const elapsed =
			gap > 0 && gap <= MAX_PACKET_GAP
				? (gap * 1000) / GT7_PACKET_HZ
				: Math.max(0, receivedAtMs - (this.lastReceivedMs ?? receivedAtMs));
		this.lastPacketId = packet.packetId;
		this.lastReceivedMs = receivedAtMs;
		this.clockMs += elapsed;
		return this.clockMs;
	}

	private clockMs = 0;
	private lastReceivedMs: number | null = null;

	private distanceOnPath(x: number, z: number, isNewLap: boolean): number {
		if (!this.path) return this.lapDistance;
		const match = this.path.locate(x, z, this.pathIndex);
		// Just past the line the nearest point of a lap that started there can be the path's end.
		const isAtLine = isNewLap && match.distance > this.path.length - 100;
		this.pathIndex = isAtLine ? 0 : match.index;
		return isAtLine ? 0 : match.distance;
	}
}
