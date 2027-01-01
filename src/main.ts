import {
	App,
	ItemView,
	Menu,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	WorkspaceLeaf,
	moment as obsidianMoment,
	normalizePath,
	requireApiVersion,
	setIcon,
} from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { renderDefinitions } from './settings-compat';
import { cleanRepeats, occursOn } from './repeats';
import type { Every, Repeat } from './repeats';

// Obsidian bundles moment.js. Its types live in a package Horae doesn't list
// (the directory's checker bans listing moment), so the few methods used here
// are typed locally instead.
interface Moment {
	clone(): Moment;
	add(amount: number, unit: string): Moment;
	subtract(amount: number, unit: string): Moment;
	startOf(unit: string): Moment;
	endOf(unit: string): Moment;
	isSame(other: Moment, unit?: string): boolean;
	isBefore(other: Moment, unit?: string): boolean;
	isAfter(other: Moment, unit?: string): boolean;
	isBetween(from: Moment, to: Moment, unit?: string, inclusivity?: string): boolean;
	diff(other: Moment, unit?: string): number;
	format(format?: string): string;
	day(): number;
	month(): number;
}
const moment = obsidianMoment as unknown as () => Moment;
type ViewMode = 'week' | 'month';

const VIEW_TYPE = 'horae-view';
const PIXELS_PER_MINUTE = 2; // 120px per hour
const LONG_PRESS_MS = 500; // hold this long on a task to open its menu
const LONG_PRESS_SLOP = 8; // px a finger may wander and still count as holding
const MIN_BLOCK_HEIGHT = 16;
const REFRESH_DEBOUNCE_MS = 400;

interface HoraeSettings {
	plannerHeading: string;
	// Where new daily notes go; {…} is a date format. Empty = the Daily Notes folder.
	newNoteFolder: string;
	startHour: number;
	// Past 24 the day runs on after midnight (27 = 3:00 the next morning).
	// Tasks after midnight live in the next day's note, at their real time.
	endHour: number;
	// Tasks that mention a rule's word or #tag take its colour; first match wins.
	colorRules: ColorRule[];
	snapMinutes: number;
	defaultDurationMinutes: number;
	// The daily checklist under the month calendar: the same small things
	// every day, ticked off day by day. The log keeps each day's ticks
	// ('YYYY-MM-DD' -> ids of the items ticked that day), so a past day
	// still shows what was done on it.
	checklist: ChecklistItem[];
	checklistLog: Record<string, string[]>;
	repeats: Repeat[];
}

interface ColorRule {
	match: string;
	color: string;
}

interface ChecklistItem {
	id: string;
	text: string;
}

const DEFAULT_SETTINGS: HoraeSettings = {
	plannerHeading: 'Day planner',
	newNoteFolder: '',
	startHour: 6,
	endHour: 24,
	snapMinutes: 10,
	defaultDurationMinutes: 30,
	colorRules: [],
	checklist: [],
	checklistLog: {},
	repeats: [],
};

interface PlannerTask {
	line: number;
	indent: string;
	checked: boolean;
	start: string;
	end: string;
	text: string;
	raw: string;
	// Set when the task comes from a repeat and isn't in the day's note yet.
	repeat?: { rule: Repeat; date: string };
}

function timeToMinutes(t: string): number {
	const [h, m] = t.split(':').map(Number);
	return h * 60 + m;
}

