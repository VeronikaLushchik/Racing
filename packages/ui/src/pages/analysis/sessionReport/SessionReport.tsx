import React, { FC, useMemo, useState } from 'react';

import Button from '~@ui/Button/Button';
import Panel from '~@ui/Panel/Panel';
import PrintReport from 'src/pages/report/PrintReport';
import LapTimesChart from './LapTimesChart';
import TyreChoice from '../tyreChoice/TyreChoice';
import ReportDetailsForm from './ReportDetailsForm';
import SetupAdviceList, { changeText } from 'src/pages/setup/common/SetupAdviceList';

import useTranslation from '~@engines/translations/useTranslation';
import { sheetName } from 'src/pages/setup/common/setupFunctions';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import useSetupEvidence from 'src/modules/carSetup/useSetupEvidence';
import { useActiveSetup } from 'src/modules/carSetup/setupSheets';
import { useCarProfile } from 'src/modules/carProfile/carProfile';
import { useWeather } from 'src/modules/weather/manualWeather';
import { buildSessionReport } from '~@engines/racingMath/sessionReportModel';
import { improvementText, improvementTitle } from './sessionReportFunctions';
import { coachText } from './coachFunctions';
import { buildCoachNotes } from '~@engines/racingMath/coachSummaryModel';
import { formatDelta, formatLapTime } from 'src/services/functions';
import { ServerStatusError } from 'src/services/serverStatusError';
import { IS_BROWSER_DEMO } from 'src/constants/serverAddress';

import { INSIGHT_KEYS } from '../ghostLap/ghostLapConstants';
import { FINDING_KEYS, PEDAL_ROWS } from './sessionReportConstants';

import classes from './sessionReport.module.scss';

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const seconds = (value: number, digits = 2): string => `${value.toFixed(digits)} s`;
const sectorTime = (ms: number): string =>
	ms >= 60000 ? formatLapTime(ms) : (ms / 1000).toFixed(3);

/** The relay's reason for a failed export, or a note that it could not be reached. */
const exportErrorText = (error: unknown): string | null => {
	if (error === null) return null;
	if (error instanceof ServerStatusError) return error.message;
	// fetch rejects with a TypeError when nothing answers on the relay's port.
	if (error instanceof TypeError) return 'relay not reachable';
	return error instanceof Error ? error.message : '';
};

