import React, { FC, useEffect, useRef } from 'react';

import echarts from 'src/modules/chart/echartsCore';
import { useTheme } from '~@ui/common/themeContext';
import { useTelemetryStore } from 'src/modules/telemetry/useTelemetry';
import { buildTrackMapOption, displayRoad, TColorScale, TTrackLine } from './trackMapFunctions';

import { LIVE_CAR_HZ } from './trackMapConstants';

import { TCorner } from '~@engines/racingMath/ghostLapModel';
import { TSectorMark } from '~@engines/racingMath/trackMapModel';
import { nearestRoadIndex, TRoad, widenPoint } from '~@engines/racingMath/racingLineModel';
import { TLapRecord } from 'src/modules/telemetry/lapTypings';

import classes from './trackMap.module.scss';

interface TrackMapChartProps {
	lap: TLapRecord;
	values: Float32Array;
	scale: TColorScale;
	corners: TCorner[];
	sectors: TSectorMark[];
	road: TRoad | null;
	lines: TTrackLine[];
	lineGap: Float32Array | null;
	labels: { right: string; left: string; reference: string };
	ariaLabel: string;
}

const TrackMapChart: FC<TrackMapChartProps> = props => {
	const { lap, values, scale, corners, sectors, road, lines, lineGap, labels, ariaLabel } = props;

	const store = useTelemetryStore();
	const theme = useTheme();

	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return undefined;
		}

		const build = () =>
			buildTrackMapOption(
				{
					lap,
					values,
					scale,
					corners,
					sectors,
					road,
					lines,
					lineGap,
					labels,
					width: container.clientWidth,
					height: container.clientHeight,
				},
				theme,
			);

		const chart = echarts.init(container, undefined, { renderer: 'canvas' });
		chart.setOption(build());

		const observer = new ResizeObserver(() => {
			chart.resize();
			chart.setOption(build());
			display = displayRoad(road, container.clientWidth, container.clientHeight);
		});
		observer.observe(container);

		// The map widens the road; the live car is moved onto it the same way.
		let display = displayRoad(road, container.clientWidth, container.clientHeight);
		let roadIndex = -1;
		const placeCar = (x: number, z: number): number[] => {
			if (!display) return [x, z];
			roadIndex = nearestRoadIndex(display.road, x, z, roadIndex);
			return widenPoint(display, x, z, roadIndex);
		};

		let lastVersion = -1;
		const timer = window.setInterval(() => {
			const frame = store.latestFrame;
			if (!frame || store.frameVersion === lastVersion) {
				return;
			}
			lastVersion = store.frameVersion;
			chart.setOption(
				{ series: [{ id: 'car', data: [placeCar(frame.x, frame.z)] }] },
				{ lazyUpdate: true },
			);
		}, 1000 / LIVE_CAR_HZ);

		return () => {
			window.clearInterval(timer);
			observer.disconnect();
			chart.dispose();
		};
	}, [lap, values, scale, corners, sectors, road, lines, lineGap, labels, theme, store]);

	return (
		<div
			ref={containerRef}
			className={classes.track_chart}
			role="img"
			aria-label={ariaLabel}
		/>
	);
};

export default TrackMapChart;
