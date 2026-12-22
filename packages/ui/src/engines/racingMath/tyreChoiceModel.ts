import type { TLapRecord } from '../../modules/telemetry/lapTypings';

import { fitLine } from './tyreDegradationModel';

/*
 * Tyre choice: which compounds and how many stops for a race of a given length.
 *
 * Each compound has a pace on fresh tyres p_c, a degradation rate d_c (s lost per lap of tyre
 * age) and a life L_c (laps before the wear limit). A stint of n laps on fresh tyres costs
 *   n·p_c + d_c·n(n − 1)/2,
 * every stop costs the pit loss plus the out-lap warm-up. Every plan with 0–2 stops, any
 * compound per stint and any split of the race is costed; stints longer than the tyre life are
 * not allowed. So grip (pace) is weighed against wear (degradation, life) and stops together.
 *
 * What was driven is measured: per compound, a line through the fuel-corrected lap times of
 * its clean laps against tyre age gives p and d, and the wear trend gives the life. A compound
 * that was not driven is estimated from one that was, with the usual relation between them:
 * softs about 0.8% faster and 1.5× the wear of mediums, hards 0.7% slower and 0.65× the wear.
 */

export type TCompound = 'soft' | 'medium' | 'hard';
export const COMPOUNDS: TCompound[] = ['soft', 'medium', 'hard'];

/** Pace against a medium (share of the lap time) and wear against a medium. */
export const COMPOUND_TRAITS: Record<TCompound, { paceShare: number; wear: number }> = {
	soft: { paceShare: -0.008, wear: 1.5 },
	medium: { paceShare: 0, wear: 1 },
	hard: { paceShare: 0.007, wear: 0.65 },
};

/** Clean laps of one compound needed to measure it. */
export const MIN_MEASURED_LAPS = 3;
/** Most stops a plan may have. */
export const MAX_STOPS = 2;
/** Clean laps a degradation line needs. */
export const MIN_FIT_LAPS = 4;
/** Tyre ages, laps, the clean laps have to span for a degradation line. */
export const MIN_FIT_AGE_SPREAD = 3;
/** Most a tyre can lose per lap, share of the lap time (0.8 s on an 83 s lap). */
export const MAX_RATE_SHARE = 0.01;
/** Loss per lap assumed for a medium when it cannot be measured, share of the lap time. */
export const TYPICAL_RATE_SHARE = 0.001;
/** Fresh tyres are at most this share faster than the fastest lap driven on them. */
export const MAX_FRESH_GAIN = 0.02;
/** Plans listed. */
const MAX_PLANS = 4;

/** Compound from the names sources use: F1 SOFT/MEDIUM/HARD, GT7 RS/RM/RH, "Soft"… */
export const compoundOf = (name: string | null | undefined): TCompound | null => {
	const value = (name ?? '').trim().toLowerCase();
	if (!value) return null;
	if (value === 's' || value === 'rs' || value === 'ss' || value.includes('soft')) return 'soft';
	if (value === 'm' || value === 'rm' || value.includes('medium')) return 'medium';
	if (value === 'h' || value === 'rh' || value.includes('hard')) return 'hard';
	return null;
};

export interface TCompoundModel {
	compound: TCompound;
	/** Fuel-corrected lap time on fresh tyres, s. */
	paceS: number;
	/** Time lost per lap of tyre age, s. */
	rateS: number;
	/** Laps before the wear limit; null when the data shows no wear. */
	lifeLaps: number | null;
	/** Measured on track (true) or estimated from another compound. */
	isMeasured: boolean;
	/** Clean laps behind the measurement. */
	laps: number;
}

export interface TStint {
	compound: TCompound;
	laps: number;
}

export interface TTyrePlan {
	stints: TStint[];
	stops: number;
	/** Race time, s (fuel left out: the same for every plan). */
	totalS: number;
	/** Against the best plan, s. */
	gapS: number;
}

export interface TTyreChoice {
	compounds: TCompoundModel[];
	/** Best plan first; empty when no plan fits the tyre life. */
	plans: TTyrePlan[];
	raceLaps: number;
	/** Fastest compound over one lap: the choice for qualifying. */
	fastestCompound: TCompound;
}

