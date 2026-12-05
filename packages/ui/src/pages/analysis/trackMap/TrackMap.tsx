import React, { FC, useMemo, useState } from 'react';

import Panel from '~@ui/Panel/Panel';
import SegmentedToggle from '~@ui/SegmentedToggle/SegmentedToggle';
import LapSelect from '../common/LapSelect';
import TrackMapChart from './TrackMapChart';

import useTranslation from '~@engines/translations/useTranslation';
import { useTheme } from '~@ui/common/themeContext';
import { buildDeltaSeries, findCorners } from '~@engines/racingMath/ghostLapModel';
import { sectorMarks } from '~@engines/racingMath/trackMapModel';
import { buildRoad, lateralOffset, lineDifferences } from '~@engines/racingMath/racingLineModel';
import { formatLapTime } from 'src/services/functions';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { findBestRecord, resolveRecord } from '../common/analysisFunctions';
import { trackChannelValues, trackColorScale, TTrackLine } from './trackMapFunctions';

import {
	LINE_MODE_KEYS,
	LINE_MODES,
	TLineMode,
	TRACK_CHANNEL_KEYS,
	TRACK_CHANNELS,
	TTrackChannel,
} from './trackMapConstants';

import { TOption } from 'src/typings';

import classes from './trackMap.module.scss';

