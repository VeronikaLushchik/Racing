import { useCallback, useRef, useSyncExternalStore } from 'react';

import { useTelemetryStore } from 'src/modules/telemetry/useTelemetry';
import { TSetupEvidence } from '~@engines/racingMath/setupAdvisorModel';

/** How often the evidence is re-read, Hz. */
const EVIDENCE_HZ = 1;

type TCollector = ReturnType<typeof useTelemetryStore>['setupEvidence'];

interface TSnapshot {
	collector: TCollector;
	/** Collector version the value was read at. */
	version: number;
	value: TSetupEvidence;
}

const read = (collector: TCollector): TSnapshot => ({
	collector,
	version: collector.version,
	value: collector.summary(),
});

/**
 * Setup evidence snapshot, re-read once a second. The snapshot lives here, not in the
 * collector's cache: the collector's version moves every few frames, and the models behind it
 * (yaw response, tyre curves) are too heavy to rebuild on every render at replay speed. Each tick
 * compares against the version the snapshot was read at, so a change between ticks (a reset for a
 * new session) is never skipped.
 */
const useSetupEvidence = (): TSetupEvidence => {
	const store = useTelemetryStore();
	const collector = store.setupEvidence;
	const snapshot = useRef<TSnapshot | null>(null);
	if (!snapshot.current || snapshot.current.collector !== collector) {
		snapshot.current = read(collector);
	}

	const subscribe = useCallback(
		(listener: () => void) => {
			const id = window.setInterval(() => {
				if (snapshot.current && collector.version !== snapshot.current.version) {
					snapshot.current = read(collector);
					listener();
				}
			}, 1000 / EVIDENCE_HZ);
			return () => window.clearInterval(id);
		},
		[collector],
	);

	return useSyncExternalStore(subscribe, () => (snapshot.current as TSnapshot).value);
};

export default useSetupEvidence;