function minutesToTime(min: number): string {
	const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
	const h = Math.floor(clamped / 60);
	const m = clamped % 60;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const DAY_MIN = 24 * 60;

// A timeline minute as written in a note: 24:00 stays 24:00 (the end of the
// day), later times wrap round to the next morning (25:30 -> 01:30).
function noteTime(min: number): string {
	const r = Math.round(min);
	if (r === DAY_MIN) return '24:00';
	return minutesToTime(((r % DAY_MIN) + DAY_MIN) % DAY_MIN);
}

// "H:00" for an hour on the timeline, with "next day" once past midnight.
function hourLabel(h: number): string {
	if (h === 24) return '24:00 (midnight)';
	if (h > 24) return `${h - 24}:00 next day`;
	return `${h}:00`;
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The colour of the first rule whose word or #tag the task mentions.
function colorFor(text: string, rules: ColorRule[]): string | null {
	for (const rule of rules) {
		const m = rule.match.trim();
		if (!m || !rule.color) continue;
		const re = m.startsWith('#')
			? new RegExp(`(^|\\s)${escapeRegExp(m)}(?![\\w/-])`, 'i')
			: new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(m)}(?![\\p{L}\\p{N}])`, 'iu');
		if (re.test(text)) return rule.color;
	}
	return null;
}

// A task as one week column shows it: the note it lives in, and how far it is
// shifted (0, or a day's minutes for a task after midnight that lives in the
// next day's note). start/end are minutes on that column's timeline.
interface ColumnTask {
	file: TFile | null; // null only for a repeat on a day without a note
	task: PlannerTask;
	offset: number;
	start: number;
	end: number;
}

function columnTasks(
	day: { file: TFile | null; tasks: PlannerTask[] },
	next: { file: TFile | null; tasks: PlannerTask[] },
	startHour: number,
	endHour: number,
	snapMinutes: number
): ColumnTask[] {
	const overflow = Math.max(0, endHour * 60 - DAY_MIN);
	const place = (file: TFile | null, task: PlannerTask, offset: number): ColumnTask => {
		const start = timeToMinutes(task.start) + offset;
		let end = timeToMinutes(task.end) + offset;
		if (end < start) end += DAY_MIN; // 23:00 - 01:00 runs past midnight
		if (end === start) end = start + snapMinutes;
		return { file, task, offset, start, end };
	};
	const out: ColumnTask[] = [];
	for (const t of day.tasks) {
		// Early-morning tasks belong to the evening before when the day runs past midnight.
		if (overflow && timeToMinutes(t.start) < overflow) continue;
		out.push(place(day.file, t, 0));
	}
	if (overflow) {
		for (const t of next.tasks) if (timeToMinutes(t.start) < overflow) out.push(place(next.file, t, DAY_MIN));
	}
	return out;
}

function snap(minutes: number, step: number): number {
	return Math.round(minutes / step) * step;
}

// Finds the plugin's own heading line, then collects timed checkbox tasks
// beneath it until the next heading of equal-or-higher level.
function parsePlannerTasks(
	content: string,
	heading: string
): { tasks: PlannerTask[]; headingFound: boolean; headingIdx: number; headingLevel: number } {
	const lines = content.split('\n');
	const headingRe = /^(#{1,6})\s+(.*)$/;
	let headingIdx = -1;
	let headingLevel = 0;

	for (let i = 0; i < lines.length; i++) {
		const m = lines[i].match(headingRe);
		if (m && m[2].trim().toLowerCase() === heading.trim().toLowerCase()) {
			headingIdx = i;
			headingLevel = m[1].length;
			break;
		}
	}

	if (headingIdx === -1) return { tasks: [], headingFound: false, headingIdx: -1, headingLevel: 0 };

	const taskRe = /^(\s*)-\s\[([ xX])\]\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.*)$/;
	const tasks: PlannerTask[] = [];

	for (let i = headingIdx + 1; i < lines.length; i++) {
		const line = lines[i];
		const hm = line.match(headingRe);
		if (hm && hm[1].length <= headingLevel) break;

		const tm = line.match(taskRe);
		if (tm) {
			tasks.push({
				line: i,
				indent: tm[1],
				checked: tm[2].toLowerCase() === 'x',
				start: tm[3],
				end: tm[4],
				text: tm[5],
				raw: line,
			});
		}
	}

	return { tasks, headingFound: true, headingIdx, headingLevel };
}

// A day's note is found by the core Daily Notes filename format, wherever it
// lives in the vault, so notes sorted into subfolders are still found.
// The core Daily Notes plugin's settings. They aren't in Obsidian's public
// API, so this reads them defensively and falls back to the defaults.
interface DailyNotesOptions {
	format?: string;
	folder?: string;
}
interface InternalPlugins {
	getPluginById?: (id: string) => { instance?: { options?: DailyNotesOptions } } | null;
}
function dailyNotesOptions(app: App): DailyNotesOptions {
	const internal = (app as unknown as { internalPlugins?: InternalPlugins }).internalPlugins;
	return internal?.getPluginById?.('daily-notes')?.instance?.options ?? {};
}

function getDailyNoteFormat(app: App): string {
	return dailyNotesOptions(app).format || 'YYYY-MM-DD';
}

// Looks the note up by name the way Obsidian resolves a [[link]], so it's
// found in any folder without listing every file in the vault.
function findNoteFileForDate(app: App, date: Moment): TFile | null {
	const name = date.format(getDailyNoteFormat(app));
	const file = app.metadataCache.getFirstLinkpathDest(name, '');
	return file && file.extension === 'md' ? file : null;
}

// The folder for a new note: the "New notes folder" setting, where {…} holds
// a date format ("Journal/{YYYY}/{MMMM}" -> Journal/2026/November), or else
// the core Daily Notes folder.
function newNoteFolder(app: App, date: Moment, setting: string): string {
	const custom = setting.trim();
	if (custom) return normalizePath(custom.replace(/\{([^}]+)\}/g, (_, f: string) => date.format(f)));
	const folder = (dailyNotesOptions(app).folder ?? '').trim();
	return folder ? normalizePath(folder) : '';
}

async function createNoteFileForDate(app: App, date: Moment, plannerHeading: string, folderSetting: string): Promise<TFile> {
	const format = getDailyNoteFormat(app);
	const filename = date.format(format) + '.md';
	const targetFolder = newNoteFolder(app, date, folderSetting);

	if (targetFolder && !app.vault.getAbstractFileByPath(targetFolder)) {
		await app.vault.createFolder(targetFolder).catch(() => {});
	}

	const path = targetFolder ? `${targetFolder}/${filename}` : filename;
	return app.vault.create(path, `# ${plannerHeading}\n\n`);
}

// Reads and parses a day's tasks in one shot, then adds the repeats that fall
// on that day and aren't in its note yet.
async function loadDay(
	app: App,
	date: Moment,
	heading: string,
	repeats: Repeat[]
): Promise<{ file: TFile | null; tasks: PlannerTask[] }> {
	const file = findNoteFileForDate(app, date);
	const tasks = file ? parsePlannerTasks(await app.vault.read(file), heading).tasks : [];
	const key = date.format('YYYY-MM-DD');
	const due = repeats.filter((rule) =>
		occursOn(rule, key) &&
		// Already written in the note by hand: show that one only.
		!tasks.some((t) => t.text.trim() === rule.text && timeToMinutes(t.start) === timeToMinutes(rule.start)));
	for (const rule of due) {
		tasks.push({
			line: -1, indent: '', checked: false, start: rule.start, end: rule.end, text: rule.text, raw: '',
			repeat: { rule, date: key },
		});
	}
	return { file, tasks };
}

// Ensures a note exists for the date and has the planner heading, creating either as needed.
async function ensureNoteWithHeading(app: App, date: Moment, heading: string, folderSetting: string): Promise<TFile> {
	let file = findNoteFileForDate(app, date);
	if (!file) {
		return createNoteFileForDate(app, date, heading, folderSetting);
	}
	const data = await app.vault.read(file);
	const { headingFound } = parsePlannerTasks(data, heading);
	if (!headingFound) {
		const prefix = data.length && !data.endsWith('\n') ? '\n' : '';
		await app.vault.modify(file, `${data}${prefix}\n# ${heading}\n`);
	}
	return file;
}

// Finds where a new task line should go: right after the last existing task
// under the heading, or right after the heading itself if there are none yet.
function findInsertionIndex(lines: string[], heading: string): number {
	const { headingFound, headingIdx, headingLevel } = parsePlannerTasks(lines.join('\n'), heading);
	if (!headingFound) return lines.length;

	const headingRe = /^(#{1,6})\s+(.*)$/;
	const taskRe = /^(\s*)-\s\[([ xX])\]\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.*)$/;
	let lastIdx = headingIdx;
	for (let i = headingIdx + 1; i < lines.length; i++) {
		const hm = lines[i].match(headingRe);
		if (hm && hm[1].length <= headingLevel) break;
		if (taskRe.test(lines[i])) lastIdx = i;
	}
	return lastIdx + 1;
}

class HoraeView extends ItemView {
	plugin: HoraePlugin;
	viewMode: ViewMode = 'week';
	targetDate: Moment = moment().startOf('day');
	// The day the checklist shows: today, or a day picked in the month grid.
	checklistDay: Moment = moment().startOf('day');
	lastToday = moment().format('YYYY-MM-DD');
	refreshTimer: number | null = null;
	nowTimer: number | null = null;
	nowLines: { el: HTMLDivElement; date: Moment }[] = [];
	editingInline = false;
	renderToken = 0;

	headerEl!: HTMLDivElement;
	modeSwitchEl!: HTMLDivElement;
	weekModeBtn!: HTMLButtonElement;
	monthModeBtn!: HTMLButtonElement;
	dateLabelEl!: HTMLDivElement;
	todayBtn!: HTMLButtonElement;
	bodyEl!: HTMLDivElement;
	checklistEl!: HTMLDivElement;
	rootEl!: HTMLElement;

	constructor(leaf: WorkspaceLeaf, plugin: HoraePlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Horae';
	}

	getIcon(): string {
		return 'calendar-clock';
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('dp-container');
		this.rootEl = container;

		// Header, Calendar-style: a large "November 2026" title with the
		// arrows and Today on the right, and a segmented Week/Month control
		// underneath. The view refreshes itself on vault changes, so the old
		// refresh button is gone.
		this.headerEl = container.createDiv({ cls: 'dp-header' });

		const titleRow = this.headerEl.createDiv({ cls: 'dp-title-row' });
		this.dateLabelEl = titleRow.createDiv({ cls: 'dp-date-label' });
		const nav = titleRow.createDiv({ cls: 'dp-nav' });
		const prevBtn = nav.createEl('button', { cls: 'dp-nav-btn', attr: { 'aria-label': 'Previous' } });
		setIcon(prevBtn, 'chevron-left');
		prevBtn.addEventListener('click', () => {
			this.targetDate = this.targetDate.clone().subtract(1, this.viewMode);
			void this.render('back');
		});
		this.todayBtn = nav.createEl('button', { cls: 'dp-today-btn', text: 'Today' });
		this.todayBtn.addEventListener('click', () => {
			const before = this.targetDate;
			this.targetDate = moment().startOf('day');
			this.checklistDay = moment().startOf('day');
			void this.render(this.targetDate.isBefore(before) ? 'back' : 'forward');
			this.renderChecklist();
		});
		const nextBtn = nav.createEl('button', { cls: 'dp-nav-btn', attr: { 'aria-label': 'Next' } });
		setIcon(nextBtn, 'chevron-right');
		nextBtn.addEventListener('click', () => {
			this.targetDate = this.targetDate.clone().add(1, this.viewMode);
			void this.render('forward');
		});

		this.modeSwitchEl = this.headerEl.createDiv({ cls: 'dp-mode-switch' });
		this.modeSwitchEl.createDiv({ cls: 'dp-mode-thumb' });
		this.weekModeBtn = this.modeSwitchEl.createEl('button', { cls: 'dp-mode-btn', text: 'Week' });
		this.monthModeBtn = this.modeSwitchEl.createEl('button', { cls: 'dp-mode-btn', text: 'Month' });
		this.weekModeBtn.addEventListener('click', () => this.setMode('week'));
		this.monthModeBtn.addEventListener('click', () => this.setMode('month'));

		this.bodyEl = container.createDiv({ cls: 'dp-body' });
		this.checklistEl = container.createDiv({ cls: 'dp-checklist' });

		void this.render();
		this.renderChecklist();

		const scheduleRefresh = () => {
			if (this.editingInline) return; // don't let our own in-progress task-creation write trigger a refresh mid-edit
			if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => void this.render(), REFRESH_DEBOUNCE_MS);
		};
		this.registerEvent(this.app.vault.on('modify', () => scheduleRefresh()));
		this.registerEvent(this.app.vault.on('rename', () => scheduleRefresh()));
		this.registerEvent(this.app.vault.on('delete', () => scheduleRefresh()));
		this.registerEvent(this.app.vault.on('create', () => scheduleRefresh()));

		this.nowTimer = window.setInterval(() => {
			this.refreshNowLines();
			// At midnight the list moves on to the new day (unless another day
			// was picked) and the month grid's today marker moves with it.
			const today = moment().format('YYYY-MM-DD');
			if (today !== this.lastToday) {
				if (this.checklistDay.format('YYYY-MM-DD') === this.lastToday) this.checklistDay = moment().startOf('day');
				this.lastToday = today;
				this.renderChecklist();
				if (this.viewMode === 'month') void this.render();
			}
		}, 60_000);
	}

	async onClose(): Promise<void> {
		if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
		if (this.nowTimer) window.clearInterval(this.nowTimer);
	}

	setMode(mode: ViewMode): void {
		if (mode === this.viewMode) return;
		this.viewMode = mode;
		void this.render(mode === 'month' ? 'back' : 'forward');
	}

	goToWeek(date: Moment): void {
		this.targetDate = date.clone().startOf('day');
		this.viewMode = 'week';
		void this.render('forward');
	}

	updateHeader(): void {
		this.weekModeBtn.toggleClass('dp-mode-btn-active', this.viewMode === 'week');
		this.monthModeBtn.toggleClass('dp-mode-btn-active', this.viewMode === 'month');
		this.modeSwitchEl.toggleClass('dp-mode-month', this.viewMode === 'month');
		this.rootEl.toggleClass('dp-is-month', this.viewMode === 'month');

		// Bold month, light year, as in Calendar. A week that spans two months
		// shows both ("Nov – Dec 2026").
		const now = moment();
		this.dateLabelEl.empty();
		const title = (bold: string, light: string) => {
			this.dateLabelEl.createSpan({ cls: 'dp-date-month', text: bold });
			this.dateLabelEl.createSpan({ cls: 'dp-date-year', text: ` ${light}` });
		};
		if (this.viewMode === 'week') {
			const start = this.targetDate.clone().startOf('isoWeek');
			const end = start.clone().add(6, 'days');
			if (start.isSame(end, 'month')) title(start.format('MMMM'), start.format('YYYY'));
			else title(`${start.format('MMM')} – ${end.format('MMM')}`, end.format('YYYY'));
			this.todayBtn.disabled = now.isBetween(start, end, 'day', '[]');
		} else {
			title(this.targetDate.format('MMMM'), this.targetDate.format('YYYY'));
			this.todayBtn.disabled = now.isSame(this.targetDate, 'month');
		}
	}

	// direction: which way the content slides in after the arrows or Today
	// (none for a plain refresh, so live updates never twitch).
	async render(direction: 'back' | 'forward' | 'none' = 'none'): Promise<void> {
		const token = ++this.renderToken;
		// A direct redraw makes any pending debounced one unnecessary.
		if (this.refreshTimer) {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = null;
		}
		this.updateHeader();

		// Build the new view off-screen while the notes load, then swap it in
		// at once, so the old view stays up until then and nothing blanks.
		const next = createDiv();
		const nowLines: { el: HTMLDivElement; date: Moment }[] = [];
		const built = this.viewMode === 'week'
			? await this.renderWeekMode(token, next, nowLines)
			: await this.renderMonthMode(token, next);
		if (!built || token !== this.renderToken) return; // a newer render took over

		const { scrollTop, scrollLeft } = this.bodyEl;
		this.bodyEl.replaceChildren(...Array.from(next.childNodes));
		this.nowLines = nowLines;
		this.refreshNowLines();
		this.bodyEl.removeClass('dp-slide-back', 'dp-slide-forward');
		if (direction !== 'none') {
			void this.bodyEl.offsetWidth; // restart the animation
			this.bodyEl.addClass(direction === 'back' ? 'dp-slide-back' : 'dp-slide-forward');
		} else {
			// A refresh keeps the view where it was scrolled to.
			this.bodyEl.scrollTop = scrollTop;
			this.bodyEl.scrollLeft = scrollLeft;
		}
	}

	// ---------- Week mode ----------

	async renderWeekMode(token: number, body: HTMLElement, nowLines: { el: HTMLDivElement; date: Moment }[]): Promise<boolean> {
		const { startHour, endHour, plannerHeading, snapMinutes } = this.plugin.settings;
		const totalMinutes = (endHour - startHour) * 60;
		const boundMin = { min: startHour * 60, max: endHour * 60 };
		const weekStart = this.targetDate.clone().startOf('isoWeek');
		const days = Array.from({ length: 7 }, (_, i) => weekStart.clone().add(i, 'days'));

		// Eight notes: the week, plus the Monday after for Sunday's after-midnight hours.
		const notes = await Promise.all(
			Array.from({ length: 8 }, (_, i) => loadDay(this.app, weekStart.clone().add(i, 'days'), plannerHeading, this.plugin.settings.repeats))
		);
		if (token !== this.renderToken) return false; // a newer render started while these files were loading; discard this stale pass
		const loaded = days.map((_, i) => ({ tasks: columnTasks(notes[i], notes[i + 1], startHour, endHour, snapMinutes) }));

		// Headers and the timeline are both direct children of bodyEl (not wrapped in
		// their own scroll container) so bodyEl is the one true scroll container for
		// both axes — position:sticky only sticks relative to its nearest scrollable
		// ancestor, so nesting a separate horizontal-scroll wrapper here would stop
		// the header from sticking vertically at all.
		const headers = body.createDiv({ cls: 'dp-week-headers' });
		headers.createDiv({ cls: 'dp-week-gutter' });
		days.forEach((d, i) => {
			const { tasks } = loaded[i];
			const cell = headers.createDiv({ cls: 'dp-week-header-cell' });
			if (d.isSame(moment(), 'day')) cell.addClass('dp-week-header-cell-today');
			if (d.isBefore(moment(), 'day')) cell.addClass('dp-week-header-cell-past');
			cell.createDiv({ cls: 'dp-week-header-day', text: d.format('ddd') });
			cell.createDiv({ cls: 'dp-week-header-date', text: d.format('D') });
			if (tasks.length > 0) {
				const done = tasks.filter((t) => t.task.checked).length;
				cell.createDiv({ cls: 'dp-week-badge', text: `${done}/${tasks.length}` });
			}
		});

		const row = body.createDiv({ cls: 'dp-week-row' });
		const gutter = row.createDiv({ cls: 'dp-week-gutter dp-week-gutter-body' });
		gutter.style.height = `${totalMinutes * PIXELS_PER_MINUTE}px`;
		this.renderHourGrid(gutter, startHour, endHour, true, true);

		days.forEach((d, i) => {
			const { tasks } = loaded[i];
			const col = row.createDiv({ cls: 'dp-week-col dp-week-col-creatable' });
			col.style.height = `${totalMinutes * PIXELS_PER_MINUTE}px`;
			this.renderHourGrid(col, startHour, endHour, false);

			// Every column gets a now line; it shows only on today, or on
			// yesterday's column in the hours after midnight.
			this.addNowLine(col, d, nowLines);

			for (const ct of tasks) {
				this.renderTaskBlock(col, d, ct, boundMin, true);
			}

			col.addEventListener('click', (evt: MouseEvent) => {
				if (evt.target !== col) return;
				void this.beginCreateTask(col, d, boundMin, evt);
			});
		});

		return true;
	}

	// ---------- Month mode ----------

	async renderMonthMode(token: number, body: HTMLElement): Promise<boolean> {
		const { plannerHeading } = this.plugin.settings;
		const monthStart = this.targetDate.clone().startOf('month');
		const gridStart = monthStart.clone().startOf('isoWeek');
		const daysNeeded = monthStart.clone().endOf('month').diff(gridStart, 'days') + 1;
		const weeks = Math.ceil(daysNeeded / 7);
		const days = Array.from({ length: weeks * 7 }, (_, i) => gridStart.clone().add(i, 'days'));

		const loaded = await Promise.all(days.map((d) => loadDay(this.app, d, plannerHeading, this.plugin.settings.repeats)));
		if (token !== this.renderToken) return false; // a newer render started while these files were loading; discard this stale pass

		const weekdayRow = body.createDiv({ cls: 'dp-month-weekdays' });
		for (let i = 0; i < 7; i++) {
			weekdayRow.createDiv({ cls: 'dp-month-weekday', text: gridStart.clone().add(i, 'days').format('ddd') });
		}

		const grid = body.createDiv({ cls: 'dp-month-grid' });
		days.forEach((d, i) => {
			const { tasks } = loaded[i];
			const cell = grid.createDiv({ cls: 'dp-month-cell' });
			if (d.month() !== monthStart.month()) cell.addClass('dp-month-cell-muted');
			if (d.isSame(moment(), 'day')) cell.addClass('dp-month-cell-today');
			if (d.day() === 0 || d.day() === 6) cell.addClass('dp-month-cell-weekend');
			cell.createDiv({ cls: 'dp-month-daynum' }).createSpan({ text: d.format('D') });
			if (tasks.length > 0) {
				// One dot per task, filled once it's done (up to six, then "+n").
				const dots = cell.createDiv({ cls: 'dp-month-dots', attr: { 'aria-label': `${tasks.filter((t) => t.checked).length} of ${tasks.length} done` } });
				tasks.slice(0, 6).forEach((t) => {
					const dot = dots.createSpan({ cls: t.checked ? 'dp-dot dp-dot-done' : 'dp-dot' });
					const color = colorFor(t.text, this.plugin.settings.colorRules);
					if (color) dot.style.setProperty('--dp-tint', color);
				});
				if (tasks.length > 6) dots.createSpan({ cls: 'dp-dot-more', text: `+${tasks.length - 6}` });
			}
			if (d.isSame(this.checklistDay, 'day')) cell.addClass('dp-month-cell-selected');
			cell.setAttr('title', 'Click to show this day\'s checklist, click again to open the week');
			// The first click picks the day for the checklist; a click on the
			// day already picked opens its week.
			cell.addEventListener('click', () => {
				if (d.isSame(this.checklistDay, 'day')) {
					this.goToWeek(d);
					return;
				}
				this.checklistDay = d.clone().startOf('day');
				grid.querySelectorAll('.dp-month-cell-selected').forEach((c) => c.removeClass('dp-month-cell-selected'));
				cell.addClass('dp-month-cell-selected');
				this.renderChecklist();
			});
		});

		return true;
	}

	// ---------- Daily checklist (under the calendar) ----------

	// Small things to do every day. The list is the same every day; the
	// ticks belong to the day shown (today, or the day picked in the month
	// grid), so past days keep theirs and a forgotten tick can be added
	// later. Future days can't be ticked. Ticking and removing update the
	// rows in place so the check can animate; adding and renaming redraw.
	renderChecklist(focusAdd = false): void {
		const s = this.plugin.settings;
		const day = this.checklistDay;
		const key = day.format('YYYY-MM-DD');
		const now = moment();
		const isFuture = day.isAfter(now, 'day');
		const doneIds = () => s.checklistLog[key] ?? [];
		const setDone = (ids: string[]) => {
			if (ids.length) s.checklistLog[key] = ids;
			else delete s.checklistLog[key];
		};
		const el = this.checklistEl;
		el.empty();
		el.toggleClass('dp-cl-future', isFuture);

		const head = el.createDiv({ cls: 'dp-cl-head' });
		const titleWrap = head.createDiv({ cls: 'dp-cl-title' });
		titleWrap.createSpan({ text: 'Daily' });
		const dayName = day.isSame(now, 'day')
			? 'Today'
			: day.isSame(now.clone().subtract(1, 'day'), 'day')
				? 'Yesterday'
				: day.isSame(now.clone().add(1, 'day'), 'day')
					? 'Tomorrow'
					: day.format(day.isSame(now, 'year') ? 'ddd D MMM' : 'ddd D MMM YYYY');
		titleWrap.createSpan({ cls: 'dp-cl-date', text: dayName });
		const count = head.createDiv({ cls: 'dp-cl-count' });
		const updateCount = () => {
			const n = s.checklist.length;
			const done = s.checklist.filter((i) => doneIds().includes(i.id)).length;
			count.setText(n === 0 || isFuture ? '' : done === n ? 'All done' : `${done} of ${n}`);
			count.toggleClass('dp-cl-count-done', n > 0 && done === n);
		};
		updateCount();

		const list = el.createDiv({ cls: 'dp-cl-list' });
		for (const item of s.checklist) {
			const isDone = doneIds().includes(item.id);
			const row = list.createDiv({ cls: isDone ? 'dp-cl-row dp-cl-done' : 'dp-cl-row' });
			const check = row.createEl('button', { cls: 'dp-cl-check', attr: { 'aria-label': isDone ? 'Untick' : 'Tick' } });
			if (isFuture) check.disabled = true;
			setIcon(check, 'check');
			const text = row.createDiv({ cls: 'dp-cl-text', text: item.text, attr: { title: 'Double-click to rename' } });
			const remove = row.createEl('button', { cls: 'dp-cl-remove', attr: { 'aria-label': 'Remove' } });
			setIcon(remove, 'x');

			check.addEventListener('click', () => void (async () => {
				if (isFuture) return;
				const nowDone = !doneIds().includes(item.id);
				setDone(nowDone ? [...doneIds(), item.id] : doneIds().filter((id) => id !== item.id));
				row.toggleClass('dp-cl-done', nowDone);
				check.setAttr('aria-label', nowDone ? 'Untick' : 'Tick');
				updateCount();
				await this.plugin.saveSettings();
			})());
			remove.addEventListener('click', () => void (async () => {
				// Removing takes the item off the list for every day, ticks included.
				s.checklist = s.checklist.filter((i) => i.id !== item.id);
				for (const k of Object.keys(s.checklistLog)) {
					const left = s.checklistLog[k].filter((id) => id !== item.id);
					if (left.length) s.checklistLog[k] = left;
					else delete s.checklistLog[k];
				}
				await this.plugin.saveSettings();
				row.addClass('dp-cl-leaving');
				window.setTimeout(() => this.renderChecklist(), 180);
			})());
			text.addEventListener('dblclick', () => {
				const input = createEl('input', { type: 'text', cls: 'dp-cl-input', value: item.text });
				text.replaceWith(input);
				input.focus();
				input.select();
				let settled = false;
				const finish = async (save: boolean) => {
					if (settled) return;
					settled = true;
					const v = input.value.trim();
					if (save && v && v !== item.text) {
						item.text = v;
						await this.plugin.saveSettings();
					}
					this.renderChecklist();
				};
				input.addEventListener('keydown', (e: KeyboardEvent) => {
					if (e.key === 'Enter') { e.preventDefault(); void finish(true); }
					else if (e.key === 'Escape') { e.preventDefault(); void finish(false); }
				});
				input.addEventListener('blur', () => void finish(true));
			});
		}

		// The add row: type and press Enter; the field stays open for the next one.
		const addRow = list.createDiv({ cls: 'dp-cl-row dp-cl-add' });
		const plus = addRow.createDiv({ cls: 'dp-cl-plus' });
		setIcon(plus, 'plus');
		const input = addRow.createEl('input', {
			type: 'text',
			cls: 'dp-cl-input',
			attr: { placeholder: s.checklist.length ? 'Add item' : 'Add something you do every day' },
		});
		input.addEventListener('keydown', (e: KeyboardEvent) => void (async () => {
			if (e.key === 'Enter') {
				e.preventDefault();
				const v = input.value.trim();
				if (!v) return;
				s.checklist = [...s.checklist, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: v }];
				await this.plugin.saveSettings();
				this.renderChecklist(true);
			} else if (e.key === 'Escape') {
				input.value = '';
				input.blur();
			}
		})());
		if (focusAdd) input.focus();
	}

	// ---------- Inline task creation (Week mode) ----------

	async beginCreateTask(
		container: HTMLElement,
		date: Moment,
		boundMin: { min: number; max: number },
		evt: MouseEvent
	): Promise<void> {
		const { snapMinutes, defaultDurationMinutes, plannerHeading } = this.plugin.settings;
		const rect = container.getBoundingClientRect();
		const offsetY = evt.clientY - rect.top;

		let startMin = boundMin.min + snap(offsetY / PIXELS_PER_MINUTE, snapMinutes);
		startMin = Math.max(boundMin.min, Math.min(boundMin.max - snapMinutes, startMin));
		const endMin = Math.min(boundMin.max, startMin + defaultDurationMinutes);
		// After midnight the task goes in the next day's note.
		const afterMidnight = startMin >= DAY_MIN;
		const noteDate = afterMidnight ? date.clone().add(1, 'day') : date;
		const shift = afterMidnight ? DAY_MIN : 0;
		const startStr = noteTime(startMin - shift);
		const endStr = noteTime(endMin - shift);
		const marker = `- [ ] ${startStr} - ${endStr} `;

		// Set before the note is created or given its heading, so our own
		// writes don't schedule a redraw that would wipe the new block.
		this.editingInline = true;
		let file: TFile;
		try {
			file = await ensureNoteWithHeading(this.app, noteDate, plannerHeading, this.plugin.settings.newNoteFolder);
		} catch (e) {
			this.editingInline = false;
			new Notice(`Could not create note: ${e}`);
			return;
		}

		const data = await this.app.vault.read(file);
		const lines = data.split('\n');
		const insertAt = findInsertionIndex(lines, plannerHeading);
		lines.splice(insertAt, 0, marker);
		await this.app.vault.modify(file, lines.join('\n'));

		const block = container.createDiv({ cls: 'dp-task dp-task-compact dp-task-editing' });
		block.style.top = `${(startMin - boundMin.min) * PIXELS_PER_MINUTE}px`;
		block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (endMin - startMin) * PIXELS_PER_MINUTE)}px`;

		const checkbox = block.createEl('input', { type: 'checkbox' });
		checkbox.disabled = true;

		const input = block.createEl('input', {
			type: 'text',
			cls: 'dp-task-input',
			attr: { placeholder: 'Task…' },
		});

		let settled = false;
		const commit = async (finalText: string) => {
			if (settled) return;
			settled = true;
			block.remove();

			const trimmed = finalText.trim();
			const freshData = await this.app.vault.read(file);
			const freshLines = freshData.split('\n');
			const idx = freshLines.indexOf(marker);
			if (idx === -1) {
				this.editingInline = false;
				void this.render();
				return;
			}
			if (!trimmed) {
				freshLines.splice(idx, 1);
			} else {
				freshLines[idx] = `- [ ] ${startStr} - ${endStr} ${trimmed}`;
			}
			await this.app.vault.modify(file, freshLines.join('\n'));
			this.editingInline = false;
			void this.render();
		};

		input.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				input.blur();
			} else if (e.key === 'Escape') {
				e.preventDefault();
				input.value = '';
				input.blur();
			}
		});
		input.addEventListener('blur', () => void commit(input.value));
		input.focus();
	}

	// ---------- Shared rendering helpers ----------

	renderHourGrid(container: HTMLElement, startHour: number, endHour: number, showLabels: boolean, compact = false): void {
		for (let h = startHour; h <= endHour; h++) {
			const top = (h - startHour) * 60 * PIXELS_PER_MINUTE;
			const row = container.createDiv({ cls: 'dp-hour-line' });
			row.style.top = `${top}px`;
			if (showLabels) {
				row.createSpan({
					cls: compact ? 'dp-hour-label dp-hour-label-gutter' : 'dp-hour-label',
					text: `${h % 24}:00`,
				});
			}
			if (h < endHour) {
				const halfTop = top + 30 * PIXELS_PER_MINUTE;
				container.createDiv({ cls: 'dp-half-hour-line' }).style.top = `${halfTop}px`;
			}
		}
	}

	addNowLine(container: HTMLElement, date: Moment, into: { el: HTMLDivElement; date: Moment }[]): void {
		const el = container.createDiv({ cls: 'dp-now-line' });
		el.createDiv({ cls: 'dp-now-dot' });
		into.push({ el, date });
		this.positionNowLine(el, date);
	}

	positionNowLine(el: HTMLDivElement, date: Moment): void {
		const { startHour, endHour } = this.plugin.settings;
		const now = moment();
		const nowMin = timeToMinutes(now.format('HH:mm'));
		const startMin = startHour * 60;
		const endMin = endHour * 60;
		let at: number | null = null;
		if (date.isSame(now, 'day') && nowMin >= startMin && nowMin <= Math.min(endMin, DAY_MIN)) at = nowMin;
		else if (date.isSame(now.clone().subtract(1, 'day'), 'day') && nowMin + DAY_MIN <= endMin) at = nowMin + DAY_MIN;
		if (at === null) {
			el.hide();
			return;
		}
		el.show();
		el.style.top = `${(at - startMin) * PIXELS_PER_MINUTE}px`;
	}

	refreshNowLines(): void {
		for (const { el, date } of this.nowLines) this.positionNowLine(el, date);
	}

	renderTaskBlock(
		container: HTMLElement,
		colDate: Moment,
		ct: ColumnTask,
		boundMin: { min: number; max: number },
		compact = false
	): void {
		const { snapMinutes } = this.plugin.settings;
		const { task } = ct;
		const startMin = ct.start;
		const endMin = ct.end;

		const block = container.createDiv({ cls: compact ? 'dp-task dp-task-compact' : 'dp-task' });
		if (task.checked) block.addClass('dp-task-checked');
		const color = colorFor(task.text, this.plugin.settings.colorRules);
		if (color) block.style.setProperty('--dp-tint', color);
		block.style.top = `${(startMin - boundMin.min) * PIXELS_PER_MINUTE}px`;
		block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (endMin - startMin) * PIXELS_PER_MINUTE)}px`;

		const checkbox = block.createEl('input', { type: 'checkbox' });
		checkbox.checked = task.checked;
		checkbox.addEventListener('click', (evt) => {
			evt.stopPropagation();
			if (ct.file && !task.repeat) void this.commitTaskEdit(ct.file, task, task.start, task.end, checkbox.checked);
			else void this.writeRepeat(task, { checked: checkbox.checked });
		});

		const label = block.createDiv({ cls: 'dp-task-label' });
		// The time sits above the name, or beside it when the task is too short for two lines.
		if ((endMin - startMin) * PIXELS_PER_MINUTE < 40) block.addClass('dp-task-short');
		label.createSpan({ cls: 'dp-task-time', text: `${noteTime(startMin)}–${noteTime(endMin)}` });
		if (task.repeat) setIcon(block.createSpan({ cls: 'dp-task-repeat', attr: { 'aria-label': 'Repeats' } }), 'repeat');
		label.createSpan({ cls: 'dp-task-text', text: task.text });
		const rename = () => this.beginRenameTask(block, label, ct);

		// A task under 20 minutes is too short for two grips and still leave
		// room to grab it, so it only gets the bottom one.
		const topHandle = (endMin - startMin) * PIXELS_PER_MINUTE >= 40
			? block.createDiv({ cls: 'dp-resize-handle dp-resize-handle-top', attr: { 'aria-hidden': 'true' } })
			: null;
		const resizeHandle = block.createDiv({ cls: 'dp-resize-handle', attr: { 'aria-hidden': 'true' } });

		// Right-click (or a long press, where the system turns it into one)
		// opens the task menu.
		let longPressShownAt = 0;
		block.addEventListener('contextmenu', (evt: MouseEvent) => {
			evt.preventDefault();
			evt.stopPropagation();
			// A long press already opened the menu; don't open a second one.
			if (Date.now() - longPressShownAt < 1000) return;
			this.taskMenu(ct, colDate, rename).showAtMouseEvent(evt);
		});

		// Double-click the task to rename it in place.
		block.addEventListener('dblclick', (evt: MouseEvent) => {
			if (evt.target === checkbox || block.hasClass('dp-task-editing')) return;
			evt.preventDefault();
			evt.stopPropagation();
			rename();
		});

		// Drag the block body to move both start and end together.
		block.addEventListener('pointerdown', (downEvt: PointerEvent) => {
			if (block.hasClass('dp-task-editing')) return; // typing in the name field, not dragging
			if (downEvt.target === resizeHandle || downEvt.target === topHandle || downEvt.target === checkbox) return;
			if (downEvt.button !== 0) return; // right-click is the menu, not a drag
			downEvt.preventDefault();
			downEvt.stopPropagation();
			const origStart = startMin;
			const origEnd = endMin;
			const duration = origEnd - origStart;
			const startX = downEvt.clientX;
			const startY = downEvt.clientY;
			block.addClass('dp-task-lifted');
			let pendingStart = origStart;
			let pendingEnd = origEnd;

			// On a touch screen, holding a finger still on the task opens the
			// menu instead of starting a drag.
			let pressTimer: number | null = null;
			if (downEvt.pointerType !== 'mouse') {
				pressTimer = window.setTimeout(() => {
					pressTimer = null;
					window.removeEventListener('pointermove', onMove);
					window.removeEventListener('pointerup', onUp);
					window.removeEventListener('pointercancel', onUp);
					block.removeClass('dp-task-lifted');
					block.style.top = `${(origStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
					longPressShownAt = Date.now();
					navigator.vibrate?.(10);
					this.taskMenu(ct, colDate, rename).showAtPosition({ x: startX, y: startY });
				}, LONG_PRESS_MS);
			}
			const cancelPress = () => {
				if (pressTimer !== null) window.clearTimeout(pressTimer);
				pressTimer = null;
			};

			const onMove = (moveEvt: PointerEvent) => {
				if (pressTimer !== null) {
					if (Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY) < LONG_PRESS_SLOP) return;
					cancelPress();
				}
				const deltaMin = snap((moveEvt.clientY - startY) / PIXELS_PER_MINUTE, snapMinutes);
				let newStart = origStart + deltaMin;
				newStart = Math.max(boundMin.min, Math.min(boundMin.max - duration, newStart));
				const newEnd = newStart + duration;
				block.style.top = `${(newStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
				const timeEl = label.querySelector('.dp-task-time');
				if (timeEl) timeEl.textContent = `${noteTime(newStart)}–${noteTime(newEnd)}`;
				pendingStart = newStart;
				pendingEnd = newEnd;
			};
			const onUp = () => {
				cancelPress();
				window.removeEventListener('pointermove', onMove);
				window.removeEventListener('pointerup', onUp);
				window.removeEventListener('pointercancel', onUp);
				if (pendingStart !== origStart) void this.saveTaskAt(ct, colDate, pendingStart, pendingEnd);
			};
			window.addEventListener('pointermove', onMove);
			window.addEventListener('pointerup', onUp);
			window.addEventListener('pointercancel', onUp);
		});

		// Drag the top or bottom edge to stretch the task: the top changes the
		// start, the bottom the end. Each stays at least one snap long.
		for (const edge of ['top', 'bottom'] as const) {
			const handle = edge === 'top' ? topHandle : resizeHandle;
			if (!handle) continue;
			handle.addEventListener('pointerdown', (downEvt: PointerEvent) => {
				downEvt.preventDefault();
				downEvt.stopPropagation();
				handle.setPointerCapture(downEvt.pointerId);
				const startY = downEvt.clientY;
				let pendingStart = startMin;
				let pendingEnd = endMin;
				block.addClass('dp-task-resizing');

				const onMove = (moveEvt: PointerEvent) => {
					const deltaMin = snap((moveEvt.clientY - startY) / PIXELS_PER_MINUTE, snapMinutes);
					if (edge === 'top') {
						pendingStart = Math.max(boundMin.min, Math.min(endMin - snapMinutes, startMin + deltaMin));
					} else {
						pendingEnd = Math.max(startMin + snapMinutes, Math.min(boundMin.max, endMin + deltaMin));
					}
					block.style.top = `${(pendingStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
					block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (pendingEnd - pendingStart) * PIXELS_PER_MINUTE)}px`;
					const timeEl = label.querySelector('.dp-task-time');
					if (timeEl) timeEl.textContent = `${noteTime(pendingStart)}–${noteTime(pendingEnd)}`;
				};
				const onUp = () => {
					handle.removeEventListener('pointermove', onMove);
					handle.removeEventListener('pointerup', onUp);
					handle.removeEventListener('pointercancel', onUp);
					block.removeClass('dp-task-resizing');
					if (pendingStart !== startMin || pendingEnd !== endMin) {
						void this.saveTaskAt(ct, colDate, pendingStart, pendingEnd);
					}
				};
				handle.addEventListener('pointermove', onMove);
				handle.addEventListener('pointerup', onUp);
				handle.addEventListener('pointercancel', onUp);
			});
		}
	}

	// The menu a task opens on right-click or long press.
	taskMenu(ct: ColumnTask, colDate: Moment, rename: () => void): Menu {
		const { file, task } = ct;
		const menu = new Menu();
		menu.addItem((item) => item.setTitle(task.repeat ? 'Rename this one' : 'Rename task').setIcon('pencil').onClick(rename));

		// The day whose note the task is in, which after midnight is the next one.
		const noteDate = ct.offset ? colDate.clone().add(1, 'day') : colDate.clone();
		const key = noteDate.format('YYYY-MM-DD');
		const rule = task.repeat?.rule ?? this.plugin.settings.repeats.find((r) => r.text === task.text.trim() && r.skip.includes(key));
		menu.addSeparator();
		if (rule) {
			if (task.repeat) {
				menu.addItem((item) => item.setTitle('Skip this one').setIcon('calendar-x').onClick(() => void this.skipRepeat(rule, key)));
			}
			menu.addItem((item) => item.setTitle('Stop repeating').setIcon('repeat').onClick(() => void this.stopRepeat(rule)));
		} else {
			const choices: [Every, string][] = [
				['day', 'Repeat every day'],
				['week', `Repeat every ${noteDate.format('dddd')}`],
				['month', `Repeat every month on the ${noteDate.format('Do')}`],
			];
			for (const [every, title] of choices) {
				menu.addItem((item) => item.setTitle(title).setIcon('repeat').onClick(() => void this.startRepeat(task, key, every)));
			}
		}

		if (file && !task.repeat) {
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle('Delete task')
					.setIcon('trash-2')
					.setWarning(true)
					.onClick(() => void this.deleteTask(file, task))
			);
		}
		return menu;
	}

	// ---------- Repeats ----------

	// The task itself stays an ordinary line; the repeat takes over from the next time on.
	async startRepeat(task: PlannerTask, key: string, every: Every): Promise<void> {
		const text = task.text.trim();
		if (!text) return;
		this.plugin.settings.repeats.push({
			id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
			text, start: task.start, end: task.end, every, from: key, skip: [key],
		});
		await this.plugin.saveSettings();
		this.plugin.refreshViews();
	}

	async skipRepeat(rule: Repeat, key: string): Promise<void> {
		if (!rule.skip.includes(key)) rule.skip.push(key);
		await this.plugin.saveSettings();
		this.plugin.refreshViews();
	}

	async stopRepeat(rule: Repeat): Promise<void> {
		const s = this.plugin.settings;
		s.repeats = s.repeats.filter((r) => r.id !== rule.id);
		await this.plugin.saveSettings();
		this.plugin.refreshViews();
		new Notice(`“${rule.text}” no longer repeats. Ones already in your notes stay.`);
	}

	// Turns one day of a repeat into an ordinary line in that day's note, with
	// whatever was changed about it. `date` is given when it moves to another note.
	async writeRepeat(
		task: PlannerTask,
		change: { start?: string; end?: string; text?: string; checked?: boolean },
		date?: Moment
	): Promise<void> {
		if (!task.repeat) return;
		const { rule, date: key } = task.repeat;
		// Marked before the note is touched, so a second click can't write it twice.
		if (rule.skip.includes(key)) return;
		rule.skip.push(key);
		const { plannerHeading, newNoteFolder: folder } = this.plugin.settings;
		try {
			const target = date ?? this.dayOf(key);
			const file = await ensureNoteWithHeading(this.app, target, plannerHeading, folder);
			const lines = (await this.app.vault.read(file)).split('\n');
			const line = `- [${change.checked ? 'x' : ' '}] ${change.start ?? task.start} - ${change.end ?? task.end} ${change.text ?? task.text}`;
			lines.splice(findInsertionIndex(lines, plannerHeading), 0, line);
			await this.app.vault.modify(file, lines.join('\n'));
		} catch (e) {
			rule.skip = rule.skip.filter((d) => d !== key);
			new Notice(`Horae: could not save to the day's note: ${e}`);
			void this.render();
			return;
		}
		await this.plugin.saveSettings();
		this.plugin.refreshViews();
	}

	dayOf(key: string): Moment {
		return (obsidianMoment as unknown as (input: string, format: string) => Moment)(key, 'YYYY-MM-DD');
	}

	// Swaps the task's name for a text field. Enter or clicking away saves,
	// Escape cancels, and an empty name keeps the old one.
	beginRenameTask(block: HTMLElement, label: HTMLElement, ct: ColumnTask): void {
		const { file, task } = ct;
		const textEl = label.querySelector('.dp-task-text');
		if (!textEl || block.hasClass('dp-task-editing')) return;
		this.editingInline = true;
		block.addClass('dp-task-editing');
		const input = createEl('input', { type: 'text', cls: 'dp-task-input', value: task.text });
		textEl.replaceWith(input);

		let settled = false;
		const finish = async (save: boolean) => {
			if (settled) return;
			settled = true;
			const name = input.value.trim();
			if (save && name && name !== task.text && task.repeat) {
				await this.writeRepeat(task, { text: name });
			} else if (save && name && name !== task.text && file) {
				const lines = (await this.app.vault.read(file)).split('\n');
				if (lines[task.line] === task.raw) {
					lines[task.line] = `${task.indent}- [${task.checked ? 'x' : ' '}] ${task.start} - ${task.end} ${name}`;
					await this.app.vault.modify(file, lines.join('\n'));
				} else {
					new Notice('Horae: the note changed elsewhere, so it was refreshed instead of renamed.');
				}
			}
			this.editingInline = false;
			void this.render();
		};
		input.addEventListener('keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				void finish(true);
			} else if (e.key === 'Escape') {
				e.preventDefault();
				void finish(false);
			}
		});
		// Closing the menu can take focus back for a moment; don't treat that as done.
		const openedAt = Date.now();
		input.addEventListener('blur', () => {
			if (Date.now() - openedAt < 300) {
				window.setTimeout(() => input.focus(), 0);
				return;
			}
			void finish(true);
		});
		input.focus();
		input.select();
	}

	// Removes the task's line from its note. The lines around it are left alone.
	async deleteTask(file: TFile, task: PlannerTask): Promise<void> {
		const lines = (await this.app.vault.read(file)).split('\n');
		if (lines[task.line] !== task.raw) {
			new Notice('Horae: the note changed elsewhere, so it was refreshed instead of deleted.');
			void this.render();
			return;
		}
		lines.splice(task.line, 1);
		await this.app.vault.modify(file, lines.join('\n'));
		new Notice(`Deleted “${task.text}”`);
	}

	// Saves a moved or resized block. Times are minutes on the column's
	// timeline; a task that now starts after midnight moves to the next day's
	// note (and back again if it's dragged above midnight).
	async saveTaskAt(ct: ColumnTask, colDate: Moment, startMin: number, endMin: number): Promise<void> {
		const { task, file } = ct;
		const afterMidnight = startMin >= DAY_MIN;
		const shift = afterMidnight ? DAY_MIN : 0;
		const newStart = noteTime(startMin - shift);
		const newEnd = noteTime(endMin - shift);
		const targetDate = afterMidnight ? colDate.clone().add(1, 'day') : colDate;
		if (task.repeat || !file) return this.writeRepeat(task, { start: newStart, end: newEnd }, targetDate);
		const sameNote = (ct.offset === DAY_MIN) === afterMidnight;
		if (sameNote) return this.commitTaskEdit(file, task, newStart, newEnd, task.checked);

		const { plannerHeading } = this.plugin.settings;
		const data = await this.app.vault.read(file);
		const lines = data.split('\n');
		if (lines[task.line] !== task.raw) {
			new Notice('Horae: the note changed elsewhere, so it was refreshed instead of saved.');
			void this.render();
			return;
		}
		let target: TFile;
		try {
			target = await ensureNoteWithHeading(this.app, targetDate, plannerHeading, this.plugin.settings.newNoteFolder);
		} catch (e) {
			new Notice(`Could not create note: ${e}`);
			void this.render();
			return;
		}
		const line = `- [${task.checked ? 'x' : ' '}] ${newStart} - ${newEnd} ${task.text}`;
		const targetLines = (await this.app.vault.read(target)).split('\n');
		targetLines.splice(findInsertionIndex(targetLines, plannerHeading), 0, line);
		await this.app.vault.modify(target, targetLines.join('\n'));
		lines.splice(task.line, 1);
		await this.app.vault.modify(file, lines.join('\n'));
	}

	async commitTaskEdit(file: TFile, task: PlannerTask, newStart: string, newEnd: string, newChecked: boolean): Promise<void> {
		const data = await this.app.vault.read(file);
		const lines = data.split('\n');

		if (lines[task.line] !== task.raw) {
			new Notice('Horae: the note changed elsewhere, so it was refreshed instead of saved.');
			void this.render();
			return;
		}

		const checkedChar = newChecked ? 'x' : ' ';
		lines[task.line] = `${task.indent}- [${checkedChar}] ${newStart} - ${newEnd} ${task.text}`;
		await this.app.vault.modify(file, lines.join('\n'));
	}
}