export interface TTyreChoiceInput {
	records: TLapRecord[];
	/** Compound of laps whose data names none (the driver says which). */
	defaultCompound: TCompound | null;
	raceLaps: number;
	pitLossS: number;
	warmUpLossS: number;
	fuelEffectSPerL: number;
	/** Wear (0..1) at which a tyre is done. */
	wearLimit: number;
	/** Race rules that make two different compounds mandatory (F1 dry races). */
	requireTwoCompounds?: boolean;
}

interface TMeasuredLap {
	compound: TCompound;
	tyreAge: number;
	correctedS: number;
	wear: number | null;
}

/** Clean laps with their compound and tyre age (laps since the last stop that changed tyres). */
const measuredLaps = (
	records: TLapRecord[],
	defaultCompound: TCompound | null,
	fuelEffect: number,
): TMeasuredLap[] => {
	const laps: TMeasuredLap[] = [];
	let age = 0;
	let lastCompound: TCompound | null = null;
	records.forEach((record, i) => {
		const compound = compoundOf(record.compound) ?? defaultCompound;
		const previous = records[i - 1];
		if (!previous || previous.isPitLap || compound !== lastCompound) age = 0;
		age += 1;
		lastCompound = compound;
		// The first lap of a stint warms the tyres up; it says nothing about their pace.
		if (!compound || !record.isValid || record.isPitLap || age === 1) return;
		const fuel =
			record.fuelStart !== null && record.fuelEnd !== null
				? (record.fuelStart + record.fuelEnd) / 2
				: 0;
		const wear = record.tyreWearEnd
			? record.tyreWearEnd.reduce((sum, value) => sum + value, 0) / 4
			: null;
		laps.push({
			compound,
			tyreAge: age,
			correctedS: record.lapTimeMs / 1000 - fuel * fuelEffect,
			wear,
		});
	});
	return laps;
};

/** Pace, rate and life of one compound from its clean laps; null with too few. */
const measureCompound = (
	compound: TCompound,
	laps: TMeasuredLap[],
	wearLimit: number,
): TCompoundModel | null => {
	const own = laps.filter(lap => lap.compound === compound);
	if (own.length < MIN_MEASURED_LAPS) return null;
	// A slow lap in traffic should not bend the line: drop laps 2% off the median.
	const sorted = own.map(lap => lap.correctedS).sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	const clean = own.filter(lap => lap.correctedS <= median * 1.02);
	if (clean.length < MIN_MEASURED_LAPS) return null;
	const ages = clean.map(lap => lap.tyreAge);
	const times = clean.map(lap => lap.correctedS);
	const fastest = Math.min(...times);
	// A line through two laps of a drying track read +3.7 s per lap and a fresh medium 22 s
	// under the best lap of the race. The rate needs enough laps over enough tyre ages, and
	// it stays within what tyres can do; else a typical rate for the compound is assumed.
	const hasSpread =
		clean.length >= MIN_FIT_LAPS && Math.max(...ages) - Math.min(...ages) >= MIN_FIT_AGE_SPREAD;
	const fit = hasSpread ? fitLine(ages, times) : null;
	const rateS = fit
		? Math.min(Math.max(0, fit.slope), fastest * MAX_RATE_SHARE)
		: fastest * TYPICAL_RATE_SHARE * COMPOUND_TRAITS[compound].wear;
	// Fresh pace from the line through the mean lap at the clamped rate, never far under the
	// fastest lap actually driven.
	const meanAge = ages.reduce((sum, age) => sum + age, 0) / ages.length;
	const meanTime = times.reduce((sum, time) => sum + time, 0) / times.length;
	const paceS = fit
		? Math.max(meanTime - rateS * (meanAge - 1), fastest * (1 - MAX_FRESH_GAIN))
		: fastest;

	const worn = own.filter((lap): lap is TMeasuredLap & { wear: number } => lap.wear !== null);
	let lifeLaps: number | null = null;
	if (worn.length >= 2) {
		const wearFit = fitLine(
			worn.map(lap => lap.tyreAge),
			worn.map(lap => lap.wear),
		);
		if (wearFit.slope > 1e-4) {
			lifeLaps = Math.max(
				1,
				Math.floor((wearLimit - wearFit.intercept) / wearFit.slope + 1e-6),
			);
		}
	}
	return { compound, paceS, rateS, lifeLaps, isMeasured: true, laps: clean.length };
};

