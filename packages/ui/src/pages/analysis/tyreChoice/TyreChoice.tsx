import React, { FC, useCallback, useMemo } from 'react';

import Field from '~@ui/Field/Field';
import Panel from '~@ui/Panel/Panel';
import SegmentedToggle from '~@ui/SegmentedToggle/SegmentedToggle';

import useTranslation from '~@engines/translations/useTranslation';
import { sessionCompound, useSessionCompound } from 'src/modules/sessionReport/sessionCompound';
import { useTelemetryMeta } from 'src/modules/telemetry/useTelemetry';
import { COMPOUNDS, TCompound } from '~@engines/racingMath/tyreChoiceModel';
import useTyreChoice from './useTyreChoice';
import { planText } from './tyreChoiceFunctions';

import { COMPOUND_KEYS, MAX_RACE_LAPS } from './tyreChoiceConstants';

import { TOption } from 'src/typings';

import classes from './tyreChoice.module.scss';

/**
 * Tyre choice for a race: pace, wear and life of each compound from the session, and the
 * cheapest plans of compounds and stops. Asks which tyres were driven when the data does not say.
 */
const TyreChoice: FC = () => {
	const t = useTranslation();
	const { session } = useTelemetryMeta();
	const { choice, needsCompound, raceLaps, setRaceLaps } = useTyreChoice();
	const sessionId = session?.sessionId ?? null;
	const picked = useSessionCompound(sessionId);

	const options = useMemo<TOption<TCompound>[]>(
		() => COMPOUNDS.map(compound => ({ value: compound, label: t(COMPOUND_KEYS[compound]) })),
		[t],
	);
	const handleSet = useCallback(
		(compound: TCompound) => {
			if (sessionId) sessionCompound.set(sessionId, compound);
		},
		[sessionId],
	);

	const best = choice?.plans[0] ?? null;
	const fastest = choice?.compounds.find(model => model.compound === choice.fastestCompound);
	const medium = choice?.compounds.find(model => model.compound === 'medium');

	return (
		<Panel
			title={t('tyres.title')}
			subtitle={t('tyres.hint')}
		>
			<div className={classes.controls}>
				{needsCompound && (
					<Field
						label={t('tyres.which')}
						hint={picked ? undefined : t('tyres.whichHint')}
					>
						<SegmentedToggle<TCompound, TOption<TCompound>>
							value={picked as TCompound}
							options={options}
							onSet={handleSet}
							ariaLabel={t('tyres.which')}
						/>
					</Field>
				)}
				<Field label={t('tyres.raceLaps')}>
					<input
						className={classes.laps_input}
						type="number"
						min={1}
						max={MAX_RACE_LAPS}
						value={raceLaps}
						onChange={event => {
							const value = Math.round(Number(event.target.value));
							if (value >= 1 && value <= MAX_RACE_LAPS) setRaceLaps(value);
						}}
					/>
				</Field>
			</div>

			{!choice ? (
				<p className={classes.empty_text}>
					{needsCompound && !picked ? t('tyres.pickFirst') : t('tyres.needLaps')}
				</p>
			) : (
				<>
					{best && (
						<p
							className={classes.verdict}
							data-is-best
						>
							{t('tyres.best', raceLaps, planText(t, best))}
						</p>
					)}
					{fastest && medium && (
						<p className={classes.text}>
							{t(
								'tyres.qualifying',
								t(COMPOUND_KEYS[fastest.compound]),
								(medium.paceS - fastest.paceS).toFixed(2),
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
							{choice.compounds.map(model => (
								<tr
									key={model.compound}
									data-is-measured={model.isMeasured}
								>
									<td>
										<span
											className={classes.compound_dot}
											data-compound={model.compound}
										/>
										{t(COMPOUND_KEYS[model.compound])}
									</td>
									<td>
										{fastest
											? `+${(model.paceS - fastest.paceS).toFixed(2)} s`
											: '—'}
									</td>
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
					{choice.plans.length === 0 ? (
						<p className={classes.empty_text}>{t('tyres.noPlan')}</p>
					) : (
						<ol className={classes.plans}>
							{choice.plans.map((plan, index) => (
								<li
									key={plan.stints.map(stint => stint.compound).join('-')}
									className={classes.plan}
									data-is-best={index === 0}
								>
									<span>{planText(t, plan)}</span>
									<span className={classes.plan_gap}>
										{index === 0
											? t('tyres.fastest')
											: `+${plan.gapS.toFixed(1)} s`}
									</span>
								</li>
							))}
						</ol>
					)}
					<p className={classes.muted}>{t('tyres.method')}</p>
				</>
			)}
		</Panel>
	);
};

export default TyreChoice;
