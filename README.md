# Horae

*Horae* is Latin for "the hours".

A week and month planner for Obsidian, built on the daily notes you already keep. Your schedule is plain Markdown tasks in each day's note; Horae lays them out as a calendar you can click, drag and colour.

## Features

- **Week view.** Seven days side by side on a timeline, with a red line at the current time. Click an empty spot to add a task there, drag a task to move it, or drag its bottom edge to change when it ends. Each day shows how many of its tasks are done.
- **Month view.** The whole month at a glance, with a dot for every task, filled once it's done. Click a day to pick it, and click it again to open its week.
- **Your own hours.** The day starts and ends when you choose, and it can run past midnight: an early riser might plan 6:00 to 22:00, a night owl 11:00 until 3:00 the next morning. Tasks after midnight are saved in the next day's note at their real time, and you can drag a task across midnight.
- **Colours.** Give a word or a `#tag` a colour, and every task that mentions it takes that colour, in the timeline and on the month dots.
- **Repeating tasks.** Right-click a task in the week view (or hold it on a phone) to repeat it every day, every week or every month. You can skip, move or rename a single one, or stop the repeat.
- **Daily checklist.** A short list of things you do every day, under the month view, ticked off day by day. Past days keep their ticks.
- **Always up to date.** Edit a note by hand and the agenda redraws itself.
- Follows your theme, light or dark, and your accent colour.

## How tasks are stored

Tasks are ordinary checkboxes with a time range, under a heading in each day's note (`# Day planner` by default):

```markdown
# Day planner

- [x] 08:00 - 09:00 Run
- [ ] 10:30 - 12:00 Write #work
- [ ] 23:00 - 00:30 Read
```

Your plan stays readable and editable without the plugin. Repeats are the one exception: the repeat itself is kept in the plugin's settings, and each day's task is written to its note once you tick, move or rename it. The format is the same as the Day Planner plugin's, so notes written for it show up here too.

Daily notes are found by your **Daily notes** filename format, wherever they sit in the vault.

## Settings

- **Planner heading.** The heading the tasks sit under. Default: `Day planner`.
- **New notes folder.** Where a day's note is created when you add its first task. A date format in braces sorts notes by date, e.g. `Journal/{YYYY}/{MMMM}` → `Journal/2026/November`. Empty uses the Daily notes folder.
- **Day starts at / Day ends at.** The hours the week view shows. Default: 6:00 to midnight. The end can be up to 24 hours after the start.
- **Snap increment.** Clicking and dragging snap to this many minutes. Default: 10.
- **Default task duration.** How long a new task is. Default: 30 minutes.
- **Colours.** Pairs of a word or `#tag` and a colour. Words match whole words in any case (`gym` matches "Gym session" but not "gymnastics"); tags match exactly. If a task matches several, the first one wins.

- **Repeating tasks.** Every repeat, with its name, times and how often it comes back. A monthly repeat on the 31st falls on the last day of shorter months.

## Commands

- **Horae: Open**
- **Horae: Show week view**
- **Horae: Show month view**

## Install by hand

Copy `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/horae/`, then turn on Horae in **Settings → Community plugins**.

## Build

```
npm install
npm run build
```

## License

MIT
