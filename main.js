/* horae — built from src/main.ts, do not edit main.js by hand */
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => HoraePlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/settings-compat.ts
var import_obsidian = require("obsidian");
function isVisible(visible) {
  return typeof visible === "function" ? visible() : visible !== false;
}
function renderDefinitions(containerEl, items) {
  var _a;
  for (const item of items) {
    if (!isVisible(item.visible))
      continue;
    if ("type" in item && (item.type === "group" || item.type === "list")) {
      if (item.heading)
        new import_obsidian.Setting(containerEl).setName(item.heading).setHeading();
      const children = (_a = item.items) != null ? _a : [];
      children.forEach((child, index) => {
        if (!isVisible(child.visible) || !("name" in child))
          return;
        const setting = new import_obsidian.Setting(containerEl);
        if (child.name)
          setting.setName(child.name);
        if (child.desc)
          setting.setDesc(child.desc);
        if ("render" in child && child.render)
          child.render(setting, void 0);
        if (item.type === "list" && "onDelete" in item && item.onDelete) {
          const onDelete = item.onDelete;
          setting.addExtraButton(
            (button) => button.setIcon("trash-2").setTooltip("Remove").onClick(() => onDelete(index))
          );
        }
      });
      if (item.type === "list" && children.length === 0 && "emptyState" in item && item.emptyState) {
        new import_obsidian.Setting(containerEl).setDesc(item.emptyState);
      }
      if (item.type === "list" && "addItem" in item && item.addItem) {
        const add = item.addItem;
        new import_obsidian.Setting(containerEl).addButton(
          (button) => button.setButtonText(add.name).onClick(() => add.action(button.buttonEl))
        );
      }
      continue;
    }
    if ("render" in item && item.render) {
      const setting = new import_obsidian.Setting(containerEl);
      setting.setName(item.name);
      if (item.desc)
        setting.setDesc(item.desc);
      item.render(setting, void 0);
    }
  }
}

// src/repeats.ts
var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
var TIME_RE = /^\d{1,2}:\d{2}$/;
var DAY_MS = 864e5;
function utc(key) {
  const m = key.match(DATE_RE);
  if (!m)
    return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === key ? d : null;
}
function occursOn(rule, key) {
  const from = utc(rule.from);
  const day = utc(key);
  if (!from || !day || day < from || rule.skip.includes(key))
    return false;
  if (rule.every === "day")
    return true;
  if (rule.every === "week")
    return (day.getTime() - from.getTime()) / DAY_MS % 7 === 0;
  const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
  return day.getUTCDate() === Math.min(from.getUTCDate(), last);
}
function cleanRepeats(raw) {
  if (!Array.isArray(raw))
    return [];
  return raw.filter((r) => !!r && typeof r.id === "string" && typeof r.text === "string" && r.text.trim() !== "" && typeof r.start === "string" && TIME_RE.test(r.start) && typeof r.end === "string" && TIME_RE.test(r.end) && (r.every === "day" || r.every === "week" || r.every === "month") && typeof r.from === "string" && utc(r.from) !== null).map((r) => ({
    ...r,
    skip: Array.isArray(r.skip) ? r.skip.filter((d) => typeof d === "string") : []
  }));
}

