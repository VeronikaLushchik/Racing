import type { EChartsCoreOption } from 'echarts/core';

import { magicFormula, TTyreCurve } from '~@engines/racingMath/vehicleDynamicsModel';

import { TColorScheme } from '~@ui/common/themes';

interface TTyreCurveLabels {
	front: string;
	rear: string;
	slip: string;
	mu: string;
}

/** Points of a fitted curve from 0 to `maxSlip` degrees. */
export const curvePoints = (curve: TTyreCurve, maxSlip: number): [number, number][] =>
	Array.from({ length: 61 }, (_, i) => {
		const alpha = (maxSlip * i) / 60;
		return [Number(alpha.toFixed(2)), magicFormula(alpha, curve.peakMu, curve.peakSlipDeg)];
	});

/** Front and rear tyre curves with their peaks marked. */
export const buildTyreCurveOption = (
	curves: { front: TTyreCurve | null; rear: TTyreCurve | null },
	theme: TColorScheme,
	labels: TTyreCurveLabels,
): EChartsCoreOption => {
	const peaks = [curves.front, curves.rear].filter(Boolean) as TTyreCurve[];
	const maxSlip = Math.max(10, ...peaks.map(curve => curve.peakSlipDeg * 2));
	const axisText = { color: theme['--text-secondary'], fontSize: 11 };
	const series = (
		[
			['front', curves.front, theme['--chart-speed']],
			['rear', curves.rear, theme['--chart-rpm']],
		] as const
	)
		.filter(([, curve]) => curve !== null)
		.map(([key, curve, color]) => ({
			id: key,
			name: labels[key],
			type: 'line',
			showSymbol: false,
			smooth: false,
			lineStyle: { width: 2, color },
			itemStyle: { color },
			data: curvePoints(curve as TTyreCurve, maxSlip),
			markLine: {
				silent: true,
				symbol: 'none',
				lineStyle: { color, type: 'dashed', width: 1 },
				label: {
					color,
					fontSize: 11,
					formatter: `${(curve as TTyreCurve).peakSlipDeg.toFixed(1)}°`,
				},
				data: [{ xAxis: (curve as TTyreCurve).peakSlipDeg }],
			},
		}));
	return {
		animation: false,
		backgroundColor: 'transparent',
		grid: { left: 44, right: 16, top: 28, bottom: 36 },
		legend: undefined,
		tooltip: {
			trigger: 'axis',
			backgroundColor: theme['--surface-raised'],
			borderColor: theme['--stroke-primary'],
			textStyle: { color: theme['--text-primary'], fontSize: 12 },
			valueFormatter: (value: number) => value.toFixed(2),
		},
		xAxis: {
			type: 'value',
			min: 0,
			max: Math.ceil(maxSlip),
			name: labels.slip,
			nameLocation: 'middle',
			nameGap: 24,
			nameTextStyle: axisText,
			axisLabel: axisText,
			splitLine: { lineStyle: { color: theme['--chart-grid'] } },
		},
		yAxis: {
			type: 'value',
			min: 0,
			name: labels.mu,
			nameTextStyle: axisText,
			axisLabel: axisText,
			splitLine: { lineStyle: { color: theme['--chart-grid'] } },
		},
		series,
	};
};
