# Redesign

UI redesign of `public/` (v3.0.0). No data-format changes: everything new is computed from the
plan, goals, parts and homework already saved.

- [x] 1. Look: course colors (red-brown, purple, olive, green, blue, magenta; ≥4.5:1 with `--on-c`), tap targets ≥40px, two-letter day labels, dates in the normal font, "1/3" instead of "part 1 of 3"
- [x] 2. Goal names: course strip + content name ("HW 4", or the part's note) + muted second line (course · 1/3 · time), everywhere
- [x] 3. Today: parts first, week-progress bar, one "Behind" bar with "Move all to today", classes after (2 + "N more"), no week-goals list
- [x] 4. Plan: progress bar, dismissable drag tip, "+ Add goal" sheet, slim empty days, "Earlier this week" fold
- [x] 5. Week grid: compact collapsible "no time" strip with filled course chips, late/done marks, hours trimmed to the week
- [ ] 6. Homework tab: 4th nav tab, cards (strip, due in N days, n/m bar, weeks), sorted, folded "Handed in", add-homework sheet; Plan keeps only placing
- [ ] 7. Check with Playwright (390×844, light + dark, touch), fix, bump CACHE and version to 3.0.0, push

## Decisions

- When a part shows its note as the main text, the second line names the goal in full ("Signals HW 4 · 1/3"), so it still says which homework it is.
- Plan no longer lists homework that isn't in the week: one line points to the Homework tab, where "Add to this week" and the "Su + Th" same-days button live.
- Today keeps a small "Due soon" card (warnings), linking to the Homework tab.
- The week grid's compact chips can't reach 40×40px in a 48px column; they stay compact (as asked) and open the goal sheet, which has full-size controls. Late chips get a small amber corner dot (a ring cost too much width for "Semi 1/3").
- In the week grid, "homework" is shortened to "HW" like class kinds ("Lec", "Tut"), so names fit without breaking words.
