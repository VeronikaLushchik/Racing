import React, { FC, useCallback, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';

import LapTimesChart from 'src/pages/analysis/sessionReport/LapTimesChart';
import SetupAdviceList from 'src/pages/setup/common/SetupAdviceList';
import VehicleModelPanel from 'src/pages/setup/vehicleModel/VehicleModelPanel';
import PrintChart from './PrintChart';

import themeContext, { TThemeContext } from '~@ui/common/themeContext';
import useTranslation from '~@engines/translations/useTranslation';
import { sheetName } from 'src/pages/setup/common/setupFunctions';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import useSetupEvidence from 'src/modules/carSetup/useSetupEvidence';
import { useActiveSetup } from 'src/modules/carSetup/setupSheets';
import { useCarProfile } from 'src/modules/carProfile/carProfile';
import { useWeather } from 'src/modules/weather/manualWeather';
import { useReportDetails } from 'src/modules/sessionReport/reportDetails';
import useTyreChoice from 'src/pages/analysis/tyreChoice/useTyreChoice';
import { planText } from 'src/pages/analysis/tyreChoice/tyreChoiceFunctions';
import { COMPOUND_KEYS } from 'src/pages/analysis/tyreChoice/tyreChoiceConstants';
import { buildSessionReport, TImprovement } from '~@engines/racingMath/sessionReportModel';
import { buildCoachNotes } from '~@engines/racingMath/coachSummaryModel';
import {
	balanceState,
	CORNER_PHASES,
	understeerGradient,
} from '~@engines/racingMath/setupAdvisorModel';
import { findCorners } from '~@engines/racingMath/ghostLapModel';
import { sectorMarks } from '~@engines/racingMath/trackMapModel';
import { buildRoad } from '~@engines/racingMath/racingLineModel';
import { findBestRecord } from 'src/pages/analysis/common/analysisFunctions';
import {
	buildTrackMapOption,
	trackColorScale,
} from 'src/pages/analysis/trackMap/trackMapFunctions';
import { buildTraceOption, medianLap } from './reportTraceFunctions';
import { buildReportDocument } from './reportDocument';
import { useReportPdf } from './reportQueries';
import { formatDelta, formatLapTime } from 'src/services/functions';
import {
	improvementText,
	improvementTitle,
} from 'src/pages/analysis/sessionReport/sessionReportFunctions';
import { coachText } from 'src/pages/analysis/sessionReport/coachFunctions';

import { printTheme } from '~@ui/common/themes';
import { FINDING_KEYS, PEDAL_ROWS } from 'src/pages/analysis/sessionReport/sessionReportConstants';
import { SETUP_GROUPS } from 'src/pages/setup/common/setupConstants';
import { SETUP_FIELD_SPECS } from '~@engines/racingMath/setupAdvisorModel';

import classes from './printReport.module.scss';

interface PrintReportProps {
	/** Called once the PDF is saved (error null) or could not be made. */
	onDone: (error: unknown) => void;
}

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const sectorTime = (ms: number): string =>
	ms >= 60000 ? formatLapTime(ms) : (ms / 1000).toFixed(3);
const average = (values: number[]): number =>
	values.reduce((sum, value) => sum + value, 0) / values.length;

const THEME: TThemeContext = { themeName: 'dark', theme: printTheme };

/**
 * The whole session on A4 pages: summary, where the time is, laps, driving, corners, the track
 * and lines, traces, trail braking, tyres, balance, vehicle model, setup advice and the setup
 * used. It is laid out off screen at paper width, sent to the relay, which prints it with
 * Puppeteer, and the PDF it returns is saved: the user only sees the file download.
 */
const PrintReport: FC<PrintReportProps> = props => {
	const { onDone } = props;

	const t = useTranslation();
	const { laps, lapRecords, session } = useTelemetryMeta();
	const evidence = useSetupEvidence();
	const setup = useActiveSetup();
	// Only the settings the driver filled in: an empty sheet is no sheet.
	const setupRows = useMemo(
		() =>
			SETUP_GROUPS.flatMap(group => group.rows).filter(row =>
				[row.front, row.rear].some(
					field => field && typeof setup?.values[field] === 'number',
				),
			),
		[setup],
	);
	const profile = useCarProfile();
	const weather = useWeather();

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
	const best = useMemo(() => findBestRecord(lapRecords), [lapRecords]);
	const typical = useMemo(() => (best ? medianLap(lapRecords, best) : null), [lapRecords, best]);
	const corners = useMemo(
		() => (best ? findCorners(best.channels.speed, best.step) : []),
		[best],
	);
	const road = useMemo(() => buildRoad(lapRecords), [lapRecords]);
	const gradient = useMemo(
		() => understeerGradient(evidence.steering, profile.wheelbaseM),
		[evidence, profile.wheelbaseM],
	);
	const createdAt = useMemo(() => new Date(), []);
	const tyreChoice = useTyreChoice();

	const details = useReportDetails(session);
	const trackTitle = details.track || session?.title || t('print.unknownTrack');
	// Driver, car and track as the user typed them; the source's own title when none is.
	const headline = [details.driver, details.car, details.track]
		.map(value => value.trim())
		.filter(Boolean)
		.join(' · ');
	const fileTitle = `${t('print.title')} · ${trackTitle} · ${createdAt
		.toISOString()
		.slice(0, 10)}`;

	const paperRef = useRef<HTMLElement>(null);
	const { downloadPdf } = useReportPdf();
	const footer = `${trackTitle} · ${createdAt.toLocaleDateString()}`;

	useEffect(() => {
		// Charts draw on their first frames; take the page once they are there.
		const timer = window.setTimeout(() => {
			if (!paperRef.current) {
				onDone(new Error('Report not rendered'));
				return;
			}
			downloadPdf(
				{
					title: fileTitle,
					html: buildReportDocument(
						paperRef.current,
						printTheme as unknown as Record<string, string>,
						fileTitle,
					),
					footer,
				},
				{ onSuccess: () => onDone(null), onError: error => onDone(error) },
			);
		}, 1500);
		return () => window.clearTimeout(timer);
		// Once, when the export starts.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const buildTrack = useCallback(
		(width: number, height: number) => {
			if (!best) return {};
			const values = best.channels.speed;
			const scale = trackColorScale('speed', values, printTheme);
			return buildTrackMapOption(
				{
					lap: best,
					values,
					scale,
					corners,
					sectors: sectorMarks(best),
					width,
					height,
					road,
					lines: lapRecords
						.filter(
							record => record.lap !== best.lap && record.isValid && !record.isPitLap,
						)
						.map(record => ({
							lap: record.lap,
							isReference: false,
							x: record.channels.x,
							z: record.channels.z,
						})),
					lineGap: null,
					labels: { right: '', left: '', reference: '' },
				},
				printTheme,
			);
		},
		[best, corners, road, lapRecords],
	);
	const buildTraces = useCallback(
		() =>
			best
				? buildTraceOption(best, typical, corners, printTheme, {
						speed: t('print.axis.speed'),
						pedals: t('print.axis.pedals'),
						delta: t('print.axis.delta'),
						distance: t('print.axis.distance'),
					})
				: {},
		[best, typical, corners, t],
	);

	const content = !report ? (
		<p className={classes.text}>{t('report.needLap')}</p>
	) : (
		<>
			<header className={classes.cover}>
				<p className={classes.kicker}>{t('print.kicker')}</p>
				<h1 className={classes.title}>{t('print.title')}</h1>
				<p className={classes.subtitle}>{headline || session?.title || trackTitle}</p>
				<p className={classes.muted}>
					{t('print.generated', createdAt.toLocaleString())}
					{headline && session?.title ? ` · ${session.title}` : ''}
				</p>
				<dl className={classes.stats}>
					{[
						[t('report.bestLap'), formatLapTime(report.summary.bestLapMs)],
						[t('report.idealLap'), formatLapTime(report.summary.idealLapMs)],
						[
							t('report.theoreticalBest'),
							formatLapTime(report.summary.theoreticalBestMs),
						],
						[t('report.average'), formatLapTime(report.summary.meanCleanMs)],
						[
							t('report.spread'),
							report.summary.stdDevCleanMs !== null
								? `±${(report.summary.stdDevCleanMs / 1000).toFixed(2)} s`
								: '—',
						],
						[
							t('report.laps'),
							`${report.summary.cleanLapCount} / ${report.summary.lapCount}`,
						],
					].map(([label, value]) => (
						<div
							key={label}
							className={classes.stat}
						>
							<dt>{label}</dt>
							<dd>{value}</dd>
						</div>
					))}
				</dl>
			</header>

			{coachNotes.length > 0 && (
				<section className={classes.coach}>
					<h2>{t('coach.title')}</h2>
					<p className={classes.coach_text}>
						{coachNotes.map(note => coachText(t, note)).join(' ')}
					</p>
				</section>
			)}

			<section className={classes.section}>
				<h2>{t('print.section.priorities')}</h2>
				<p className={classes.muted}>{t('report.improveHint')}</p>
				{report.improvements.length === 0 ? (
					<p className={classes.text}>{t('report.improveNone')}</p>
				) : (
					<ol className={classes.priorities}>
						{report.improvements.map((item: TImprovement, index) => (
							<li key={`${item.kind}-${index}`}>
								<strong>{improvementTitle(t, item)}</strong>
								<span>{improvementText(t, item)}</span>
							</li>
						))}
					</ol>
				)}
			</section>

			<section className={classes.section}>
				<h2>{t('print.section.laps')}</h2>
				<div className={classes.chart_box}>
					<LapTimesChart
						report={report}
						ariaLabel={t('report.lapChart')}
					/>
				</div>
				<table className={classes.table}>
					<thead>
						<tr>
							<th>{t('common.lap')}</th>
							<th>{t('report.col.time')}</th>
							<th>{t('report.col.delta')}</th>
							{report.sectors.map((_, index) => (
								<th key={index}>S{index + 1}</th>
							))}
							<th>{t('print.col.fuel')}</th>
							<th>{t('print.col.tyreTemp')}</th>
							<th>{t('print.col.wear')}</th>
							<th>{t('report.col.notes')}</th>
						</tr>
					</thead>
					<tbody>
						{report.laps.map(lap => {
							const record = lapRecords.find(item => item.lap === lap.lap);
							const fuel =
								record?.fuelStart != null && record.fuelEnd != null
									? record.fuelStart >= record.fuelEnd
										? (record.fuelStart - record.fuelEnd).toFixed(2)
										: t('print.refuel')
									: '—';
							// Front / rear: one average of four hid fronts at 96 °C over rears at 66 °C.
							const tyres = record?.tyreTempAvg;
							const temps = tyres
								? `${average([tyres[0], tyres[1]]).toFixed(0)} / ${average([tyres[2], tyres[3]]).toFixed(0)}`
								: '—';
							const wear = record?.tyreWearEnd
								? percent(Math.max(...record.tyreWearEnd))
								: '—';
							return (
								<tr
									key={lap.lap}
									data-is-best={lap.isBest}
									data-is-clean={lap.isClean}
								>
									<td>{lap.lap}</td>
									<td>{formatLapTime(lap.lapTimeMs)}</td>
									<td>
										{lap.isBest ? '—' : formatDelta(lap.deltaToBestMs / 1000)}
									</td>
									{report.sectors.map((_, index) => (
										<td key={index}>
											{lap.sectorsMs[index] != null
												? sectorTime(lap.sectorsMs[index])
												: '—'}
										</td>
									))}
									<td>{fuel}</td>
									<td>{temps}</td>
									<td>{wear}</td>
									<td>
										{[
											lap.isPitLap && t('timing.pit'),
											!lap.isValid && t('timing.invalid'),
											lap.isOutlier && t('report.outlier'),
											lap.isUntraced && t('report.untraced'),
										]
											.filter(Boolean)
											.join(', ')}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
				{report.isSyntheticSectors && (
					<p className={classes.muted}>{t('report.sectorsSynthetic')}</p>
				)}
				{report.summary.interruptedLaps.length > 0 && (
					<p className={classes.muted}>
						{t('report.interruptedLaps', report.summary.interruptedLaps.join(', '))}
					</p>
				)}
			</section>

			<section className={classes.section}>
				<h2>{t('print.section.driving')}</h2>
				<p className={classes.muted}>{t('report.drivingHint')}</p>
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
				<ul className={classes.list}>
					{report.findings.length === 0 ? (
						<li>{t('report.drivingNone')}</li>
					) : (
						report.findings.map(finding => (
							<li key={finding.id}>{t(FINDING_KEYS[finding.id], ...finding.args)}</li>
						))
					)}
				</ul>
			</section>

			{best && (
				<section className={classes.section}>
					<h2>{t('print.section.traces')}</h2>
					<p className={classes.muted}>
						{typical
							? t('print.tracesHint', best.lap, typical.lap)
							: t('print.tracesHintSingle', best.lap)}
					</p>
					<PrintChart
						build={buildTraces}
						height={414}
						ariaLabel={t('print.section.traces')}
					/>
				</section>
			)}

			<section className={classes.section}>
				<h2>{t('print.section.corners')}</h2>
				<p className={classes.muted}>
					{t('report.cornersHint', report.summary.bestLap ?? 0)}
				</p>
				{report.corners.length === 0 ? (
					<p className={classes.text}>{t('report.needTwoLaps')}</p>
				) : (
					<table
						className={classes.table}
						data-is-compact="true"
					>
						<thead>
							<tr>
								<th>{t('ghost.corner')}</th>
								<th>{t('trackMap.distance')}</th>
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
									<td>T{corner.number}</td>
									<td>
										{corner.distance.toFixed(0)} {t('units.m')}
									</td>
									<td>{t('analysis.lapShort', corner.bestLap)}</td>
									<td>
										{corner.bestLapLossS.toFixed(2)} {t('units.s')}
									</td>
									<td>
										{corner.meanLossS.toFixed(2)} {t('units.s')}
									</td>
									<td>
										{corner.bestApexKmh.toFixed(0)} /{' '}
										{corner.meanApexKmh.toFixed(0)} {t('units.kmh')}
									</td>
									<td>
										±{corner.apexSpreadKmh.toFixed(1)} {t('units.kmh')}
									</td>
									<td>
										{corner.brakeSpreadM === null
											? t('report.flat')
											: `±${corner.brakeSpreadM.toFixed(0)} ${t('units.m')}`}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
			</section>

			{best && (
				<section className={classes.section}>
					<h2>{t('print.section.track')}</h2>
					<p className={classes.muted}>{t('print.trackHint', best.lap)}</p>
					<PrintChart
						build={buildTrack}
						height={520}
						ariaLabel={t('trackMap.title')}
					/>
					{road && <p className={classes.muted}>{t('trackMap.roadHint', road.laps)}</p>}
				</section>
			)}

			{report.trailBraking && report.trailBraking.corners.length > 0 && (
				<section className={classes.section}>
					<h2>{t('print.section.trail')}</h2>
					<p className={classes.muted}>{t('print.trailHint', report.trailBraking.lap)}</p>
					<table className={classes.table}>
						<thead>
							<tr>
								<th>{t('trail.col.corner')}</th>
								<th>{t('trail.col.release')}</th>
								<th>{t('trail.col.turning')}</th>
								<th>{t('trail.col.releaseLength')}</th>
								<th>{t('trail.col.advice')}</th>
							</tr>
						</thead>
						<tbody>
							{report.trailBraking.corners.map(item => (
								<tr key={item.corner}>
									<td>T{item.corner}</td>
									<td>{item.metrics.releaseBeforeApexM.toFixed(0)} m</td>
									<td>{percent(item.metrics.trailShare)}</td>
									<td>{item.metrics.releaseM.toFixed(0)} m</td>
									<td>
										{t(
											`trail.verdict.${item.metrics.verdict}` as TTranslationKey,
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			)}

			<section
				className={classes.section}
				data-is-new-page="true"
			>
				<h2>{t('print.section.setup')}</h2>
				<p className={classes.muted}>{t('setup.balanceHint')}</p>
				<table className={classes.table}>
					<thead>
						<tr>
							{CORNER_PHASES.map(phase => (
								<th key={phase}>{t(`setup.phase.${phase}` as TTranslationKey)}</th>
							))}
							<th>{t('setup.gradient.all')}</th>
							<th>{t('setup.gradient.slow')}</th>
							<th>{t('setup.gradient.fast')}</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							{CORNER_PHASES.map(phase => {
								const balance = evidence.balance[phase];
								const state = balanceState(balance);
								return (
									<td key={phase}>
										{balance.ratio !== null && state !== 'unknown'
											? `${Math.round(balance.ratio * 100)}% · `
											: ''}
										{t(`setup.balance.${state}` as TTranslationKey)}
									</td>
								);
							})}
							{[gradient?.degPerG, gradient?.slowDegPerG, gradient?.fastDegPerG].map(
								(value, index) => (
									<td key={index}>
										{value === null || value === undefined
											? '—'
											: `${formatDelta(value)}°/G`}
									</td>
								),
							)}
						</tr>
					</tbody>
				</table>
				<p className={classes.muted}>{t('print.gradientNote')}</p>

				<h3>{t('print.adviceTitle')}</h3>
				<p className={classes.muted}>
					{setup && setupRows.length > 0
						? t('setup.adviceFor', sheetName(t, setup.name))
						: t('print.setupNoSheet')}
				</p>
				{report.setupFrames === 0 ? (
					<p className={classes.text}>{t('report.setupNoFrames')}</p>
				) : report.setupAdvice.length === 0 ? (
					<p className={classes.text}>{t('report.setupNone')}</p>
				) : (
					<SetupAdviceList advice={report.setupAdvice} />
				)}
			</section>

			<section className={classes.section}>
				<VehicleModelPanel
					dynamics={evidence.dynamics}
					aids={evidence.aids}
					hasYawRate={!!session?.capabilities.hasYawRate}
					steeringGradientDegPerG={gradient?.degPerG ?? null}
				/>
			</section>

			<section className={classes.section}>
				<h2>{t('print.section.setupSheet')}</h2>
				{!setup || setupRows.length === 0 ? (
					<p className={classes.text}>{t('print.setupNoSheet')}</p>
				) : (
					<table className={classes.table}>
						<thead>
							<tr>
								<th>{sheetName(t, setup.name)}</th>
								<th>{t('setup.front')}</th>
								<th>{t('setup.rear')}</th>
							</tr>
						</thead>
						<tbody>
							{setupRows.map(row => {
								const cell = (field: typeof row.front | undefined) => {
									if (!field) return '';
									const value = setup.values[field];
									const unit = SETUP_FIELD_SPECS[field].unit;
									return value === undefined || value === null
										? '–'
										: `${value}${unit ? ` ${unit}` : ''}`;
								};
								return (
									<tr key={row.key}>
										<td>{t(`setup.field.${row.key}` as TTranslationKey)}</td>
										<td colSpan={row.rear ? 1 : 2}>{cell(row.front)}</td>
										{row.rear && <td>{cell(row.rear)}</td>}
									</tr>
								);
							})}
						</tbody>
					</table>
				)}
			</section>

			<section className={classes.section}>
				<h2>{t('print.section.conditions')}</h2>
				<p className={classes.text}>
					{t(
						'report.conditions',
						weather.airTempC.toFixed(0),
						weather.trackTempC.toFixed(0),
						t(`weather.${weather.condition}` as TTranslationKey),
					)}
				</p>
				<ul className={classes.list}>
					{report.weatherAdvice.map(item => (
						<li key={item.id}>{t(`weather.advice.${item.id}` as TTranslationKey)}</li>
					))}
				</ul>
			</section>

			{tyreChoice.choice && (
				<section className={classes.section}>
					<h2>{t('tyres.title')}</h2>
					{tyreChoice.choice.plans[0] && (
						<p className={classes.text}>
							{t(
								'tyres.best',
								tyreChoice.raceLaps,
								planText(t, tyreChoice.choice.plans[0]),
							)}
						</p>
					)}
					<table className={classes.table}>
						<thead>
							<tr>
								<th>{t('tyres.compound')}</th>
								<th>{t('tyres.pace')}</th>
								<th>{t('tyres.rate')}</th>
								<th>{t('tyres.life')}</th>
								<th>{t('tyres.source')}</th>
							</tr>
						</thead>
						<tbody>
							{tyreChoice.choice.compounds.map(model => (
								<tr key={model.compound}>
									<td>{t(COMPOUND_KEYS[model.compound])}</td>
									<td>{`${model.paceS.toFixed(2)} s`}</td>
									<td>{`+${model.rateS.toFixed(3)} s`}</td>
									<td>
										{model.lifeLaps === null
											? '—'
											: t('tyres.lifeLaps', model.lifeLaps)}
									</td>
									<td>
										{model.isMeasured
											? t('tyres.measured', model.laps)
											: t('tyres.estimated')}
									</td>
								</tr>
							))}
						</tbody>
					</table>
					<ul className={classes.list}>
						{tyreChoice.choice.plans.map(plan => (
							<li key={plan.stints.map(stint => stint.compound).join('-')}>
								{planText(t, plan)}
								{plan.gapS > 0 ? ` · +${plan.gapS.toFixed(1)} s` : ''}
							</li>
						))}
					</ul>
				</section>
			)}

			<section className={classes.section}>
				<h2>{t('print.section.method')}</h2>
				<p className={classes.small}>{t('print.method')}</p>
			</section>
		</>
	);

	return createPortal(
		<themeContext.Provider value={THEME}>
			<div
				className={classes.print_root}
				style={printTheme as React.CSSProperties}
				aria-hidden="true"
			>
				<article
					ref={paperRef}
					className={classes.paper}
				>
					{content}
				</article>
			</div>
		</themeContext.Provider>,
		document.body,
	);
};

export default PrintReport;
