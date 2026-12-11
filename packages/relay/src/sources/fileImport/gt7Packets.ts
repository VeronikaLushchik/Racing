import { TImportChannel, TLapSummary, TServerMessage, TSessionInfo } from '@racing/shared';

import { TrackPath } from '../../pipeline/trackPath';
import { GT7_MAGIC } from '../gt7/gt7Constants';
import { decryptGt7Any, parseGt7, TGt7Packet } from '../gt7/gt7Packet';
import { Gt7Source } from '../gt7/gt7Source';
import { ImportError, TImportedSession } from './importTypings';

/*
 * The recorder keeps every GT7 datagram it received in packets.bin next to frames.bin. Those
 * packets hold what frames.bin leaves out: GT7's own lap times (last lap, best lap), wheel
 * speeds, suspension, steering, attitude. Fed through the live GT7 pipeline they become the
 * same session the dashboard showed during the race, with the official lap times; frames.bin
 * on its own only has the recorder's lap counter and clock, which put the line up to a second
 * away from where GT7 timed it.
 */

/** "RTRW": magic, u16 version, u16 packet size, f64 start time (epoch ms), 8 reserved bytes. */
export const RTRW_MAGIC = 'RTRW';
const RTRW_HEADER_BYTES = 24;
/** GT7 sends 60 packets a second; used when the frames give no clock. */
const PACKET_INTERVAL_MS = 1000 / 60;

/** packets.bin as the recorder names it in session.json. */
export interface TRtlgRaw {
	file?: string;
	source?: string;
	packetBytes?: number;
	packetCount?: number;
	encrypted?: boolean;
}

export const isRtrwPackets = (bytes: Uint8Array): boolean =>
	bytes.length >= RTRW_HEADER_BYTES &&
	Buffer.from(bytes.subarray(0, 4)).toString('latin1') === RTRW_MAGIC;

/** Decrypted GT7 packets of a packets.bin; empty when it holds none. */
export const readGt7Packets = (bytes: Uint8Array, raw: TRtlgRaw | undefined): TGt7Packet[] => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	const size = view.getUint16(6, true) || raw?.packetBytes || 0;
	if (size <= 0) return [];
	const count = Math.floor((bytes.length - RTRW_HEADER_BYTES) / size);
	const packets: TGt7Packet[] = [];
	for (let i = 0; i < count; i += 1) {
		const start = RTRW_HEADER_BYTES + i * size;
		// A copy: Buffer.slice shares memory, and decryption needs the packet on its own.
		const datagram = new Uint8Array(bytes.subarray(start, start + size));
		const isPlain = view.getUint32(start, true) === GT7_MAGIC;
		const plain = isPlain && !raw?.encrypted ? datagram : decryptGt7Any(datagram);
		if (plain) packets.push(parseGt7(plain));
	}
	return packets;
};

const runPipeline = (
	packets: TGt7Packet[],
	timeOf: (i: number) => number,
	track: TrackPath | null,
): { messages: TServerMessage[]; source: Gt7Source } => {
	const messages: TServerMessage[] = [];
	const source = new Gt7Source(
		{
			session: session => messages.push({ type: 'session', session }),
			frame: frame => messages.push({ type: 'frame', frame }),
			lap: lap => messages.push({ type: 'lap', lap }),
			field: () => undefined,
			weather: () => undefined,
			status: () => undefined,
		},
		{},
	);
	if (track) source.presetTrack(track);
	source.emitSession();
	packets.forEach((packet, i) => source.handlePacket(packet, timeOf(i)));
	return { messages, source };
};

/**
 * The session from GT7 packets. `frameTimes` is the recorder's clock per packet (frames.bin has
 * one frame per packet); without it the packets are taken 1/60 s apart.
 */
export const buildGt7PacketSession = (
	packets: TGt7Packet[],
	frameTimes: Float64Array | null,
	sessionId: string,
): TImportedSession => {
	const hasClock = frameTimes !== null && frameTimes.length === packets.length;
	const timeOf = (i: number) =>
		hasClock ? (frameTimes as Float64Array)[i] : i * PACKET_INTERVAL_MS;
	// The live source learns the track from its first lap driven from the line to the line, so
	// the laps before it have no sectors and measure distance from where they started. A first
	// pass learns the track; the second places every lap on it.
	const first = runPipeline(packets, timeOf, null);
	const track = first.source.learntTrackPath;
	const trackLength = first.source.learntTrackLength;
	const { messages: raw } = track ? runPipeline(packets, timeOf, track) : first;

	let session: TSessionInfo | null = null;
	const messages: TServerMessage[] = [];
	// GT7 counts laps from 1 again on every restart; the dashboard needs each lap once, so
	// laps keep counting across restarts (lap 0 and below, in the pits or the menus, are not
	// laps and keep their number). A lap ends with the first frame of the next one, so its
	// summary takes the number of the frame before that.
	let offset = 0;
	let highest = 0;
	let rawLap: number | null = null;
	let mapped = 0;
	let previousMapped = 0;
	raw.forEach(message => {
		if (message.type === 'frame') {
			const lap = message.frame.lap;
			if (lap !== rawLap) {
				previousMapped = mapped;
				if (lap > 0 && lap + offset <= highest) offset = highest + 1 - lap;
				rawLap = lap;
			}
			mapped = lap > 0 ? lap + offset : lap;
			highest = Math.max(highest, mapped);
			messages.push({ type: 'frame', frame: { ...message.frame, lap: mapped } });
			return;
		}
		if (message.type === 'lap') {
			messages.push({ type: 'lap', lap: { ...message.lap, lap: previousMapped } });
			return;
		}
		if (message.type !== 'session') {
			messages.push(message);
			return;
		}
		session = {
			...message.session,
			sessionId,
			title: 'Gran Turismo 7',
			driver: null,
			trackLength: message.session.trackLength ?? trackLength,
			capabilities: { ...message.session.capabilities, isLive: false },
		};
		messages.push({ type: 'session', session });
	});
	if (!session) {
		throw new ImportError('importEmpty');
	}
	// Every session message names this import, so a car or track change does not split it.
	const firstSession = messages.findIndex(message => message.type === 'session');
	if (firstSession > 0) messages.unshift(messages.splice(firstSession, 1)[0]);

	const laps = messages.flatMap(message => (message.type === 'lap' ? [message.lap] : []));
	const validTimes = laps.filter(lap => lap.isValid).map(lap => lap.lapTimeMs);
	const channels: TImportChannel[] = [
		'speed',
		'rpm',
		'gear',
		'throttle',
		'brake',
		'steer',
		'yawRate',
		'trackPosition',
		'lapTimer',
		'fuel',
		'tyreTemps',
		'wheelSpeeds',
		'suspension',
		'engineTemps',
		'enginePressures',
	];
	return {
		messages,
		title: 'Gran Turismo 7',
		frames: messages.filter(message => message.type === 'frame').length,
		laps: laps.length,
		validLaps: validTimes.length,
		bestLapMs: validTimes.length ? Math.min(...validTimes) : null,
		trackLength,
		notes: [],
		channels,
		pitLaps: laps.filter((lap: TLapSummary) => lap.isPitLap).length,
	};
};