interface HoraePluginInterface {
	settings: HoraeSettings;
}

export default class HoraePlugin extends Plugin implements HoraePluginInterface {
	settings: HoraeSettings = DEFAULT_SETTINGS;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(VIEW_TYPE, (leaf) => new HoraeView(leaf, this));

		this.addRibbonIcon('calendar-clock', 'Open Horae', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open',
			name: 'Open',
			callback: () => this.activateView(),
		});

		this.addCommand({
			id: 'show-week-view',
			name: 'Show week view',
			callback: () => this.activateView('week'),
		});
		this.addCommand({
			id: 'show-month-view',
			name: 'Show month view',
			callback: () => this.activateView('month'),
		});

		this.addSettingTab(new HoraeSettingTab(this.app, this));
	}

	// Redraws open agendas after a setting that changes what they show.
	refreshViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof HoraeView) void leaf.view.render();
		}
	}

	async activateView(mode?: ViewMode): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getRightLeaf(false)!;
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		if (mode && leaf.view instanceof HoraeView) {
			leaf.view.setMode(mode);
		}
	}

	async loadSettings(): Promise<void> {
		const raw = ((await this.loadData()) ?? {}) as Record<string, unknown>;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, raw);
		this.settings.checklist = [...(this.settings.checklist ?? [])];
		const log: Record<string, string[]> = {};
		for (const [k, v] of Object.entries((raw.checklistLog ?? {}) as Record<string, unknown>)) {
			if (Array.isArray(v) && v.length) log[k] = v.filter((id): id is string => typeof id === 'string');
		}
		// Before 2026-11-27 only today's ticks were kept (checklistDate +
		// checklistDone); carry them into the log.
		if (typeof raw.checklistDate === 'string' && Array.isArray(raw.checklistDone) && raw.checklistDone.length && !log[raw.checklistDate]) {
			log[raw.checklistDate] = raw.checklistDone.filter((id): id is string => typeof id === 'string');
		}
		this.settings.checklistLog = log;
		// The day runs from the start hour for at most 24 hours.
		const s = this.settings;
		s.startHour = Math.max(0, Math.min(23, Math.round(Number(s.startHour) || 0)));
		s.endHour = Math.max(s.startHour + 1, Math.min(s.startHour + 24, Math.round(Number(s.endHour) || 24)));
		if (typeof s.newNoteFolder !== 'string') s.newNoteFolder = '';
		s.colorRules = Array.isArray(raw.colorRules)
			? (raw.colorRules as ColorRule[]).filter((r) => r && typeof r.match === 'string' && typeof r.color === 'string')
			: [];
		s.repeats = cleanRepeats(raw.repeats);
		// Drop the old checklist fields and the removed quick-add settings.
		const loose = this.settings as unknown as Record<string, unknown>;
		for (const k of ['checklistDate', 'checklistDone', 'aiModel', 'aiUrl']) delete loose[k];
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

