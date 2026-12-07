import useTranslation from '~@engines/translations/useTranslation';
import { changeText } from 'src/pages/setup/common/SetupAdviceList';

import { INSIGHT_KEYS } from '../ghostLap/ghostLapConstants';

import { TCoachNote } from '~@engines/racingMath/coachSummaryModel';

type TTranslate = ReturnType<typeof useTranslation>;

/** First letter in lower case, for a phrase that goes inside a sentence. */
const inline = (text: string): string => text.charAt(0).toLocaleLowerCase() + text.slice(1);

const seconds = (value: number): string => value.toFixed(2);

/** One sentence of the engineer's comment. */
export const coachText = (t: TTranslate, note: TCoachNote): string => {
	switch (note.id) {
		case 'consistencyFirst':
		case 'consistencyNext':
			return t(`coach.${note.id}`, seconds(note.gainS));
		case 'cornerFirst':
		case 'cornerNext':
			return note.insight
				? t(
						`coach.${note.id}`,
						note.corner,
						seconds(note.gainS),
						note.fromLap,
						inline(t(INSIGHT_KEYS[note.insight.kind], ...note.insight.args)),
					)
				: t(`coach.${note.id}Plain`, note.corner, seconds(note.gainS), note.fromLap);
		case 'brakeMarkers':
		case 'trailRelease':
			return t(`coach.${note.id}`, note.corners);
		case 'overdriving':
			return t('coach.overdriving');
		case 'setup':
			return t(
				'coach.setup',
				inline(t(`setup.advice.${note.advice.id}.title` as TTranslationKey)),
				changeText(t, note.advice.changes[0]),
			);
		case 'improving':
		case 'fading':
			return t(`coach.${note.id}`, seconds(note.sPerLap));
		case 'tidy':
		default:
			return t('coach.tidy');
	}
};