/** A compound nobody drove, estimated from one that was. */
const estimateCompound = (compound: TCompound, from: TCompoundModel): TCompoundModel => {
	const source = COMPOUND_TRAITS[from.compound];
	const target = COMPOUND_TRAITS[compound];
	const mediumPace = from.paceS / (1 + source.paceShare);
	const wearRatio = target.wear / source.wear;
	return {
		compound,
		paceS: mediumPace * (1 + target.paceShare),
		rateS: from.rateS * wearRatio,
		lifeLaps:
			from.lifeLaps === null
				? null
				: Math.max(1, Math.floor(from.lifeLaps / wearRatio + 1e-6)),
		isMeasured: false,
		laps: 0,
	};
};

const stintCost = (model: TCompoundModel, laps: number): number =>
	laps * model.paceS + (model.rateS * laps * (laps - 1)) / 2;

/** Every split of `total` laps into `parts` stints of at least one lap. */
const splits = (total: number, parts: number): number[][] => {
	if (parts === 1) return [[total]];
	const result: number[][] = [];
	for (let first = 1; first <= total - parts + 1; first += 1) {
		splits(total - first, parts - 1).forEach(rest => result.push([first, ...rest]));
	}
	return result;
};

/** Every sequence of `length` compounds. */
const sequences = (length: number): TCompound[][] =>
	length === 0
		? [[]]
		: sequences(length - 1).flatMap(rest => COMPOUNDS.map(compound => [compound, ...rest]));

/**
 * Compound models from the session, then the cheapest plans for the race. Null until one
 * compound has `MIN_MEASURED_LAPS` clean laps.
 */
export const chooseTyres = (input: TTyreChoiceInput): TTyreChoice | null => {
	const laps = measuredLaps(input.records, input.defaultCompound, input.fuelEffectSPerL);
	const measured = COMPOUNDS.map(compound =>
		measureCompound(compound, laps, input.wearLimit),
	).filter((model): model is TCompoundModel => model !== null);
	if (measured.length === 0 || input.raceLaps < 1) return null;
	// The compound with the most laps is the best base for the estimates.
	const base = measured.reduce((a, b) => (b.laps > a.laps ? b : a));
	const models = COMPOUNDS.map(
		compound =>
			measured.find(model => model.compound === compound) ?? estimateCompound(compound, base),
	);
	const byCompound = new Map(models.map(model => [model.compound, model]));

	const raceLaps = Math.round(input.raceLaps);
	const plans: TTyrePlan[] = [];
	for (let stops = 0; stops <= Math.min(MAX_STOPS, raceLaps - 1); stops += 1) {
		const stintSplits = splits(raceLaps, stops + 1);
		sequences(stops + 1).forEach(compounds => {
			if (input.requireTwoCompounds && new Set(compounds).size < 2) return;
			let best: { lengths: number[]; total: number } | null = null;
			stintSplits.forEach(lengths => {
				let total = stops * (input.pitLossS + input.warmUpLossS);
				for (let i = 0; i < lengths.length; i += 1) {
					const model = byCompound.get(compounds[i]) as TCompoundModel;
					if (model.lifeLaps !== null && lengths[i] > model.lifeLaps) return;
					total += stintCost(model, lengths[i]);
				}
				if (!best || total < best.total) best = { lengths, total };
			});
			if (!best) return;
			const { lengths, total } = best;
			plans.push({
				stints: compounds.map((compound, i) => ({ compound, laps: lengths[i] })),
				stops,
				totalS: total,
				gapS: 0,
			});
		});
	}
	plans.sort((a, b) => a.totalS - b.totalS);
	// Plans that differ only by stint order cost the same: keep the first of each.
	const seen = new Set<string>();
	const distinct = plans.filter(plan => {
		const key = plan.stints
			.map(stint => stint.compound)
			.sort()
			.join('+');
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	const bestTotal = distinct[0]?.totalS ?? 0;
	const fastestCompound = models.reduce((a, b) => (b.paceS < a.paceS ? b : a)).compound;
	return {
		compounds: models,
		plans: distinct
			.slice(0, MAX_PLANS)
			.map(plan => ({ ...plan, gapS: plan.totalS - bestTotal })),
		raceLaps,
		fastestCompound,
	};
};
