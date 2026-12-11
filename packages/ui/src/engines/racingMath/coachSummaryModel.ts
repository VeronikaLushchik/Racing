import type { TCornerInsight } from './ghostLapModel';
import type { TSessionReport } from './sessionReportModel';
import type { TSetupAdvice } from './setupAdvisorModel';

/*
 * The engineer's comment: three or four plain sentences on the first page of the report that
 * say what to work on first. It is put together from what the report already measured, in
 * this order: the biggest lever (one corner or consistency), the next one, a driving habit,
 * the car, and how the pace moved over the session.
 */

export type TCoachNote =
	| { id: 'consistencyFirst' | 'consistencyNext'; gainS: number }
	| {
			id: 'cornerFirst' | 'cornerNext';
			corner: number;
			gainS: number;
			fromLap: number;
			/** What the fastest pass did differently; null when nothing stands out. */
			insight: TCornerInsight | null;
	  }
	| { id: 'brakeMarkers' | 'trailRelease'; corners: string }
	| { id: 'overdriving' }
	| { id: 'setup'; advice: TSetupAdvice }
	| { id: 'improving' | 'fading'; sPerLap: number }
	| { id: 'tidy' };

/** Most sentences in the comment. */
export const MAX_COACH_NOTES = 4;
/** A corner worth less than this per lap is not worth a sentence, s. */
export const MIN_COACH_CORNER_S = 0.1;

const insightOf = (insight: TCornerInsight | null): TCornerInsight | null =>
	insight && insight.kind !== 'similar' && insight.kind !== 'missingData' ? insight : null;

export const buildCoachNotes = (report: TSessionReport): TCoachNote[] => {
	const notes: TCoachNote[] = [];
	const corners = report.improvements.filter(
		(item): item is Extract<typeof item, { kind: 'corner' }> =>
			item.kind === 'corner' && item.gainS >= MIN_COACH_CORNER_S,
	);
	const consistency = report.improvements.find(item => item.kind === 'consistency');
	const [first, second] = corners;
	const cornerNote = (item: typeof first, id: 'cornerFirst' | 'cornerNext'): TCoachNote => ({
		id,
		corner: item.corner,
		gainS: item.gainS,
		fromLap: item.fromLap,
		insight: insightOf(item.insight),
	});

	// The biggest lever first, then the next one.
	if (consistency && consistency.gainS !== null && (!first || consistency.gainS >= first.gainS)) {
		notes.push({ id: 'consistencyFirst', gainS: consistency.gainS });
		if (first) notes.push(cornerNote(first, 'cornerNext'));
	} else if (first) {
		notes.push(cornerNote(first, 'cornerFirst'));
		if (consistency && consistency.gainS !== null) {
			notes.push({ id: 'consistencyNext', gainS: consistency.gainS });
		} else if (second) {
			notes.push(cornerNote(second, 'cornerNext'));
		}
	} else {
		notes.push({ id: 'tidy' });
	}

	// One driving habit.
	const overdriving = report.setupAdvice.some(
		advice => advice.id === 'entryUndersteer' && advice.yieldsTo === 'entrySnap',
	);
	const brakeSpread = report.findings.find(finding => finding.id === 'brakeSpread');
	const trailAbrupt = report.findings.find(finding => finding.id === 'trailAbrupt');
	if (overdriving) {
		notes.push({ id: 'overdriving' });
	} else if (brakeSpread) {
		notes.push({ id: 'brakeMarkers', corners: String(brakeSpread.args[0]) });
	} else if (trailAbrupt) {
		notes.push({ id: 'trailRelease', corners: String(trailAbrupt.args[0]) });
	}

	// The car: the strongest setup finding the data is sure enough about.
	const setup = report.setupAdvice.find(
		advice => advice.confidence !== 'low' && advice.changes.length > 0,
	);
	if (setup) notes.push({ id: 'setup', advice: setup });

	// How the pace moved.
	const trend = report.summary.trendSPerLap;
	const improving = report.findings.some(finding => finding.id === 'improving');
	const fading = report.findings.some(finding => finding.id === 'fading');
	if (trend !== null && improving) notes.push({ id: 'improving', sPerLap: Math.abs(trend) });
	else if (trend !== null && fading) notes.push({ id: 'fading', sPerLap: trend });

	return notes.slice(0, MAX_COACH_NOTES);
};
