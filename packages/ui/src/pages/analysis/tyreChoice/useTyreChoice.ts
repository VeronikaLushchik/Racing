import { useCallback, useMemo } from 'react';

import { chooseTyres, compoundOf, TTyreChoice } from '~@engines/racingMath/tyreChoiceModel';
import { useCarProfile } from 'src/modules/carProfile/carProfile';
import {
	raceLapsChoice,
	useRaceLapsChoice,
	useSessionCompound,
} from 'src/modules/sessionReport/sessionCompound';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { WEAR_LIMIT } from 'src/pages/strategy/common/strategyConstants';

import { DEFAULT_RACE_LAPS } from './tyreChoiceConstants';

export interface TTyreChoiceState {
	choice: TTyreChoice | null;
	/** The data names no compound for some laps: the driver has to say which. */
	needsCompound: boolean;
	raceLaps: number;
	setRaceLaps: (laps: number) => void;
}

/** Tyre choice for the session on screen, with the race length the driver can change. */
const useTyreChoice = (): TTyreChoiceState => {
	const { lapRecords, session } = useTelemetryMeta();
	const profile = useCarProfile();
	const picked = useSessionCompound(session?.sessionId);

	// The race length typed for this session, else the source's (GT7, demo, F1), else a sprint.
	const sessionId = session?.sessionId ?? null;
	const typed = useRaceLapsChoice(sessionId);
	const raceLaps = typed ?? session?.totalLaps ?? DEFAULT_RACE_LAPS;
	const setRaceLaps = useCallback(
		(laps: number) => {
			if (sessionId) raceLapsChoice.set(sessionId, laps);
		},
		[sessionId],
	);

	const needsCompound = lapRecords.some(record => compoundOf(record.compound) === null);
	const choice = useMemo(
		() =>
			chooseTyres({
				records: lapRecords,
				defaultCompound: picked,
				raceLaps,
				pitLossS: profile.pitLossS,
				warmUpLossS: profile.warmUpLossS,
				fuelEffectSPerL: profile.fuelEffectSPerL,
				wearLimit: WEAR_LIMIT,
				requireTwoCompounds: profile.id === 'f1',
			}),
		[lapRecords, picked, raceLaps, profile],
	);

	return { choice, needsCompound, raceLaps, setRaceLaps };
};

export default useTyreChoice;
