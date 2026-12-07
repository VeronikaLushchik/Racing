import React, { FC } from 'react';

import Panel from '~@ui/Panel/Panel';
import TyreCurveChart from './TyreCurveChart';

import useTranslation from '~@engines/translations/useTranslation';
import { TAidEvidence } from '~@engines/racingMath/setupAdvisorModel';
import {
	LAZY_TAU_S,
	TDynamicsEvidence,
	YAW_BANDS,
} from '~@engines/racingMath/vehicleDynamicsModel';

import classes from './vehicleModel.module.scss';

interface VehicleModelPanelProps {
	dynamics: TDynamicsEvidence;
	aids: TAidEvidence;
	hasYawRate: boolean;
	/** The understeer gradient from steering (balance section), ° per G, to compare with. */
	steeringGradientDegPerG?: number | null;
}

/** Steering and slip-angle gradients closer than this agree, ° per G. */
const GRADIENT_AGREE_DEG = 0.5;

const percent = (value: number): number => Math.round(value * 100);

const signed = (value: number): string =>
	`${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}`;

/** How the balance at the limit (slip angles) compares with steady cornering (steering). */
const gradientVerdict = (t: ReturnType<typeof useTranslation>, gap: number): string => {
	if (Math.abs(gap) < GRADIENT_AGREE_DEG) return t('setup.model.gradientAgree');
	return t(gap > 0 ? 'setup.model.gradientMoreAtLimit' : 'setup.model.gradientLessAtLimit');
};

/**
 * What the richer models found: yaw response (dynamic bicycle model), roll and pitch, and the
 * tyre model when the data has slip angles and tyre loads.
 */
