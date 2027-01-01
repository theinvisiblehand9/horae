// Repeating tasks. A rule is kept in the plugin's settings and drawn on every
// day it falls on; nothing is written to a note until that day's task is
// ticked, moved or renamed. From then on the day is in the rule's skip list
// and the task is an ordinary line in the note.

export type Every = 'day' | 'week' | 'month';

export interface Repeat {
	id: string;
	text: string;
	start: string;
	end: string;
	every: Every;
	from: string; // YYYY-MM-DD; also sets the weekday or the day of the month
	skip: string[]; // days already written to a note, or skipped
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;
const DAY_MS = 86_400_000;

// UTC throughout, so a clock change never shifts a day.
function utc(key: string): Date | null {
	const m = key.match(DATE_RE);
	if (!m) return null;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.toISOString().slice(0, 10) === key ? d : null;
}

export function occursOn(rule: Repeat, key: string): boolean {
	const from = utc(rule.from);
	const day = utc(key);
	if (!from || !day || day < from || rule.skip.includes(key)) return false;
	if (rule.every === 'day') return true;
	if (rule.every === 'week') return ((day.getTime() - from.getTime()) / DAY_MS) % 7 === 0;
	// Monthly: the same day number, or the last day of a month that is too short.
	const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
	return day.getUTCDate() === Math.min(from.getUTCDate(), last);
}

// Keeps only well-formed rules from saved settings.
export function cleanRepeats(raw: unknown): Repeat[] {
	if (!Array.isArray(raw)) return [];
	return (raw as Partial<Repeat>[])
		.filter((r) =>
			!!r && typeof r.id === 'string' && typeof r.text === 'string' && r.text.trim() !== '' &&
			typeof r.start === 'string' && TIME_RE.test(r.start) && typeof r.end === 'string' && TIME_RE.test(r.end) &&
			(r.every === 'day' || r.every === 'week' || r.every === 'month') &&
			typeof r.from === 'string' && utc(r.from) !== null)
		.map((r) => ({
			...(r as Repeat),
			skip: Array.isArray(r.skip) ? r.skip.filter((d): d is string => typeof d === 'string') : [],
		}));
}