const TrackMap: FC = () => {
	const t = useTranslation();
	const theme = useTheme();
	const { lapRecords } = useTelemetryMeta();

	const [chosenLap, setChosenLap] = useState<number | null>(null);
	const [channel, setChannel] = useState<TTrackChannel>('speed');
	const [lineMode, setLineMode] = useState<TLineMode>('best');

	const best = useMemo(() => findBestRecord(lapRecords), [lapRecords]);
	const lap = resolveRecord(lapRecords, chosenLap, best?.lap ?? null);
	const isBestShown = !!lap && lap.lap === best?.lap;
	const activeChannel: TTrackChannel = channel === 'delta' && isBestShown ? 'speed' : channel;

	const delta = useMemo(
		() => (lap && best && !isBestShown ? buildDeltaSeries(best, lap) : null),
		[lap, best, isBestShown],
	);
	const values = useMemo(
		() => (lap ? trackChannelValues(lap, activeChannel, delta) : null),
		[lap, activeChannel, delta],
	);
	const scale = useMemo(
		() => (values ? trackColorScale(activeChannel, values, theme) : null),
		[activeChannel, values, theme],
	);
	const corners = useMemo(() => (lap ? findCorners(lap.channels.speed, lap.step) : []), [lap]);
	const sectors = useMemo(() => (lap ? sectorMarks(lap) : []), [lap]);

	const road = useMemo(() => buildRoad(lapRecords), [lapRecords]);
	const reference = best && lap && best.lap !== lap.lap ? best : null;
	const lines = useMemo<TTrackLine[]>(() => {
		if (!lap || lineMode === 'lap') return [];
		const others =
			lineMode === 'all'
				? lapRecords.filter(
						record => record.lap !== lap.lap && record.isValid && !record.isPitLap,
					)
				: reference
					? [reference]
					: [];
		return others.map(record => ({
			lap: record.lap,
			isReference: record.lap === reference?.lap,
			x: record.channels.x,
			z: record.channels.z,
		}));
	}, [lap, lapRecords, lineMode, reference]);
	const lineGap = useMemo(() => {
		if (!road || !lap || !reference) return null;
		const own = lateralOffset(lap, road);
		const ref = lateralOffset(reference, road);
		return own.map((value, i) => (i < ref.length ? value - ref[i] : 0));
	}, [road, lap, reference]);
	const differences = useMemo(
		() =>
			lineGap && lap
				? lineDifferences(lineGap, new Float32Array(lineGap.length), lap.step)
				: [],
		[lineGap, lap],
	);
	const labels = useMemo(
		() => ({
			right: t('trackMap.rightOf'),
			left: t('trackMap.leftOf'),
			reference: reference ? t('trackMap.referenceLap', reference.lap) : '',
		}),
		[t, reference],
	);
	const lineOptions = useMemo<TOption<TLineMode>[]>(
		() => LINE_MODES.map(item => ({ value: item, label: t(LINE_MODE_KEYS[item]) })),
		[t],
	);

	const channelOptions = useMemo<TOption<TTrackChannel>[]>(
		() =>
			TRACK_CHANNELS.filter(item => item !== 'delta' || !isBestShown).map(item => ({
				value: item,
				label: t(TRACK_CHANNEL_KEYS[item]),
			})),
		[t, isBestShown],
	);

	if (!lap || !values || !scale) {
		return (
			<Panel title={t('trackMap.title')}>
				<p className={classes.empty_text}>{t('trackMap.needLap')}</p>
				<p className={classes.empty_hint}>{t('analysis.recordingHint')}</p>
			</Panel>
		);
	}

	const channelToggle = (
		<div className={classes.toggles}>
			<SegmentedToggle
				value={lineMode}
				options={lineOptions}
				onSet={setLineMode}
				ariaLabel={t('trackMap.linesLabel')}
			/>
			<SegmentedToggle
				value={activeChannel}
				options={channelOptions}
				onSet={setChannel}
				ariaLabel={t('trackMap.colourBy')}
			/>
		</div>
	);

	const subtitle =
		activeChannel === 'delta' && best
			? t('trackMap.timeLostHint', best.lap)
			: t('trackMap.hint');

	return (
		<div className={classes.track_map}>
			<Panel
				title={t('trackMap.title')}
				subtitle={subtitle}
				actions={channelToggle}
				className={classes.map_panel}
			>
				<TrackMapChart
					lap={lap}
					values={values}
					scale={scale}
					corners={corners}
					sectors={sectors}
					road={road}
					lines={lines}
					lineGap={lineGap}
					labels={labels}
					ariaLabel={t('trackMap.title')}
				/>
			</Panel>
			<div className={classes.side_column}>
				<LapSelect
					label={t('trackMap.lap')}
					records={lapRecords}
					value={lap.lap}
					bestLap={best?.lap ?? null}
					onSet={setChosenLap}
				/>
				<Panel title={t('trackMap.corners')}>
					{corners.length === 0 ? (
						<p className={classes.empty_text}>{t('ghost.noCorners')}</p>
					) : (
						<table className={classes.table}>
							<thead>
								<tr>
									<th>{t('ghost.corner')}</th>
									<th>{t('trackMap.distance')}</th>
									<th>{t('ghost.apexSpeed')}</th>
								</tr>
							</thead>
							<tbody>
								{corners.map(corner => (
									<tr key={corner.number}>
										<td>T{corner.number}</td>
										<td>{corner.distance.toFixed(0)} m</td>
										<td>{corner.minSpeed.toFixed(0)} km/h</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</Panel>
				{reference && (
					<Panel title={t('trackMap.lineTitle', reference.lap)}>
						{differences.length === 0 ? (
							<p className={classes.empty_text}>{t('trackMap.lineSame')}</p>
						) : (
							<table className={classes.table}>
								<thead>
									<tr>
										<th>{t('trackMap.distance')}</th>
										<th>{t('trackMap.lineGap')}</th>
									</tr>
								</thead>
								<tbody>
									{differences.map(item => (
										<tr key={item.distance}>
											<td>{item.distance.toFixed(0)} m</td>
											<td>
												{Math.abs(item.gapM).toFixed(1)} m{' '}
												{item.gapM > 0
													? t('trackMap.rightShort')
													: t('trackMap.leftShort')}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
					</Panel>
				)}
				<p className={classes.lap_time}>
					{t('analysis.lapShort', lap.lap)} · {formatLapTime(lap.lapTimeMs)}
				</p>
				{road && <p className={classes.empty_hint}>{t('trackMap.roadHint', road.laps)}</p>}
				<p className={classes.empty_hint}>{t('trackMap.opponentsHint')}</p>
			</div>
		</div>
	);
};

export default TrackMap;