const VehicleModelPanel: FC<VehicleModelPanelProps> = props => {
	const { dynamics, aids, hasYawRate, steeringGradientDegPerG = null } = props;

	const t = useTranslation();

	const {
		level,
		yaw,
		sideslip,
		roll,
		pitch,
		attitude,
		platform,
		weight,
		lltdFront,
		slipGradientDegPerG,
		tyres,
	} = dynamics;
	const hasYawResult = YAW_BANDS.some(band => yaw[band] !== null);
	const aidRows = (
		[
			['abs', aids.absShare, aids.brakingSamples],
			['tc', aids.tcShare, aids.tractionSamples],
			['stability', aids.stabilityShare, aids.cornerSamples],
		] as const
	).filter(([, share, samples]) => share !== null && samples > 0);
	const hasAnything =
		hasYawResult ||
		sideslip ||
		attitude ||
		platform ||
		roll ||
		pitch ||
		weight ||
		tyres?.front ||
		tyres?.rear ||
		aidRows.length > 0;

	return (
		<Panel
			title={t('setup.model.title')}
			subtitle={t(`setup.model.level.${level}` as TTranslationKey)}
		>
			<div className={classes.model}>
				<span className={classes.level}>
					{t(`setup.model.badge.${level}` as TTranslationKey)}
				</span>

				{(hasYawRate || hasYawResult) && (
					<>
						<p className={classes.subtitle}>{t('setup.model.yawTitle')}</p>
						<div className={classes.cells}>
							{YAW_BANDS.map(band => {
								const response = yaw[band];
								return (
									<div
										key={band}
										className={classes.cell}
										data-is-lazy={!!response && response.tauS >= LAZY_TAU_S}
									>
										<span className={classes.label}>
											{t(`setup.model.yaw.${band}` as TTranslationKey)}
										</span>
										<strong className={classes.value}>
											{response
												? t(
														'setup.model.ms',
														Math.round(response.tauS * 1000),
													)
												: '—'}
										</strong>
									</div>
								);
							})}
						</div>
						<p className={classes.muted}>
							{sideslip?.isMeasured
								? null
								: sideslip
									? t(
											'setup.model.sideslip',
											percent(sideslip.entry),
											percent(sideslip.exit),
										)
									: t('setup.model.sideslipDerived')}
						</p>
					</>
				)}
				{!hasYawRate && !hasYawResult && !sideslip?.isMeasured && (
					<p className={classes.muted}>{t('setup.model.noYaw')}</p>
				)}
				{sideslip?.isMeasured && sideslip.meanBetaDeg !== null && (
					<p className={classes.text}>
						{t(
							'setup.model.beta',
							sideslip.meanBetaDeg.toFixed(1),
							percent(sideslip.entry),
							percent(sideslip.exit),
						)}
					</p>
				)}
				{attitude && (
					<p className={classes.text}>
						{t(
							'setup.model.attitude',
							attitude.rollDegPerG.toFixed(2),
							attitude.pitchDegPerG === null ? '—' : attitude.pitchDegPerG.toFixed(2),
						)}
					</p>
				)}
				{platform && (
					<p className={classes.text}>
						{t('setup.model.platform', Math.round(platform.dropAt200Mm))}
					</p>
				)}

				{roll && (
					<p className={classes.text}>
						{t(
							'setup.model.roll',
							roll.frontDegPerG.toFixed(2),
							roll.rearDegPerG.toFixed(2),
						)}
					</p>
				)}
				{pitch && (
					<p className={classes.text}>
						{t(
							'setup.model.pitch',
							pitch.diveMmPerG.toFixed(1),
							pitch.squatMmPerG.toFixed(1),
						)}
					</p>
				)}
				{(roll || pitch) && lltdFront === null && (
					<p className={classes.muted}>{t('setup.model.rollNote')}</p>
				)}

				{weight && (
					<p className={classes.text}>
						{t(
							'setup.model.weight',
							Math.round(weight.weightN / 9.81),
							percent(weight.frontShare),
						)}
					</p>
				)}
				{weight?.downforce200N != null && weight.aeroFrontShare != null && (
					<p className={classes.text}>
						{t(
							'setup.model.aero',
							Math.round(weight.downforce200N / 9.81),
							percent(weight.aeroFrontShare),
						)}
					</p>
				)}
				{lltdFront !== null && (
					<p className={classes.text}>{t('setup.model.lltd', percent(lltdFront))}</p>
				)}
				{slipGradientDegPerG !== null && (
					<p className={classes.text}>
						{t('setup.model.slipGradient', signed(slipGradientDegPerG))}
						{steeringGradientDegPerG !== null &&
							` ${t(
								'setup.model.gradientCompare',
								signed(steeringGradientDegPerG),
								gradientVerdict(t, slipGradientDegPerG - steeringGradientDegPerG),
							)}`}
					</p>
				)}

				{tyres && (tyres.front || tyres.rear) && (
					// One block, so a page break never parts the chart from its legend.
					<div className={classes.tyres}>
						<p className={classes.subtitle}>{t('setup.model.tyreTitle')}</p>
						<TyreCurveChart
							front={tyres.front}
							rear={tyres.rear}
						/>
						<ul className={classes.legend}>
							{(['front', 'rear'] as const).map(axle => {
								const curve = tyres[axle];
								return curve ? (
									<li
										key={axle}
										className={classes.muted}
									>
										<span
											className={classes.swatch}
											data-axle={axle}
										/>
										{t(`setup.model.tyre.${axle}` as TTranslationKey)}:{' '}
										{t(
											'setup.model.tyreRow',
											curve.peakMu.toFixed(2),
											curve.peakSlipDeg.toFixed(1),
											percent(curve.pastPeakShare),
										)}
									</li>
								) : null;
							})}
						</ul>
					</div>
				)}

				{aidRows.length > 0 && (
					<>
						<p className={classes.subtitle}>{t('setup.model.aidsTitle')}</p>
						{aidRows.map(([aid, share]) => (
							<p
								key={aid}
								className={classes.text}
							>
								{t(
									`setup.model.${aid}` as TTranslationKey,
									percent(share as number),
								)}
							</p>
						))}
						<p className={classes.muted}>{t('setup.model.aidsNote')}</p>
					</>
				)}

				{!hasAnything && <p className={classes.muted}>{t('setup.model.needData')}</p>}
			</div>
		</Panel>
	);
};

export default VehicleModelPanel;
