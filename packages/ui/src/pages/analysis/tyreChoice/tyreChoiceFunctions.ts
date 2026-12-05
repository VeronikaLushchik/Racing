import { TTyrePlan } from '~@engines/racingMath/tyreChoiceModel';

import { COMPOUND_KEYS } from './tyreChoiceConstants';

type TTranslate = (key: TTranslationKey, ...args: (string | number)[]) => string;

const stopsText = (t: TTranslate, stops: number): string =>
	stops === 0 ? t('tyres.noStop') : stops === 1 ? t('tyres.oneStop') : t('tyres.stops', stops);

/** "Medium 12 → Hard 18 (1 stop)". */
export const planText = (t: TTranslate, plan: TTyrePlan): string =>
	`${plan.stints
		.map(stint => t('tyres.stint', t(COMPOUND_KEYS[stint.compound]), stint.laps))
		.join(' → ')} (${stopsText(t, plan.stops)})`;
