# My Agenda

A local reimplementation of the core loop of the "Day Planner" community plugin: reads timed checkbox tasks from your daily notes and renders them as a draggable Week/Month timeline in the sidebar.

## Features

- **Week view** — seven interactive timeline columns (Monday–Sunday) side by side, each with an hour grid, a "now" line on today, and fully draggable/resizable task blocks.
- **Month view** — a 6-week calendar grid with a done/total badge per day; click a day to jump into Week view centered on it.
- **Click-to-create** — click any empty spot on a Week timeline, type, and it creates a new timed task right there, no need to leave the sidebar.
- **Drag to move / resize** — drag a task block to shift its time, or drag the bottom handle to resize just the end time.
- **Sticky headers** — the day/date header row and hour-label gutter stay pinned while you scroll.
- **Your own hours** — the day can start and end whenever you like, including past midnight for night owls (e.g. 10:00 until 3:00 the next morning). Tasks after midnight are saved in the next day's note at their real time, and you can drag a task across midnight.
- **Colours** — give a word or `#tag` a colour, and every task that mentions it takes that colour, in the week timeline and on the month dots.
- **Live refresh** — the view updates automatically whenever the underlying notes change on disk.

## On-disk format

Tasks are read from a heading (default `# Day planner`) in your daily notes, in the format:

```
# Day planner

- [x] 10:00 - 11:00 Stretch/meditate
- [ ] 11:00 - 11:30 call the health insurance place
```

Notes are located by matching your vault's configured Daily Notes filename format against markdown files anywhere in the vault (not a single fixed folder).

## Installation

1. Clone or download this repo into your vault's `.obsidian/plugins/my-agenda/` folder.
2. Run `npm install && node esbuild.config.mjs` to produce `main.js` (or use the one already committed here).
3. Enable **My Agenda** in Obsidian's Community Plugins settings.

## Settings

- **Planner heading** — heading text to match (default `Day planner`).
- **Day starts at / Day ends at** — the hours the week timeline shows (default 6:00 to midnight). The end can be up to 24 hours after the start, so it can run past midnight.
- **Snap increment** — minutes to snap drag/resize/click-to-create to (default 10).
- **Default task duration** — length of a newly click-created task (default 30 min).
- **Colours** — rules pairing a word or `#tag` with a colour. Words match whole words, any case (`gym` matches "Gym session" but not "gymnastics"); tags match exactly. The first matching rule wins.

## Development

```
npm install
node esbuild.config.mjs
```

Reload Obsidian (or use the Hot Reload plugin) to pick up changes to `main.js`.
