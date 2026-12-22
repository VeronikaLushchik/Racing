import type { EChartsCoreOption } from 'echarts/core';

import { buildDeltaSeries, TCorner } from '~@engines/racingMath/ghostLapModel';
import { OUTLIER_RATIO } from '~@engines/racingMath/sessionReportModel';

import { TLapRecord } from 'src/modules/telemetry/lapTypings';
import { TColorScheme } from '~@ui/common/themes';

interface TTraceLabels {
	speed: string;
	pedals: string;
	delta: string;
	distance: string;
}

/**
 * The clean lap with the median time: what a normal lap of the session looks like. Clean as in
 * the report's summary (within OUTLIER_RATIO of the best), so a lap 7 s off in traffic does not
 * pull the median up. The best lap counts towards the median, and is skipped only as the pick.
 */
export const medianLap = (records: TLapRecord[], best: TLapRecord): TLapRecord | null => {
	const clean = records
		.filter(
			record =>
				record.isValid &&
				!record.isPitLap &&
				record.lapTimeMs <= best.lapTimeMs * OUTLIER_RATIO,
		)
		.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
	if (clean.length < 2) return null;
	const middle = clean[(clean.length - 1) >> 1];
	return middle.lap !== best.lap ? middle : clean[1];
};

/**
 * Speed, pedals and time delta of the best lap against another lap, by distance: three stacked
 * grids sharing the distance axis, corners marked on the speed grid.
 */
export const buildTraceOption = (
	best: TLapRecord,
	other: TLapRecord | null,
	corners: TCorner[],
	theme: TColorScheme,
	labels: TTraceLabels,
): EChartsCoreOption => {
	const axisText = { color: theme['--text-secondary'], fontSize: 10 };
	const split = { lineStyle: { color: theme['--chart-grid'] } };
	const distanceOf = (record: TLapRecord, i: number) => Number(record.distance[i].toFixed(0));
	const points = (record: TLapRecord, values: Float32Array, scale = 1) =>
		Array.from(values, (value, i) => [distanceOf(record, i), value * scale]);
	const maxDistance = best.distance[best.distance.length - 1] ?? 0;
	// Room above the speed grid for the corner labels, and on the right for the last distance.
	const grids = [
		{ top: 30, height: 150 },
		{ top: 208, height: 70 },
		{ top: 306, height: 70 },
	].map(grid => ({ left: 48, right: 24, ...grid }));
	// Corners closer than this share of the lap get their labels on two rows.
	const crowded = maxDistance * 0.04;
	const raised: boolean[] = [];
	const xAxis = grids.map((_, index) => ({
		type: 'value',
		gridIndex: index,
		min: 0,
		max: Math.ceil(maxDistance),
		axisLabel: index === grids.length - 1 ? axisText : { show: false },
		name: index === grids.length - 1 ? labels.distance : '',
		nameLocation: 'middle',
		nameGap: 22,
		nameTextStyle: axisText,
		splitLine: split,
	}));
	const yAxis = [
		{ name: labels.speed, min: 0 },
		{ name: labels.pedals, min: 0, max: 100 },
		{ name: labels.delta },
	].map((axis, index) => ({
		type: 'value',
		gridIndex: index,
		nameTextStyle: axisText,
		axisLabel: axisText,
		splitLine: split,
		...axis,
	}));
	const line = (
		id: string,
		data: number[][],
		color: string,
		axisIndex: number,
		isDashed = false,
	) => ({
		id,
		type: 'line',
		xAxisIndex: axisIndex,
		yAxisIndex: axisIndex,
		showSymbol: false,
		lineStyle: { width: isDashed ? 1 : 1.4, color, type: isDashed ? 'dashed' : 'solid' },
		data,
	});
	const series: Record<string, unknown>[] = [
		{
			...line('speed-best', points(best, best.channels.speed), theme['--chart-speed'], 0),
			markLine: {
				silent: true,
				symbol: 'none',
				lineStyle: { color: theme['--text-disabled'], type: 'dotted', width: 1 },
				label: {
					color: theme['--text-secondary'],
					fontSize: 9,
					formatter: '{b}',
					position: 'end',
					distance: 3,
				},
				data: corners.map((corner, i) => {
					// Raise a label that would touch the one before it, unless that one is raised.
					const isCrowded =
						i > 0 &&
						!raised[i - 1] &&
						corner.distance - corners[i - 1].distance < crowded;
					raised.push(isCrowded);
					return {
						name: `T${corner.number}`,
						xAxis: corner.distance,
						label: { distance: isCrowded ? 14 : 3 },
					};
				}),
			},
		},
		line(
			'throttle-best',
			points(best, best.channels.throttle, 100),
			theme['--chart-throttle'],
			1,
		),
		line('brake-best', points(best, best.channels.brake, 100), theme['--chart-brake'], 1),
	];
	if (other) {
		series.push(
			line(
				'speed-other',
				points(other, other.channels.speed),
				theme['--chart-ghost'],
				0,
				true,
			),
			line(
				'throttle-other',
				points(other, other.channels.throttle, 100),
				theme['--chart-ghost'],
				1,
				true,
			),
			line(
				'brake-other',
				points(other, other.channels.brake, 100),
				theme['--chart-ghost'],
				1,
				true,
			),
		);
		const delta = buildDeltaSeries(best, other);
		series.push({
			...line(
				'delta',
				Array.from(delta, (value, i) => [distanceOf(best, i), Number(value.toFixed(3))]),
				theme['--chart-delta'],
				2,
			),
			areaStyle: { color: theme['--chart-delta'], opacity: 0.15 },
		});
	}
	return {
		animation: false,
		backgroundColor: 'transparent',
		grid: grids,
		xAxis,
		yAxis,
		series,
	};
};