const SessionReport: FC = () => {
	const t = useTranslation();
	const { laps, lapRecords, sessionEndedAt, session } = useTelemetryMeta();
	const evidence = useSetupEvidence();
	const setup = useActiveSetup();
	const profile = useCarProfile();
	const weather = useWeather();
	const [isExporting, setIsExporting] = useState(false);
	/** Why the last export failed (empty when the relay gave no reason); null when it did not. */
	const [exportError, setExportError] = useState<string | null>(null);

	const report = useMemo(
		() =>
			buildSessionReport({
				records: lapRecords,
				summaries: laps,
				evidence,
				setup: setup?.values ?? null,
				tyreWindowC: profile.tyreWindowC,
				tyrePressureKpa: profile.tyrePressureKpa,
				weather,
				engine: session
					? { shiftRpm: session.shiftRpm ?? null, rpmLimit: session.rpmLimit ?? null }
					: null,
			}),
		[laps, lapRecords, evidence, setup, profile, weather, session],
	);

	const coachNotes = useMemo(() => (report ? buildCoachNotes(report) : []), [report]);

	if (!report) {
		return (
			<Panel title={t('report.title')}>
				<p className={classes.empty_text}>{t('report.needLap')}</p>
				<p className={classes.empty_hint}>{t('analysis.recordingHint')}</p>
			</Panel>
		);
	}

	const { summary } = report;
	const sectorCount = report.sectors.length;
	const bestLapMs = summary.bestLapMs ?? 0;
	const stats: { label: string; value: string; hint?: string; tone?: string }[] = [
		{
			label: t('report.bestLap'),
			value: formatLapTime(summary.bestLapMs),
			hint: t('analysis.lapShort', summary.bestLap ?? 0),
			tone: 'best',
		},
		{
			label: t('report.idealLap'),
			value: formatLapTime(summary.idealLapMs),
			hint:
				summary.idealLapMs !== null
					? `${formatDelta((summary.idealLapMs - bestLapMs) / 1000)} s`
					: t('report.needTwoLapsShort'),
			tone: 'ideal',
		},
		{
			label: t('report.theoreticalBest'),
			value: formatLapTime(summary.theoreticalBestMs),
			hint:
				summary.theoreticalBestMs !== null
					? `${formatDelta((summary.theoreticalBestMs - bestLapMs) / 1000)} s`
					: undefined,
		},
		{
			label: t('report.average'),
			value: formatLapTime(summary.meanCleanMs),
			hint:
				summary.meanCleanMs !== null
					? `${formatDelta((summary.meanCleanMs - bestLapMs) / 1000)} s`
					: undefined,
		},
		{
			label: t('report.spread'),
			value:
				summary.stdDevCleanMs !== null
					? `±${(summary.stdDevCleanMs / 1000).toFixed(2)}`
					: '—',
			hint: t('report.nearBest', summary.lapsNearBest),
		},
		{
			label: t('report.laps'),
			value: `${summary.cleanLapCount} / ${summary.lapCount}`,
			hint: t('report.distance', summary.distanceKm.toFixed(1)),
		},
	];

	return (
		<div className={classes.report}>
			<div className={classes.status_row}>
				<p
					className={classes.status}
					data-is-ended={sessionEndedAt !== null}
				>
					{sessionEndedAt !== null ? t('report.statusEnded') : t('report.statusLive')}
					{session?.title ? ` · ${session.title}` : ''}
				</p>
				{exportError !== null && (
					<p className={classes.export_error}>
						{t('print.pdfError')}
						{exportError && (
							<span className={classes.export_reason}>
								{t('print.pdfReason', exportError)}
							</span>
						)}
					</p>
				)}
				{/* The relay renders the PDF; the static demo has none. */}
				{!IS_BROWSER_DEMO && (
					<Button
						variant="secondary"
						disabled={isExporting || lapRecords.length === 0}
						onClick={() => {
							setExportError(null);
							setIsExporting(true);
						}}
					>
						{isExporting ? t('print.pdfLoading') : t('print.button')}
					</Button>
				)}
			</div>
			<ReportDetailsForm />
			{isExporting && (
				<PrintReport
					onDone={error => {
						setIsExporting(false);
						setExportError(exportErrorText(error));
					}}
				/>
			)}

			<div className={classes.stats}>
				{stats.map(stat => (
					<div
						key={stat.label}
						className={classes.stat}
					>
						<span className={classes.stat_label}>{stat.label}</span>
						<strong
							className={classes.stat_value}
							data-tone={stat.tone}
						>
							{stat.value}
						</strong>
						{stat.hint && <span className={classes.stat_hint}>{stat.hint}</span>}
					</div>
				))}
			</div>

			{coachNotes.length > 0 && (
				<Panel
					title={t('coach.title')}
					subtitle={t('coach.hint')}
				>
					<p className={classes.coach}>
						{coachNotes.map(note => coachText(t, note)).join(' ')}
					</p>
				</Panel>
			)}

			<div className={classes.row}>
				<Panel
					title={t('report.improveTitle')}
					subtitle={t('report.improveHint')}
				>
					{report.improvements.length === 0 ? (
						<p className={classes.empty_text}>
							{summary.cleanLapCount < 2
								? t('report.needTwoLaps')
								: t('report.improveNone')}
						</p>
					) : (
						<ol className={classes.improvements}>
							{report.improvements.map((item, index) => (
								<li
									key={`${item.kind}-${index}`}
									className={classes.improvement}
									data-kind={item.kind}
								>
									<h3 className={classes.improvement_title}>
										{improvementTitle(t, item)}
									</h3>
									<p className={classes.text}>{improvementText(t, item)}</p>
								</li>
							))}
						</ol>
					)}
				</Panel>
				<Panel
					title={t('report.lapChart')}
					subtitle={t('report.lapChartHint')}
					className={classes.chart_panel}
				>
					<LapTimesChart
						report={report}
						ariaLabel={t('report.lapChart')}
					/>
				</Panel>
			</div>

			<Panel
				title={t('report.cornersTitle')}
				subtitle={t('report.cornersHint', summary.bestLap ?? 0)}
			>
				{report.corners.length === 0 ? (
					<p className={classes.empty_text}>{t('report.needTwoLaps')}</p>
				) : (
					<div className={classes.table_wrap}>
						<table className={classes.table}>
							<thead>
								<tr>
									<th>{t('ghost.corner')}</th>
									<th>{t('report.col.fastestOn')}</th>
									<th>{t('report.col.bestLapLoss')}</th>
									<th>{t('report.col.meanLoss')}</th>
									<th>{t('report.col.apex')}</th>
									<th>{t('report.col.apexSpread')}</th>
									<th>{t('report.col.brakeSpread')}</th>
								</tr>
							</thead>
							<tbody>
								{report.corners.map(corner => (
									<tr key={corner.number}>
										<td>
											<strong>T{corner.number}</strong>
											<span className={classes.muted}>
												{' '}
												{corner.distance.toFixed(0)} m
											</span>
										</td>
										<td>
											{t('analysis.lapShort', corner.bestLap)}{' '}
											<span className={classes.muted}>
												{seconds(corner.bestTimeS)}
											</span>
										</td>
										<td data-is-loss={corner.bestLapLossS >= 0.03}>
											{corner.bestLapLossS > 0.005
												? `+${seconds(corner.bestLapLossS)}`
												: '—'}
										</td>
										<td data-is-loss={corner.meanLossS >= 0.1}>
											+{seconds(corner.meanLossS)}
										</td>
										<td>
											{corner.bestApexKmh.toFixed(0)}{' '}
											<span className={classes.muted}>
												/ {corner.meanApexKmh.toFixed(0)} km/h
											</span>
										</td>
										<td data-is-loss={corner.apexSpreadKmh >= 4}>
											±{corner.apexSpreadKmh.toFixed(1)} km/h
										</td>
										<td
											data-is-loss={
												corner.brakeSpreadM !== null &&
												corner.brakeSpreadM >= 8
											}
										>
											{corner.brakeSpreadM === null
												? t('report.flat')
												: `±${corner.brakeSpreadM.toFixed(0)} m`}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Panel>

			<div className={classes.row}>
				<Panel
					title={t('report.lapsTitle')}
					subtitle={report.isSyntheticSectors ? t('report.sectorsSynthetic') : undefined}
				>
					<div className={classes.table_wrap}>
						<table className={classes.table}>
							<thead>
								<tr>
									<th>{t('common.lap')}</th>
									<th>{t('report.col.time')}</th>
									<th>{t('report.col.delta')}</th>
									{report.sectors.map((_, index) => (
										<th key={index}>S{index + 1}</th>
									))}
									<th>{t('report.col.notes')}</th>
								</tr>
							</thead>
							<tbody>
								{report.laps.map(lap => (
									<tr
										key={lap.lap}
										data-is-clean={lap.isClean}
									>
										<td>{lap.lap}</td>
										<td data-is-best={lap.isBest}>
											{formatLapTime(lap.lapTimeMs)}
										</td>
										<td>
											{lap.isBest
												? '—'
												: formatDelta(lap.deltaToBestMs / 1000)}
										</td>
										{report.sectors.map((sector, index) => (
											<td
												key={index}
												data-is-best={sector.bestLap === lap.lap}
											>
												{lap.sectorsMs[index] !== undefined
													? sectorTime(lap.sectorsMs[index])
													: '—'}
											</td>
										))}
										<td className={classes.muted}>
											{[
												lap.isBest && t('analysis.best'),
												!lap.isValid && t('timing.invalid'),
												lap.isPitLap && t('timing.pit'),
												lap.isOutlier && t('report.outlier'),
												lap.isUntraced && t('report.untraced'),
											]
												.filter(Boolean)
												.join(' · ')}
										</td>
									</tr>
								))}
							</tbody>
							{sectorCount > 0 && (
								<tfoot>
									<tr>
										<td colSpan={3}>{t('report.bestSectors')}</td>
										{report.sectors.map((sector, index) => (
											<td key={index}>
												{sectorTime(sector.bestMs)}
												<span className={classes.muted}>
													{' '}
													L{sector.bestLap}
												</span>
											</td>
										))}
										<td />
									</tr>
									<tr>
										<td colSpan={3}>{t('report.sectorSpread')}</td>
										{report.sectors.map((sector, index) => (
											<td key={index}>
												±{(sector.stdDevMs / 1000).toFixed(2)}
											</td>
										))}
										<td />
									</tr>
								</tfoot>
							)}
						</table>
					</div>
				</Panel>

				<Panel
					title={t('report.drivingTitle')}
					subtitle={t('report.drivingHint')}
				>
					{report.pedals && (
						<table className={classes.table}>
							<thead>
								<tr>
									<th />
									<th>{t('report.bestLap')}</th>
									<th>{t('report.average')}</th>
								</tr>
							</thead>
							<tbody>
								{PEDAL_ROWS.map(row => (
									<tr key={row.key}>
										<td>{t(row.tKey)}</td>
										<td>{percent(report.pedals?.best[row.key] ?? 0)}</td>
										<td>{percent(report.pedals?.mean[row.key] ?? 0)}</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
					{report.findings.length === 0 ? (
						<p className={classes.muted}>{t('report.drivingNone')}</p>
					) : (
						<ul className={classes.findings}>
							{report.findings.map(finding => (
								<li
									key={finding.id}
									className={classes.text}
								>
									{t(FINDING_KEYS[finding.id], ...finding.args)}
								</li>
							))}
						</ul>
					)}
				</Panel>
			</div>

			<div className={classes.row}>
				<Panel
					title={t('report.setupTitle')}
					subtitle={
						setup
							? t('setup.adviceFor', sheetName(t, setup.name))
							: t('setup.adviceWithoutSheet')
					}
				>
					{report.setupFrames === 0 ? (
						<p className={classes.empty_text}>{t('report.setupNoFrames')}</p>
					) : report.setupAdvice.length === 0 ? (
						<p className={classes.empty_text}>{t('report.setupNone')}</p>
					) : (
						<SetupAdviceList advice={report.setupAdvice} />
					)}
				</Panel>
				<Panel
					title={t('report.conditionsTitle')}
					subtitle={t(
						'report.conditions',
						weather.airTempC.toFixed(0),
						weather.trackTempC.toFixed(0),
						t(`weather.${weather.condition}` as TTranslationKey),
					)}
				>
					<ul className={classes.findings}>
						{report.weatherAdvice.map(item => (
							<li
								key={item.id}
								className={classes.text}
								data-tone={item.tone}
							>
								{t(`weather.advice.${item.id}` as TTranslationKey)}
							</li>
						))}
					</ul>
				</Panel>
			</div>

			<TyreChoice />
		</div>
	);
};

export default SessionReport;
