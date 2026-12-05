import { useRef, useSyncExternalStore } from 'react';

import { useTelemetryStore } from 'src/modules/telemetry/useTelemetry';
import { TSetupEvidence } from '~@engines/racingMath/setupAdvisorModel';

/** How often the evidence is re-read, Hz. */
const EVIDENCE_HZ = 1;

/**
 * Setup evidence snapshot, re-read once a second. The snapshot lives here, not in the
 * collector's cache: the collector's version moves every few frames, and the models behind it
 * (yaw response, tyre curves) are too heavy to rebuild on every render at replay speed.
 */
const useSetupEvidence = (): TSetupEvidence => {
	const store = useTelemetryStore();
	const collector = store.setupEvidence;
	const snapshot = useRef<{ collector: typeof collector; value: TSetupEvidence } | null>(null);
	if (!snapshot.current || snapshot.current.collector !== collector) {
		snapshot.current = { collector, value: collector.summary() };
	}
	return useSyncExternalStore(
		listener => {
			let seen = collector.version;
			const id = window.setInterval(() => {
				if (collector.version !== seen && snapshot.current) {
					seen = collector.version;
					snapshot.current = { collector, value: collector.summary() };
					listener();
				}
			}, 1000 / EVIDENCE_HZ);
			return () => window.clearInterval(id);
		},
		() => (snapshot.current as { value: TSetupEvidence }).value,
	);
};

export default useSetupEvidence;
