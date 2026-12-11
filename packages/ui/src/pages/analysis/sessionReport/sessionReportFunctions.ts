import useTranslation from '~@engines/translations/useTranslation';
import { changeText } from 'src/pages/setup/common/SetupAdviceList';

import { INSIGHT_KEYS } from '../ghostLap/ghostLapConstants';

import { TImprovement } from '~@engines/racingMath/sessionReportModel';

type TTranslate = ReturnType<typeof useTranslation>;

export const improvementTitle = (t: TTranslate, item: TImprovement): string => {
	switch (item.kind) {
		case 'corner':
			return t('report.improve.cornerTitle', item.corner, item.gainS.toFixed(2));
		case 'sector':
			return t('report.improve.sectorTitle', item.sector, item.gainS.toFixed(2));
		case 'consistency':
			return t('report.improve.consistencyTitle', item.gainS.toFixed(2));
		case 'setup':
		default:
			return t('report.improve.setupTitle');
	}
};

export const improvementText = (t: TTranslate, item: TImprovement): string => {
	switch (item.kind) {
		case 'corner':
			// "Same as the reference" explains nothing about a corner that lost time.
			return item.insight &&
				item.insight.kind !== 'similar' &&
				item.insight.kind !== 'missingData'
				? t(
						'report.improve.corner',
						item.corner,
						item.fromLap,
						t(INSIGHT_KEYS[item.insight.kind], ...item.insight.args),
					)
				: t('report.improve.cornerPlain', item.corner, item.fromLap);
		case 'sector':
			return t('report.improve.sector', item.sector, item.fromLap);
		case 'consistency':
			return t('report.improve.consistency', item.gainS.toFixed(2));
		case 'setup':
		default:
			return `${t(`setup.advice.${item.advice.id}.title` as TTranslationKey)} → ${changeText(
				t,
				item.advice.changes[0],
			)}`;
	}
};
