import type { EChartsCoreOption } from 'echarts/core';

import { deltaRate, squareBounds, symmetricRange } from '~@engines/racingMath/trackMapModel';

import {
	LEGEND_HEIGHT_PX,
	MAP_MARGIN_PX,
	RIGHT_EDGE_SHARE,
	TTrackChannel,
} from './trackMapConstants';

import { TCorner } from '~@engines/racingMath/ghostLapModel';
import {
	displayFactor,
	TDisplayRoad,
	TRoad,
	widenPath,
	widenRoad,
} from '~@engines/racingMath/racingLineModel';
import { TSectorMark } from '~@engines/racingMath/trackMapModel';
import { TLapRecord } from 'src/modules/telemetry/lapTypings';
import { TColorScheme } from '~@ui/common/themes';

export interface TColorScale {
	min: number;
	max: number;
	colors: string[];
	format: (value: number) => string;
}

interface TTrackMapInput {
	lap: TLapRecord;
	values: Float32Array;
	scale: TColorScale;
	corners: TCorner[];
	sectors: TSectorMark[];
	width: number;
	height: number;
	/** Estimated road under the laps; null draws the bare line. */
	road: TRoad | null;
	/** Other laps' lines drawn on the road: the reference dashed, the rest faint. */
	lines: TTrackLine[];
	/** Lap line minus reference line at each point, m (+ right); null without a reference. */
	lineGap: Float32Array | null;
	labels: { right: string; left: string; reference: string };
}

export interface TTrackLine {
	lap: number;
	isReference: boolean;
	x: Float32Array;
	z: Float32Array;
}

/**
 * The road as the map draws it: widened so the driving line can be seen on it at the whole-track
 * view (see racingLineModel). Bounds are taken from the true road first, which fixes the scale.
 */
export const displayRoad = (
	road: TRoad | null,
	width: number,
	height: number,
): TDisplayRoad | null => {
	if (!road) return null;
	const plotWidth = width - MAP_MARGIN_PX * 2;
	const plotHeight = height - MAP_MARGIN_PX * 2 - LEGEND_HEIGHT_PX;
	const bounds = squareBounds(
		[...road.leftX, ...road.rightX],
		[...road.leftZ, ...road.rightZ],
		plotWidth,
		plotHeight,
		0.07,
	);
	const pixelsPerMetre = plotWidth / Math.max(1e-6, bounds.xMax - bounds.xMin);
	return widenRoad(road, displayFactor(road, pixelsPerMetre));
};

const pathPoints = (x: ArrayLike<number>, z: ArrayLike<number>, isClosed: boolean): number[][] => {
	const points = Array.from({ length: x.length }, (_, i) => [x[i], z[i]]);
	if (isClosed && points.length > 0) points.push(points[0]);
	return points;
};

const signed = (value: number, digits: number): string =>
	`${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`;

/** Values of the chosen channel along the lap; `delta` is time lost per 100 m against `best`. */
export const trackChannelValues = (
	lap: TLapRecord,
	channel: TTrackChannel,
	delta: Float32Array | null,
): Float32Array => {
	if (channel === 'delta') {
		return delta ? deltaRate(delta, lap.step) : new Float32Array(lap.distance.length);
	}
	return lap.channels[channel];
};

/** Colour range and palette per channel; diverging channels are centred on zero. */
export const trackColorScale = (
	channel: TTrackChannel,
	values: Float32Array,
	theme: TColorScheme,
): TColorScale => {
	const neutral = theme['--chart-grid'];
	switch (channel) {
		case 'throttle':
			return {
				min: 0,
				max: 1,
				colors: [neutral, theme['--chart-throttle']],
				format: value => `${Math.round(value * 100)}%`,
			};
		case 'brake':
			return {
				min: 0,
				max: 1,
				colors: [neutral, theme['--chart-brake']],
				format: value => `${Math.round(value * 100)}%`,
			};
		case 'gLat': {
			const range = symmetricRange(values, 0.5);
			return {
				min: -range,
				max: range,
				colors: [theme['--chart-speed'], neutral, theme['--chart-rpm']],
				format: value => `${signed(value, 1)} G`,
			};
		}
		case 'delta': {
			const range = symmetricRange(values, 0.05);
			return {
				min: -range,
				max: range,
				colors: [theme['--system-success'], neutral, theme['--system-dangerous']],
				format: value => `${signed(value, 2)} s/100 m`,
			};
		}
		default: {
			let min = Infinity;
			let max = -Infinity;
			values.forEach(value => {
				min = Math.min(min, value);
				max = Math.max(max, value);
			});
			return {
				min: Math.floor(min / 10) * 10,
				max: Math.ceil(max / 10) * 10,
				colors: [
					theme['--chart-brake'],
					theme['--system-warning'],
					theme['--chart-throttle'],
					theme['--chart-speed'],
				],
				format: value => `${value.toFixed(0)} km/h`,
			};
		}
	}
};

