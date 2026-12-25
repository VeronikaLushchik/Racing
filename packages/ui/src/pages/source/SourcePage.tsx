import React, { FC, useCallback, useState } from 'react';
import { useHistory } from 'react-router-dom';

import { TSourceKind, TSourceOptions } from '@racing/shared';

import Button from '~@ui/Button/Button';
import Field from '~@ui/Field/Field';
import PageContent from '~@ui/PageContent/PageContent';
import SourceCard from './SourceCard';

import useTranslation from '~@engines/translations/useTranslation';
import { safeStorage } from 'src/services/functions';
import useTelemetry, { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { useF1Drivers, useF1Sessions, useRecordings } from './sourceQueries';

import { CONSOLE_IP_STORAGE_KEY } from 'src/constants/commonConstants';
import { IS_BROWSER_DEMO } from 'src/constants/serverAddress';
import { DEMO_RACE_LAPS, F1_SEASONS, PLAYBACK_RATES, REPLAY_RATES } from './sourceConstants';

import classes from './source.module.scss';

const SourcePage: FC = () => {
	const t = useTranslation();
	const history = useHistory();
	const { send } = useTelemetry();
	const { relaySource, relayState, relayMessage, connection } = useTelemetryMeta();

	const [consoleIp, setConsoleIp] = useState(() => safeStorage.get(CONSOLE_IP_STORAGE_KEY) ?? '');
	const [year, setYear] = useState(F1_SEASONS[1]);
	const [sessionKey, setSessionKey] = useState<number | null>(null);
	const [driverNumber, setDriverNumber] = useState<number | null>(null);
	const [f1Rate, setF1Rate] = useState(1);
	const [mockRate, setMockRate] = useState(1);
	const [raceLaps, setRaceLaps] = useState(DEMO_RACE_LAPS[1]);
	const [recording, setRecording] = useState('');
	const [replayRate, setReplayRate] = useState(1);
	const [replayFile, setReplayFile] = useState('');

	// The static demo has no relay behind it: only the demo race can run.
	const isRelayOnline = connection === 'open' && !IS_BROWSER_DEMO;
	const { f1Sessions, isF1SessionsLoading, isF1SessionsError } = useF1Sessions(
		year,
		isRelayOnline,
	);
	const { f1Drivers, isF1DriversLoading } = useF1Drivers(sessionKey);
	const { recordings } = useRecordings();

	const start = useCallback(
		(source: TSourceKind, options: TSourceOptions) => {
			setReplayFile(options.file ?? '');
			send({ type: 'selectSource', source, options });
			history.push('/driver');
		},
		[send, history],
	);

	const handleStartGt7 = useCallback(() => {
		safeStorage.set(CONSOLE_IP_STORAGE_KEY, consoleIp.trim());
		start('gt7', { consoleIp: consoleIp.trim() });
	}, [consoleIp, start]);

	const handleStop = useCallback(() => send({ type: 'stopSource' }), [send]);

	const isActive = (kind: TSourceKind): boolean => relaySource === kind && relayState !== 'idle';

	const rateSelect = (
		value: number,
		onChange: (rate: number) => void,
		rates: number[] = PLAYBACK_RATES,
	) => (
		<Field label={t('common.speedRate')}>
			<select
				value={value}
				onChange={event => onChange(Number(event.target.value))}
			>
				{rates.map(rate => (
					<option
						key={rate}
						value={rate}
					>
						×{rate}
					</option>
				))}
			</select>
		</Field>
	);

	return (
		<PageContent>
			<div className={classes.intro}>
				<div>
					<h1 className={classes.intro_title}>{t('source.title')}</h1>
					<p className={classes.intro_text}>{t('source.intro')}</p>
					{IS_BROWSER_DEMO && (
						<p className={classes.intro_text}>{t('source.browserDemoNote')}</p>
					)}
					{relayState === 'error' && relayMessage && (
						<p className={classes.error_text}>{relayMessage}</p>
					)}
				</div>
				{relayState !== 'idle' && (
					<Button
						variant="secondary"
						onClick={handleStop}
					>
						{t('common.stop')}
					</Button>
				)}
			</div>
			<div className={classes.cards_grid}>
				<SourceCard
					title={t('source.gt7Title')}
					description={t('source.gt7Description')}
					isActive={isActive('gt7')}
					canStart={isRelayOnline && consoleIp.trim().length > 0}
					onStart={handleStartGt7}
				>
					<Field
						label={t('source.consoleIp')}
						hint={t('source.consoleIpHint')}
					>
						<input
							value={consoleIp}
							placeholder="192.168.1.50"
							inputMode="decimal"
							onChange={event => setConsoleIp(event.target.value)}
						/>
					</Field>
				</SourceCard>

				<SourceCard
					title={t('source.f1Title')}
					description={t('source.f1Description')}
					isActive={isActive('f1')}
					canStart={isRelayOnline && sessionKey !== null && driverNumber !== null}
					onStart={() =>
						start('f1', {
							f1SessionKey: sessionKey ?? undefined,
							f1DriverNumber: driverNumber ?? undefined,
							rate: f1Rate,
						})
					}
				>
					<Field label={t('source.year')}>
						<select
							value={year}
							onChange={event => {
								setYear(Number(event.target.value));
								setSessionKey(null);
								setDriverNumber(null);
							}}
						>
							{F1_SEASONS.map(season => (
								<option
									key={season}
									value={season}
								>
									{season}
								</option>
							))}
						</select>
					</Field>
					<Field label={t('source.race')}>
						<select
							value={sessionKey ?? ''}
							disabled={isF1SessionsLoading || f1Sessions.length === 0}
							onChange={event => {
								setSessionKey(
									event.target.value ? Number(event.target.value) : null,
								);
								setDriverNumber(null);
							}}
						>
							<option value="">
								{isF1SessionsLoading ? t('common.loading') : '—'}
							</option>
							{f1Sessions.map(session => (
								<option
									key={session.session_key}
									value={session.session_key}
								>
									{session.date_start.slice(0, 10)} · {session.country_name}
								</option>
							))}
						</select>
					</Field>
					<Field label={t('source.driver')}>
						<select
							value={driverNumber ?? ''}
							disabled={sessionKey === null || isF1DriversLoading}
							onChange={event =>
								setDriverNumber(
									event.target.value ? Number(event.target.value) : null,
								)
							}
						>
							<option value="">
								{isF1DriversLoading ? t('common.loading') : '—'}
							</option>
							{f1Drivers.map(driver => (
								<option
									key={driver.driver_number}
									value={driver.driver_number}
								>
									#{driver.driver_number} {driver.full_name} · {driver.team_name}
								</option>
							))}
						</select>
					</Field>
					{rateSelect(f1Rate, setF1Rate)}
					{isF1SessionsError && (
						<p className={classes.error_text}>{t('source.f1Offline')}</p>
					)}
				</SourceCard>

				<SourceCard
					title={t('source.mockTitle')}
					description={t('source.mockDescription')}
					isActive={isActive('mock')}
					canStart={isRelayOnline || IS_BROWSER_DEMO}
					onStart={() => start('mock', { rate: mockRate, raceLaps })}
				>
					<Field
						label={t('source.raceLaps')}
						hint={t('source.raceLapsHint')}
					>
						<select
							value={raceLaps}
							onChange={event => setRaceLaps(Number(event.target.value))}
						>
							{DEMO_RACE_LAPS.map(laps => (
								<option
									key={laps}
									value={laps}
								>
									{t('source.lapsCount', laps)}
								</option>
							))}
						</select>
					</Field>
					{rateSelect(mockRate, setMockRate, REPLAY_RATES)}
				</SourceCard>

				<section
					className={classes.source_card}
					data-is-active={isActive('replay') && replayFile.startsWith('import-')}
				>
					<header className={classes.card_header}>
						<h2 className={classes.card_title}>{t('source.importTitle')}</h2>
					</header>
					<p className={classes.card_description}>{t('source.importDescription')}</p>
					<div className={classes.card_form} />
					<Button
						variant="secondary"
						onClick={() => history.push('/upload')}
					>
						{t('source.toUpload')}
					</Button>
				</section>

				<SourceCard
					title={t('source.replayTitle')}
					description={t('source.replayDescription')}
					isActive={isActive('replay') && !replayFile.startsWith('import-')}
					canStart={isRelayOnline && recording !== ''}
					onStart={() => start('replay', { file: recording, rate: replayRate })}
				>
					{recordings.length === 0 ? (
						<p className={classes.intro_text}>{t('source.noRecordings')}</p>
					) : (
						<Field label={t('source.recording')}>
							<select
								value={recording}
								onChange={event => setRecording(event.target.value)}
							>
								<option value="">—</option>
								{recordings.map(name => (
									<option
										key={name}
										value={name}
									>
										{name}
									</option>
								))}
							</select>
						</Field>
					)}
					{rateSelect(replayRate, setReplayRate, REPLAY_RATES)}
				</SourceCard>
			</div>
		</PageContent>
	);
};

export default SourcePage;
