import { useSyncExternalStore } from 'react';

import {
	CAR_PROFILES,
	defaultCarProfileId,
	isCarProfileId,
	TCarProfile,
	TCarProfileId,
} from '~@engines/racingMath/carProfiles';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { safeStorage } from 'src/services/functions';

const STORAGE_KEY = 'racing.carProfile';
/** Class picked per car the source names (GT7 car code), so the next session with it starts right. */
const BY_CAR_KEY = 'racing.carProfileByCar';

type TListener = () => void;

/** The car class picked by the driver, saved in this browser; null follows the source. */
class CarProfileChoice {
	private value: TCarProfileId | null = this.load();
	private byCar: Record<string, TCarProfileId> = this.loadByCar();
	private readonly listeners = new Set<TListener>();
	/** Bumps on every change, so React sees one snapshot for both choices. */
	private version = 0;

	get = (): number => this.version;

	/** The class for this car if one was picked for it, else the last one picked. */
	resolve(carId: string | null | undefined): TCarProfileId | null {
		return (carId && this.byCar[carId]) || this.value;
	}

	subscribe = (listener: TListener): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	set(value: TCarProfileId, carId?: string | null): void {
		this.value = value;
		safeStorage.set(STORAGE_KEY, value);
		if (carId) {
			this.byCar = { ...this.byCar, [carId]: value };
			safeStorage.set(BY_CAR_KEY, JSON.stringify(this.byCar));
		}
		this.version += 1;
		this.listeners.forEach(listener => listener());
	}

	private loadByCar(): Record<string, TCarProfileId> {
		try {
			const raw = JSON.parse(safeStorage.get(BY_CAR_KEY) ?? '{}') as Record<string, unknown>;
			return Object.fromEntries(
				Object.entries(raw).filter((entry): entry is [string, TCarProfileId] =>
					isCarProfileId(entry[1]),
				),
			);
		} catch {
			return {};
		}
	}

	private load(): TCarProfileId | null {
		const stored = safeStorage.get(STORAGE_KEY);
		return isCarProfileId(stored) ? stored : null;
	}
}

export const carProfileChoice = new CarProfileChoice();

export const useCarProfile = (): TCarProfile => {
	const { session } = useTelemetryMeta();
	useSyncExternalStore(carProfileChoice.subscribe, carProfileChoice.get);
	const chosen = carProfileChoice.resolve(session?.carId);
	return CAR_PROFILES[chosen ?? defaultCarProfileId(session?.source)];
};
