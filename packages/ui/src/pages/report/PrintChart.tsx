import React, { FC, useEffect, useRef } from 'react';
import type { EChartsCoreOption } from 'echarts/core';

import echarts from 'src/modules/chart/echartsCore';

import classes from './printReport.module.scss';

interface PrintChartProps {
	/** Builds the option for the chart's size in pixels. */
	build: (width: number, height: number) => EChartsCoreOption;
	height: number;
	ariaLabel: string;
}

/** A static chart for paper: drawn once at a high pixel ratio so it prints sharp. */
const PrintChart: FC<PrintChartProps> = props => {
	const { build, height, ariaLabel } = props;

	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return undefined;
		const chart = echarts.init(container, undefined, {
			renderer: 'canvas',
			devicePixelRatio: 3,
		});
		chart.setOption(build(container.clientWidth, height));
		return () => chart.dispose();
	}, [build, height]);

	return (
		<div
			ref={containerRef}
			className={classes.chart}
			style={{ height }}
			role="img"
			aria-label={ariaLabel}
		/>
	);
};

export default PrintChart;
