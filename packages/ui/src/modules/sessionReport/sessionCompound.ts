import { useSyncExternalStore } from 'react';

import { COMPOUNDS, TCompound } from '~@engines/racingMath/tyreChoiceModel';
import { safeStorage } from 'src/services/functions';

const STORAGE_KEY = 'racing.compoundBySession';
/** Sessions remembered; older ones are dropped. */
const MAX_SESSIONS = 30;

type TListener = () => void;

const isCompound = (value: unknown): value is TCompound =>
	typeof value === 'string' && (COMPOUNDS as string[]).includes(value);

/**
 * The compound the driver says a session ran on, for sources that do not report it (GT7, most
 * logs). Kept per session in this browser.
 */
class SessionCompound {
	private bySession: Record<string, TCompound> = this.load();
	private readonly listeners = new Set<TListener>();

	getAll = (): Record<string, TCompound> => this.bySession;

	subscribe = (listener: TListener): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	set(sessionId: string, compound: TCompound): void {
		const entries = Object.entries({ ...this.bySession, [sessionId]: compound });
		this.bySession = Object.fromEntries(entries.slice(-MAX_SESSIONS));
		safeStorage.set(STORAGE_KEY, JSON.stringify(this.bySession));
		this.listeners.forEach(listener => listener());
	}

	private load(): Record<string, TCompound> {
		try {
			const raw = JSON.parse(safeStorage.get(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
			return Object.fromEntries(
				Object.entries(raw).filter((entry): entry is [string, TCompound] =>
					isCompound(entry[1]),
				),
			);
		} catch {
			return {};
		}
	}
}

export const sessionCompound = new SessionCompound();

/** The compound picked for this session; null when none was picked. */
export const useSessionCompound = (sessionId: string | null | undefined): TCompound | null => {
	const all = useSyncExternalStore(sessionCompound.subscribe, sessionCompound.getAll);
	return (sessionId && all[sessionId]) || null;
};

/** Race length the driver typed for the tyre advice, per session (not saved across reloads). */
class RaceLapsChoice {
	private bySession: Record<string, number> = {};
	private readonly listeners = new Set<TListener>();

	getAll = (): Record<string, number> => this.bySession;

	subscribe = (listener: TListener): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	set(sessionId: string, laps: number): void {
		this.bySession = { ...this.bySession, [sessionId]: laps };
		this.listeners.forEach(listener => listener());
	}
}

export const raceLapsChoice = new RaceLapsChoice();

/** The race length typed for this session; null to follow the source. */
export const useRaceLapsChoice = (sessionId: string | null | undefined): number | null => {
	const all = useSyncExternalStore(raceLapsChoice.subscribe, raceLapsChoice.getAll);
	return (sessionId && all[sessionId]) || null;
};