class HoraeSettingTab extends PluginSettingTab {
	plugin: HoraePlugin;

	constructor(app: App, plugin: HoraePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	// Obsidian 1.13+ draws the tab from these and lists them in settings search.
	getSettingDefinitions(): SettingDefinitionItem[] {
		const st = this.plugin.settings;
		const saveAndRefresh = async () => {
			await this.plugin.saveSettings();
			this.plugin.refreshViews();
		};
		const startOptions: Record<string, string> = {};
		for (let h = 0; h <= 23; h++) startOptions[String(h)] = hourLabel(h);
		const endOptions: Record<string, string> = {};
		for (let h = st.startHour + 1; h <= st.startHour + 24; h++) endOptions[String(h)] = hourLabel(h);
		// A new rule starts with the next colour of a small palette.
		const PALETTE = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f'];

		return [
			{
				name: 'Planner heading',
				desc: 'The Markdown heading under which timed tasks are read, e.g. "# Day planner".',
				render: (setting) => {
					setting.addText((text) =>
						text.setValue(st.plannerHeading).onChange(async (value) => {
							st.plannerHeading = value || DEFAULT_SETTINGS.plannerHeading;
							await this.plugin.saveSettings();
						})
					);
				},
			},
			{
				name: 'New notes folder',
				desc: 'Where a day\'s note is created when you add its first task. Put a date format in braces to sort by date, e.g. "Journal/{YYYY}/{MMMM}". Leave empty to use the Daily Notes folder.',
				aliases: ['daily notes', 'folder'],
				render: (setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder('Daily Notes folder')
							.setValue(st.newNoteFolder)
							.onChange(async (value) => {
								st.newNoteFolder = value.trim();
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				name: 'Day starts at',
				desc: 'The first hour the week timeline shows.',
				aliases: ['hours', 'wake', 'morning'],
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOptions(startOptions)
							.setValue(String(st.startHour))
							.onChange(async (value) => {
								st.startHour = Number(value);
								// Keep the end after the start, and the day at most 24 hours long.
								st.endHour = Math.max(st.startHour + 1, Math.min(st.startHour + 24, st.endHour));
								await saveAndRefresh();
								this.redraw();
							})
					);
				},
			},
			{
				name: 'Day ends at',
				desc: 'The last hour shown. It can run past midnight if you stay up late; tasks after midnight are saved in the next day\'s note.',
				aliases: ['hours', 'sleep', 'night', 'midnight'],
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOptions(endOptions)
							.setValue(String(st.endHour))
							.onChange(async (value) => {
								st.endHour = Number(value);
								await saveAndRefresh();
							})
					);
				},
			},
			{
				name: 'Snap increment (minutes)',
				desc: 'Dragging, resizing, or clicking to create a task snaps to this many minutes.',
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOptions({ '5': '5', '10': '10', '15': '15', '30': '30' })
							.setValue(String(st.snapMinutes))
							.onChange(async (value) => {
								st.snapMinutes = Number(value);
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				name: 'Default task duration (minutes)',
				desc: 'How long a new task is when created by clicking an empty spot on the week timeline.',
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOptions({ '15': '15', '30': '30', '45': '45', '60': '60' })
							.setValue(String(st.defaultDurationMinutes))
							.onChange(async (value) => {
								st.defaultDurationMinutes = Number(value);
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				type: 'group',
				heading: 'Colours',
				items: [
					{
						name: 'Colour rules',
						desc: 'Tasks that mention a word or #tag take its colour, e.g. "gym" or "#work". The first rule that matches wins.',
						aliases: ['colour', 'color', 'tag'],
					},
				],
			},
			{
				type: 'list',
				emptyState: 'No colours yet.',
				items: st.colorRules.map((rule) => ({
					name: rule.match || 'New colour',
					searchable: false,
					render: (setting: Setting) => {
						setting
							.addText((text) =>
								text
									.setPlaceholder('word or #tag')
									.setValue(rule.match)
									.onChange(async (value) => {
										rule.match = value;
										await saveAndRefresh();
									})
							)
							.addColorPicker((picker) =>
								picker.setValue(rule.color).onChange(async (value) => {
									rule.color = value;
									await saveAndRefresh();
								})
							);
					},
				})),
				onDelete: (index) => {
					st.colorRules.splice(index, 1);
					void saveAndRefresh().then(() => this.redraw());
				},
				addItem: {
					name: 'Add colour',
					action: () => {
						st.colorRules.push({ match: '', color: PALETTE[st.colorRules.length % PALETTE.length] });
						void this.plugin.saveSettings().then(() => this.redraw());
					},
				},
			},
			{
				type: 'group',
				heading: 'Repeating tasks',
				items: [
					{
						name: 'Repeats',
						desc: 'To add one, right-click a task in the week view (or hold it on a phone) and choose how often it repeats. Changes here apply to every time it isn\'t in a note yet.',
						aliases: ['repeat', 'recurring', 'weekly', 'monthly'],
					},
				],
			},
			{
				type: 'list',
				emptyState: 'Nothing repeats yet.',
				items: st.repeats.map((rule) => ({
					name: '',
					searchable: false,
					render: (setting: Setting) => {
						setting.addText((text) =>
							text.setValue(rule.text).onChange(async (value) => {
								if (!value.trim()) return;
								rule.text = value.trim();
								await saveAndRefresh();
							})
						);
						for (const edge of ['start', 'end'] as const) {
							setting.addText((text) => {
								text.inputEl.type = 'time';
								text.inputEl.setAttr('aria-label', edge === 'start' ? 'Starts at' : 'Ends at');
								const padded = rule[edge].padStart(5, '0');
								text.setValue(padded === '24:00' ? '00:00' : padded).onChange(async (value) => {
									if (!/^\d{2}:\d{2}$/.test(value)) return;
									rule[edge] = value;
									await saveAndRefresh();
								});
							});
						}
						setting.addDropdown((dropdown) =>
							dropdown
								.addOptions({ day: 'Every day', week: 'Every week', month: 'Every month' })
								.setValue(rule.every)
								.onChange(async (value) => {
									rule.every = value as Every;
									await saveAndRefresh();
								})
						);
					},
				})),
				onDelete: (index) => {
					st.repeats.splice(index, 1);
					void saveAndRefresh().then(() => this.redraw());
				},
			},
		];
	}

	// Redraw after a change that adds, removes or reshapes settings.
	private redraw(): void {
		if (requireApiVersion('1.13.0')) this.update();
		else this.display();
	}

	// For Obsidian before 1.13, which calls display() instead.
	display(): void {
		this.containerEl.empty();
		renderDefinitions(this.containerEl, this.getSettingDefinitions());
	}
}