// src/main.ts
var moment = import_obsidian2.moment;
var VIEW_TYPE = "horae-view";
var PIXELS_PER_MINUTE = 2;
var LONG_PRESS_MS = 500;
var LONG_PRESS_SLOP = 8;
var MIN_BLOCK_HEIGHT = 16;
var REFRESH_DEBOUNCE_MS = 400;
var DEFAULT_SETTINGS = {
  plannerHeading: "Day planner",
  newNoteFolder: "",
  startHour: 6,
  endHour: 24,
  snapMinutes: 10,
  defaultDurationMinutes: 30,
  colorRules: [],
  checklist: [],
  checklistLog: {},
  repeats: []
};
function timeToMinutes(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function minutesToTime(min) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
var DAY_MIN = 24 * 60;
function noteTime(min) {
  const r = Math.round(min);
  if (r === DAY_MIN)
    return "24:00";
  return minutesToTime((r % DAY_MIN + DAY_MIN) % DAY_MIN);
}
function hourLabel(h) {
  if (h === 24)
    return "24:00 (midnight)";
  if (h > 24)
    return `${h - 24}:00 next day`;
  return `${h}:00`;
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function colorFor(text, rules) {
  for (const rule of rules) {
    const m = rule.match.trim();
    if (!m || !rule.color)
      continue;
    const re = m.startsWith("#") ? new RegExp(`(^|\\s)${escapeRegExp(m)}(?![\\w/-])`, "i") : new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(m)}(?![\\p{L}\\p{N}])`, "iu");
    if (re.test(text))
      return rule.color;
  }
  return null;
}
function columnTasks(day, next, startHour, endHour, snapMinutes) {
  const overflow = Math.max(0, endHour * 60 - DAY_MIN);
  const place = (file, task, offset) => {
    const start = timeToMinutes(task.start) + offset;
    let end = timeToMinutes(task.end) + offset;
    if (end < start)
      end += DAY_MIN;
    if (end === start)
      end = start + snapMinutes;
    return { file, task, offset, start, end };
  };
  const out = [];
  for (const t of day.tasks) {
    if (overflow && timeToMinutes(t.start) < overflow)
      continue;
    out.push(place(day.file, t, 0));
  }
  if (overflow) {
    for (const t of next.tasks)
      if (timeToMinutes(t.start) < overflow)
        out.push(place(next.file, t, DAY_MIN));
  }
  return out;
}
function snap(minutes, step) {
  return Math.round(minutes / step) * step;
}
function parsePlannerTasks(content, heading) {
  const lines = content.split("\n");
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
  if (headingIdx === -1)
    return { tasks: [], headingFound: false, headingIdx: -1, headingLevel: 0 };
  const taskRe = /^(\s*)-\s\[([ xX])\]\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.*)$/;
  const tasks = [];
  for (let i = headingIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const hm = line.match(headingRe);
    if (hm && hm[1].length <= headingLevel)
      break;
    const tm = line.match(taskRe);
    if (tm) {
      tasks.push({
        line: i,
        indent: tm[1],
        checked: tm[2].toLowerCase() === "x",
        start: tm[3],
        end: tm[4],
        text: tm[5],
        raw: line
      });
    }
  }
  return { tasks, headingFound: true, headingIdx, headingLevel };
}
function dailyNotesOptions(app) {
  var _a, _b, _c, _d;
  const internal = app.internalPlugins;
  return (_d = (_c = (_b = (_a = internal == null ? void 0 : internal.getPluginById) == null ? void 0 : _a.call(internal, "daily-notes")) == null ? void 0 : _b.instance) == null ? void 0 : _c.options) != null ? _d : {};
}
function getDailyNoteFormat(app) {
  return dailyNotesOptions(app).format || "YYYY-MM-DD";
}
function findNoteFileForDate(app, date) {
  const name = date.format(getDailyNoteFormat(app));
  const file = app.metadataCache.getFirstLinkpathDest(name, "");
  return file && file.extension === "md" ? file : null;
}
function newNoteFolder(app, date, setting) {
  var _a;
  const custom = setting.trim();
  if (custom)
    return (0, import_obsidian2.normalizePath)(custom.replace(/\{([^}]+)\}/g, (_, f) => date.format(f)));
  const folder = ((_a = dailyNotesOptions(app).folder) != null ? _a : "").trim();
  return folder ? (0, import_obsidian2.normalizePath)(folder) : "";
}
async function createNoteFileForDate(app, date, plannerHeading, folderSetting) {
  const format = getDailyNoteFormat(app);
  const filename = date.format(format) + ".md";
  const targetFolder = newNoteFolder(app, date, folderSetting);
  if (targetFolder && !app.vault.getAbstractFileByPath(targetFolder)) {
    await app.vault.createFolder(targetFolder).catch(() => {
    });
  }
  const path = targetFolder ? `${targetFolder}/${filename}` : filename;
  return app.vault.create(path, `# ${plannerHeading}

`);
}
async function loadDay(app, date, heading, repeats) {
  const file = findNoteFileForDate(app, date);
  const tasks = file ? parsePlannerTasks(await app.vault.read(file), heading).tasks : [];
  const key = date.format("YYYY-MM-DD");
  const due = repeats.filter((rule) => occursOn(rule, key) && // Already written in the note by hand: show that one only.
  !tasks.some((t) => t.text.trim() === rule.text && timeToMinutes(t.start) === timeToMinutes(rule.start)));
  for (const rule of due) {
    tasks.push({
      line: -1,
      indent: "",
      checked: false,
      start: rule.start,
      end: rule.end,
      text: rule.text,
      raw: "",
      repeat: { rule, date: key }
    });
  }
  return { file, tasks };
}
async function ensureNoteWithHeading(app, date, heading, folderSetting) {
  let file = findNoteFileForDate(app, date);
  if (!file) {
    return createNoteFileForDate(app, date, heading, folderSetting);
  }
  const data = await app.vault.read(file);
  const { headingFound } = parsePlannerTasks(data, heading);
  if (!headingFound) {
    const prefix = data.length && !data.endsWith("\n") ? "\n" : "";
    await app.vault.modify(file, `${data}${prefix}
# ${heading}
`);
  }
  return file;
}
function findInsertionIndex(lines, heading) {
  const { headingFound, headingIdx, headingLevel } = parsePlannerTasks(lines.join("\n"), heading);
  if (!headingFound)
    return lines.length;
  const headingRe = /^(#{1,6})\s+(.*)$/;
  const taskRe = /^(\s*)-\s\[([ xX])\]\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.*)$/;
  let lastIdx = headingIdx;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    const hm = lines[i].match(headingRe);
    if (hm && hm[1].length <= headingLevel)
      break;
    if (taskRe.test(lines[i]))
      lastIdx = i;
  }
  return lastIdx + 1;
}
var HoraeView = class extends import_obsidian2.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.viewMode = "week";
    this.targetDate = moment().startOf("day");
    // The day the checklist shows: today, or a day picked in the month grid.
    this.checklistDay = moment().startOf("day");
    this.lastToday = moment().format("YYYY-MM-DD");
    this.refreshTimer = null;
    this.nowTimer = null;
    this.nowLines = [];
    this.editingInline = false;
    this.renderToken = 0;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Horae";
  }
  getIcon() {
    return "calendar-clock";
  }
  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("dp-container");
    this.rootEl = container;
    this.headerEl = container.createDiv({ cls: "dp-header" });
    const titleRow = this.headerEl.createDiv({ cls: "dp-title-row" });
    this.dateLabelEl = titleRow.createDiv({ cls: "dp-date-label" });
    const nav = titleRow.createDiv({ cls: "dp-nav" });
    const prevBtn = nav.createEl("button", { cls: "dp-nav-btn", attr: { "aria-label": "Previous" } });
    (0, import_obsidian2.setIcon)(prevBtn, "chevron-left");
    prevBtn.addEventListener("click", () => {
      this.targetDate = this.targetDate.clone().subtract(1, this.viewMode);
      void this.render("back");
    });
    this.todayBtn = nav.createEl("button", { cls: "dp-today-btn", text: "Today" });
    this.todayBtn.addEventListener("click", () => {
      const before = this.targetDate;
      this.targetDate = moment().startOf("day");
      this.checklistDay = moment().startOf("day");
      void this.render(this.targetDate.isBefore(before) ? "back" : "forward");
      this.renderChecklist();
    });
    const nextBtn = nav.createEl("button", { cls: "dp-nav-btn", attr: { "aria-label": "Next" } });
    (0, import_obsidian2.setIcon)(nextBtn, "chevron-right");
    nextBtn.addEventListener("click", () => {
      this.targetDate = this.targetDate.clone().add(1, this.viewMode);
      void this.render("forward");
    });
    this.modeSwitchEl = this.headerEl.createDiv({ cls: "dp-mode-switch" });
    this.modeSwitchEl.createDiv({ cls: "dp-mode-thumb" });
    this.weekModeBtn = this.modeSwitchEl.createEl("button", { cls: "dp-mode-btn", text: "Week" });
    this.monthModeBtn = this.modeSwitchEl.createEl("button", { cls: "dp-mode-btn", text: "Month" });
    this.weekModeBtn.addEventListener("click", () => this.setMode("week"));
    this.monthModeBtn.addEventListener("click", () => this.setMode("month"));
    this.bodyEl = container.createDiv({ cls: "dp-body" });
    this.checklistEl = container.createDiv({ cls: "dp-checklist" });
    void this.render();
    this.renderChecklist();
    const scheduleRefresh = () => {
      if (this.editingInline)
        return;
      if (this.refreshTimer)
        window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => void this.render(), REFRESH_DEBOUNCE_MS);
    };
    this.registerEvent(this.app.vault.on("modify", () => scheduleRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => scheduleRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => scheduleRefresh()));
    this.registerEvent(this.app.vault.on("create", () => scheduleRefresh()));
    this.nowTimer = window.setInterval(() => {
      this.refreshNowLines();
      const today = moment().format("YYYY-MM-DD");
      if (today !== this.lastToday) {
        if (this.checklistDay.format("YYYY-MM-DD") === this.lastToday)
          this.checklistDay = moment().startOf("day");
        this.lastToday = today;
        this.renderChecklist();
        if (this.viewMode === "month")
          void this.render();
      }
    }, 6e4);
  }
  async onClose() {
    if (this.refreshTimer)
      window.clearTimeout(this.refreshTimer);
    if (this.nowTimer)
      window.clearInterval(this.nowTimer);
  }
  setMode(mode) {
    if (mode === this.viewMode)
      return;
    this.viewMode = mode;
    void this.render(mode === "month" ? "back" : "forward");
  }
  goToWeek(date) {
    this.targetDate = date.clone().startOf("day");
    this.viewMode = "week";
    void this.render("forward");
  }
  updateHeader() {
    this.weekModeBtn.toggleClass("dp-mode-btn-active", this.viewMode === "week");
    this.monthModeBtn.toggleClass("dp-mode-btn-active", this.viewMode === "month");
    this.modeSwitchEl.toggleClass("dp-mode-month", this.viewMode === "month");
    this.rootEl.toggleClass("dp-is-month", this.viewMode === "month");
    const now = moment();
    this.dateLabelEl.empty();
    const title = (bold, light) => {
      this.dateLabelEl.createSpan({ cls: "dp-date-month", text: bold });
      this.dateLabelEl.createSpan({ cls: "dp-date-year", text: ` ${light}` });
    };
    if (this.viewMode === "week") {
      const start = this.targetDate.clone().startOf("isoWeek");
      const end = start.clone().add(6, "days");
      if (start.isSame(end, "month"))
        title(start.format("MMMM"), start.format("YYYY"));
      else
        title(`${start.format("MMM")} \u2013 ${end.format("MMM")}`, end.format("YYYY"));
      this.todayBtn.disabled = now.isBetween(start, end, "day", "[]");
    } else {
      title(this.targetDate.format("MMMM"), this.targetDate.format("YYYY"));
      this.todayBtn.disabled = now.isSame(this.targetDate, "month");
    }
  }
  // direction: which way the content slides in after the arrows or Today
  // (none for a plain refresh, so live updates never twitch).
  async render(direction = "none") {
    const token = ++this.renderToken;
    if (this.refreshTimer) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.updateHeader();
    const next = createDiv();
    const nowLines = [];
    const built = this.viewMode === "week" ? await this.renderWeekMode(token, next, nowLines) : await this.renderMonthMode(token, next);
    if (!built || token !== this.renderToken)
      return;
    const { scrollTop, scrollLeft } = this.bodyEl;
    this.bodyEl.replaceChildren(...Array.from(next.childNodes));
    this.nowLines = nowLines;
    this.refreshNowLines();
    this.bodyEl.removeClass("dp-slide-back", "dp-slide-forward");
    if (direction !== "none") {
      void this.bodyEl.offsetWidth;
      this.bodyEl.addClass(direction === "back" ? "dp-slide-back" : "dp-slide-forward");
    } else {
      this.bodyEl.scrollTop = scrollTop;
      this.bodyEl.scrollLeft = scrollLeft;
    }
  }
  // ---------- Week mode ----------
  async renderWeekMode(token, body, nowLines) {
    const { startHour, endHour, plannerHeading, snapMinutes } = this.plugin.settings;
    const totalMinutes = (endHour - startHour) * 60;
    const boundMin = { min: startHour * 60, max: endHour * 60 };
    const weekStart = this.targetDate.clone().startOf("isoWeek");
    const days = Array.from({ length: 7 }, (_, i) => weekStart.clone().add(i, "days"));
    const notes = await Promise.all(
      Array.from({ length: 8 }, (_, i) => loadDay(this.app, weekStart.clone().add(i, "days"), plannerHeading, this.plugin.settings.repeats))
    );
    if (token !== this.renderToken)
      return false;
    const loaded = days.map((_, i) => ({ tasks: columnTasks(notes[i], notes[i + 1], startHour, endHour, snapMinutes) }));
    const headers = body.createDiv({ cls: "dp-week-headers" });
    headers.createDiv({ cls: "dp-week-gutter" });
    days.forEach((d, i) => {
      const { tasks } = loaded[i];
      const cell = headers.createDiv({ cls: "dp-week-header-cell" });
      if (d.isSame(moment(), "day"))
        cell.addClass("dp-week-header-cell-today");
      if (d.isBefore(moment(), "day"))
        cell.addClass("dp-week-header-cell-past");
      cell.createDiv({ cls: "dp-week-header-day", text: d.format("ddd") });
      cell.createDiv({ cls: "dp-week-header-date", text: d.format("D") });
      if (tasks.length > 0) {
        const done = tasks.filter((t) => t.task.checked).length;
        cell.createDiv({ cls: "dp-week-badge", text: `${done}/${tasks.length}` });
      }
    });
    const row = body.createDiv({ cls: "dp-week-row" });
    const gutter = row.createDiv({ cls: "dp-week-gutter dp-week-gutter-body" });
    gutter.style.height = `${totalMinutes * PIXELS_PER_MINUTE}px`;
    this.renderHourGrid(gutter, startHour, endHour, true, true);
    days.forEach((d, i) => {
      const { tasks } = loaded[i];
      const col = row.createDiv({ cls: "dp-week-col dp-week-col-creatable" });
      col.style.height = `${totalMinutes * PIXELS_PER_MINUTE}px`;
      this.renderHourGrid(col, startHour, endHour, false);
      this.addNowLine(col, d, nowLines);
      for (const ct of tasks) {
        this.renderTaskBlock(col, d, ct, boundMin, true);
      }
      col.addEventListener("click", (evt) => {
        if (evt.target !== col)
          return;
        void this.beginCreateTask(col, d, boundMin, evt);
      });
    });
    return true;
  }
  // ---------- Month mode ----------
  async renderMonthMode(token, body) {
    const { plannerHeading } = this.plugin.settings;
    const monthStart = this.targetDate.clone().startOf("month");
    const gridStart = monthStart.clone().startOf("isoWeek");
    const daysNeeded = monthStart.clone().endOf("month").diff(gridStart, "days") + 1;
    const weeks = Math.ceil(daysNeeded / 7);
    const days = Array.from({ length: weeks * 7 }, (_, i) => gridStart.clone().add(i, "days"));
    const loaded = await Promise.all(days.map((d) => loadDay(this.app, d, plannerHeading, this.plugin.settings.repeats)));
    if (token !== this.renderToken)
      return false;
    const weekdayRow = body.createDiv({ cls: "dp-month-weekdays" });
    for (let i = 0; i < 7; i++) {
      weekdayRow.createDiv({ cls: "dp-month-weekday", text: gridStart.clone().add(i, "days").format("ddd") });
    }
    const grid = body.createDiv({ cls: "dp-month-grid" });
    days.forEach((d, i) => {
      const { tasks } = loaded[i];
      const cell = grid.createDiv({ cls: "dp-month-cell" });
      if (d.month() !== monthStart.month())
        cell.addClass("dp-month-cell-muted");
      if (d.isSame(moment(), "day"))
        cell.addClass("dp-month-cell-today");
      if (d.day() === 0 || d.day() === 6)
        cell.addClass("dp-month-cell-weekend");
      cell.createDiv({ cls: "dp-month-daynum" }).createSpan({ text: d.format("D") });
      if (tasks.length > 0) {
        const dots = cell.createDiv({ cls: "dp-month-dots", attr: { "aria-label": `${tasks.filter((t) => t.checked).length} of ${tasks.length} done` } });
        tasks.slice(0, 6).forEach((t) => {
          const dot = dots.createSpan({ cls: t.checked ? "dp-dot dp-dot-done" : "dp-dot" });
          const color = colorFor(t.text, this.plugin.settings.colorRules);
          if (color)
            dot.style.setProperty("--dp-tint", color);
        });
        if (tasks.length > 6)
          dots.createSpan({ cls: "dp-dot-more", text: `+${tasks.length - 6}` });
      }
      if (d.isSame(this.checklistDay, "day"))
        cell.addClass("dp-month-cell-selected");
      cell.setAttr("title", "Click to show this day's checklist, click again to open the week");
      cell.addEventListener("click", () => {
        if (d.isSame(this.checklistDay, "day")) {
          this.goToWeek(d);
          return;
        }
        this.checklistDay = d.clone().startOf("day");
        grid.querySelectorAll(".dp-month-cell-selected").forEach((c) => c.removeClass("dp-month-cell-selected"));
        cell.addClass("dp-month-cell-selected");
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
  renderChecklist(focusAdd = false) {
    const s = this.plugin.settings;
    const day = this.checklistDay;
    const key = day.format("YYYY-MM-DD");
    const now = moment();
    const isFuture = day.isAfter(now, "day");
    const doneIds = () => {
      var _a;
      return (_a = s.checklistLog[key]) != null ? _a : [];
    };
    const setDone = (ids) => {
      if (ids.length)
        s.checklistLog[key] = ids;
      else
        delete s.checklistLog[key];
    };
    const el = this.checklistEl;
    el.empty();
    el.toggleClass("dp-cl-future", isFuture);
    const head = el.createDiv({ cls: "dp-cl-head" });
    const titleWrap = head.createDiv({ cls: "dp-cl-title" });
    titleWrap.createSpan({ text: "Daily" });
    const dayName = day.isSame(now, "day") ? "Today" : day.isSame(now.clone().subtract(1, "day"), "day") ? "Yesterday" : day.isSame(now.clone().add(1, "day"), "day") ? "Tomorrow" : day.format(day.isSame(now, "year") ? "ddd D MMM" : "ddd D MMM YYYY");
    titleWrap.createSpan({ cls: "dp-cl-date", text: dayName });
    const count = head.createDiv({ cls: "dp-cl-count" });
    const updateCount = () => {
      const n = s.checklist.length;
      const done = s.checklist.filter((i) => doneIds().includes(i.id)).length;
      count.setText(n === 0 || isFuture ? "" : done === n ? "All done" : `${done} of ${n}`);
      count.toggleClass("dp-cl-count-done", n > 0 && done === n);
    };
    updateCount();
    const list = el.createDiv({ cls: "dp-cl-list" });
    for (const item of s.checklist) {
      const isDone = doneIds().includes(item.id);
      const row = list.createDiv({ cls: isDone ? "dp-cl-row dp-cl-done" : "dp-cl-row" });
      const check = row.createEl("button", { cls: "dp-cl-check", attr: { "aria-label": isDone ? "Untick" : "Tick" } });
      if (isFuture)
        check.disabled = true;
      (0, import_obsidian2.setIcon)(check, "check");
      const text = row.createDiv({ cls: "dp-cl-text", text: item.text, attr: { title: "Double-click to rename" } });
      const remove = row.createEl("button", { cls: "dp-cl-remove", attr: { "aria-label": "Remove" } });
      (0, import_obsidian2.setIcon)(remove, "x");
      check.addEventListener("click", () => void (async () => {
        if (isFuture)
          return;
        const nowDone = !doneIds().includes(item.id);
        setDone(nowDone ? [...doneIds(), item.id] : doneIds().filter((id) => id !== item.id));
        row.toggleClass("dp-cl-done", nowDone);
        check.setAttr("aria-label", nowDone ? "Untick" : "Tick");
        updateCount();
        await this.plugin.saveSettings();
      })());
      remove.addEventListener("click", () => void (async () => {
        s.checklist = s.checklist.filter((i) => i.id !== item.id);
        for (const k of Object.keys(s.checklistLog)) {
          const left = s.checklistLog[k].filter((id) => id !== item.id);
          if (left.length)
            s.checklistLog[k] = left;
          else
            delete s.checklistLog[k];
        }
        await this.plugin.saveSettings();
        row.addClass("dp-cl-leaving");
        window.setTimeout(() => this.renderChecklist(), 180);
      })());
      text.addEventListener("dblclick", () => {
        const input2 = createEl("input", { type: "text", cls: "dp-cl-input", value: item.text });
        text.replaceWith(input2);
        input2.focus();
        input2.select();
        let settled = false;
        const finish = async (save) => {
          if (settled)
            return;
          settled = true;
          const v = input2.value.trim();
          if (save && v && v !== item.text) {
            item.text = v;
            await this.plugin.saveSettings();
          }
          this.renderChecklist();
        };
        input2.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void finish(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            void finish(false);
          }
        });
        input2.addEventListener("blur", () => void finish(true));
      });
    }
    const addRow = list.createDiv({ cls: "dp-cl-row dp-cl-add" });
    const plus = addRow.createDiv({ cls: "dp-cl-plus" });
    (0, import_obsidian2.setIcon)(plus, "plus");
    const input = addRow.createEl("input", {
      type: "text",
      cls: "dp-cl-input",
      attr: { placeholder: s.checklist.length ? "Add item" : "Add something you do every day" }
    });
    input.addEventListener("keydown", (e) => void (async () => {
      if (e.key === "Enter") {
        e.preventDefault();
        const v = input.value.trim();
        if (!v)
          return;
        s.checklist = [...s.checklist, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: v }];
        await this.plugin.saveSettings();
        this.renderChecklist(true);
      } else if (e.key === "Escape") {
        input.value = "";
        input.blur();
      }
    })());
    if (focusAdd)
      input.focus();
  }
  // ---------- Inline task creation (Week mode) ----------
  async beginCreateTask(container, date, boundMin, evt) {
    const { snapMinutes, defaultDurationMinutes, plannerHeading } = this.plugin.settings;
    const rect = container.getBoundingClientRect();
    const offsetY = evt.clientY - rect.top;
    let startMin = boundMin.min + snap(offsetY / PIXELS_PER_MINUTE, snapMinutes);
    startMin = Math.max(boundMin.min, Math.min(boundMin.max - snapMinutes, startMin));
    const endMin = Math.min(boundMin.max, startMin + defaultDurationMinutes);
    const afterMidnight = startMin >= DAY_MIN;
    const noteDate = afterMidnight ? date.clone().add(1, "day") : date;
    const shift = afterMidnight ? DAY_MIN : 0;
    const startStr = noteTime(startMin - shift);
    const endStr = noteTime(endMin - shift);
    const marker = `- [ ] ${startStr} - ${endStr} `;
    this.editingInline = true;
    let file;
    try {
      file = await ensureNoteWithHeading(this.app, noteDate, plannerHeading, this.plugin.settings.newNoteFolder);
    } catch (e) {
      this.editingInline = false;
      new import_obsidian2.Notice(`Could not create note: ${e}`);
      return;
    }
    const data = await this.app.vault.read(file);
    const lines = data.split("\n");
    const insertAt = findInsertionIndex(lines, plannerHeading);
    lines.splice(insertAt, 0, marker);
    await this.app.vault.modify(file, lines.join("\n"));
    const block = container.createDiv({ cls: "dp-task dp-task-compact dp-task-editing" });
    block.style.top = `${(startMin - boundMin.min) * PIXELS_PER_MINUTE}px`;
    block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (endMin - startMin) * PIXELS_PER_MINUTE)}px`;
    const checkbox = block.createEl("input", { type: "checkbox" });
    checkbox.disabled = true;
    const input = block.createEl("input", {
      type: "text",
      cls: "dp-task-input",
      attr: { placeholder: "Task\u2026" }
    });
    let settled = false;
    const commit = async (finalText) => {
      if (settled)
        return;
      settled = true;
      block.remove();
      const trimmed = finalText.trim();
      const freshData = await this.app.vault.read(file);
      const freshLines = freshData.split("\n");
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
      await this.app.vault.modify(file, freshLines.join("\n"));
      this.editingInline = false;
      void this.render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        input.value = "";
        input.blur();
      }
    });
    input.addEventListener("blur", () => void commit(input.value));
    input.focus();
  }
  // ---------- Shared rendering helpers ----------
  renderHourGrid(container, startHour, endHour, showLabels, compact = false) {
    for (let h = startHour; h <= endHour; h++) {
      const top = (h - startHour) * 60 * PIXELS_PER_MINUTE;
      const row = container.createDiv({ cls: "dp-hour-line" });
      row.style.top = `${top}px`;
      if (showLabels) {
        row.createSpan({
          cls: compact ? "dp-hour-label dp-hour-label-gutter" : "dp-hour-label",
          text: `${h % 24}:00`
        });
      }
      if (h < endHour) {
        const halfTop = top + 30 * PIXELS_PER_MINUTE;
        container.createDiv({ cls: "dp-half-hour-line" }).style.top = `${halfTop}px`;
      }
    }
  }
  addNowLine(container, date, into) {
    const el = container.createDiv({ cls: "dp-now-line" });
    el.createDiv({ cls: "dp-now-dot" });
    into.push({ el, date });
    this.positionNowLine(el, date);
  }
  positionNowLine(el, date) {
    const { startHour, endHour } = this.plugin.settings;
    const now = moment();
    const nowMin = timeToMinutes(now.format("HH:mm"));
    const startMin = startHour * 60;
    const endMin = endHour * 60;
    let at = null;
    if (date.isSame(now, "day") && nowMin >= startMin && nowMin <= Math.min(endMin, DAY_MIN))
      at = nowMin;
    else if (date.isSame(now.clone().subtract(1, "day"), "day") && nowMin + DAY_MIN <= endMin)
      at = nowMin + DAY_MIN;
    if (at === null) {
      el.hide();
      return;
    }
    el.show();
    el.style.top = `${(at - startMin) * PIXELS_PER_MINUTE}px`;
  }
  refreshNowLines() {
    for (const { el, date } of this.nowLines)
      this.positionNowLine(el, date);
  }
  renderTaskBlock(container, colDate, ct, boundMin, compact = false) {
    const { snapMinutes } = this.plugin.settings;
    const { task } = ct;
    const startMin = ct.start;
    const endMin = ct.end;
    const block = container.createDiv({ cls: compact ? "dp-task dp-task-compact" : "dp-task" });
    if (task.checked)
      block.addClass("dp-task-checked");
    const color = colorFor(task.text, this.plugin.settings.colorRules);
    if (color)
      block.style.setProperty("--dp-tint", color);
    block.style.top = `${(startMin - boundMin.min) * PIXELS_PER_MINUTE}px`;
    block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (endMin - startMin) * PIXELS_PER_MINUTE)}px`;
    const checkbox = block.createEl("input", { type: "checkbox" });
    checkbox.checked = task.checked;
    checkbox.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (ct.file && !task.repeat)
        void this.commitTaskEdit(ct.file, task, task.start, task.end, checkbox.checked);
      else
        void this.writeRepeat(task, { checked: checkbox.checked });
    });
    const label = block.createDiv({ cls: "dp-task-label" });
    if ((endMin - startMin) * PIXELS_PER_MINUTE < 40)
      block.addClass("dp-task-short");
    label.createSpan({ cls: "dp-task-time", text: `${noteTime(startMin)}\u2013${noteTime(endMin)}` });
    if (task.repeat)
      (0, import_obsidian2.setIcon)(block.createSpan({ cls: "dp-task-repeat", attr: { "aria-label": "Repeats" } }), "repeat");
    label.createSpan({ cls: "dp-task-text", text: task.text });
    const rename = () => this.beginRenameTask(block, label, ct);
    const topHandle = (endMin - startMin) * PIXELS_PER_MINUTE >= 40 ? block.createDiv({ cls: "dp-resize-handle dp-resize-handle-top", attr: { "aria-hidden": "true" } }) : null;
    const resizeHandle = block.createDiv({ cls: "dp-resize-handle", attr: { "aria-hidden": "true" } });
    let longPressShownAt = 0;
    block.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      if (Date.now() - longPressShownAt < 1e3)
        return;
      this.taskMenu(ct, colDate, rename).showAtMouseEvent(evt);
    });
    block.addEventListener("dblclick", (evt) => {
      if (evt.target === checkbox || block.hasClass("dp-task-editing"))
        return;
      evt.preventDefault();
      evt.stopPropagation();
      rename();
    });
    block.addEventListener("pointerdown", (downEvt) => {
      if (block.hasClass("dp-task-editing"))
        return;
      if (downEvt.target === resizeHandle || downEvt.target === topHandle || downEvt.target === checkbox)
        return;
      if (downEvt.button !== 0)
        return;
      downEvt.preventDefault();
      downEvt.stopPropagation();
      const origStart = startMin;
      const origEnd = endMin;
      const duration = origEnd - origStart;
      const startX = downEvt.clientX;
      const startY = downEvt.clientY;
      block.addClass("dp-task-lifted");
      let pendingStart = origStart;
      let pendingEnd = origEnd;
      let pressTimer = null;
      if (downEvt.pointerType !== "mouse") {
        pressTimer = window.setTimeout(() => {
          var _a;
          pressTimer = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          block.removeClass("dp-task-lifted");
          block.style.top = `${(origStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
          longPressShownAt = Date.now();
          (_a = navigator.vibrate) == null ? void 0 : _a.call(navigator, 10);
          this.taskMenu(ct, colDate, rename).showAtPosition({ x: startX, y: startY });
        }, LONG_PRESS_MS);
      }
      const cancelPress = () => {
        if (pressTimer !== null)
          window.clearTimeout(pressTimer);
        pressTimer = null;
      };
      const onMove = (moveEvt) => {
        if (pressTimer !== null) {
          if (Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY) < LONG_PRESS_SLOP)
            return;
          cancelPress();
        }
        const deltaMin = snap((moveEvt.clientY - startY) / PIXELS_PER_MINUTE, snapMinutes);
        let newStart = origStart + deltaMin;
        newStart = Math.max(boundMin.min, Math.min(boundMin.max - duration, newStart));
        const newEnd = newStart + duration;
        block.style.top = `${(newStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
        const timeEl = label.querySelector(".dp-task-time");
        if (timeEl)
          timeEl.textContent = `${noteTime(newStart)}\u2013${noteTime(newEnd)}`;
        pendingStart = newStart;
        pendingEnd = newEnd;
      };
      const onUp = () => {
        cancelPress();
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (pendingStart !== origStart)
          void this.saveTaskAt(ct, colDate, pendingStart, pendingEnd);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    for (const edge of ["top", "bottom"]) {
      const handle = edge === "top" ? topHandle : resizeHandle;
      if (!handle)
        continue;
      handle.addEventListener("pointerdown", (downEvt) => {
        downEvt.preventDefault();
        downEvt.stopPropagation();
        handle.setPointerCapture(downEvt.pointerId);
        const startY = downEvt.clientY;
        let pendingStart = startMin;
        let pendingEnd = endMin;
        block.addClass("dp-task-resizing");
        const onMove = (moveEvt) => {
          const deltaMin = snap((moveEvt.clientY - startY) / PIXELS_PER_MINUTE, snapMinutes);
          if (edge === "top") {
            pendingStart = Math.max(boundMin.min, Math.min(endMin - snapMinutes, startMin + deltaMin));
          } else {
            pendingEnd = Math.max(startMin + snapMinutes, Math.min(boundMin.max, endMin + deltaMin));
          }
          block.style.top = `${(pendingStart - boundMin.min) * PIXELS_PER_MINUTE}px`;
          block.style.height = `${Math.max(MIN_BLOCK_HEIGHT, (pendingEnd - pendingStart) * PIXELS_PER_MINUTE)}px`;
          const timeEl = label.querySelector(".dp-task-time");
          if (timeEl)
            timeEl.textContent = `${noteTime(pendingStart)}\u2013${noteTime(pendingEnd)}`;
        };
        const onUp = () => {
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", onUp);
          handle.removeEventListener("pointercancel", onUp);
          block.removeClass("dp-task-resizing");
          if (pendingStart !== startMin || pendingEnd !== endMin) {
            void this.saveTaskAt(ct, colDate, pendingStart, pendingEnd);
          }
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onUp);
      });
    }
  }
  // The menu a task opens on right-click or long press.
  taskMenu(ct, colDate, rename) {
    var _a, _b;
    const { file, task } = ct;
    const menu = new import_obsidian2.Menu();
    menu.addItem((item) => item.setTitle(task.repeat ? "Rename this one" : "Rename task").setIcon("pencil").onClick(rename));
    const noteDate = ct.offset ? colDate.clone().add(1, "day") : colDate.clone();
    const key = noteDate.format("YYYY-MM-DD");
    const rule = (_b = (_a = task.repeat) == null ? void 0 : _a.rule) != null ? _b : this.plugin.settings.repeats.find((r) => r.text === task.text.trim() && r.skip.includes(key));
    menu.addSeparator();
    if (rule) {
      if (task.repeat) {
        menu.addItem((item) => item.setTitle("Skip this one").setIcon("calendar-x").onClick(() => void this.skipRepeat(rule, key)));
      }
      menu.addItem((item) => item.setTitle("Stop repeating").setIcon("repeat").onClick(() => void this.stopRepeat(rule)));
    } else {
      const choices = [
        ["day", "Repeat every day"],
        ["week", `Repeat every ${noteDate.format("dddd")}`],
        ["month", `Repeat every month on the ${noteDate.format("Do")}`]
      ];
      for (const [every, title] of choices) {
        menu.addItem((item) => item.setTitle(title).setIcon("repeat").onClick(() => void this.startRepeat(task, key, every)));
      }
    }
    if (file && !task.repeat) {
      menu.addSeparator();
      menu.addItem(
        (item) => item.setTitle("Delete task").setIcon("trash-2").setWarning(true).onClick(() => void this.deleteTask(file, task))
      );
    }
    return menu;
  }
  // ---------- Repeats ----------
  // The task itself stays an ordinary line; the repeat takes over from the next time on.
  async startRepeat(task, key, every) {
    const text = task.text.trim();
    if (!text)
      return;
    this.plugin.settings.repeats.push({
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      text,
      start: task.start,
      end: task.end,
      every,
      from: key,
      skip: [key]
    });
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }
  async skipRepeat(rule, key) {
    if (!rule.skip.includes(key))
      rule.skip.push(key);
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }
  async stopRepeat(rule) {
    const s = this.plugin.settings;
    s.repeats = s.repeats.filter((r) => r.id !== rule.id);
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
    new import_obsidian2.Notice(`\u201C${rule.text}\u201D no longer repeats. Ones already in your notes stay.`);
  }
  // Turns one day of a repeat into an ordinary line in that day's note, with
  // whatever was changed about it. `date` is given when it moves to another note.
  async writeRepeat(task, change, date) {
    var _a, _b, _c;
    if (!task.repeat)
      return;
    const { rule, date: key } = task.repeat;
    if (rule.skip.includes(key))
      return;
    rule.skip.push(key);
    const { plannerHeading, newNoteFolder: folder } = this.plugin.settings;
    try {
      const target = date != null ? date : this.dayOf(key);
      const file = await ensureNoteWithHeading(this.app, target, plannerHeading, folder);
      const lines = (await this.app.vault.read(file)).split("\n");
      const line = `- [${change.checked ? "x" : " "}] ${(_a = change.start) != null ? _a : task.start} - ${(_b = change.end) != null ? _b : task.end} ${(_c = change.text) != null ? _c : task.text}`;
      lines.splice(findInsertionIndex(lines, plannerHeading), 0, line);
      await this.app.vault.modify(file, lines.join("\n"));
    } catch (e) {
      rule.skip = rule.skip.filter((d) => d !== key);
      new import_obsidian2.Notice(`Horae: could not save to the day's note: ${e}`);
      void this.render();
      return;
    }
    await this.plugin.saveSettings();
    this.plugin.refreshViews();
  }
  dayOf(key) {
    return (0, import_obsidian2.moment)(key, "YYYY-MM-DD");
  }
  // Swaps the task's name for a text field. Enter or clicking away saves,
  // Escape cancels, and an empty name keeps the old one.
  beginRenameTask(block, label, ct) {
    const { file, task } = ct;
    const textEl = label.querySelector(".dp-task-text");
    if (!textEl || block.hasClass("dp-task-editing"))
      return;
    this.editingInline = true;
    block.addClass("dp-task-editing");
    const input = createEl("input", { type: "text", cls: "dp-task-input", value: task.text });
    textEl.replaceWith(input);
    let settled = false;
    const finish = async (save) => {
      if (settled)
        return;
      settled = true;
      const name = input.value.trim();
      if (save && name && name !== task.text && task.repeat) {
        await this.writeRepeat(task, { text: name });
      } else if (save && name && name !== task.text && file) {
        const lines = (await this.app.vault.read(file)).split("\n");
        if (lines[task.line] === task.raw) {
          lines[task.line] = `${task.indent}- [${task.checked ? "x" : " "}] ${task.start} - ${task.end} ${name}`;
          await this.app.vault.modify(file, lines.join("\n"));
        } else {
          new import_obsidian2.Notice("Horae: the note changed elsewhere, so it was refreshed instead of renamed.");
        }
      }
      this.editingInline = false;
      void this.render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        void finish(false);
      }
    });
    const openedAt = Date.now();
    input.addEventListener("blur", () => {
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
  async deleteTask(file, task) {
    const lines = (await this.app.vault.read(file)).split("\n");
    if (lines[task.line] !== task.raw) {
      new import_obsidian2.Notice("Horae: the note changed elsewhere, so it was refreshed instead of deleted.");
      void this.render();
      return;
    }
    lines.splice(task.line, 1);
    await this.app.vault.modify(file, lines.join("\n"));
    new import_obsidian2.Notice(`Deleted \u201C${task.text}\u201D`);
  }
  // Saves a moved or resized block. Times are minutes on the column's
  // timeline; a task that now starts after midnight moves to the next day's
  // note (and back again if it's dragged above midnight).
  async saveTaskAt(ct, colDate, startMin, endMin) {
    const { task, file } = ct;
    const afterMidnight = startMin >= DAY_MIN;
    const shift = afterMidnight ? DAY_MIN : 0;
    const newStart = noteTime(startMin - shift);
    const newEnd = noteTime(endMin - shift);
    const targetDate = afterMidnight ? colDate.clone().add(1, "day") : colDate;
    if (task.repeat || !file)
      return this.writeRepeat(task, { start: newStart, end: newEnd }, targetDate);
    const sameNote = ct.offset === DAY_MIN === afterMidnight;
    if (sameNote)
      return this.commitTaskEdit(file, task, newStart, newEnd, task.checked);
    const { plannerHeading } = this.plugin.settings;
    const data = await this.app.vault.read(file);
    const lines = data.split("\n");
    if (lines[task.line] !== task.raw) {
      new import_obsidian2.Notice("Horae: the note changed elsewhere, so it was refreshed instead of saved.");
      void this.render();
      return;
    }
    let target;
    try {
      target = await ensureNoteWithHeading(this.app, targetDate, plannerHeading, this.plugin.settings.newNoteFolder);
    } catch (e) {
      new import_obsidian2.Notice(`Could not create note: ${e}`);
      void this.render();
      return;
    }
    const line = `- [${task.checked ? "x" : " "}] ${newStart} - ${newEnd} ${task.text}`;
    const targetLines = (await this.app.vault.read(target)).split("\n");
    targetLines.splice(findInsertionIndex(targetLines, plannerHeading), 0, line);
    await this.app.vault.modify(target, targetLines.join("\n"));
    lines.splice(task.line, 1);
    await this.app.vault.modify(file, lines.join("\n"));
  }
  async commitTaskEdit(file, task, newStart, newEnd, newChecked) {
    const data = await this.app.vault.read(file);
    const lines = data.split("\n");
    if (lines[task.line] !== task.raw) {
      new import_obsidian2.Notice("Horae: the note changed elsewhere, so it was refreshed instead of saved.");
      void this.render();
      return;
    }
    const checkedChar = newChecked ? "x" : " ";
    lines[task.line] = `${task.indent}- [${checkedChar}] ${newStart} - ${newEnd} ${task.text}`;
    await this.app.vault.modify(file, lines.join("\n"));
  }
};
var HoraePlugin = class extends import_obsidian2.Plugin {
  constructor() {
    super(...arguments);
    this.settings = DEFAULT_SETTINGS;
  }
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new HoraeView(leaf, this));
    this.addRibbonIcon("calendar-clock", "Open Horae", () => {
      void this.activateView();
    });
    this.addCommand({
      id: "open",
      name: "Open",
      callback: () => this.activateView()
    });
    this.addCommand({
      id: "show-week-view",
      name: "Show week view",
      callback: () => this.activateView("week")
    });
    this.addCommand({
      id: "show-month-view",
      name: "Show month view",
      callback: () => this.activateView("month")
    });
    this.addSettingTab(new HoraeSettingTab(this.app, this));
  }
  // Redraws open agendas after a setting that changes what they show.
  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof HoraeView)
        void leaf.view.render();
    }
  }
  async activateView(mode) {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (mode && leaf.view instanceof HoraeView) {
      leaf.view.setMode(mode);
    }
  }
  async loadSettings() {
    var _a, _b, _c;
    const raw = (_a = await this.loadData()) != null ? _a : {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw);
    this.settings.checklist = [...(_b = this.settings.checklist) != null ? _b : []];
    const log = {};
    for (const [k, v] of Object.entries((_c = raw.checklistLog) != null ? _c : {})) {
      if (Array.isArray(v) && v.length)
        log[k] = v.filter((id) => typeof id === "string");
    }
    if (typeof raw.checklistDate === "string" && Array.isArray(raw.checklistDone) && raw.checklistDone.length && !log[raw.checklistDate]) {
      log[raw.checklistDate] = raw.checklistDone.filter((id) => typeof id === "string");
    }
    this.settings.checklistLog = log;
    const s = this.settings;
    s.startHour = Math.max(0, Math.min(23, Math.round(Number(s.startHour) || 0)));
    s.endHour = Math.max(s.startHour + 1, Math.min(s.startHour + 24, Math.round(Number(s.endHour) || 24)));
    if (typeof s.newNoteFolder !== "string")
      s.newNoteFolder = "";
    s.colorRules = Array.isArray(raw.colorRules) ? raw.colorRules.filter((r) => r && typeof r.match === "string" && typeof r.color === "string") : [];
    s.repeats = cleanRepeats(raw.repeats);
    const loose = this.settings;
    for (const k of ["checklistDate", "checklistDone", "aiModel", "aiUrl"])
      delete loose[k];
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var HoraeSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  // Obsidian 1.13+ draws the tab from these and lists them in settings search.
  getSettingDefinitions() {
    const st = this.plugin.settings;
    const saveAndRefresh = async () => {
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };
    const startOptions = {};
    for (let h = 0; h <= 23; h++)
      startOptions[String(h)] = hourLabel(h);
    const endOptions = {};
    for (let h = st.startHour + 1; h <= st.startHour + 24; h++)
      endOptions[String(h)] = hourLabel(h);
    const PALETTE = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#0090ff", "#8e4ec6", "#d6409f"];
    return [
      {
        name: "Planner heading",
        desc: 'The Markdown heading under which timed tasks are read, e.g. "# Day planner".',
        render: (setting) => {
          setting.addText(
            (text) => text.setValue(st.plannerHeading).onChange(async (value) => {
              st.plannerHeading = value || DEFAULT_SETTINGS.plannerHeading;
              await this.plugin.saveSettings();
            })
          );
        }
      },
      {
        name: "New notes folder",
        desc: `Where a day's note is created when you add its first task. Put a date format in braces to sort by date, e.g. "Journal/{YYYY}/{MMMM}". Leave empty to use the Daily Notes folder.`,
        aliases: ["daily notes", "folder"],
        render: (setting) => {
          setting.addText(
            (text) => text.setPlaceholder("Daily Notes folder").setValue(st.newNoteFolder).onChange(async (value) => {
              st.newNoteFolder = value.trim();
              await this.plugin.saveSettings();
            })
          );
        }
      },
      {
        name: "Day starts at",
        desc: "The first hour the week timeline shows.",
        aliases: ["hours", "wake", "morning"],
        render: (setting) => {
          setting.addDropdown(
            (dropdown) => dropdown.addOptions(startOptions).setValue(String(st.startHour)).onChange(async (value) => {
              st.startHour = Number(value);
              st.endHour = Math.max(st.startHour + 1, Math.min(st.startHour + 24, st.endHour));
              await saveAndRefresh();
              this.redraw();
            })
          );
        }
      },
      {
        name: "Day ends at",
        desc: "The last hour shown. It can run past midnight if you stay up late; tasks after midnight are saved in the next day's note.",
        aliases: ["hours", "sleep", "night", "midnight"],
        render: (setting) => {
          setting.addDropdown(
            (dropdown) => dropdown.addOptions(endOptions).setValue(String(st.endHour)).onChange(async (value) => {
              st.endHour = Number(value);
              await saveAndRefresh();
            })
          );
        }
      },
      {
        name: "Snap increment (minutes)",
        desc: "Dragging, resizing, or clicking to create a task snaps to this many minutes.",
        render: (setting) => {
          setting.addDropdown(
            (dropdown) => dropdown.addOptions({ "5": "5", "10": "10", "15": "15", "30": "30" }).setValue(String(st.snapMinutes)).onChange(async (value) => {
              st.snapMinutes = Number(value);
              await this.plugin.saveSettings();
            })
          );
        }
      },
      {
        name: "Default task duration (minutes)",
        desc: "How long a new task is when created by clicking an empty spot on the week timeline.",
        render: (setting) => {
          setting.addDropdown(
            (dropdown) => dropdown.addOptions({ "15": "15", "30": "30", "45": "45", "60": "60" }).setValue(String(st.defaultDurationMinutes)).onChange(async (value) => {
              st.defaultDurationMinutes = Number(value);
              await this.plugin.saveSettings();
            })
          );
        }
      },
      {
        type: "group",
        heading: "Colours",
        items: [
          {
            name: "Colour rules",
            desc: 'Tasks that mention a word or #tag take its colour, e.g. "gym" or "#work". The first rule that matches wins.',
            aliases: ["colour", "color", "tag"]
          }
        ]
      },
      {
        type: "list",
        emptyState: "No colours yet.",
        items: st.colorRules.map((rule) => ({
          name: rule.match || "New colour",
          searchable: false,
          render: (setting) => {
            setting.addText(
              (text) => text.setPlaceholder("word or #tag").setValue(rule.match).onChange(async (value) => {
                rule.match = value;
                await saveAndRefresh();
              })
            ).addColorPicker(
              (picker) => picker.setValue(rule.color).onChange(async (value) => {
                rule.color = value;
                await saveAndRefresh();
              })
            );
          }
        })),
        onDelete: (index) => {
          st.colorRules.splice(index, 1);
          void saveAndRefresh().then(() => this.redraw());
        },
        addItem: {
          name: "Add colour",
          action: () => {
            st.colorRules.push({ match: "", color: PALETTE[st.colorRules.length % PALETTE.length] });
            void this.plugin.saveSettings().then(() => this.redraw());
          }
        }
      },
      {
        type: "group",
        heading: "Repeating tasks",
        items: [
          {
            name: "Repeats",
            desc: "To add one, right-click a task in the week view (or hold it on a phone) and choose how often it repeats. Changes here apply to every time it isn't in a note yet.",
            aliases: ["repeat", "recurring", "weekly", "monthly"]
          }
        ]
      },
      {
        type: "list",
        emptyState: "Nothing repeats yet.",
        items: st.repeats.map((rule) => ({
          name: "",
          searchable: false,
          render: (setting) => {
            setting.addText(
              (text) => text.setValue(rule.text).onChange(async (value) => {
                if (!value.trim())
                  return;
                rule.text = value.trim();
                await saveAndRefresh();
              })
            );
            for (const edge of ["start", "end"]) {
              setting.addText((text) => {
                text.inputEl.type = "time";
                text.inputEl.setAttr("aria-label", edge === "start" ? "Starts at" : "Ends at");
                const padded = rule[edge].padStart(5, "0");
                text.setValue(padded === "24:00" ? "00:00" : padded).onChange(async (value) => {
                  if (!/^\d{2}:\d{2}$/.test(value))
                    return;
                  rule[edge] = value;
                  await saveAndRefresh();
                });
              });
            }
            setting.addDropdown(
              (dropdown) => dropdown.addOptions({ day: "Every day", week: "Every week", month: "Every month" }).setValue(rule.every).onChange(async (value) => {
                rule.every = value;
                await saveAndRefresh();
              })
            );
          }
        })),
        onDelete: (index) => {
          st.repeats.splice(index, 1);
          void saveAndRefresh().then(() => this.redraw());
        }
      }
    ];
  }
  // Redraw after a change that adds, removes or reshapes settings.
  redraw() {
    if ((0, import_obsidian2.requireApiVersion)("1.13.0"))
      this.update();
    else
      this.display();
  }
  // For Obsidian before 1.13, which calls display() instead.
  display() {
    this.containerEl.empty();
    renderDefinitions(this.containerEl, this.getSettingDefinitions());
  }
};
