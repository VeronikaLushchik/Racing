import React, { FC, useEffect, useRef } from 'react';

import echarts from 'src/modules/chart/echartsCore';
import { useTheme } from '~@ui/common/themeContext';
import useTranslation from '~@engines/translations/useTranslation';
import { buildTyreCurveOption } from './tyreCurveFunctions';

import { TTyreCurve } from '~@engines/racingMath/vehicleDynamicsModel';

import classes from './vehicleModel.module.scss';

interface TyreCurveChartProps {
	front: TTyreCurve | null;
	rear: TTyreCurve | null;
}

const TyreCurveChart: FC<TyreCurveChartProps> = props => {
	const { front, rear } = props;

	const t = useTranslation();
	const theme = useTheme();

	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return undefined;
		}
		const chart = echarts.init(container, undefined, { renderer: 'canvas' });
		chart.setOption(
			buildTyreCurveOption({ front, rear }, theme, {
				front: t('setup.model.tyre.front'),
				rear: t('setup.model.tyre.rear'),
				slip: t('setup.model.slipAxis'),
				mu: t('setup.model.muAxis'),
			}),
		);
		const observer = new ResizeObserver(() => chart.resize());
		observer.observe(container);
		return () => {
			observer.disconnect();
			chart.dispose();
		};
	}, [front, rear, theme, t]);

	return (
		<div
			ref={containerRef}
			className={classes.tyre_chart}
			role="img"
			aria-label={t('setup.model.tyreTitle')}
		/>
	);
};

export default TyreCurveChart;
