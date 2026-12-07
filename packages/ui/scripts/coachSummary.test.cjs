const test = require('node:test');
const assert = require('node:assert/strict');

const {
	buildCoachNotes,
	MAX_COACH_NOTES,
} = require('../.test-dist/ui/src/engines/racingMath/coachSummaryModel');

const report = (overrides = {}) => ({
	summary: { trendSPerLap: null },
	improvements: [],
	findings: [],
	setupAdvice: [],
	...overrides,
});
const corner = (number, gainS, insight = { kind: 'earlyBrake', args: [20] }) => ({
	kind: 'corner',
	corner: number,
	gainS,
	fromLap: 7,
	insight,
});
const advice = (id, confidence, extra = {}) => ({
	id,
	confidence,
	metric: 'share',
	value: 0.2,
	changes: [{ field: 'lsdBraking', direction: 1, from: null, to: null }],
	...extra,
});

test('the biggest lever comes first: a corner over consistency', () => {
	const notes = buildCoachNotes(
		report({
			improvements: [corner(8, 0.9), { kind: 'consistency', gainS: 0.5 }, corner(3, 0.2)],
		}),
	);
	assert.deepStrictEqual(
		notes.map(note => note.id),
		['cornerFirst', 'consistencyNext'],
	);
	assert.strictEqual(notes[0].corner, 8);
});

test('consistency first when it is worth more than any corner', () => {
	const notes = buildCoachNotes(
		report({ improvements: [{ kind: 'consistency', gainS: 1.1 }, corner(6, 0.4)] }),
	);
	assert.deepStrictEqual(
		notes.map(note => note.id),
		['consistencyFirst', 'cornerNext'],
	);
});

test('a "same as the reference" insight is dropped', () => {
	const [note] = buildCoachNotes(
		report({ improvements: [corner(2, 0.3, { kind: 'similar', args: [] })] }),
	);
	assert.strictEqual(note.insight, null);
});

test('overdriving beats other habits; low-confidence setup advice is left out', () => {
	const notes = buildCoachNotes(
		report({
			improvements: [corner(1, 0.3)],
			findings: [{ id: 'brakeSpread', args: ['T1, T3', 8] }],
			setupAdvice: [
				advice('entrySnap', 'high'),
				advice('entryUndersteer', 'medium', { yieldsTo: 'entrySnap' }),
				advice('softRoll', 'low'),
			],
		}),
	);
	assert.deepStrictEqual(
		notes.map(note => note.id),
		['cornerFirst', 'overdriving', 'setup'],
	);
	assert.strictEqual(notes[2].advice.id, 'entrySnap');
});

test('brake markers, the pace trend, and never more than the maximum', () => {
	const notes = buildCoachNotes(
		report({
			summary: { trendSPerLap: -0.3 },
			improvements: [corner(1, 0.5), corner(2, 0.4)],
			findings: [
				{ id: 'brakeSpread', args: ['T5', 8] },
				{ id: 'improving', args: [0.3] },
			],
			setupAdvice: [advice('entrySnap', 'high')],
		}),
	);
	assert.strictEqual(notes.length, MAX_COACH_NOTES);
	assert.deepStrictEqual(
		notes.map(note => note.id),
		['cornerFirst', 'cornerNext', 'brakeMarkers', 'setup'],
	);
	assert.strictEqual(notes[2].corners, 'T5');
});

test('a tidy session says so', () => {
	assert.deepStrictEqual(buildCoachNotes(report()), [{ id: 'tidy' }]);
});
