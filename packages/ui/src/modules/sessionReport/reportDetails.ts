import { useSyncExternalStore } from 'react';

import type { TSessionInfo } from '@racing/shared';

import { safeStorage } from 'src/services/functions';

const STORAGE_KEY = 'racing.reportDetails';
/** Sessions remembered; older ones are dropped. */
const MAX_SESSIONS = 30;
/** Longest name kept, characters. */
export const MAX_DETAIL_LENGTH = 60;
/** What sources call the driver when they do not know the name. */
const UNNAMED_DRIVERS = ['you', 'player', 'driver'];

export interface TReportDetails {
	driver: string;
	car: string;
	track: string;
}

type TStored = Partial<TReportDetails>;

interface TState {
	bySession: Record<string, TStored>;
	/** The last driver name typed: a new session starts with it. */
	lastDriver: string;
}

type TListener = () => void;

const clean = (value: unknown): string =>
	typeof value === 'string' ? value.trim().slice(0, MAX_DETAIL_LENGTH) : '';

/**
 * Driver, car and track names for the report header, typed by the user per session (sources
 * send a car code or nothing at all). Kept in this browser.
 */
class ReportDetailsStore {
	private state: TState = this.load();
	private readonly listeners = new Set<TListener>();

	getState = (): TState => this.state;

	subscribe = (listener: TListener): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	set(sessionId: string, patch: TStored): void {
		const current = this.state.bySession[sessionId] ?? {};
		const next = { ...current, ...patch };
		const entries = Object.entries({ ...this.state.bySession, [sessionId]: next });
		this.state = {
			bySession: Object.fromEntries(entries.slice(-MAX_SESSIONS)),
			lastDriver: patch.driver !== undefined ? clean(patch.driver) : this.state.lastDriver,
		};
		safeStorage.set(STORAGE_KEY, JSON.stringify(this.state));
		this.listeners.forEach(listener => listener());
	}

	private load(): TState {
		try {
			const raw = JSON.parse(safeStorage.get(STORAGE_KEY) ?? '{}') as Partial<TState>;
			const bySession = Object.fromEntries(
				Object.entries(raw.bySession ?? {}).map(([id, details]) => [
					id,
					Object.fromEntries(
						(['driver', 'car', 'track'] as const)
							.filter(key => typeof details?.[key] === 'string')
							.map(key => [key, clean(details[key])]),
					) as TStored,
				]),
			);
			return { bySession, lastDriver: clean(raw.lastDriver) };
		} catch {
			return { bySession: {}, lastDriver: '' };
		}
	}
}

export const reportDetails = new ReportDetailsStore();

/** Names typed for this session, else what the source sent, else the last driver typed. */
export const resolveReportDetails = (
	session: Pick<TSessionInfo, 'driver' | 'track'> | null,
	stored: TStored | undefined,
	lastDriver: string,
): TReportDetails => {
	const sourceDriver = clean(session?.driver);
	const knownDriver = UNNAMED_DRIVERS.includes(sourceDriver.toLowerCase()) ? '' : sourceDriver;
	return {
		driver: stored?.driver ?? (knownDriver || lastDriver),
		car: stored?.car ?? '',
		track: stored?.track ?? clean(session?.track),
	};
};

export const useReportDetails = (
	session: Pick<TSessionInfo, 'sessionId' | 'driver' | 'track'> | null,
): TReportDetails => {
	const state = useSyncExternalStore(reportDetails.subscribe, reportDetails.getState);
	return resolveReportDetails(
		session,
		session ? state.bySession[session.sessionId] : undefined,
		state.lastDriver,
	);
};
