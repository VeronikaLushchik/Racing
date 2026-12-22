const test = require('node:test');
const assert = require('node:assert/strict');

const {
	chooseTyres,
	compoundOf,
} = require('../.test-dist/ui/src/engines/racingMath/tyreChoiceModel');

/** A lap of a stint: pace + rate per lap of tyre age, wear growing per lap. */
const stint = (from, count, { compound = null, pace = 90, rate = 0.1, wearPerLap = null } = {}) =>
	Array.from({ length: count }, (_, i) => ({
		lap: from + i,
		lapTimeMs: (pace + rate * (i + 1)) * 1000,
		sectorsMs: [],
		isValid: true,
		isPitLap: false,
		compound,
		step: 2,
		distance: new Float32Array(0),
		channels: {},
		tyreTempAvg: null,
		tyreWearEnd: wearPerLap === null ? null : [1, 1, 1, 1].map(() => wearPerLap * (i + 1)),
		fuelStart: null,
		fuelEnd: null,
	}));

const base = {
	defaultCompound: null,
	pitLossS: 22,
	warmUpLossS: 1,
	fuelEffectSPerL: 0.03,
	wearLimit: 0.7,
};

test('compound names from F1, GT7 and logs', () => {
	assert.deepEqual(['SOFT', 'Medium', 'RH', 'rs', 'HARD', 'INTERMEDIATE', null].map(compoundOf), [
		'soft',
		'medium',
		'hard',
		'soft',
		'hard',
		null,
		null,
	]);
});

test('without a compound in the data nothing is advised until the driver picks one', () => {
	const records = stint(1, 8);
	assert.equal(chooseTyres({ ...base, records, raceLaps: 20 }), null);
	const choice = chooseTyres({ ...base, records, raceLaps: 20, defaultCompound: 'medium' });
	assert.ok(choice);
	const medium = choice.compounds.find(model => model.compound === 'medium');
	assert.equal(medium.isMeasured, true);
	assert.ok(Math.abs(medium.rateS - 0.1) < 1e-6);
	assert.ok(Math.abs(medium.paceS - 90.1) < 1e-6);
});

test('a short race with little wear: no stop on the fastest compound that lasts', () => {
	const records = stint(1, 8, { compound: 'Medium', rate: 0.02 });
	const choice = chooseTyres({ ...base, records, raceLaps: 10 });
	assert.equal(choice.plans[0].stops, 0);
	assert.equal(choice.plans[0].stints[0].compound, 'soft');
	assert.equal(choice.fastestCompound, 'soft');
});

test('heavy wear over a long race pays for a stop', () => {
	const records = stint(1, 8, { compound: 'Medium', rate: 0.3 });
	const choice = chooseTyres({ ...base, records, raceLaps: 40 });
	assert.ok(choice.plans[0].stops >= 1, JSON.stringify(choice.plans[0]));
	choice.plans.forEach(plan =>
		assert.equal(
			plan.stints.reduce((sum, item) => sum + item.laps, 0),
			40,
		),
	);
	assert.equal(choice.plans[0].gapS, 0);
});

test('tyre life rules out stints longer than the wear limit', () => {
	// 0.05 wear per lap: mediums last 14 laps, softs 9, hards 21.
	const records = stint(1, 8, { compound: 'Medium', rate: 0, wearPerLap: 0.05 });
	const choice = chooseTyres({ ...base, records, raceLaps: 30 });
	const life = Object.fromEntries(choice.compounds.map(m => [m.compound, m.lifeLaps]));
	assert.equal(life.medium, 14);
	assert.equal(life.soft, 9);
	assert.equal(life.hard, 21);
	choice.plans.forEach(plan =>
		plan.stints.forEach(item => assert.ok(item.laps <= life[item.compound])),
	);
	assert.ok(choice.plans[0].stops >= 1);
});

test('F1 rules make two compounds mandatory', () => {
	const records = stint(1, 8, { compound: 'MEDIUM', rate: 0.01 });
	const choice = chooseTyres({ ...base, records, raceLaps: 20, requireTwoCompounds: true });
	choice.plans.forEach(plan =>
		assert.ok(new Set(plan.stints.map(item => item.compound)).size >= 2),
	);
});

test('a few laps on a drying track do not make a fresh tyre 20 s faster than any lap', () => {
	// Melbourne 2025: the medium's clean laps went 83 → 90 s in two laps as the rain came.
	const records = stint(1, 3, { compound: 'Medium', pace: 76, rate: 3.7 });
	const choice = chooseTyres({ ...base, records, raceLaps: 20 });
	const medium = choice?.compounds.find(model => model.compound === 'medium');
	assert.ok(!medium || medium.paceS >= 83 * 0.98, `pace ${medium?.paceS}`);
	assert.ok(!medium || medium.rateS <= 0.9, `rate ${medium?.rateS}`);
	const longer = chooseTyres({
		...base,
		records: stint(1, 8, { compound: 'Medium', pace: 76, rate: 3.7 }),
		raceLaps: 20,
	}).compounds.find(model => model.compound === 'medium');
	assert.ok(longer.rateS <= 106 * 0.01 + 1e-9, `rate ${longer.rateS}`);
	assert.ok(longer.paceS >= 83.4 * 0.98 - 1e-9, `pace ${longer.paceS}`);
});