/**
 * The lap drawn as dense points coloured through a visual map, with apexes, sector starts, the
 * start line and a live car marker. Z grows towards the viewer in game coordinates, so the
 * vertical axis is inverted to show the track as seen from above.
 */
export const buildTrackMapOption = (
	input: TTrackMapInput,
	theme: TColorScheme,
): EChartsCoreOption => {
	const { lap, values, scale, corners, sectors, width, height, lines, lineGap, labels } = input;
	const display = displayRoad(input.road, width, height);
	const road = display?.road ?? null;
	const [x, z] = display
		? widenPath(lap.channels.x, lap.channels.z, display)
		: [lap.channels.x, lap.channels.z];
	const plotWidth = width - MAP_MARGIN_PX * 2;
	const plotHeight = height - MAP_MARGIN_PX * 2 - LEGEND_HEIGHT_PX;
	const bounds = road
		? squareBounds(
				[...road.leftX, ...road.rightX],
				[...road.leftZ, ...road.rightZ],
				plotWidth,
				plotHeight,
				0.07,
			)
		: squareBounds(x, z, plotWidth, plotHeight);
	const pixelsPerMetre = plotWidth / Math.max(1e-6, bounds.xMax - bounds.xMin);

	const points = Array.from(values, (value, i) => [
		x[i],
		z[i],
		value,
		i * lap.step,
		lineGap && i < lineGap.length ? lineGap[i] : NaN,
	]);
	const gapText = (gap: number) =>
		Number.isFinite(gap) && Math.abs(gap) >= 0.3
			? ` · ${Math.abs(gap).toFixed(1)} m ${gap > 0 ? labels.right : labels.left} ${
					labels.reference
				}`
			: '';

	const roadSeries = road
		? [
				{
					// The road surface as one quad per grid step, in metres, so it stays true
					// to scale when the map is zoomed.
					id: 'road',
					type: 'custom',
					silent: true,
					renderItem: (
						params: { dataIndex: number },
						api: { coord: (point: number[]) => number[] },
					) => {
						const i = params.dataIndex;
						const j = (i + 1) % road.centreX.length;
						return {
							type: 'polygon',
							shape: {
								points: [
									api.coord([road.leftX[i], road.leftZ[i]]),
									api.coord([road.leftX[j], road.leftZ[j]]),
									api.coord([road.rightX[j], road.rightZ[j]]),
									api.coord([road.rightX[i], road.rightZ[i]]),
								],
							},
							style: {
								fill: theme['--stroke-primary'],
								stroke: theme['--stroke-primary'],
							},
						};
					},
					data: Array.from(road.centreX, (value, i) => [value, road.centreZ[i]]),
					z: 0,
				},
				...(['left', 'right'] as const).map(side => ({
					id: `edge-${side}`,
					type: 'line',
					silent: true,
					showSymbol: false,
					lineStyle: { width: 1.5, color: theme['--text-secondary'], opacity: 0.7 },
					data: pathPoints(
						side === 'left' ? road.leftX : road.rightX,
						side === 'left' ? road.leftZ : road.rightZ,
						true,
					),
					z: 1,
				})),
			]
		: [];
	const lineSeries = lines.map(line => {
		const [lineX, lineZ] = display ? widenPath(line.x, line.z, display) : [line.x, line.z];
		return {
			id: `line-${line.lap}`,
			type: 'line',
			silent: true,
			showSymbol: false,
			lineStyle: line.isReference
				? { width: 1.5, color: theme['--text-primary'], type: 'dashed', opacity: 0.85 }
				: { width: 1, color: theme['--chart-ghost'], opacity: 0.45 },
			data: pathPoints(lineX, lineZ, false),
			z: 2,
		};
	});
	const axis = { type: 'value', show: false, scale: true };
	const label = {
		show: true,
		color: theme['--text-primary'],
		fontSize: 11,
		backgroundColor: theme['--surface-raised'],
		borderColor: theme['--stroke-primary'],
		borderWidth: 1,
		borderRadius: 4,
		padding: [2, 4],
		distance: 8,
	};

	return {
		animation: false,
		backgroundColor: 'transparent',
		grid: {
			left: MAP_MARGIN_PX,
			right: MAP_MARGIN_PX,
			top: MAP_MARGIN_PX,
			bottom: MAP_MARGIN_PX + LEGEND_HEIGHT_PX,
		},
		// Wheel or pinch zooms both axes by the same share, so metres stay square.
		dataZoom: [
			{ type: 'inside', xAxisIndex: 0, filterMode: 'none' },
			{ type: 'inside', yAxisIndex: 0, filterMode: 'none' },
		],
		xAxis: { ...axis, min: bounds.xMin, max: bounds.xMax },
		yAxis: { ...axis, min: bounds.zMin, max: bounds.zMax, inverse: true },
		tooltip: {
			trigger: 'item',
			backgroundColor: theme['--surface-raised'],
			borderColor: theme['--stroke-primary'],
			textStyle: { color: theme['--text-primary'], fontSize: 12 },
			formatter: (param: { seriesId: string; value: number[] }) =>
				param.seriesId === 'track'
					? `${param.value[3].toFixed(0)} m · <b>${scale.format(param.value[2])}</b>${gapText(
							param.value[4],
						)}`
					: '',
		},
		visualMap: {
			type: 'continuous',
			seriesIndex: roadSeries.length + lineSeries.length,
			dimension: 2,
			min: scale.min,
			max: scale.max,
			inRange: { color: scale.colors },
			orient: 'horizontal',
			left: 'center',
			bottom: MAP_MARGIN_PX,
			itemWidth: 10,
			itemHeight: Math.min(240, Math.max(120, width / 3)),
			calculable: false,
			text: [scale.format(scale.max), scale.format(scale.min)],
			textStyle: { color: theme['--text-secondary'], fontSize: 11 },
		},
		series: [
			...roadSeries,
			...lineSeries,
			{
				id: 'track',
				type: 'scatter',
				symbolSize: 4,
				data: points,
				z: 2.5,
			},
			{
				id: 'apexes',
				type: 'scatter',
				symbolSize: 7,
				silent: true,
				itemStyle: {
					color: theme['--surface-secondary'],
					borderColor: theme['--text-primary'],
					borderWidth: 1.5,
				},
				label: {
					...label,
					position: 'right',
					formatter: (param: { value: number[]; dataIndex: number }) =>
						`T${corners[param.dataIndex].number} · ${param.value[2].toFixed(0)}`,
				},
				// Labels sit right of the apex, or left of it near the right edge so they stay on
				// the page; labels that would cover each other are moved apart.
				data: corners.map(corner => {
					const apexX = x[corner.index];
					const nearRight =
						apexX > bounds.xMax - (bounds.xMax - bounds.xMin) * RIGHT_EDGE_SHARE;
					return {
						value: [apexX, z[corner.index], corner.minSpeed],
						label: { position: nearRight ? 'left' : 'right' },
					};
				}),
				labelLayout: { moveOverlap: 'shiftY' },
				z: 3,
			},
			{
				id: 'sectors',
				type: 'scatter',
				symbol: 'rect',
				symbolSize: [4, 14],
				silent: true,
				itemStyle: { color: theme['--sector-purple'] },
				// Above the mark: corner labels take its sides.
				label: {
					...label,
					position: 'top',
					color: theme['--sector-purple'],
					formatter: (param: { dataIndex: number }) =>
						`S${sectors[param.dataIndex].sector}`,
				},
				data: sectors.map(mark => {
					const index = Math.round(mark.distance / lap.step);
					return index < x.length ? [x[index], z[index]] : [mark.x, mark.z];
				}),
				z: 3,
			},
			{
				id: 'start',
				type: 'scatter',
				symbol: 'rect',
				symbolSize: [6, 18],
				silent: true,
				itemStyle: { color: theme['--text-primary'] },
				data: x.length > 0 ? [[x[0], z[0]]] : [],
				z: 3,
			},
			{
				id: 'car',
				type: 'scatter',
				symbolSize: 14,
				silent: true,
				itemStyle: {
					color: theme['--stroke-active'],
					borderColor: theme['--text-primary'],
					borderWidth: 2,
				},
				data: [],
				z: 4,
			},
		],
	};
};
