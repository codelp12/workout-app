# Decisions

Newest first. Each entry gives the decision, why it was made, and the spec section it affects.

## 2026-12-28: Engine config viewer and sync debug (#272)

- **Diagnostics live in Settings** as a card with two links — `/settings/engine` and `/settings/sync` — both IndexedDB-only, so they work offline in the gym. `rememberScreen` ignores both paths (besides `/settings` itself), so opening the debug page while writing a problem report doesn't overwrite the screen the report is about; other `/settings/...` pages are still remembered. (§6.10)
- **The engine config viewer is generated, not hand-written:** a pure module flattens `ENGINE_CONFIG` into labeled leaves ("Block › Hard set cap", `{min,max}` ranges as "6–8", object arrays as "key value; key value", `null` as "none") under one collapsible `<details>` per top-level group. The versions card shows the four engine version constants, `__APP_BUILD__`, and the `engineVersion` of this week's `week` row — the planner that actually produced the plan. (§6.10)
- **`settings.engineConfig` overrides are shown but never applied** — no engine or the server reads them yet ("can be merged in later"). Dotted and nested keys flatten to the same leaf paths; a matching row is marked "Saved override: 18 (not applied yet)" and unmatching ones land in "Other saved overrides". (§6.10)
- **The engine records two meta keys:** `lastSyncAt` after a fully successful run and `lastError` ({at, message} — path + HTTP status, or "<name>: <message>" for a thrown error, 300-char cap; times show in the device's zone, and the copy states its UTC offset) on `error`/`signed-out` and throws. `offline` is deliberately not recorded — it's the normal state in the gym and would bury the real error. Recording swallows its own failures and can never make `sync()` throw; `meta` is keyed rows, so the new keys need no schema version. (§3.4, §6.10)
- **"Copy for a problem report" emits entity, action, short row id and time only** — never op payloads, so private notes can't leak into a pasted report — hard-capped at 3500 chars to fit the 4000-char report box; a copy failure falls back to a readonly textarea. The on-screen lists cap at 50 rendered ops. (§6.10)

## 2026-12-28: Plan screen (#271)

- **Plan lives at `/week/plan`** behind a "Plan" link in the Week header — next to "Weekly review", with the five tab-bar entries unchanged — and carries the usual back button plus a link to the review. Everything reads IndexedDB, so it works offline and covers unsynced state. (§6.9)
- **"Current block" comes from a new pure `blockOutline`** next to `deloadCountdown`: a live race goal owns the calendar from its first week on (week types via `raceWeekAt`); otherwise the block runs `loading` with its last week a `deload`, truncated before the first race-owned week. Live `week` rows override past and current weeks only — later weeks are computed. A missing week row shows "This week isn't planned yet." instead of failing the screen. (§5.7, §6.9)
- **"This week" reuses `weekPlan`/`weekSessionEntries`**, so its done/skipped words agree with the Week screen and the review exactly; skipped sessions don't count in the total. (§6.9)
- **Target lifts are display-only goals** (`settings.goals.targetLifts`): the engine never reads them. Each row compares the target's `e1rmOf(load, reps, 0)` with the latest e1RM point from `readLiftingProgress` — the same Epley estimate the Progress screen charts — capped at "Reached". Stored loads keep the unit they were entered in and convert for display. (§6.9)
- **Settings keeps its editors; Plan shares them.** The Templates list and the Availability editor moved out of `screens/Settings.tsx` into `settings/` so both screens render the same components; `RaceGoal` is reused as-is. `TemplateEditor`'s Back now does `navigate(-1)` with `/settings` as the deep-link fallback, so it returns to whichever screen opened it. (§6.9)

## 2026-12-28: Exercise history (#270)

- **The Library detail page ends with a "History" card** listing every session that logged the exercise, read from IndexedDB so it works offline and covers unsynced logs. `readExerciseHistory` groups live `set_log` rows by their live `session_log`, newest first by `localDate` then `startedAt` — the Log's order — with unfinished sessions included and warm-ups split from working sets, each sorted by `index`. (§6.8)
- **Titles come from the same `historyContext` as the Log**, so a combined session reads "Push A + Pull A" and a swapped set files under the exercise actually done (the set row carries it), never the planned one. (§6.8)
- **Each row links to `/log/:id`** with title, date and a "Not finished" badge; under it sits an ordered set list ("Warm-up", then "Set N" by index) described by `describeSet`, so to-failure reads "· to failure" and timed holds read seconds. A muted line gives the session count plus whether loads are per dumbbell or total. (§6.8)
- **Long histories page locally:** the newest 10 sessions show first and "Show older sessions" adds 10, in component state rather than the URL — a param would break the page's Back button. (§6.8)
- **`LoggedSession` got the same `describeSet` `timed` flag** via a new `timed` on `LoggedExercise`, so a timed hold linked from history shows "30 s" there too, not "Bodyweight × 30". (§6.8)

## 2026-12-28: Running and climbing progress (#269)

- **The Progress view is complete:** under "all" it shows the consistency calendar, then lifting, running and climbing; a single filter shows the calendar for that modality plus its own sections. Everything reads IndexedDB, so it works offline and covers unsynced logs. (§6.6)
- **Running volume is the latest `run_log` per run session, summed per week** (re-logging adds a newer row; `latestRun` picks it), converted into the settings distance unit, with cross-training excluded — the same counting as the log grid. The columns cover the last 12 weeks ending now, trimmed to the first week with counted distance. (§6.6)
- **Pace is one point per day per run type** — total duration over total distance of that type that day — charted on a new `invert` flag on `LineChart` so a faster pace (fewer seconds) draws higher. The type select defaults to "easy" and lives in the `?pace=` param. (§6.6)
- **The VDOT chart replays `vdotSeries`** (new in the engine, `currentVdot` is now its last entry): setup value first, then each time trial or quality drop on its date; an undated setup run is dated by the onboarding timestamp, and a setup point dated after the first logged point is dropped so the chart ends on the current VDOT. (§5.2, §6.6)
- **Climbing shows one pyramid per grade scale** — V-scale and YDS never mix — over a selectable range: the last `pyramidDays` (28 days) or all time (`?pyramid=all`). "Hardest boulders/routes" lists the first send of each sent grade, hardest five, linked to its session log; a same-day tie goes onsight over flash over send. (§6.6)
- **The consistency calendar counts finished sessions only** (`endedAt !== null`) in a real table of week rows over weekday columns, each day letter-chipped per modality (L/R/C/M) so it isn't colour-only, with a screen-reader line per day and a "N sessions on M days" summary for the weeks shown. (§6.6)
- **Shared chart bits moved:** `Pyramid` now lives in `components/Pyramid.tsx` (with an `emptyText` prop) and the `Section`/`SelectField`/date helpers in `progress/`, plus `recentWeeks` for the 12-week windows. (§6.6)

## 2026-12-28: Auth hardening (#267)

- **Security headers everywhere** via `hono/secure-headers` registered first on `app`, so `/healthz`, `/api` (including 401/404/413), media, static files and the SPA fallback all get them. Defaults stay; `Strict-Transport-Security` is `max-age=15552000` with no `includeSubDomains`, since it is for this host only. A CSP is deferred until the app is exposed beyond Tailscale.
- **Request bodies are capped at 10 MiB** (`MAX_PUSH_BYTES`) on `/api/*`, checked after CSRF and the session check so a signed-out request is refused before any body is read. The web push loop batches by bytes, not just `MAX_PUSH_OPS`, because the entity schemas don't cap string fields — it cuts the batch so `JSON.stringify({ ops })` fits, and an op too big to ever send goes to `rejected` ("Too large to sync") like a server rejection while the ops behind it still sync.
- **Login gets its own 16 KiB limit**, far above what a valid body (max 1024-char password) needs.
- **Failed-login attempts are counted before password verification**, not after: the lock check and `failures.push` run synchronously after the body parses, so N concurrent logins can't all slip past the lock. Malformed bodies still don't count, and a success clears the list as before.
- **Auth events are logged as one JSON line each** (`login_failed` with the attempt number, `login_lockout` and `login_blocked` with `retryAfterSeconds`) via `console.warn`; passwords, tokens and request bodies are never logged.
- **`POST /api/auth/logout-all` deletes every session** and clears this device's cookie, for Settings → Devices → "Sign out all devices". The web `signOutEverywhere` reports failure instead of swallowing it, and the queued outbox is left alone so unsynced changes survive. (§8)

## 2026-12-28: Reasons for moved and dropped sessions (#280)

- **Plan overrides now carry a `drop` kind and optional move reasons:** `dropOverrideDataSchema` is `{ reason }` and `moveOverrideDataSchema.reason` is optional in `packages/shared`; `dropOverrideId` namespaces one live drop row per session like `moveOverrideId`. Older rows without reasons still parse and still sync through the existing `plan_override` op path, so no migration is needed. (§3.2, §5.4)
- **Applying a replan persists its stated reasons:** `applyReplanResult` writes each `replan.moved[].reason` onto the move override and writes a synced `drop` override for every session it marks skipped, including combined lift members. Re-applying an unchanged placement is a no-op so a stored reason cannot be wiped; hand moves and alternate plans still store no reason. (§5.4)
- **Already-dropped sessions leave the scheduler's input:** `computeWeekSchedules` filters `skipped` views out of sessions, placements, missed/completed and moved lists, so a stored drop is never re-listed or mislabelled "Missed" and cannot keep "Replan remaining" visible by itself. (§5.4)
- **The UI states the reason:** `SessionView` reads each session's latest live move/drop override reason, and `changeReason` falls back to honest wording for an old skip ("the reason wasn't saved"), a hand move ("Moved by you"), or a missed session ("skipped instead of stacking make-up volume"). Week's session sheet and Today's card show that line. (§5.4, §6.2)
- **"Replan around this slot" previews real changes before writing:** the computation is split from persistence; when the owner's move causes other moves or new drops, the same ReplanSheet lists the reasons with "Apply replan" and "Back". Closing or backing out writes nothing; a move with no other effects still applies immediately. (§5.4, §6.2)

## 2026-12-28: Unified weekly review (#248)

- **The weekly review is its own screen at `/week/review`** (`apps/web/src/screens/WeeklyReview.tsx`), reading IndexedDB only so it works offline: this week's type and deload countdown, last week's done-vs-planned, the training-load table and warnings, and the per-modality reviews. Week links to it; the lift and climb review cards moved off Week into `apps/web/src/components/LastWeekLiftReview.tsx` / `LastWeekClimbReview.tsx`, so the review is their only home. (§5.5, §6)
- **Compliance shares one source with the debrief:** `weekSessionEntries` in `plan/sessions.ts` gives each planned session where it sits with its covering log; `weekCompliance` in the engine counts planned/done per modality, a skipped session only as dropped, and finished logs no live planned session claims as extras. A partial first week (onboarding or the first finished log landing mid-week) ignores undone sessions before `from` and says so. (§5.5)
- **The deload countdown comes from the current week row and its block,** except while race mode owns the calendar — then it walks `raceWeekAt` week by week to the next deload (the post-race recovery counts). No current week row means no countdown. (§5.2, §5.5)
- **A device-local seen flag (`settings/weekly-review-seen.ts`) surfaces the review on Today from the week's rollover:** when last week had anything planned or finished logged and the flag isn't this week's Monday, a card offers "Open review" or "Dismiss"; otherwise Today shows a plain link. The flag isn't synced, so other devices still surface their own. A Plan-screen link waits for #271. (§5.5, §6)

## 2026-12-28: Progress view starts with lifting (#268)

- **Progress is a third view in Log** (History / Grid / Progress at `?view=progress`), keeping five tabs; the "Show" modality chips stay and Running/Climbing show placeholder cards until #269. (§6.6)
- **Charts are small hand-written SVGs** (`components/LineChart.tsx`, `components/ColumnChart.tsx`) with no charting dependency, owner-approved on #268. They're laid out in the element's measured pixel width instead of a scaling viewBox, so text stays ≥12px at 390px and dots never distort. Each chart is a `role="img"` with a summarising name plus a "Show as table" `<details>` equivalent (newest first for the line chart), and takes only a label, data and a value formatter so #269 can reuse them for running volume, pace and VDOT.
- **`readLiftingProgress` (`apps/web/src/progress/lifting.ts`) reads IndexedDB,** so the view works offline and covers unsynced sessions. The e1RM series is the planner's estimate, replayed with planned targets and deload weeks. It isn't read from `fitness_state`, which the server computes without them (so it can differ) and which lacks unsynced sessions; the records list (sets no other set matches in load and reps) links back to `/log/:id`. Weekly hard sets per muscle cap at the last 12 weeks with the current, unfinished week as the last column. (§6.6)
- **Bodyweight moves and timed holds show no estimate** (a 1RM from added load means nothing there) but keep their records; lifts with sets but no estimate ask for a loaded set of 12 reps or fewer.

## 2026-12-27: Post-session debriefs (#247)

- **Built on the device from the logs (`packages/engine/src/debrief.ts`), five lines at most,** shown after finishing and on `/log/:id`; a past session is compared only with what came before it. Nothing is stored. (§5.5)
- **Lifting records:** an e1RM record is Epley on the reps actually done (no RIR bonus, sets of 12 reps or fewer), not for timed holds or bodyweight moves; a rep record is a weight heavier than any before, or more reps than ever at that weight or heavier on a weight used before. The first session of an exercise has no records. Onboarding sets don't count. (§5.5)
- **Next-time targets run the progression rules on this session's result** and show load and reps only; block RIR steps, deloads and readiness are applied when the next session is planned, so the planned target can differ. Deload sessions show none. (§5.1, §5.5)
- **Week standing counts planned sessions of all modalities:** "behind" if one from an earlier day isn't done, else "ahead" if one from a later day already is, else "on track". Sessions the planner dropped (skipped) and unplanned extras don't count; a week with nothing planned has no standing line. (§5.5)
- **A run's debrief replaces its separate feedback list,** merging the same sentences and adding an effort verdict (session RPE against the planned RPE range). (§5.2, §5.5)

## 2026-12-27: Session load and spike warnings (#246)

- **Load is session RPE × minutes (`assessTrainingLoad`, `packages/engine/src/training-load.ts`),** from finished sessions that have an RPE. A run counts its logged duration; lifting, climbing and mobility count start to finish, capped at 240 minutes (`ENGINE_CONFIG.load.maxSessionMinutes`) so a session left open can't fake a spike. Weeks run Monday to Sunday by the log's `localDate`. (§5.5)
- **Soft warnings only:** the week's total more than 25% above the average of the 4 weeks before it, or two consecutive weekly rises over 15% (`aboveAverage`, `weeklyRise`, `consecutiveRises`). Weeks with nothing logged count as zero, but neither weeks before logging began nor the first logged week (possibly partial) are a baseline, so warnings need history first. The current week can warn mid-week since its total only grows. Nothing in the plan changes. (§5.5)

## 2026-12-27: Only failure vs. not failure drives progression (#262)

- **Logged effort is binary, owner-approved on #262.** The lift player and onboarding ask "To failure" (stored `rir` 0) or "Not to failure" (stored `rir` 1); previously logged 1/2/3 behave like 1 with no migration (`loggedRir` in `state.ts`). RIR itself is unchanged as a _target_: block RIR steps, `loadFor`, and the template editor's 0–4 options stay. `ENGINE_CONFIG.lift.maxRir` and `progression.beatRirMargin` are gone.
- **e1RM:** a failure set gives an exact estimate at RIR 0; a not-to-failure set only gives a lower bound at RIR `min(notToFailureRir, maxRepsPlusRir - reps)` (`lift.notToFailureRir = 2`, the middle of the 1–3+ that count the same — chosen over 1, which lowered starting e1RM and main-lift targets and made the plateaued simulation flip six times) — it can raise the estimate but never lower it — except on a missed exposure, where the bound counts as exact so the short reps can lower it. After a layoff, not-to-failure sessions no longer recalibrate e1RM downward. The all-top no-failure "outgrown the load" rule keeps its capped rise. `judgeExposure` meets the effort target when `targetRir` is null or 0 or the set wasn't taken to failure; `beat` needs every at-target set above repMax. The falling-e1RM deload signal sees missed exposures the same way, and its unweighted-reps comparison uses `loggedRir`.
- **Engine version is `lift-7`**, with a regenerated golden plan: the only diffs are Dumbbell Bench Press prescribed one step heavier (40→45, then 35→40) in the last two blocks, because not-to-failure sets now bound at RIR 2 while a missed exposure's sets count exact.

## 2026-12-27: 15-rep cap and progression from the lifted weight (#261)

- **Rep targets are capped at 15 (`ENGINE_CONFIG.lift.maxTargetReps`), owner-approved on #261; timed holds (`Plank`, `Side_Bridge`, `Kneeling_Hip_Flexor`, now in `@workout-app/shared` as `isTimedHold`) are exempt because their reps are seconds.** The cap applies in `progressExercise` before the slot is used, in `judgeExposure` for stored targets planned above it, and in `addedTargets` for exercises added in the app. A too-big jump at the cap adds a set, then holds (`jump_too_big`) — the owner chose "wait for my lead" on #261: the plan never forces a jump over `maxJump` (25%); once reps and sets are used up it holds and builds from the heavier weight once logged. (§5.1)
- **"Heavier than planned" is the weight more than half the loaded working sets reached** (`liftedLoad` in `progression.ts`): `double_progression` builds from it instead of the plan — extended reps and sets reset to the base scheme, and topping the lifted weight steps up from it — and `e1rm_rir` floors its derived load at it, counting only sets that reached repMin so a short heavy attempt can't raise a main lift — never after a miss or stall or under a mild pain flag, and for `e1rm_rir` not in a deload week or on yellow/red readiness. Sets heavier than prescribed that fall short of the range leave the exposure unjudged — neither a miss nor met, so no ramp set is earned. The `from_logged` reason states it in plain English. (§5.1)
- **Engine version is `lift-6`,** with a regenerated golden plan (unchanged by the "wait for my lead" rework: the scripted athlete lifts what's planned, and no too-big jump fell inside the golden's 12 weeks).

## 2026-12-27: Typing the weight in the lift player (#259)

- **The load control is a field, not a grid** (owner-approved on #259). Tapping the weight selects it for typing; each change snaps to the nearest weight the equipment can make, and − / + still step through it. (§6.3)

## 2026-12-21: Replan on miss or move and Week UI warnings (#245)

- **Pure replanner (`packages/engine/src/replan.ts`, `replanWeek`):** pins completed and owner-moved sessions, drops explicitly missed sessions without ever stacking make-up volume, blocks days before `fromWeekday` for remaining sessions, and trims droppable sessions strictly in `recovery` → `support` → `key` order (lightest intensity first) when remaining capacity cannot satisfy hard constraints. Every moved or dropped session carries a stated reason. (§5.4)
- **Repeat week's loads after 2+ misses (`ENGINE_CONFIG.scheduler.repeatLoadsMissedThreshold = 2`):** both server (`apps/server/src/plan.ts`) and offline (`apps/web/src/plan/provisional.ts`) count prior-week planned sessions without a completed log and pass `previousWeekMissed` into `planWeek`. On loading weeks at or above the threshold, lifting caps planned loads at the last logged top set (and holds band + disables ramp sets), climbing marks items held, and running/lifting/climbing attach a `repeat_week_loads` reason. (§5.4)
- **Week UI drag-to-move, live constraint warnings, and alternate-plan picker (`apps/web/src/screens/Week.tsx`, `apps/web/src/plan/schedule-ui.ts`):** moving via the session sheet or HTML5 drag-and-drop evaluates the candidate layout live via `evaluateSchedule` and surfaces hard violations and soft penalties in a `role="alert"` banner; the owner can always override. Clean drag-and-drops apply immediately; conflicting drops open the sheet pre-filled with the warnings. The Week header exposes an "Alternate plans" sheet listing `Best plan` plus up to 2 distinct alternates (with completed/in-progress sessions pinned) that apply via existing synced `plan_override` move rows. (§5.4, §6.2)

## 2026-12-21: Weekly scheduler engine (#244)

- **Pure, deterministic weekly scheduler (`packages/engine/src/scheduler.ts`, `scheduleWeek`) replaces fixed `DEFAULT_WEEK` placement in `planWeek`.** Lifting sessions derive their `intent` and `intensityClass` from the owner's templates; race week pins the long-run slot to race day and converts post-race runs to easy; trailing 72-hour logs feed `recentHistory` so Monday respects Sunday's Legs/Long Run/Pull/Key sessions. (§5.4)
- **Weekday-first branch-and-bound with exact O(1) per-day slot pairing and deterministic beam fallback:** searching weekdays (`0..6`) and assigning AM/PM optimally per day eliminates `2^7` slot symmetry while keeping all hard constraints exact (`≤2/day`, `≤1/modality/day`, separate AM/PM slots, availability + `gym` for climbs, and `≥1` day/week with 0 sessions or 1 easy session). A deterministic `maxNodes` budget (`150,000`, no clock reads inside `packages/engine`) falls back to deterministic beam search (`beamWidth = 64`), returning `best` + 2 distinct alternates with a one-line explanation per session well under 300 ms. (§5.4)
- **Default soft-constraint weights in `ENGINE_CONFIG.scheduler` (for owner sign-off):** `highPenalty = 100` (quality/long run within 24h after Legs, Legs day after long run, limit climb on/after Pull, 3 consecutive key days), `mediumPenalty = 35` (run + Legs same day, volume climb on Pull, 2 consecutive key days), `lowPenalty = 10` (easy AM run + Legs PM), `sameLiftGroupConsecutive = 40`, `preferredLongRunBonus = 20` (default weekend; explicit `longRunDay` uses `>= mediumPenalty + 5`), `preferredLiftFreeBonus = 45` (when `liftFreeDay` is set). (§5.4)

## 2026-12-20: Reactive deloads on the global calendar (#243)

- **Four reactive-deload signals live in `packages/engine/src/deload.ts` (`assessReactiveDeload`), with all thresholds in `ENGINE_CONFIG.deload`:**
  1. e1RM falling on 2+ main lifts (`e1rm_rir`) vs their prior block peak (`e1rmDropEpsilon = 0.5%`).
  2. Session RPE rising by ≥1.0 point comparing the trailing 7 days to the prior 7 days (≥2 RPE-logged sessions per window) with no lift improvement in the recent 7 days.
  3. Readiness yellow or red on 3+ of the last 7 days (scored via `assessReadiness`).
  4. Persistent soreness: moderate or severe soreness (≥2 on the 0–3 scale in any region) on 4+ of the last 7 days.
- **Guards & global calendar:** fires when 2+ signals hold, never in the first two weeks of a block (`weekIndex >= 2`), never on an already-scheduled deload week, and at most once per block (checking `priorWeeks` for any prior deload in the same block). When triggered, `resolveBlock` shortens the active block (`weekCount = index + 1`) so lifting, running, and climbing all plan a deload week and emit the named signals in their reasons. (§5.1, §5.4)

## 2026-12-20: Lifting pain flags, readiness-gated ramp sets, and daily adjustments (#242)

- **Daily readiness is scoped per date (`dailyReadiness` in `planWeek`) rather than week-wide.** Accepting an advisory suggestion on Today updates only that date's unstarted lift, run, and climb sessions; overriding reverts them. Mild pain (1–3/10) freezes progression automatically unless explicitly overridden, while yellow/red/4+ swaps apply only when `suggestionAction === "accepted"`. (§5.1, §5.5)
- **Dropped lifting exercises stay as `planned_item` rows with `sets: 0` and `targets.dropped: true`.** `LiftPlayer` treats them as skipped so the owner still sees the stated pain-drop reason in "Why this?", `sessionSummary` excludes them from active counts, and `liftTargetOf` ignores them so they are never judged as missed exposures. (§5.1, §5.5)
- **Offline-first parity:** `recordSuggestionAction` and `saveReadinessCheckin` run `replanLocalDay` in IndexedDB for instant feedback on Today, while pushing `readiness_checkin` triggers `replanUpcoming` on the server (now covering climb as well as lift and run) with identical deterministic `planWeek` output. (§3.2, §5.5)

## 2026-12-14: Daily readiness check-in (#241)

- **`readiness_checkin` is a synced entity, one row per local date** (`readinessCheckinId(date)`, migration `0013_readiness_checkin`, IndexedDB version 4), storing sleep, energy, four-region soreness, optional motivation, pain flags, optional resting HR/HRV/bodyweight, and `suggestionAction` (`accepted` or `overridden`, nullable) so advisory overrides are logged without penalty and sync across devices. (§4, §5.5)
- **Z-score baseline edge cases (defaults for owner sign-off):** inverted soreness is `3 − mean(4 regions)`. When a baseline series has zero variance (`stdDev === 0`), the z-score falls back to `value − mean` so a sudden drop from a flat baseline still registers instead of dividing by zero. Motivation joins the composite once the baseline has at least 2 motivation entries. Persistent pain (7+ days) tolerates up to a 3-day check-in gap so missing one check-in doesn't reset a week-long flag. (§5.5)
- **Pain flags at 4+/10 trigger red-level suggestions even during the first 6 baseline days,** while z-score readiness stays neutral (`green`) until 7 baseline days exist. (§5.5)

## 2026-12-14: Climbing engine real-use trial (#214)

- **The owner's verdict after more than two weeks of real limit and volume sessions: they felt sensible, with nothing to change.** This closes the Phase 4 real-use acceptance for climbing engine v1 (#66). (§9)

## 2026-12-14: Climbing simulation and snapshot tests (#213)

- **Climbing plans are simulated with synthetic performance, missed weeks, pain and race tapering.** Golden plans are versioned by `CLIMB_ENGINE_VERSION`; the tests check plausible trajectories, planning invariants and deterministic output. (§5.6)
- **A limit drop when an old send expires is expected, not oscillation.** The simulation showed the limit (and so the band) can drop 2 grades for a session when a single lucky send leaves the 6-week window and nothing near it was sent since. That is the spec rule (hardest send in the last 6 weeks), and it self-corrects on the next send at the top of the lower band. The no-oscillation check therefore compares band offsets (centre − limit) only while the limit grade holds, and a separate check confirms every limit drop follows an expired send. (§5.3, §5.6)

## 2026-12-14: Weekly climbing review (#212)

- **The read-only review compares last week's climbing with the week before as its baseline.** Sends, hardest sends, per-grade pyramids, limit and volume grades, hard attempts, and project progress stay separate for bouldering and routes; the session total compares done with planned. Held sessions count for sends and attempts. Projects come directly from live `project` rows. Prescriptions and the climb engine version are unchanged. (§5.3, §5.5)

## 2026-12-14: Climbing project tracker (#211)

- **Projects live at `/log/projects`; the Today placeholder is removed.** The screen groups projects by climbing scale and status, and the existing `dropped` status is labelled Archived. Projects are still created from a climb log. (§5.3, §6.7)
- **Marking a project sent records its earliest live send, or the current time if it has none.** Later attempts do not undo a manually sent status; only editing or deleting its last live send reopens it. (§5.3)
- **The offline-write E2E proof now saves personal notes on a Library exercise.** (§8)

## 2026-12-14: Climbing pain flags (#210)

- **Climbing pain applies to fingers, wrist, elbow and shoulder.** Severity 1–3 caps work at two grades below limit and holds progression; severity 4+ swaps either climb to easy volume, with rest as an option. `swapFrom: 4` and `belowLimit: 2` follow the spec; `easyBelowLimit: 3` and the deload-style two-thirds problem/round cut for the swap are Devin's defaults, pending owner sign-off on #210's PR. The engine version is `climb-7`. (§5.3, §5.5)
- **A climb planned with non-null pain is held when logged.** Held sessions don't move the limit band or volume progression, but their sends and project attempts still count as facts for the level model. (§5.3)

## 2026-12-13: Gentler progression after layoffs, and a diet phase (#229)

- **Layoff re-entry is gentler and applies to main lifts only.** Seven to 13 days missed cuts main-lift load 5% for the first session back; 14 or more days cuts it 10% for that session. Accessories keep their progression load. The owner approved this design in report 67a6599e. (§5.1)
- **Diet phase defaults to maintain.** On a cut, a second consecutive miss holds the load instead of cutting it and still counts as a stall; maintain and bulk keep the existing behavior. No sick button is needed: sets logged after a break already recalibrate e1RM. (§4, §5.1)
- **Engine versions are `lift-5` and `plan-7`,** with regenerated golden plans.

## 2026-12-13: Barbell loads as a range (#230)

- **Owner request b4cef21c replaces the fixed-weight list with a nullable `{ min, max, step }` range.** Nonempty legacy lists become the default range; empty lists become `null`.
- **The default is 20–1200 lb in 2.5 lb steps.** The 20 lb lightest barbell is a guess for the owner to correct.
- **The barbell picker shows a window of 30 steps below and above the current or target load**, clamped to the range.

## 2026-12-13: Combining any number of planned lifts (#225)

- **An unstarted lift can combine with any number of unstarted lifts in the same date and slot.** One synced `combine` override on the primary records all other plan ids; adding another lift updates that override with the union. New writes use `otherSessionIds`, while clients continue to read the legacy `otherSessionId` shape. The owner asked for this in report d907858a. (§3.1)

## 2026-11-19: Warm-up checklists (#121)

- **Warm-up lists are a new synced `checklist` entity,** one row per kind (`warmup`, later `stretch` for #122) and session type (`run`, `push`, `pull`, `climb`, `legs`), with ordered items of id, name and detail. The server seeds the defaults from the owner's training program on startup, like the default templates, with fixed ids, and never touches a list that was edited or deleted, so they can be made editable in the app later. The owner chose this over a fixed file in the code. (§4)
- **Lift sessions find their list by family:** `push_a` and `push_b` use push, and so on. Runs and climbs use theirs by modality. Climbing gets the pull list plus "Easy routes or holds before harder attempts". Sessions with no matching list (e.g. a custom lift) show nothing.
- **Ticks are saved on the session log, in a new `session_log.checked` column** of item ids (migration 0008, defaulting to none; IndexedDB version 2 backfills it). Ticking the first item starts the session's log, like a first set or Start session, so Discard works and the ticks sync. The list is open until the first set or entry and collapsible after; it never blocks logging. Lifting's ramp-up warm-up sets are unchanged. (§3.1)

## 2026-11-17: Phase 1 acceptance week results (#63)

- **The owner accepted the week of 2026-11-09 with 6 of 11 sessions logged.** The 5 the server lists as not logged (Push B, threshold, limit, Pull B, Legs B) weren't trained, so nothing was lost, and the owner called it valid data. SPEC §9 asks for all 11; the owner waived that for this week rather than repeat it. (§9)
- **No duplicates, and nothing missing.** `week-check` found no duplicate sets, and the owner confirmed that every gap is a session he didn't train. (§9)
- **The owner signed off on the on-device checklist from a week of real use** instead of filling in the template item by item. Anything that later misbehaves on the phone gets filed as a bug. (§10)

## 2026-11-17: Phase 1 acceptance checklist (#63)

- **The checklist is a new section of `docs/IPHONE-CHECKLIST.md`.** It covers SPEC §10's per-release items (install, offline launch, log a set, kill and resume, sync, rest timer after a lock, wake lock), the two-tap set from §9, and the end-of-week checks for loss and duplicates. (§9, §10)
- **`node dist/week-check.js <date>` prints the server's record of a week** as Markdown to paste on the issue: each planned session with its status (finished, unfinished, not logged, skipped) and how many sets, runs and climbs it has, plus logs with no plan. Each session is placed where it ended up: the day it was logged, else where it was moved (its latest `move` override, as the app places it), else where it was planned, so a session moved across weeks is listed once, in the week it landed in. (§9)
- **"Duplicate" means two live sets with the same session, exercise, set number and kind (warm-up or working).** Session logs can't be duplicated, since a session's log id comes from its planned session's id, and a second run log for one session is a re-log, not a duplicate. "Lost" can't be seen from the server alone, so the checklist covers it with the phone's unsynced warning and a comparison with phone history.

## 2026-11-17: CSV and JSON export (#62)

- **Settings has an Export section with four downloads:** Everything (JSON), Sets (CSV), Runs (CSV) and Climbs (CSV). They read IndexedDB, so they work offline and include changes not yet synced. Nothing on the server changed. (§8)
- **The JSON file is every live row on the device, by entity.** `{ format: "workout-app/export", version: 1, exportedAt, entities }`, checked by `dataExportSchema` in `packages/shared` against each entity's schema. Deleted rows are left out. It's a readable copy of your data; the nightly SQLite backup is still what restores the server. (§8)
- **`importData` writes an export back into a device's IndexedDB**, keeping any row the device has that's as new or newer, and queues nothing for sync. Tests use it to check the round trip. There's no import button: restoring through the app would need the server to accept rows it owns, like plan rows. "Import unsynced data" is unchanged.
- **The CSVs are flat tables for a spreadsheet, oldest first:** one line per set (date, session, exercise, set number, warm-up, load, unit, band, reps, RIR), per run (date, workout, distance, unit, duration, heart rate, elevation, RPE, notes) and per climb (date, session, grade, style, attempts, project, tags). Units stay as logged. Fields are quoted per RFC 4180.

## 2026-11-17: Log grid (#61)

- **The grid shares the Log tab.** History and Grid chips switch between them (`?view=grid`), and the All, Lifting, Running and Climbing chips filter both. Lifting has an exercise picker (`?exercise=`). (§6.7)
- **It shows one block at a time:** the block today falls in, else the latest one started. Earlier block and Later block page through the others (`?block=`). With no blocks yet, it shows the last four weeks. Deload, taper and test weeks are labelled.
- **Lifting is exercise × week.** Each cell has the week's top working set (heaviest load, converted to the settings' unit, then most reps; warm-ups left out) and the planned target (sets × reps and load or band). Exercises the plan names come first, in plan order, then any that were only logged. A swapped-in exercise gets its own row; the target stays on the planned one.
- **Running and climbing are weekly tables.** Running: runs done of planned, distance done of planned (in the settings' unit), longest run and total time. Climbing: finished sessions of planned (a session started but not finished doesn't count, as on Week), sends, attempts and the hardest send on each grade scale.
- **It reads one block's rows from IndexedDB in a single pass**, so it works offline and a full block renders at once on the phone. CSV export is #62.

## 2026-11-16: Session history (#60)

- **History lives in the Log tab.** It lists every `session_log` on the device, newest first, grouped by week (Monday to Sunday), with All, Lifting, Running and Climbing filter chips (`?show=`, as on Week). The log grid (#61) will share the tab. (§6.7)
- **A session shows up as soon as it has a log, finished or not.** Unfinished ones are marked "Not finished", so sets logged without tapping Finish aren't hidden.
- **Tapping a session opens `/log/:id`, a read-only view.** Lifts show working sets per exercise in the order they were done, with a count of warm-up sets. Runs show distance, time, pace, RPE, heart rate, elevation and splits. Climbs show the pyramid and every climb. Editing a past session isn't in scope.
- **Titles come from the planned session** (template name or workout type), else "Lifting session" and so on. A run logged as a different workout than planned is titled by the workout actually run.
- **A climb's grade scale comes from the grade itself.** V grades are bouldering and YDS grades are routes. Each scale gets its own pyramid and hardest send, so mixed sessions (#119) don't mix grades. (§5.3)
- **It reads only IndexedDB**, so it works offline. It shows whatever is on the device.

## 2026-11-10: Climb logging (#58)

- **The climb player has the planned session, grade chips, a session clock, a live pyramid and a project tracker.** Grade chips cover the whole scale for the session's discipline (V0–V12, or YDS 5.6–5.13d for routes), taken from the planned item, then onboarding, defaulting to boulder. (§5.3, §6.5)
- **A tap logs a send of that grade, with 1 attempt and no tags. Holding a chip for 500 ms opens a sheet instead**, with the grade, style (flash, onsight, send or attempt), attempts, style tags and a project. "More options" opens the same sheet without a long press, for keyboard and screen-reader use. Flash and onsight always count as 1 attempt. Tapping a logged climb reopens the sheet to edit or delete it, so a mistaken tap can be undone. (§5.3)
- **Style tags are slab, vertical, overhang, crimp, sloper, pinch, dyno and compression.** They're a fixed list for now.
- **Logging the first climb or tapping Start session starts the `session_log`, and the clock counts from its `startedAt`**, so a screen lock or a kill doesn't reset it. Finishing reuses the lift player's sheet: an RPE is required and notes are optional. It sets `endedAt`, the session then reads as done, and the summary is read-only. Finish appears once at least one climb is logged, as with lifts (#55). (§3.4, §4)
- **The pyramid counts sends per grade, hardest first, with empty grades in between.** Attempts aren't sends. It's worked out from this session's `ascent` rows on every change, so it updates as you log.
- **Projects are `project` rows. An ascent links to one through `projectId`, and a new project can be created from the sheet at the ascent's grade.** A project's attempts and session count are summed over all its ascents in every session. A project is `sent` from its first live send and goes back to `active` if that send is deleted or edited away. The tracker lists active projects plus any this session touched. There's no way yet to drop or rename a project. (§4)
- Everything is written through the outbox, so a session logs offline and syncs later. Nothing on the server changed.

## 2026-12-07: Climbing session content (#209)

- **Climbing how-to content lives in the web app as versioned JSON with small public SVG diagrams.** Limit sessions show project attempts; volume sessions show their planned pyramid or 4×4. ARC and hangboard content remain off. (§5.3, §7)

## 2026-11-10: Report a problem (#108)

- **Settings has a "Report a problem" box for the beta.** The owner asked for it on #107. It's outside §6, so §6 item 10 now lists it. It's a plain text box; screenshots are left out. (§6)
- **Reports are a synced entity, `problem_report`**, so one written offline at the gym queues in the outbox and sends with the next sync, like any other write. Each report carries the text plus details the app fills in: when the web app was built (`__APP_BUILD__`, set in `vite.config.ts`, or `APP_BUILD` at build time), the last screen opened before Settings, the user agent and the sync chip's text. Settings shows the five newest reports as waiting, sent or filed. (§3.1, §3.2)
- **Reports are pulled by hand, not filed by the server.** `node dist/reports.js` prints new reports as Markdown, and `node dist/reports.js mark-filed <id> <issue> [<id> <issue> ...]` marks a batch filed in one transaction (all or none), so one command clears a whole filing and the next list shows only unfiled reports. Marking takes a new `serverSeq`, so the phone shows "Filed as #N". Filing straight to GitHub would need a token on the host and would publish report text to the public repo with nobody checking it first. Each filed report becomes a `bug` issue under the "User reported bugs" epic (#107); `AGENTS.md` has the steps.
- **A report's short id is the last 8 characters of its id.** Ids are UUIDv7s, which start with a timestamp, so reports written close together share their first characters.

## 2026-11-10: Run logging (#57)

- **The run player is a form you fill in after the run**, under bars for the planned run. Each bar is one planned item, sized by distance and labelled with distance and target RPE. The Phase 1 stub plans one item per run, so you get one bar for now; warm-up, rep and cool-down bars come with the running engine (Phase 3). (§6.4)
- **The form has workout type, distance, minutes and seconds, RPE, and a collapsed "Heart rate, elevation and splits" section.** It prefills the planned workout type and distance. Pace is worked out as duration ÷ distance and shown as `m:ss /mi` (or `/km`) while you type, for the run and for each split. Distance uses the settings' distance unit. Elevation is in ft for mi and m for km. A run needs a distance, a duration and an RPE to save; heart rate, elevation, splits and notes are optional. Splits default to 1 unit each. (§4, §6.4)
- **Saving writes a finished `session_log`** (ended now, started the duration earlier, with the RPE and notes) and a `run_log`, both through the outbox, so it works offline and syncs when the device is back online. The planned run then reads as done, as it does for lifts (#55). A logged run shows a summary and can't be edited. (§3.1, §4)
- **The form isn't saved until you tap Save run.** It takes under a minute to fill in, so it isn't stored in `localStorage` like the lift player's position, and an iOS kill mid-entry loses the typed values.

## 2026-11-10: Finish a lifting session (#55)

- **"Finish workout" sits under the card once a set is logged** and opens a sheet with session RPE (1–10, required) and notes (optional). Finishing sets the `session_log`'s `endedAt`, `rpe` and `notes`, which go through the outbox like any other write, then syncs straight away. (§3.2, §4)
- **The client doesn't write `planned_session.status`.** The server owns plan rows (§3.1), so Today and Week show a planned session as done when its `session_log` has an `endedAt`. Week's done count already used finished logs. The server can write `done` itself later, and the client still shows it.
- **A finished session shows a summary in the player** (working sets, minutes, RPE, notes) instead of the cards, and isn't editable. Finishing clears the player's saved position and this device's active-workout pointer, so Today stops reopening it. History (#60) lists finished logs.

## 2026-11-10: Swap, skip, add set and warm-ups (#54)

- **Swaps and skips are `plan_override` rows, one per planned item** (`swapOverrideId(itemId)`, `skipOverrideId(itemId)`, UUIDv5s, in `apps/web/src/plan/item-overrides.ts`), so they go through the outbox and sync like moves, and the latest write wins on every device. A swap is kind `swap` with `{itemId, exerciseId}`; swapping back to the planned exercise deletes it. A skip uses the existing `trim` kind with `{itemId}`, rather than adding a new kind to `OVERRIDE_KINDS`; undoing it deletes the row. (§3.1, §4)
- **The swap list is the planned exercise's substitution group, dumbbell then band then bodyweight first, then by name**, using the engine's `equipmentRank` so the player and the engine agree on "equipment-first". Swap is offered only until the first set (warm-up or working) is logged, because logged sets belong to the exercise they were done on. (§5.1, §6.3)
- **A skipped card shows "Skipped." with Undo** and the player moves to the next card. Its sets stay hidden until it's unskipped.
- **Add set is device-local**: after the planned sets, "Add set" raises that card's target by one, kept with the player's position in `localStorage`. The extra set itself is an ordinary `set_log` that syncs; the plan isn't changed. (§3.1, §6.3)
- **Warm-ups ramp through about 40/60/80% of the first working load for 8/5/3 reps**, rounded to weights the equipment can make (or to the stepper's step for kettlebells and the like), dropping steps that round to nothing, the working load or the step before. They go on the first card of each movement pattern whose slot is `ramp` (the engine now copies `ramp` into the planned item's targets; older items count as `ramp`), and not on skipped cards. The rep counts are a guess; the spec only gives the percentages. (§5.1)
- **Warm-ups sit in a collapsed `<details>` and log with one tap each, as `set_log.isWarmup = true`.** They're numbered apart from working sets (`index` 0, 1, 2 within the warm-ups), don't start the rest timer, and stay out of "Set N of M", "Last time" and the engine's exposures, so working-set stats only see working sets. (§4, §5.1, §6.3)

## 2026-11-10: Rest timer and wake lock (#53)

- **The rest timer counts from the latest set's `completedAt`**, with that exercise's `restSec` (`latestRest()` in `apps/web/src/players/rest.ts`). The time left is recomputed from the clock every 250 ms and whenever the app returns to the foreground, so a locked screen, a backgrounded app or a kill can't put it out, and there's no timer state to save. It sits above the card, so it stays up when the player moves to the next exercise. (§3.4, §6.3)
- **At zero it turns orange and says "Rest over" with the overtime** (`+0:32`), and hides 10 minutes after the rest ran out. There's no skip or +30 s button yet; logging the next set restarts it. (§6.3)
- **The cue is two short beeps from Web Audio** (no sound file to cache), plus a buzz where the browser can vibrate (not iOS). It only plays if the rest ran out in the last 2 seconds with the app in the foreground, so coming back to the app after the rest ended, or reopening it after a kill, stays quiet and just shows "Rest over". iOS only starts audio from a tap, so Log set primes it; the silent switch mutes it. Nothing is scheduled for the background: iOS doesn't run timers or deliver web notifications reliably there. (§3.4)
- **The lift player holds a Screen Wake Lock while it's open and the session isn't finished** (`useWakeLock()` in `apps/web/src/players/use-wake-lock.ts`). The browser drops the lock whenever the app is hidden, so it's requested again on return; leaving the player or finishing the session (`endedAt`, #55) releases it. Where the API is missing or refuses (e.g. low-power mode), the screen locks as usual. Run and climb players (#57, #58) can reuse the hook. (§3.4)

## 2026-11-10: CI runs in the Playwright image

- **The `Lint, test and build` job runs inside `mcr.microsoft.com/playwright:v1.64.1-noble`** instead of running `playwright install --with-deps` on the bare runner. The apt step pulled 139 MB of browser libraries from the runner's Ubuntu mirror. On a slow mirror (161 kB/s) that took 10–18 minutes and once hit the 20-minute timeout, while the same step sometimes took 38 seconds. The image ships Chromium, WebKit and their libraries, so E2E has nothing to install. It runs as the runner's user (`--user 1001`) so checkout and caches can write to the workspace, with `--ipc=host` as Playwright recommends for Chromium. The image's tag has to equal `@playwright/test` in `pnpm-lock.yaml`. If they drift, E2E fails with Playwright's "Executable doesn't exist" error, so bump both together. (§10)
- **Job timeout lowered from 20 to 10 minutes.** The job takes a couple of minutes now, so a hang fails sooner. (§10)

## 2026-11-10: Load picker (#52)

- **The weight is a picker, not a typed number** (`LoadPicker` in `apps/web/src/components/`). − and + step to the next lighter or heavier load the equipment can make, and tapping the weight opens a sheet listing them all. There's no text field, so an unloadable weight can't be shown or logged. (§5.1, §6.3)
- **What's offered** (`loadChoices()` in `apps/web/src/players/lift-log.ts`, built on the engine's `availableLoads`/`roundToLoadable`): the dumbbell rack; a 61-load window around a barbell's current or target load; for cable or machine, stack steps (the first 50, or 10 past the current load if that's further, since a stack has no top). Band exercises get a chip row of the inventory's bands. Kettlebells and other implements the inventory doesn't model keep the plain stepper. (§2, §6.3)
- **Prefills and saved drafts snap to the nearest load on offer** (the lighter on a tie, like the engine), so a target, the previous set or a resumed draft never shows a weight the equipment no longer makes after an equipment edit. A band that's gone falls back to the lightest, which is also the default for a band exercise with no history. (§5.0, §5.1)
- **If the equipment has none of the implement** (e.g. dumbbells turned off), the card says so with a link to Settings and Log set stays disabled rather than logging a made-up weight. (§5.1)

## 2026-11-10: Lift player core (#51)

- **One `session_log` per planned session** (`sessionLogId(plannedSessionId)`, a UUIDv5), created when the first set is logged, so just opening a session writes nothing. Logging the same session on two devices fills one log instead of making two. `endedAt` stays null until finishing lands (#55). (§3.2, §4)
- **Every set is its own `set_log` write through the outbox** the moment it's logged (`logSet()` in `apps/web/src/players/lift-log.ts`), so a kill loses nothing logged. The card on screen and any unlogged stepper values are kept in `localStorage` per session (device-local, like the onboarding flag), so the player reopens exactly where it was. (§3.1)
- **A killed PWA reopens on Today, so launching on Today opens the lift session this device was logging** if its log is still open from today, after the first-run wizard check. It's device-local (`localStorage`), so a workout on the phone never takes over the laptop, and deep links aren't redirected. (§3.1, §3.4)
- **Two taps per set: pick RIR, then Log set.** Weight and reps are prefilled, from the target for the first set (the top of the rep range) and from the previous set after that. RIR starts unpicked whenever the slot has a target RIR, so every logged working set has an honest RIR for the engine. Slots without one (e.g. planks) log in one tap. Logging the last planned set moves to the next exercise. (§1, §5.1, §6.3)
- **Cards swipe with a plain pointer gesture** (60 px) as well as Previous/Next buttons, with no carousel library. The weight stepper steps by the rack's dumbbell step (or the stack step), until the load picker (#52) offers only available weights. Bodyweight and band slots log no load. "Last time" lists the working sets from the latest earlier log of the exercise. "How to" links to the exercise's Library page for now. (§2, §6.3)

## 2026-11-10: Week view (#49)

- **A move is a `plan_override` row of kind `move`, one per session** (`moveOverrideId(sessionId)`, a UUIDv5), with `data: { date, slot }`. Moving a session again updates the same row, so last-write-wins settles two devices moving it at once; moving it back to where the plan put it deletes the override. The row records the outbox op that wrote it (`opId`). Plan rows stay server-owned and untouched. (§3.1, §3.2, §4)
- **Screens apply the moves when they read the plan** (`latestMoves()` and `placeSession()` in `apps/web/src/plan/moves.ts`), so Today, the session screen and Week all show a moved session on its new day, offline and on every synced device. The server stores overrides as plain rows for now; validating them and regenerating the plan around them comes with the Phase 5 scheduler, as #27 noted. (§3.2, §5.4)
- **Moving is tap-to-move, not drag.** Tapping a session opens a sheet with day and AM/PM chips, Move and Put back. Drag-and-drop on a phone needs a library outside §2 (e.g. dnd-kit), so it waits for the owner's sign-off. Moves stay inside the shown week; done and skipped sessions can't be moved (§5.4 pins completed sessions). Any slot is allowed: the constraint warnings come with the scheduler. (§5.4, §6.2)
- **The grid is the current week, one row per day with AM and PM columns**, color-coded by modality, with today highlighted. Filters (All, Lifting, Running, Climbing) live in the URL (`/week?show=run`) like the Library's. (§6.2)
- **The last-week vs this-week strip counts sessions done of planned per modality.** "Done" is a finished `session_log` (`endedAt` set) on the week's dates, so it fills in once the players write logs (#51, #57, #58). Volume comparisons (sets, miles, problems) belong to the Progress screen. (§6.2, §6.6)

## 2026-11-09: Today view (#48)

- **Today reads the plan straight from IndexedDB** (`dayPlan()` in `apps/web/src/plan/sessions.ts`), so it works offline and shows the provisional week until the server's arrives. "Today" is the date in the settings' time zone, rechecked every minute and when the app returns to the foreground. Sessions are grouped AM and PM; ones marked `moved` are left out, and done or skipped ones show their status instead of Start. A deload week is labelled. (§3.2, §6.1)
- **Each card shows a one-line target summary from the planned items**: exercises and sets for lifts, distance and RPE for runs, grades and problem count for climbs. Lift titles come from the template, others from the workout type ("Easy run", "Limit climb"). (§6.1)
- **Start opens `/session/<plannedSessionId>`, which picks the player by modality** (`apps/web/src/players/`). Until #51, #57 and #58 land, each player lists the planned targets and writes nothing; starting a session log is the players' job. (§6.3–6.5)
- **The coach note is a placeholder card** until the engines write one (Phases 2–4), and the sync chip stays in the shared header shown on every tab. The readiness check-in waits for Phase 5. (§5.5, §6.1)

## 2026-11-02: Global calendar and weekly rollover (#47)

- **The server runs the rollover at the start of every pull** (`planCurrentWeek()`): if the week that's current in the owner's zone has no row, it plans it from every log it has. Pushes then pulls, so the first sync after Sunday midnight gets the new week. It uses the settings' `timezone`, or the server's own zone until settings first sync. (§3.2)
- **Plan rows have ids derived from the week** (`weekId(start)`, `blockId(start)`, `plannedSessionId(weekStart, key)`, `plannedItemId(session, position)`). Repeated or concurrent syncs can't make a second copy, and the phone's provisional week is the same rows as the server's, so a pull overwrites them. After a pull the phone drops any provisional rows the server's week didn't replace (`dropReplacedProvisional()`). (§3.2)
- **The phone plans a provisional week** (`planProvisionalWeek()`) on launch and when it comes back to the foreground, if it has no row for the current week. The rows have `serverSeq` 0 and never enter the outbox, since plan rows are server-owned. (§3.1, §3.2)
- **One pure planner for both** (`planWeek()` in `packages/engine`), from the stubs. Blocks default to 4 weeks, the last a deload (`config.calendar.blockWeeks`); a week outside every live block starts a new one. Week-type effects on targets arrive with the engines. (§5.1, §5.4)
- **A fixed default week until the Phase 5 scheduler** (`DEFAULT_WEEK`): Mon Legs A (PM); Tue Push A (AM) and volume climb (PM); Wed quality run (AM) and Pull A (PM); Thu easy run (AM) and Legs B (PM); Fri Push B (AM) and limit climb (PM); Sat long run (AM), lift-free; Sun Pull B (AM). It meets the hard constraints and avoids every high soft penalty. The quality run alternates threshold and intervals by week. A session whose slot is unavailable moves to the day's other slot if that one is free; `longRunDay` and `liftFreeDay` wait for the scheduler. Lift sessions whose default template was deleted are planned without exercises. (§5.4)
- **Planned item targets are the stub's prescription** minus its reasons, which become the item's `reasons` text. (§4, §5.0)

## 2026-11-02: Default templates and the template editor (#46)

- **The server seeds the six default templates at startup** (`seedTemplates()` after `seedExercises()`), so they reach every device through the normal pull, like the library. Ids are UUIDv5 of `default-template:<key>` (`defaultTemplateId()`), so every server seeds the same rows. Like the library, it never updates or undeletes an existing row, so edits and deletions survive restarts. (§3.1, §4)
- **The templates are a table in `packages/exercise-data/src/templates.ts`** (`DEFAULT_TEMPLATES`), and `DEFAULT_TEMPLATE_EXERCISES` is now derived from it. Main lifts get 3 × 6–10 (A days) or 3 × 8–12 (B days) with 150–180 s rest; accessories 2–3 × 10–20 with 60–90 s. Target RIR is 2 (1 for small isolation moves). The first two slots are `ramp` (§5.1 default). A days are heavy and B days moderate; Legs A is the only key lifting session ("heavy legs", §5.4), and the rest are support. Plank holds use the rep range as seconds (30–60) until sets can be timed. (§4, §5.1, §5.4)
- **The editor lives under Settings** (Settings → Lifting templates → `/settings/templates/<id>`), since there's no Plan tab yet (§6.9); the Settings tab stays highlighted there. It edits name, intensity, intent and each slot's sets, rep range, RIR (0–4), rest, ramp and order; exercises are added from a search of the lifting library. Every change saves at once through the outbox, like Settings. (§6)

## 2026-11-02: Engine interface and static stubs (#45)

- **`ModalityEngine<State, Intent, Prescription, Log>`** in `packages/engine/src/types.ts` has `initState(onboarding)`, `prescribe(state, intent, ctx)`, `update(state, log)` and `reviewWeek(state, logs, ctx)`, plus `modality` and `version` (`stub-1`, for `generatedBy: engine@<version>`). `EngineContext` carries everything outside the engine's state: the session's local date (the engine never reads the clock), week type, readiness (green until Phase 5), units, equipment and config. Each modality has its own intent, prescription and log types; logs are the shared row types trimmed with `Pick`, so the engine doesn't depend on Dexie or the server. (§5.0)
- **Reasons are `{ code, text }`**: a stable code (`from_setup`, `repeat_last`, `rounded`, `no_history` …) and one plain-English line. Every prescription and every lift item has at least one (property-tested). (§5.0)
- **The stubs prefill but never progress.** Lift: the template's sets, reps and RIR as written, with the load from the top working set of the last session, or else the onboarding answer, converted to the current unit and rounded to the rack; group-only slots pick the dumbbell, then band, then bodyweight option. Run: last time's distance for the same workout type, or else a share of the onboarding weekly distance (long 40%, easy and quality 30%), with a target RPE and no paces until VDOT lands. Climb: limit sessions at limit−1 to limit+1 with a 12-attempt cap, volume sessions at volume−2 to volume−1, from the onboarding grades. (§5.1–5.3)
- **Thresholds live in `ENGINE_CONFIG`** (`config.ts`) and reach the engines through the context, so per-user overrides from `settings.engineConfig` can be merged in later without touching the engines. Grade scales moved to `GRADE_SCALES` in the engine, and onboarding uses them. (§5.0, §5.3)

## 2026-11-02: Onboarding wizard (#43)

- **Onboarding answers are stored on the settings row as `onboarding`** (migration `0006_settings_onboarding`, nullable JSON), kept as entered: per main lift a recent working set (load per dumbbell, reps, RIR), one recent hard run (distance, time, RPE) plus typical weekly distance, and climbing discipline with limit and volume grades. Any part can be left out. The engines (Phases 2–4) turn these into their starting `fitness_state`; storing them on settings needs no new synced table before those engines exist. (§4, §5.0, §12 Q3–Q5)
- **The main lifts are `MAIN_LIFTS` in `packages/shared`**: dumbbell squat, bench press, RDL (stiff-legged dumbbell deadlift), seated overhead press and one-arm row, the §5.1 `e1rm_rir` compounds from the default templates (a test checks each is in one). Entered weights snap to the nearest dumbbell on the rack with `roundToLoadable`. (§5.1)
- **The wizard opens once per install, when the app starts on Today and the settings have no answers.** Finishing saves the answers (and they sync); "Skip for now" saves nothing. Either way a device-local flag (`localStorage`) stops it opening again on that device, so a second phone still gets the wizard until its first sync brings the answers. Deep links never redirect. Settings has "Start setup" / "Run setup again", which reopens it prefilled. (§5.0)
- **Step 1 is the same equipment editor as Settings**, so equipment changes save immediately; the later steps save together on Finish. E2E tests start with the device flag set (`storageState` in `e2e/playwright.config.ts`) so only `onboarding.spec.ts` sees the wizard. (§6)

## 2026-11-02: App updates move to Settings

- **The floating "Update available" bar is gone; updates live in Settings → App updates** (owner's request: the bar sat behind the tab bar on an iPhone 16 Pro Max and got in the way). **Check for updates** calls the service worker registration's `update()`, and **Reload to update** is disabled until a new build has installed and is waiting. A small dot on the Settings tab (with "update available" for screen readers) says one is ready. `registerType: "prompt"` stays, so nothing reloads without a tap. (§8)

## 2026-11-02: Settings screen (#42)

- **Settings are one row with a fixed id** (`SETTINGS_ID` in `packages/shared`), so every device edits the same row and last-write-wins keeps a single copy. Until something is changed the screen shows `defaultSettings()` (SPEC §2: lb and miles, the default inventory, every day AM and PM with gym access, the planner choosing the lift-free and long-run days, this device's time zone) and saves nothing. (§3.2, §4)
- **Every change saves at once** through the outbox, with no Save button, so settings work offline like any other write. Updates run one at a time against the latest saved row, so quick taps don't overwrite each other. A device that changes settings before its first sync overwrites the server's copy; with one owner that's acceptable. (§3.2)
- **Switching the weight unit doesn't convert the equipment**; the screen says so. The inventory is entered in the owner's unit, and converting a 5 lb rack to kg would give weights no rack has. (§2, §4)
- **The screen edits dumbbells and barbells (on/off, lightest, heaviest, step), bands (lightest first, reorderable), weekly availability (AM, PM and gym per weekday), and the lift-free and long-run days.** The optional loadable bar, plates and machine stack stay in the data model with no editor yet; they come when a gym-day template needs them. Export, backup status and the engine config viewer are later epics. (§4, §6.10)

## 2026-11-02: Loadable weights and the engine package (#41)

- **`packages/engine` starts here**, pure TypeScript with no runtime dependencies beyond `@workout-app/shared` types. ESLint bans `Date`, `fetch`, timers, `Math.random`, `node:` and other I/O imports in its source, so "no I/O, no clock reads, no randomness" is checked on every lint, not just by review. fast-check (named in §5.6) is its dev dependency for property tests. (§2, §5.0, §5.6)
- **`roundToLoadable(equipment, implement, target, rounding)`** rounds to a load the inventory can make on a dumbbell (per hand), a barbell range, loadable bar (bar plus plate pairs) or stack; `availableLoads` lists them for the load picker and `isLoadable` checks one. `nearest` breaks ties toward the lighter load (slow to increase, §5.0); `down` and `up` never cross the target and return `null` when nothing is on that side, so the engine can tell "the next step doesn't exist" and progress reps instead (§5.1). Weights are compared in thousandths, so fractional plates and steps (2.5 lb, 1.25 kg) don't drift. Bands are levels, not weights: `roundBandLevel` rounds to a band index, lightest first. (§5.1)
- **The default inventory is `DEFAULT_EQUIPMENT` in `packages/shared`**, so Settings (#42) and onboarding (#43) start from the same values the engine is tested against: dumbbells 5–120 lb in 5 lb steps, barbells 20–1200 lb in 2.5 lb steps, and four bands (Light, Medium, Heavy, Extra heavy). The 20 lb barbell minimum is a guess for the owner to correct in Settings. No loadable bar, plates or stack by default. (§2)

## 2026-11-01: Library screen (#39)

- **Personal notes are a nullable `notes` field on the `exercise` row** (migration `0005_exercise_notes`), saved through the normal outbox and synced like any edit. Seeding never overwrites an existing row (#38), so notes survive restarts and dataset bumps. Personal cues, photos and clips (§7) come later and get their own fields. (§4, §6.8)
- **Search and filters run on the device over the IndexedDB copy**, so they work offline. Search matches every typed word as a word prefix of the name or an alias (`db press` finds "Dumbbell Bench Press"). Filters are muscle (primary muscles only, so "Chest" means chest exercises), equipment and movement pattern; within a filter any chosen value matches, across filters all must. Filter options come from the exercises on the device, not a fixed list. (§6.8)
- **The search and filters live in the URL** (`/library?q=press&muscle=chest`), so Back from an exercise restores them. An exercise's page is `/library/<id>`, and the Library tab stays highlighted there. (§6)
- **Cues and common mistakes only show when an exercise has some**; the dataset has none yet. Exercise history on the detail page waits for logging (Phase 1 lift player). (§6.8)

## 2026-11-01: Images for every exercise (#38 follow-up)

- **Every imported exercise's images are converted and committed, not just the core set's** (owner's choice over fetching them from GitHub on demand or leaving them out). `pnpm --filter @workout-app/exercise-data images` now writes core images to `packages/exercise-data/media/core/` and the other 1414 to `media/other/`, same 480 px WebP at quality 75. The other set is 18 MB (13 KB average, 39 KB max), which grows the repo and Docker image by that much but keeps the server off the network. (§7)
- **The split keeps the pre-cache to the core set.** The service worker pre-caches only `media/core/` (still under the 5 MB budget); other images are cached when first viewed (#38's `CacheFirst` rule). The server serves both folders at the same `/media/exercises/<media path>`, so media paths don't say which set an image is in. Tests check each folder holds exactly its set's images and that every image is a WebP within the 40 KB per-image limit. (§7)

## 2026-11-01: Seeding the library and caching it offline (#38)

- **The server seeds the library at startup.** `seedExercises()` (`apps/server/src/seed.ts`) runs after migrations and inserts every free-exercise-db exercise the database doesn't have yet, each with a new `serverSeq`, so devices get them through the normal pull and a fresh install has the library after its first sync. It never updates or undeletes an existing row, so edits and deletions survive restarts. A future dataset bump only adds new exercises; changing existing ones would need its own migration. (§3.1, §7)
- **Library ids are UUIDv5 of `free-exercise-db:<sourceId>`** (`libraryExerciseId()` in `packages/shared`), so they're the same on every server and device, and templates (#46) can refer to an exercise before any sync. The namespace is fixed in code; changing it would re-key every exercise. (§4)
- **The server serves exercise images at `/media/exercises/<media path>`** straight from `packages/exercise-data/media/`, without a session (they're Unlicense dataset photos, like the app shell), with a one-day `Cache-Control`. Missing files are a 404, never the app shell. The server stays offline-capable: it never fetches images itself. (§7)
- **The service worker pre-caches all 304 core images** (3.5 MB) through `additionalManifestEntries` in `apps/web/vite.config.ts`, revisioned by content hash, so they're there in airplane mode from the first visit. Any other `/media/` image is cached the first time it loads (`CacheFirst`, at most 1000 entries). Non-core exercises have no image files yet. (§7)

## 2026-11-01: Core exercise set and images (#37)

- **The core set is a hand-picked list of 152 free-exercise-db ids** in `packages/exercise-data/src/core.ts`: the default templates' exercises, then dumbbell, band, bodyweight and kettlebell substitutes for each pattern (a few barbell, EZ-bar and cable ones for gym days), core work, and 24 mobility entries for warm-ups and cool-downs. 120 of the 152 are tagged dumbbell, band, bodyweight or kettlebell (most stretches have no equipment tag). Tests check every id exists and the count stays near 150. Climbing-specific exercises (hangboard, etc.) aren't in free-exercise-db and come with the climbing epics. (§5.1, §7)
- **The default templates' exercises are chosen here** (`DEFAULT_TEMPLATE_EXERCISES`), so "covers every default template exercise" is testable before #46 adds sets, reps, RIR and rest. Push/Pull/Legs A and B, six exercises each, all dumbbell or bodyweight apart from a band pull-apart and the goblet squat (tagged kettlebell upstream, done with a dumbbell). #46 builds the templates from this list. (§5.1)
- **Images are 480 px wide WebP at quality 75, committed under `packages/exercise-data/media/`.** `pnpm --filter @workout-app/exercise-data images` (sharp, owner-approved dev dependency) downloads each core image from the pinned commit, converts it and deletes images no longer in the set. Committing the output means builds, CI and Docker never need the network or sharp. Upstream JPEGs average 55 KB at 850 px. (§7)
- **Size budget: 40 KB per image and 5 MB for the whole core set** (`CORE_IMAGE_BUDGET`), enforced by tests. The set is pre-cached on the phone (#38), so it has to stay well under iOS's storage eviction risk. Today it's 304 images, 3.5 MB in total, 12 KB on average and 34 KB at most. (§7)
- **Every exercise's media path now points at the WebP** (`Dumbbell_Bench_Press/0.webp`, relative to the media root), including non-core ones, which have no file yet. How the server serves those on demand is #38's call. (§7)

## 2026-11-01: free-exercise-db import (#36)

- **The dataset is vendored, pinned and hash-checked.** `packages/exercise-data/data/free-exercise-db/` holds upstream's `dist/exercises.json` and `LICENSE.md` from commit `f00c92c` (2026-09-27), exactly as published; `source.json` records the commit and each file's SHA-256. `pnpm --filter @workout-app/exercise-data dataset` re-downloads that commit and fails if a byte differs, and a test checks the vendored files against the hashes. The script only runs at dev time; the app never fetches from GitHub. Prettier skips the folder so the bytes stay upstream's. (§7)
- **Mapping happens in code, not in a generated file.** `loadFreeExerciseDb()` validates the vendored JSON against upstream's schema (zod) and maps each entry with `mapExercise()`, so a mapping change is a reviewable code diff and there is no second 1 MB file to keep in sync. The package is Node-only (it reads the file with `fs`); clients get exercises through sync (#38). (§4, §7)
- **Cardio entries (14: treadmill, bikes, rowers, stair machines) aren't imported.** Runs are `run_log`s with their own workout content (§7), and cardio machines aren't in the plan. Everything else, 862 exercises, is imported; curating the ~150 core ones is #37. (§4, §7)
- **Derived fields use simple, tested rules.** Upstream has no aliases, movement patterns, stress tags or substitution groups:
  - `movementPattern`: one of `MOVEMENT_PATTERNS` (squat, lunge, hinge, horizontal/vertical push and pull, carry, olympic, jump, curl, triceps_extension, raise, fly, leg_extension, leg_curl, calf_raise, shrug, core, stretch), from name keywords, category and primary muscle, first match wins. About 10% of lifts (odd strongman and rotation moves) get none.
  - `stressTags`: the pattern's regions plus each primary muscle's region (quads → knee, forearms → wrist, …), in `STRESS_TAGS` order.
  - `substitutionGroup`: `<pattern>:<first primary muscle>`, e.g. `horizontal_push:chest`, falling back to the mechanic (`compound:quadriceps`).
  - `progressionModel`: `e1rm_rir` for compound main patterns with free weights (barbell, dumbbell, kettlebell, EZ bar), else `double_progression` with an 8–12 rep range; none for stretches. `increment` stays null, meaning the equipment's default step (§5.1).
  - `aliases`: abbreviations people type (DB, BB, KB, RDL, OHP). `unilateral` from names like one-arm, single-leg, lunge and split squat. `cues` and `commonMistakes` start empty.
    (§4, §5.1, §5.5)
- **Vocabulary is snake_case:** muscles as upstream names them (`lower back` → `lower_back`) and equipment as `EQUIPMENT` (`body only` → `bodyweight`, `e-z curl bar` → `ez_bar`). (§4)
- **Every exercise and every image carries `source: free-exercise-db@<commit>` and `license: Unlicense`**, plus `sourceId` (upstream's id). Image `path`s are upstream's (`3_4_Sit-Up/0.jpg`) until the image pipeline (#37) converts them to WebP. (§7)

## 2026-11-01: Navigation shell (#34)

- **React Router in declarative ("library") mode** (`react-router`, owner-approved on the roadmap): `BrowserRouter` in `main.tsx` and `<Routes>` in `src/Navigation.tsx`. Data mode's loaders and actions aren't needed, since screens read Dexie through live queries and never wait on the network. (§2, §6)
- **Five tabs with real URLs:** Today `/`, Week `/week`, Log `/log`, Library `/library`, Settings `/settings`. Any other path redirects to Today. Deep links work offline because the service worker already answers every navigation with `index.html` (`navigateFallback`), and online the server's SPA fallback does the same. (§6, §8)
- **The tab bar is fixed to the bottom**, inside a `Tabs` navigation landmark and outside `main`, sized to `min-h-tap` and padded for the home indicator, with each tab shown as an icon plus a label. The icons are inline SVG, so no icon library. The current tab is marked with `aria-current="page"` and the accent color, each screen has its own `h1` and document title, and switching tabs scrolls to the top. (§6)
- **The app header (sync chip, unsynced warning, sign-in) appears on every tab.** A sync 401 has to be able to ask for the password anywhere. The Projects placeholder stays on Today, and "Import unsynced data" moves to Settings until #42 builds that screen. (§3.2, §3.4)

## 2026-11-01: Accessible base components (#33)

- **Radix primitives, one package each:** `@radix-ui/react-dialog` (bottom sheet), `@radix-ui/react-toggle-group` (chip group) and `@radix-ui/react-toast` (toast), rather than the `radix-ui` bundle of every primitive. They bring focus trapping, roving focus, live-region announcements and Escape handling that we'd otherwise hand-roll. Styled with the #32 theme tokens; no shadcn copy-in or class-merging library. (§2, §6)
- **The stepper and skeleton are our own.** Radix has no number-field or skeleton primitive. The stepper's number is an ARIA `spinbutton` (arrow keys step, Home/End jump to the limits, a typed value commits on Enter or blur and is clamped, not snapped to the step); its − and + buttons are named after the label ("Increase Weight"). A skeleton is `aria-hidden`; `Loading` wraps a screen's skeletons and announces one label. (§6)
- **Single-select chips can't be cleared by tapping again.** Radix clears a single toggle group when the selected item is pressed; for pickers like RIR or grade that's an accidental tap, so it's ignored. Selected chips use the accent color, or the modality's color (`selected` in `src/modality.ts`). (§6)
- **Toasts sit at the top** of the screen, clear of the thumb, the bottom tabs (#34) and sheets, and are swiped up to dismiss. They last 5 s by default and take at most one action (e.g. Undo), with `altText` for screen readers. `ToastProvider` wraps the app in `main.tsx`; screens call `useToast()`.
- **Component tests run in jsdom with Testing Library** (dev dependencies `jsdom`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`). Only files with a `// @vitest-environment jsdom` docblock use it; the rest stay in Node. Tests query by role and name, so they check what a screen reader gets.

## 2026-11-01: Tailwind and dark theme (#32)

- **Tailwind CSS v4 through `@tailwindcss/vite`** (dev dependencies `tailwindcss` and `@tailwindcss/vite`, SPEC §2). v4 is configured in CSS, so there is no `tailwind.config.js` or PostCSS setup; its native engine ships as prebuilt platform packages and needs no `allowBuilds` entry. (§2)
- **All theme tokens live in the `@theme` block of `apps/web/src/index.css`:** surfaces (`bg`, `surface`, `surface-raised`, `border`), text (`fg`, `fg-muted`), `accent`, `danger`, `warning`, one color per modality and `--spacing-tap`. Components use only these tokens (`bg-surface`, `text-climb`, `min-h-tap`), not Tailwind's palette. `bg` (`#111827`) is also the `theme-color` in `index.html` and the manifest colors; `theme.test.ts` keeps them equal. (§6)
- **Modality colors:** lifting orange (`#fb923c`), running sky blue (`#38bdf8`), climbing green (`#4ade80`), mobility violet (`#c084fc`). `src/modality.ts` maps each modality to its label and class names, so screens pick a modality's color from one place and a new modality fails typecheck until it has one. (§6)
- **Dark only for now.** `color-scheme: dark` and no light theme or toggle; the spec says dark by default and nothing needs light yet. (§6)
- **Tap targets are at least 48 px** (`--spacing-tap: 3rem`), above Apple's 44 pt minimum, for use mid-set with chalky or sweaty hands. The base layer applies it to every button and form control. (§6)
- **Tabular numerals app-wide** (`font-variant-numeric: tabular-nums` on `body`), with the system font stack, so nothing is downloaded and weights and paces line up. (§6)

## 2026-11-01: Unsynced-data safety net (#30)

- **"N unsynced sessions" counts distinct training sessions** with a queued or rejected write: a `session_log` op, or a `set_log`, `run_log` or `ascent` op whose `sessionLogId` points at it. Until the logging screens exist, other queued writes (like Projects) show as "N unsynced changes", and rejected ops get their own count. The warning is hidden while a sync is running, so an ordinary online write doesn't flash it. (§3.4)
- **The export file is the push format.** `{ format: "workout-app/unsynced", version: 1, exportedAt, ops, rejected }`, where `ops` are the outbox's ops, oldest first, with their original `opId`s; the envelope's schema is `unsyncedExportSchema` in `packages/shared`. Since the server dedupes on `opId`, importing a file whose ops already synced (from this or another device) changes nothing. Rejected ops are in the file for reference only, since sending them again would fail the same way. (§3.2, §3.4)
- **Import is in the web app, not a server endpoint.** "Import unsynced data" queues the file's ops in that device's outbox and syncs, so it works offline, uses the normal session and batching, and needs no new route. It writes a row locally only when the device doesn't have it, since an existing row may be newer than the file. The control sits at the bottom of the page until the Settings screen (#42) gives it a home.
- **The download is a plain `<a download>` of a JSON blob.** No Web Share API for now; whether iOS saves it to Files from the installed app is a step in `docs/IPHONE-CHECKLIST.md`.

## 2026-10-31: Client sync engine (#28)

- **One Dexie database, `workout-app`, mirrors every synced table** under its entity name, plus `outbox`, `rejected` and `meta` (the pull cursor). A write puts the row and its outbox op in one transaction and returns; sync runs in the background afterwards, so logging never waits on the network. A new row has `serverSeq: 0` until it comes back from a pull. (§3.1)
- **A sync pushes the whole outbox, oldest first, then pulls from the stored cursor until `hasMore` is false.** An op leaves the outbox only once the server answers `applied` or `duplicate`. Offline, a 401 or a server error stops the run and leaves the outbox untouched. Overlapping triggers share one run, plus one follow-up. (§3.2)
- **Rejected ops move to a `rejected` table** instead of being dropped or retried forever. Retrying can't succeed and would show "pending" indefinitely; keeping them means #30 can export them.
- **A pull doesn't overwrite a row that still has a queued op.** The queued write reaches the server later, wins there, and comes back in a later pull.
- **Triggers:** app open, returning to the foreground, the `online` event, after every local write, after sign-in, and tapping the status chip. `syncSoon()` is the hook for workout completion (#55). (§3.2)
- **Status chip:** `Synced`, `N pending`, `Offline`, `Sign in to sync` and `Sync failed`, with the pending count added when offline or signed out. A sync 401 also shows the sign-in form. (§3.2)
- **The spike is gone.** `/api/spike`, the `spike_note` table (migration `0004`) and the `workout-app-spike` IndexedDB store are deleted; their notes were test data. A placeholder climbing **Projects** list exercises sync in the UI and the E2E until the real screens land (#58).
- **`fake-indexeddb` (dev only)** runs Dexie in the web package's Vitest tests.

## 2026-10-31: Windows PC as the interim host (#23)

- **The owner's Windows PC hosts the app until an always-on Linux box exists**, with Docker Desktop and Tailscale for Windows (`docs/DEPLOY.md`, "Windows host"). This answers §12 Q1 for now; the MacBook was only for the iPhone check. (§8, §12 Q1)
- **Accepted cost: downtime after forced restarts.** Docker Desktop starts only after a Windows sign-in, so a Windows Update restart takes the app down until the owner signs in. No data is lost: the phone keeps logging offline, SQLite (WAL) keeps every acknowledged write, and unacknowledged ones are still in the outbox. Checked by `docker kill`-ing the container after a write: the row was there after restart. (§3.1, §8)
- **Name the Tailscale machine after the app, not the hardware** (e.g. `workout`). A move to new hardware is then a database restore plus giving the new machine the same name, so the URL, and with it the phone's installed app and local data, survives.
- **One backup one-liner for bash and PowerShell.** It builds the file name in JavaScript and avoids shell-specific quoting.

## 2026-10-31: iPhone check passed (#24)

- **The offline design works on a real iPhone.** The owner ran every step in `docs/IPHONE-CHECKLIST.md`: install from Safari over HTTPS, launch and write a note in airplane mode, relaunch, reconnect, and see the note on the laptop exactly once. All passed, so SPEC §3.3 and §3.4 hold and Phase 1 can build on the Dexie outbox and service worker. Results are on #24. (§3.3, §3.4, §9)
- **MacBook as the temporary Phase 0 host.** It runs the app in Docker Desktop with `tailscale serve --bg 3000`. That's fine for testing, but the phone can't sync while the Mac sleeps, so it isn't the permanent host. §12 Q1 and #23 stay open until the always-on box exists. (§8, §12 Q1)

## 2026-10-31: Core schema (#26)

- **Zod schemas in `packages/shared` are the row contract.** Server and web import the types from `@workout-app/shared`; the Drizzle tables in `apps/server/src/schema.ts` mirror them, and `schema.test.ts` fails (at compile time and at runtime) if a table's row type or columns drift from its zod schema. Hand-written, so no `drizzle-zod` dependency. (§2, §4)
- **Workspace packages resolve to TypeScript source in dev.** The `@workout-app/source` export condition (set in `tsconfig.base.json`, Vite, Vitest and `tsx watch`) points at `src/`; builds and production use `dist/`. The server imports only types from shared, so `drizzle-kit` and the built server don't load it at runtime.
- **UUIDv7 ids from `uuid`'s `v7()`**, via `newId()`, as approved on the roadmap. (§3.2)
- **Every synced table has `id`, `user_id`, `created_at`, `updated_at`, `deleted_at` and `server_seq`, with `server_seq` indexed** for pull-since queries. Timestamps are epoch milliseconds (UTC); training dates are ISO `YYYY-MM-DD` text, stored next to a timezone where a log needs one. (§3.2, §4)
- **Weights are a value and a unit.** `set_log` has `load_value` + `load_unit` columns; nested weights (exercise increment, goal loads) are `{ value, unit }` JSON. (§4)
- **No foreign keys; parent ids are indexed.** Rows arrive through sync ops in any order and deletes are tombstones, so an FK failure would wedge the outbox. Referential checks belong in the sync endpoints (#27). (§3.2)
- **Nested data is JSON text** (equipment, availability, template slots, planned-item targets, run splits, exercise media). It's always read and written with its row, and SQLite's JSON functions can still query it.
- **`op_receipt` is server-only**, keyed by op id, not a synced entity. (§3.2)
- **`spike_note` and `/api/spike` stay until the iPhone check (#24) has run.** The checklist and the offline E2E test use them; the client sync engine (#28) replaces both and drops the table.
- **`readiness_checkin`, `fitness_state` and `engine_decision` are deferred** to the epics that first write them; #26 covers the Phase 1 logging entities. (§4)

## 2026-10-31: Deploy runbook and iPhone checklist (#23, #24)

- **Tailscale runs on the host, not as a sidecar container.** `tailscale serve --bg 3000` proxies HTTPS on :443 to the existing `127.0.0.1:3000` port, so `compose.yaml` doesn't change and the tailnet node outlives app rebuilds. The server's key expiry is disabled so it doesn't fall off the tailnet after 180 days. (§3.3, §8)
- **No change needed for CSRF behind Serve.** Serve keeps the `Host` header but the app sees plain HTTP, so `Origin` (`https://…`) doesn't match the request URL. Hono's `csrf()` only checks form-type bodies and accepts a same-origin `Sec-Fetch-Site`, and the app posts JSON, so sign-in works; checked with curl using Serve's headers. (§8)
- **Manual `VACUUM INTO` backups until the nightly job exists.** `docs/DEPLOY.md` gives a one-liner that runs in the running container, plus a restore that deletes the old `-wal`/`-shm` files. Both were tested against the Compose stack. (§8)
- **The iPhone checklist lives in `docs/IPHONE-CHECKLIST.md`**, with a results template for the issue, so later phases can add their per-release items from §10.
- **Host choice is still open (§12 Q1).** It gets its own entry when the owner picks the box.

## 2026-10-31: Single-user sign-in (#29)

- **Password only, one account.** A single `account` row (id 1) holds the password hash. Passkeys (also allowed by §8) can come later; a password is enough behind Tailscale and needs no extra dependency. (§8)
- **Node's built-in `crypto.argon2` (argon2id), no new dependency.** Node 24 ships it. Parameters are OWASP's baseline (19 MiB, 2 passes, 1 lane), stored in a PHC string so they can be raised later without breaking old hashes. (§2, §8)
- **Password is set with a CLI, not a setup page.** `node dist/set-password.js` prompts (or reads stdin) and writes the hash to the database, so no secret lives in git, env files or the image, and there's no unauthenticated "first visitor sets the password" window. Setting it signs out every session. (§8)
- **Opaque session tokens, stored hashed.** The cookie holds 32 random bytes; the `auth_session` table stores only their SHA-256, so a copy of the database can't be used to sign in. Sessions last 90 days and slide forward, but the row and cookie are only rewritten once a day has passed, not on every request. Logout deletes the row. (§8)
- **Cookie is HttpOnly, Secure, SameSite=Lax.** Secure is on by default; `COOKIE_SECURE=false` exists for plain-HTTP testing (WebKit drops Secure cookies on `http://127.0.0.1`, so the E2E server sets it). Hono's `csrf()` also rejects cross-origin form posts to `/api/*`. (§8)
- **Login rate limit is in memory: 5 failures per 15 minutes, global.** One user and one process, so a per-IP or persistent limiter adds nothing; a restart clears it. Over the limit, login returns 429 with `Retry-After`, even for the right password. (§8)
- **Signed-out writes stay local.** The UI always shows the local notes; a 401 on push keeps the outbox entry, and signing in triggers a sync. Offline, the app shows "Offline" instead of the sign-in form. The "Sign in to sync" chip waits for the sync engine (#28). (§3.2, §8)
- **E2E uses a temp-file database instead of `:memory:`**, so `set-password.js` can set the test password before the server starts. (§10)

## 2026-10-31: Playwright E2E (#22)

- **`@playwright/test` `~1.64.1` in its own `e2e/` workspace package.** Playwright is named in §10. A separate package keeps it out of the Vitest projects (`apps/*`, `packages/*`) and gives it its own tsconfig, while `pnpm typecheck` and `pnpm lint` still cover it. (§10)
- **Tests run against the production build.** The Playwright `webServer` starts the built server on :4173 with `DATABASE_PATH=:memory:`, so the real service worker and precache are exercised and every run starts with an empty database. (§10)
- **Chromium and WebKit, both at 390×844.** The offline test waits for the service worker to control the page, goes offline with `context.setOffline`, reloads from the precache, writes a spike note, reloads again to check the outbox survives, then reconnects and relies on the `online` event (no "Sync now" click) to push. It checks that the server holds the note exactly once and saves offline and synced screenshots. (§10)
- **E2E runs in the existing `Lint, test and build` job**, after `build`, so the required check name doesn't change. Browsers are installed with `--with-deps` on each run (not cached yet), and `e2e/test-results/` is uploaded as the `e2e-results` artifact. Job timeout raised from 15 to 20 minutes. (§10)
- **The spike test goes when the spike does.** When the spike UI is replaced in Epic B, this test becomes the real outbox test; the Playwright setup and offline-load steps carry into the infra template. (§10)

## 2026-10-31: Offline write spike (#21)

- **Throwaway `spike_note` table and `/api/spike` routes.** They prove the offline write path end to end before the real sync protocol (#27/#28) exists. The core schema (#26) should add a migration that drops `spike_note`, and Epic B replaces the routes and `apps/web/src/spike-db.ts`. (§3.2, §4)
- **Idempotency is a unique `op_id`.** The client generates the op ID and the note ID (UUIDs). The server inserts with `ON CONFLICT DO NOTHING` and returns `duplicate: true` on a retry, so a lost response can be retried safely. This is the same shape §3.2 uses for the real outbox. (§3.2)
- **Dexie `^4.4.7` on the client, zod `^4.6.7` on the server.** Both come from §2. The note and its outbox entry are written in one Dexie transaction; the outbox is pushed oldest first, stops at the first failure, and an entry is removed only after the server acknowledges it. Pushes run on load, on `online`, when the tab becomes visible, and from a "Sync now" button. (§2, §3.2)
- **`createApp(db)` instead of a module-level app.** The server now opens and migrates the database before building routes, so tests pass an in-memory database. (§10)

## 2026-10-31: SQLite and Drizzle on the server (#20)

- **better-sqlite3 `^13.0.3` + drizzle-orm `~0.45.4` + drizzle-kit `~0.31.11`.** These come from §2. Drizzle stays on the stable 0.45 line rather than the 1.0 betas. better-sqlite3 13 bundles prebuilt binaries for linux (glibc and musl), macOS and Windows on x64 and arm64, and has no install script. So nothing is compiled, and it does **not** need an `allowBuilds` entry, despite what the issue suggested. `@types/better-sqlite3` provides its types. (§2)
- **`src/db.ts`: `openDb(path)` + `runMigrations(db)`.** The path comes from `DATABASE_PATH`: `data/app.db` relative to the server in dev, `/data/app.db` (the Compose volume) in Docker, and `:memory:` in tests. Connections use WAL, `foreign_keys = ON` and a 5 s busy timeout. Migrations are drizzle-kit SQL files in `apps/server/drizzle/`, applied in one transaction on every start; a failure rolls back and the server doesn't start. (§2, §8)
- **Pre-migration backup with `VACUUM INTO`.** This happens only when the file already has tables and at least one migration is pending. The copy goes to `<db dir>/backups/<name>-pre-migrate-<timestamp>.db` and is a consistent snapshot even in WAL mode. Old copies aren't pruned yet; the nightly backup job (§8) will own retention. (§8)
- **Schema starts empty.** `src/schema.ts` and an empty migration journal are committed. Real tables arrive with the core schema (#26), so this task adds no throwaway table. Migration tests build their own fixture migrations: fresh DB, existing DB, backup, rollback. (§4, §10)

## 2026-10-31: Installable PWA (#19)

- **vite-plugin-pwa `~2.0.0` in `generateSW` mode, with `workbox-window` as its peer.** This is the §2 choice. Workbox precaches the built shell (JS, CSS, HTML, icons, manifest) and answers navigations with `index.html`, so deep links work offline; `/api/*` and `/healthz` are never served from the cache. 2.0.0 had been out for four weeks; its only breaking change is the peer range for `@vite-pwa/assets-generator`, which isn't used here. (§2, §3.4)
- **`registerType: "prompt"`, never `autoUpdate`.** A new build installs in the background and waits. The "Update available" bar lets the user pick Reload or Later, so an update can't reload the page mid-workout. (§8)
- **Icons are committed PNGs from one `icon.svg`.** They come in 64, 192 and 512 px, plus a 180 px apple-touch-icon. The 512 px icon doubles as the maskable one, since the artwork sits inside the safe zone. They were rendered once by hand, so the build has no image dependency; `@vite-pwa/assets-generator` (sharp) can replace this if icons start changing often. (§7)
- **`navigator.storage.persist()` on every start**, skipped when storage is already persisted. The result isn't shown anywhere yet; the unsynced-data warning (#30) is where it will matter. (§3.4)
- **Installability is checked with Chrome's own installability check (the one DevTools shows), not Lighthouse.** Lighthouse 12 removed its PWA category, so there is no Lighthouse PWA audit left to run. (§10)

## 2026-10-31: Docker Compose packaging (#18)

- **One image, two stages, on `node:24.22.2-slim`.** The build stage installs pnpm with npm, runs `pnpm install --frozen-lockfile` and `pnpm build`, then `pnpm deploy --prod` copies the server with production deps only. The runtime stage holds that, the server `dist` and the web `dist`. No pnpm, TypeScript or dev deps ship (335 MB, most of it the Node base image). The Node tag matches `node@runtime` in the lockfile, so the container runs the same Node as dev and CI. Debian slim over Alpine: glibc gets the standard prebuilt binaries for native modules like better-sqlite3 (#20). (§2, §8)
- **Bind `0.0.0.0` in the container, publish on `127.0.0.1` only.** Inside a container the server has to listen on all interfaces for Docker to forward to it; `compose.yaml` publishes `127.0.0.1:${PORT:-3000}:3000`, so the host stays localhost-only per §8. Host networking was the alternative, but it shares the host's whole network stack with the container and works differently on Docker Desktop. (§8)
- **Runs as `node`, with `init: true` and a built-in healthcheck.** The image runs as the unprivileged `node` user. Compose's `init` adds tini so `docker compose down` stops the container straight away instead of waiting out the 10 s kill timeout. The `/healthz` healthcheck lives in the `Dockerfile` and uses Node's `fetch`, since the slim image has no curl. (§8)
- **Data in a named volume at `/data`.** It is ready for the SQLite file (#20) and survives `docker compose down`. Backups (§8) will read from it. (§8)
- **CI builds both architectures on native runners.** A `Docker image` job runs on `ubuntu-24.04` and `ubuntu-24.04-arm` (free for public repos) instead of emulating arm64 with QEMU, which would make native-module builds slow. Each run builds the image, starts it and checks `/healthz` and the web app. Nothing is pushed to a registry until a host exists (#23). It uses `docker/setup-buildx-action@v4` and `docker/build-push-action@v7`, with layers cached per architecture in the GitHub Actions cache. (§8, §10)

## 2026-10-30: CI on pull requests (#7)

- **One GitHub Actions job on `ubuntu-latest`.** It runs on PRs to `main` and pushes to `main`: frozen-lockfile install, then `lint`, `format:check`, `typecheck`, `test`, `build`, the same commands as local dev. One job keeps a single required check (`Lint, test and build`) for the `protect-main` ruleset; the steps are cheap enough that splitting them into parallel jobs isn't worth the extra installs yet. No arm64 or macOS matrix until something platform-specific (better-sqlite3) lands. (§2, §10)
- **Node comes from `devEngines.runtime`, not `actions/setup-node`.** `pnpm/action-setup@v6` installs the pnpm 12 standalone binary from `packageManager`, and `pnpm install` downloads the pinned Node, so CI runs the exact Node in the lockfile. `pnpm/setup` (installs pnpm and the runtime in one step) was considered; it is newer, and the older action already covers this. The pnpm store is cached on the lockfile hash. (§2)
- **Least privilege.** The workflow token is read-only (`contents: read`), and a newer push to the same branch cancels the older run. Actions are pinned to major tags from GitHub and the pnpm org. (§10)

## 2026-10-30: Test runner (#6)

- **Vitest for unit and integration tests.** SPEC §5.6 and §10 call for table-driven, property (fast-check) and simulation tests but don't name a runner. Vitest is the standard for Vite projects: it reuses each package's Vite config and TypeScript handling, so there is no separate Babel or ts-jest setup, and it runs the same way for the server, the web app and the future `packages/*`. Jest was the alternative; it needs its own TypeScript and ESM transform. Playwright stays the E2E tool per §10. (§5.6, §10)
- **One root config with per-package projects.** `vitest.config.js` treats every folder in `apps/*` and `packages/*` as a project, so `pnpm test` is one run with one report and new packages are picked up automatically. Pinned `~5.0.5`. (§10)
- **Server routes split into `app.ts`.** `index.ts` only starts the listener, so tests exercise the real Hono app with `app.request()` and no open port. `tsconfig.build.json` excludes tests from the build. (§10)

## 2026-10-30: Linting and formatting (#5)

- **ESLint 10 + typescript-eslint, with Prettier for formatting.** The standard pairing for a React + TypeScript + Vite project, and what the TypeScript 6.0 pin was made for. One root `eslint.config.js` covers every package: `@eslint/js` recommended, typescript-eslint `recommendedTypeChecked` (catches floating promises and unsafe `any`, which matter for sync and engine code), and `eslint-plugin-react-hooks` + `eslint-plugin-react-refresh` for `apps/web`. Biome (one faster tool for both) was considered and rejected: its type-aware linting is newer and narrower than typescript-eslint's, and the React rules here come from the React team's own plugin. (§2, §10)
- **Prettier defaults, no style rules in ESLint.** `.prettierrc.json` is empty so editors pick Prettier up; the lockfile is ignored. None of the configs used enable formatting rules, so `eslint-config-prettier` isn't needed. (§10)
- **ESLint pinned `~10.13.0`.** 10.14.0 came out the day this landed; take it once it has settled. (§10)

## 2026-10-30: pnpm installs the Node runtime

**Decision:** pin Node in `devEngines.runtime` (`24`, `onFail: download`) so `pnpm install` fetches it into `node_modules` and records the exact version and per-platform checksums in the lockfile. Every `pnpm` script then runs on that Node. A pnpm without a system Node (standalone installer) failed `pnpm dev` with `exec: node: not found`; this removes the separate Node install step and keeps the version identical on the laptop, the host and CI. `.nvmrc` and `engines` stay for editors and tools that run outside pnpm. (§2)

## 2026-10-30: Hello world scaffold toolchain (#4)

- **Node 24 LTS (Krypton), not 26.** Node 26 only entered LTS on 2026-10-28; 24 is the mature LTS and native modules like better-sqlite3 reliably ship prebuilds for it. Pinned in `.nvmrc` and `engines`. Revisit in 2027. (§2)
- **pnpm 12, pinned via `packageManager`.** Current major. Dependency build scripts are off by default; `esbuild` (via `tsx`) is explicitly denied in `allowBuilds` because it ships its binary as an optional dependency and doesn't need its postinstall. (§2)
- **TypeScript 6.0, not 7.** TS 7 (the native port) is `latest`, but typescript-eslint, needed for #5, supports only `<6.1.0`. Pinned to `~6.0.3`; move to 7 once the lint toolchain supports it. (§2, §10)
- **Minimal skeleton.** Only `apps/web` (React + Vite) and `apps/server` (Hono, `/healthz`, serves the built client) exist. Tailwind, Dexie, vite-plugin-pwa, SQLite/Drizzle and the `packages/*` libraries arrive with the first task that needs them, per the §2 stack. The server binds `127.0.0.1` by default. (§2, §8)

## 2026-10-30: Platform and stack (#3)

**Decision:** an installable PWA (iPhone at the gym, laptop browser at home) backed by a self-hosted Node server, using the stack in SPEC §2. Approved by the owner with the spec. (§2, §3.4, §8)

Options considered:

- **PWA + self-hosted Node/SQLite (chosen).** One TypeScript codebase for client, server and engine, so the engine runs offline on the phone and authoritatively on the server. Works on iPhone and laptop from one build. No App Store or Apple developer fee; deploys like any other homelab service. Costs: iOS PWA limits (no Background Sync, no HealthKit or Bluetooth, possible storage eviction, unreliable timers when the screen is locked), mitigated per §3.4 and §11. Offline needs HTTPS, hence Tailscale Serve.
- **Native iOS (Swift/SwiftUI).** Best device integration: HealthKit, background GPS, reliable timers and notifications. Rejected: iPhone only (the laptop view needs a second client), App Store/TestFlight distribution or re-signing sideloaded builds, and the engine would have to be written twice or run server-side only, which breaks offline adaptation. HealthKit and live wearables are v1 non-goals anyway.
- **React Native / Expo.** Shares TypeScript with the server and reaches native APIs. Rejected for v1: still needs iOS signing and distribution, adds a mobile build toolchain, and the laptop view needs react-native-web or a separate app. Revisit if HealthKit or in-app GPS recording becomes a goal.
- **Storage within the chosen option:** SQLite over Postgres. Single user, one file to back up, light enough for a Pi-class host.

## 2026-10-30: Spec review (Draft v1 → v2)

- **Stack approved.** The stack in SPEC §2 is approved. Anything outside the spec still needs owner sign-off.
- **Dumbbell-first equipment.** The owner mostly trains with dumbbells: 5–120 lb in 5 lb steps. The original fixed 10 lb barbell list was replaced by the barbell range on #230. Barbell, cable and machine movements default to dumbbell or band variants. Loads progress by reps, sets or tempo when the next dumbbell step is too large or doesn't exist. (§2, §5.1)
- **One global block calendar.** It covers all modalities so the owner doesn't juggle separate rhythms. Early and reactive deloads move it for everything, and race mode owns it while active. Views can drill into one modality. (§2, §5.1, §5.4, §6)
- **Weekly rollover is Sunday night, local time.** The server generates next week on the first sync after rollover. Until then, the phone runs a provisional plan. (§3.2)
- **Running volume is tracked in miles.** The long-run cap stays a time limit. (§2, §5.2)
- **No warm-start importer.** The owner has no spreadsheet (he used a lifting app). Onboarding collects working weights instead. (§12 Q6)
- **Double progression adds load only at RIR ≥ target.** v1 said "at or below", which rewarded grinding. (§5.1)
- **Increment and cut rules apply to `double_progression` only.** `e1rm_rir` progresses through its e1RM update alone. A miss holds the load at the next exposure in both models, overriding the block's RIR step. (§5.1, §5.6)
- **Pain flags use one region list.** It's shared with `stress_tags`, with a severity ladder: 1–3 freezes progression, 4+ swaps or excludes the exercise. Running and climbing get their own responses. (§4, §5.1–5.5)
- **Plan ownership.** The server owns plan rows. Offline changes on the phone are client-owned `plan_override` rows that the server validates and supersedes. (§3.1, §3.2, §4)
- **Sync LWW is ordered by server receipt** (`server_seq`), not client clocks. (§2, §3.2)
- **Readiness thresholds.** Readiness is a composite z-score: green ≥ −0.5, yellow down to −1.5, red below that. Engines treat readiness as green until the check-in ships in Phase 5. (§5.5)
- **Templates carry intensity class and intent**, which the scheduler needs. (§4, §5.4)
- **AM and PM slots satisfy the 6-hour gap.** The "one light day" rule is now a hard constraint. (§5.4)

## 2026-10-31: Sync endpoints (#27)

- **Ops carry whole rows.** An `upsert` sends the full row except `userId` and `serverSeq`, which the server fills in. A `delete` sends `{id, deletedAt}`. Last-write-wins per record replaces the whole row anyway, so field-level patches would add complexity for nothing. The first write's `createdAt` is kept. (§3.2)
- **One global `sync_counter`.** Every accepted write takes the next number from a single counter, so the pull cursor is one integer across every table and pages never skip or repeat a row. `MAX(server_seq)` across tables would avoid the table, but purging old tombstones later could hand out a number twice. (§3.2)
- **Bad ops are rejected one at a time.** An invalid op gets `rejected` with the error and no receipt, and the rest of the batch still applies, so one bad op can't block the outbox behind it. The client sync engine (#28) decides what to do with rejected ops. Only a malformed envelope (no ops, a bad `opId`, more than 500 ops) fails the whole request. (§3.2)
- **Deletes follow last-write-wins too.** A later upsert of a tombstoned row brings it back, as §3.2 says. A delete of a row the server never had is applied as a no-op.
- **The push response's cursor is informational.** It's the server's latest `serverSeq`. Clients keep pulling from their own cursor, since jumping to it would skip other clients' writes.
- **Not done yet: engine re-runs and plan ownership.** §3.2 has push re-run the engine and validate `plan_override` ops, and treats plan rows as server-owned. There's no engine yet, so for now every entity is accepted as a plain row. Enforcing plan ownership comes with the engine epics. (§3.1, §3.2)
- **The server now imports `@workout-app/shared` at runtime**, not just its types. `pnpm deploy` already copies the package's `dist`, so the Docker image needs no change.

## 2026-11-11: Default week from the owner's training program

- **The default week follows the owner's program.** Mon Push A + easy run, Tue Pull A + limit climb, Wed Legs A, Thu rest, Fri quality run + Push B, Sat Pull B + volume climb, Sun long run + Legs B. Still 6 lifts, 3 runs and 2 climbs. The owner chose to pair each climb with a Pull day and put Legs B after the long run. (§5.1, §5.4)
- **Hip work is preventative and lives in the lift templates.** Hip session 1 is folded into Legs A, hip session 2 into Push B, and Legs B is the hip-focused session. Boxing is left out. Holds are logged as reps (seconds) until timed sets exist. (§5.1)
- **Exercise substitutions.** free-exercise-db has no Bulgarian split squat, dumbbell single-leg RDL, side plank, donkey kick, runner stretch, hip hike or hip airplane. The templates use Split Squat with Dumbbells, Kettlebell One-Legged Deadlift (done with a dumbbell), Side Bridge, Glute Kickback and Kneeling Hip Flexor, and drop the last two. Onboarding's main lifts follow the templates.
- **Mobility exercises can sit in lift templates.** The planner, lift player and template editor accept `lift` and `mobility` exercises.
- **Unedited default templates are upgraded.** On startup the server replaces a default template that exactly matches an earlier default version (`PREVIOUS_DEFAULT_TEMPLATES`) and gives it a new `serverSeq`. Edited or deleted templates are left alone. Already-generated weeks keep their plan.
- **Follow-ups.** Mixed V-scale and YDS climbing (#119), warm-ups (#121) and stretches (#122).

## 2026-11-16: Discarding a started session (#114)

- **Discard deletes what was logged.** Discard workout (lift) and Discard session (climb) tombstone the session's `session_log` and its `set_log`s or ascents, and sync the deletes. The planned session reads as not started again, and logging again revives the same log id (deletes follow last-write-wins). Climb projects the discarded ascents touched are recounted.
- **Plan changes stay.** Swaps and skips are plan overrides, not logs, so discarding leaves them. Extra sets and in-progress drafts live in the player's saved position, which is cleared.
- **It asks first.** The button only shows once something is logged, and opens a confirm sheet, since it can't be undone.

## 2026-11-16: Swap to any exercise and add exercises in the lift player (#115, #117)

- **Swap can pick any exercise.** The owner signed off on widening swap past the substitution group (#115). The sheet still lists same-group substitutes first, dumbbell and band variants on top, and below them a search over every lift and mobility exercise. Swap shows even when the group has no other exercise. (§6.3)
- **Added exercises are `add` overrides.** The owner signed off on adding exercises in the player (#117). Plan rows are server-owned (§3.1), so an added exercise is a new `plan_override` kind, `add`, with `{itemId, exerciseId, targets}`. `itemId` is a new id that swaps, skips and set logs refer to like a planned item's. It goes at the end of the session with the template editor's defaults for a new slot: 3 sets in the exercise's rep range (else 8–12), RIR 2, 90 s rest, no warm-ups. To drop one, skip it. The server stores it like the other kinds until plan regeneration handles overrides. (§3.1, §3.2)
- **One exercise picker.** The template editor's search sheet became `ExercisePicker`, used by the template editor, swap and add exercise. In swap it lists nothing until you type, so the substitutes stay on top.

## 2026-11-19: Set rows and weight on any exercise in the lift player (#134, #136)

- **The owner picks the set count.** Each exercise opens with one set row, whatever the plan's set count (owner's pick on #134). "Add set" adds a row, copied from the last unlogged row or else prefilled as before, and works any time. Unlogged rows can be removed while the card keeps at least one row or logged set. Logging a row no longer jumps to the next exercise; "Next exercise" shows once every row is logged. The plan's set count still shows in the target line. Rows live in the player's saved position (one list per item), and positions saved in the old one-draft shape load as one row. (§6.3)
- **Bodyweight + added weight.** Bodyweight exercises get an "Added weight" stepper starting at 0, and equipment the inventory doesn't weigh (kettlebells and the like) gets a plain "Weight" stepper. Band exercises are unchanged. No schema change: the added weight goes in `loadValue`/`loadUnit`, 0 logs as no load, and sets on `bodyweight` exercises read "Bodyweight + 20 lb × 8" in the player, history and log grid.
- **Outside the spec: progression ignores added bodyweight load for now.** The engine stubs don't progress bodyweight moves by load; using the added weight there needs a spec change. Log-grid "top set" compares the added weight like any load.

## 2026-11-19: Optional post-session stretches (#122)

- **Stretch lists use the same synced checklist rows and session-log ticks as warm-ups.** Runs and legs share a routine, as do pull and climb. The list opens on the finished summary and can be hidden in one tap. Ticking it doesn't change when the workout ended.
- **How-to uses the library where it matches.** Library photos for default stretches are precached. Doorway chest stretch and thoracic rotation have text cues instead of photos because the dataset doesn't have matching movements. Run and leg stretches show form cues alongside library photos so the checklist's hold time doesn't contradict library instructions.

## 2026-11-19: Lift state and e1RM model (#144)

- **Per-exercise lift state lives in the engine.** `packages/engine/src/lift/state.ts` keeps each exercise's e1RM, a 0–1 confidence, the last 6 exposures, a stall count (0 until #145), the first logged date and the date e1RM last rose. It folds sets with SPEC §5.1's Epley formula, 12-rep cutoff, asymmetric smoothing (0.3 up, 0.5 down) and +3% rise cap. Warm-ups and logs older than the latest exposure are ignored. The stub still writes plans until #148.
- **e1RM history is a synced `fitness_state` table.** One row per metric, exercise and day (`fitnessStateId`), plus an onboarding point on the onboarding date. The server owns it: every push that applies a `settings`, `session_log` or `set_log` change recomputes the series from all lift logs, writes only changed rows and tombstones points whose logs are gone. Running and climbing metrics will reuse the table. (§4)
- **Outside the spec, signed off by the owner:**
  - Calibration lasts 14 days from an exercise's first logged session. During it the rise cap is +1.5%, and #145 gives a miss 1 rep of slack.
  - Confidence starts at 0.3 from an onboarding answer (else 0) and closes 30% of the gap to 1 with each session that has a usable set.
  - A set logged without RIR counts as RIR 0.

## 2026-11-19: Lift progression rules (#145)

- **Exposures remember their targets.** A lift log can carry each exercise's planned targets (`LiftSessionLog.targets`), and `updateLiftEngineState` judges every planned exposure as `missed`, `stalled`, `top`, `beat` or `done` (`judgeExposure`). Sets lighter than prescribed aren't judged. A miss is any set at the prescribed load under the range's bottom. A second consecutive miss is a stall, and hitting the top of the range resets the stall count. #148 passes the targets in when it builds plans.
- **`progressExercise` makes the next prescription** with reasons, for both models (§5.1 Rules, Increments). The tunables are in `ENGINE_CONFIG.lift.progression`, so the owner can adjust them as he trains. Wiring it into the weekly plan is #148.
- **Outside the spec, owner approved and open to tuning:**
  - `e1rm_rir` sets the load for the bottom of the rep range at the target RIR. When the rack can't go heavy enough, it raises reps instead (reps + RIR at most 12).
  - The `double_progression` cut is 7.5%, and always at least one step down.
  - A next step over 25% of the load is too big a jump. The top of the range then rises 2 reps at a time (at most +4), then 1 set is added, and then the step is taken. Past the heaviest weight, the engine suggests a harder variation.
  - A double increment that would exceed +5% falls back to one step.
  - Three stalls start the plateau handler for 28 days, rotating rep scheme (range shifted by 3 reps), a back-off set at 85%, and a same-group variation (a back-off set when there's none).

## Lift load prescriptions (prerequisite for #151)

- **e1RM-derived working loads round down** to the heaviest loadable weight at or below the raw prescription, falling back to the lightest available weight when none is low enough. This is the owner's choice; SPEC §5.1 only says to round to a loadable weight. Warm-ups still use nearest-load rounding. Deload and layoff scaling remain nearest-rounded and at least one step lighter where possible.
- **Double progression uses the latest logged working-set load** when its latest planned target has a null load, so holds, increments and stall cuts have a load to work from. It remains null when no working-set load was logged; band progression is unchanged.
- The lift engine and plan versions are `lift-3` and `plan-5`.

## Block-level stalls (owner spec addition)

- **Deload exposures do not affect miss or stall bookkeeping.** They leave the miss streak, stall count, last-stall date and plateau unchanged, set `lastOutcome` to null, and still update e1RM.
- **A double-progression lift stalls once for a completed block with no weight or repMax increase**, provided it had at least two loading-week targets. Compare each target to the prior loading-week target; set-count changes do not count as progress, and active plateaus are ignored. The stall date is the lift's last loading-week exposure, so it does not trigger an early deload in the next block.

## Lift workout preview and resume (#156, #159)

- **Preview does not start a lift.** It uses the same exercise order, overrides and targets as the player. Start workout creates the existing offline-first session log; no schema change is needed. (§3.1, §6.3)
- **Today and Week derive In progress from an open log.** Resume bypasses the preview; discarding the log resets the preview, and finishing still marks the planned session done. (§6, §10)

## Count-up timer for timed holds (#160)

- **The lift player identifies Plank, Side Bridge and Kneeling Hip Flexor by their dataset IDs.** A manual hold timer counts elapsed seconds independently of rest. Stop copies those seconds into the set without capping them at the target or changing the existing seconds-as-reps data model. (§3.4, §6.3; owner approved on #160)

## Lift-player set entry and swap search (#154, #155, #158)

- **Add set reveals the new entry.** Advancing drops extra rows the owner didn't edit or log. Edited drafts still survive navigation and a reload; logged sets are unaffected. (§6.3)
- **Swap starts with search above the suggested substitutes.** A non-empty query shows live matches in their place; clearing it brings the suggestions back in equipment-first order. (§5.1, §6.3)
- **Barbell Bench Press already exists in the full library.** Searching for “bench” when swapping Dumbbell Bench Press surfaces it without modifying the dataset or ranking. (§7)

## Combining two planned lifts (#157)

- **Two unstarted lifts in the same date and AM/PM slot can be combined after confirmation.** Opening either lift lets the owner combine it with the other. A synced `combine` plan override records the pair; the selected lift owns the single log, and both original plans get completion credit. No database migration is needed. The owner asked for this in report d907858a. (§3.1)
- **The selected lift comes first.** When both include the same exercise, it appears once with the active set targets added together and the first active prescription's other targets. The selected lift supplies the session-level warm-up and stretch checklists.
- **Ticks made on the absorbed lift's own log join the combined workout** (#166). A device that hadn't seen the combination can tick warm-ups on the absorbed lift without logging sets, which leaves the combination in place. The combined workout shows both logs' ticks. New ticks go on the selected lift's log, and finishing copies the absorbed ones onto it. The absorbed log only changes when one of its ticks is unticked, so a sync can't erase a tick and a split leaves each tick with its own lift.

## 2026-11-23: Blocks and deloads on the global calendar (#146)

- **`planWeek` applies the block to every lift slot** (`lift/block.ts`, §5.1 Block structure). Main lifts (`e1rm_rir`) step RIR 3 → 2 → 1, spread over longer blocks (`blockRir`); `double_progression` slots keep their template RIR. Deload weeks halve sets (rounded up) at 3+ RIR and load 90% of the exercise's week-1 load. The tunables are in `ENGINE_CONFIG.lift.block` and `ENGINE_CONFIG.lift.layoff`. Plans, blocks and weeks now carry `engine_version` `plan-2`.
- **Ramp sets.** A `ramp` slot gains one set in loading weeks 2 and 3 when its exercise's last exposure this block met its targets (`top`, `beat` or `done`); a missed week holds the earned sets. Readiness is always green until Phase 5. Ramp sets are granted in week order and never push a primary muscle past 20 hard sets a week; template sets always count in full.
- **Early deload.** When two or more main lifts stalled since the block started, the current week becomes the deload and the block's `weekCount` shrinks to end there, so the next block starts the week after for every modality.
- **Lift logs carry their planned targets.** `groupLogs` takes `planned_item` rows and attaches each lift log's targets via its `plannedSessionId`, so ramp sets and stalls work from synced data. An absorbed lift of a combined workout has no targets yet.
- **Outside the spec, owner sign-off needed:**
  - Layoff cuts use the midpoints of the spec's ranges: 7.5% for the first session after 7–13 days off, 17.5% for every lift session within 7 days of the first one after 14+ days off. Days off are counted from the last lift session's date to the planned session's date.
  - After 14+ days off, a weaker first session replaces the e1RM instead of being smoothed ("e1RM recalibrated"); later sessions smooth as usual.
  - Deload and layoff loads round to the nearest loadable weight but always at least one step lighter when the equipment allows.

## Equipment-first substitution (#147)

- **A template slot can be pinned with "Keep this exercise"** (`pinned` on the slot, absent means off). The toggle only shows for barbell, cable and machine exercises, the only ones the planner swaps. It's per slot, not per exercise, so the same lift can be kept on one day and swapped on another. (§5.1; owner approved on #147)
- **An unpinned barbell, cable or machine exercise is planned as the first dumbbell or band exercise in its substitution group that the inventory covers**, by `ownedRank`, then the most similar name (shared words, ignoring equipment words), then name; "closest" means same substitution group and most similar name. With no such variant it stays. Its reason says what it replaced and how to keep it. A swap never picks an exercise another slot in the same workout already uses; with no unused variant the original stays. (§5.1)
- **"Owned" means the inventory has dumbbells or at least one band; bodyweight always counts.** Group-only slots use the same order, so without dumbbells they pick a band or bodyweight exercise first. The player's swap list keeps plain `equipmentRank`. (§5.1)
- **The warm-up ramp needed no change**: #54's player already rounds 40/60/80% to loadable weights and skips later cards sharing a movement pattern. (§5.1)

## Server lift planning (#148)

- **`planWeek` uses the real lift progression engine** for prescriptions, plateau variations and back-off sets, while retaining deload and layoff adjustments. Back-off sets are stored in targets and surfaced as a reason until the player supports them.
- **After a push with lift-planning inputs, the server replans only this week's unstarted lift sessions from owner-local today onward.** The week/block/type guard prevents moving the calendar mid-week. Existing `plan_override` rows stay on top of regenerated plan rows rather than being superseded (owner-approved exception to §4).
- **`engine_decision` is server-only**, with one row per lift planned item; regeneration overwrites its inputs, rules and outputs. `PLAN_VERSION` is `plan-3`, and the 50 ms per-lift-session budget is checked in an engine test.

## "Why this?" sheet (#149)

- **Lift targets can show their plain-English reasons from Today, the session preview and the player.** Owner swaps explain what changed; added exercises say the planner did not set their target.
- **The sheet reads `planned_item.reasons` from the local copy**, so it remains available offline.

## Weekly lifting review (#150)

- **The top set is the heaviest loaded working set**, compared in a common unit; ties go to more reps. Bodyweight and band exercises use the working set with the most reps.
- **e1RM compares the state before last week's Monday with the state after last Sunday**, folding earlier lift logs in date order and starting from onboarding when present.
- **Hard sets count once for every primary muscle on each working set.** Secondary muscles do not count; the cap is the engine's weekly hard-set cap.
- **This week's targets and reasons come from the underlying planned rows**, not owner overrides.

## 2026-11-29: Per-session climbing grade scales (#119)

- **Grades name their own scale.** `V4` is V-scale and `5.10a` is YDS (`disciplineOf` in `grades.ts`), so ascents and projects need no new column, and existing ascents keep their grades.
- **Each climb session picks its scale.** The player has V-scale / YDS chips. The pick is remembered on the device for that session; otherwise the session uses the scale of its last logged climb, then the plan's scale, then onboarding.
- **The climb stub kept state per scale** (`stub-2`; replaced by `climb-1`, #204). Setup grades belong to the onboarding scale. Each scale has its own last hardest send. A session type (limit or volume) follows the scale most of its latest logged climbs were on, so if Saturday's volume session is logged in YDS, next Saturday's targets are in YDS. A scale with no setup grades is climbed by feel.
- **Pyramids, hardest sends and project pickers never mix scales.** There is one pyramid per scale, and the log sheet only offers projects on the sheet's scale.

## RIR is 0, 1, 2 or 3+ (#151)

- **The logger offers RIR 0, 1, 2 and 3+.** The owner can't tell 4 from 5 RIR, so anything past 2 is "more". 3+ saves as 3, and older sets logged at 4 read as 3+. The top chip has to be 3+ because week 1 and deload weeks target RIR 3.
- **3+ sets and sets past reps + RIR 12 are lower bounds.** A set where reps + RIR exceeds 12 counts at RIR 12 − reps, so 35 lb × 10 at 3+ counts as × 10 at RIR 2. These sets used to be skipped, which left a lift that had outgrown its load stuck forever (found by the #151 simulation). A lower bound only raises e1RM: a 3+ deload set says nothing about a drop. An exact set can lower e1RM, but not below the session's bound. Sets over 12 reps are still skipped. The lift engine is now `lift-4`.
- **Topping the range at 3+ takes the capped rise.** A lifter who stops at the top of the range at 3+ every session hides how much stronger they got, and the bound alone left the #151 simulation's bench stuck at 35 lb. When every set of a non-deload exposure tops the range at the target RIR or easier and there's no exact set, e1RM rises by the full +3% cap (+1.5% while calibrating), without smoothing.
- **Targets above RIR 3 read as 3+** when judging an exposure, so a template slot at RIR 4 can still reach the top of its range.
- **An accessory can't beat its target by RIR any more.** Accessories target RIR 2 and a beat needs 2 above target. They still beat it by going past the top of the rep range.

## VDOT and training paces (#180)

- **Engine module:** `packages/engine/src/run/vdot.ts` has the Daniels–Gilbert equations as written in SPEC §5.2: `vdotFromRace`, `paceAt`, and `trainingPaces`, which returns each zone's pace range with its RPE and talk-test cue. Nothing plans runs from it yet; that's #182–#185.
- **Pace ranges:** easy keeps SPEC's 62–70% of VDOT. The zones SPEC gives as one share (marathon 80%, threshold 88%, interval 100%, repetition 105%) get ±2 points, for example threshold at 86–90%, so every pace shows as a range. The shares and RPEs live in `ENGINE_CONFIG.run.paces`.
- **Fixtures:** the 20:00 5K ≈ 49.8 fixture, race equivalents from Daniels' VDOT 40/50/60 tables, and the VDOT 50 easy (8:15–9:04/mi) and threshold (6:51/mi) paces.

## Run setup: VDOT from a race or time trial (#181)

- **Setup asks for a race or time trial**, not just "a hard effort", because VDOT assumes an all-out run. The run gets an optional `date`. Answers saved before this have no date, so the schema keeps `date` optional and no migration is needed. The default RPE is now 9.
- **VDOT lives in the run engine state** (`RunState.vdot`: value, date, source `setup`). It's derived from the synced onboarding answers each time, the same way lift e1RMs start from setup. Runs under 1500 m give no VDOT, because Daniels' tables start there. Nothing prescribes from VDOT yet, so the run engine version stays `stub-1`.
- **Setup shows the VDOT and the paces** as you edit the run, and Settings → Setup shows the VDOT you saved. "Run setup again" updates it.

## Weekly run volume (#182)

- **`weeklyVolume`** (`packages/engine/src/run/volume.ts`) plans a week's miles from what was logged. The base is the average of the last 4 loading weeks that had runs, or the setup week if there are none. Deload weeks are left out, so the week after a deload picks up where loading left off. Nothing calls it yet; #185 wires it into the plan.
- **The rise:**
  - **Normal weeks:** up to 10%.
  - **First 2 run weeks or a yellow day:** 5%.
  - **Red day:** no rise. SPEC doesn't say what red does to volume; holding steady is my default.
  - **Cap:** never more than the rise on last loading week's plan, even after a bigger week than planned.
- **Deload:** 20% off the base (the low end of SPEC's 20–25%). If last loading week's plan is lower than the base, the 20% comes off that instead.
- **Missed runs:** a missed run counts as 0 miles, so it lowers the next week rather than being added on top.
- Readiness is green until the Phase 5 check-in (#67).

## Long run (#183)

- **`longRun`** (`packages/engine/src/run/long-run.ts`) sizes the long run at 40% of the week's planned volume, the middle of SPEC's 35–45%. It's timed at easy pace. It's capped at 150 minutes and at most 10 minutes longer than last week's long run, the low end of SPEC's +10–15. A cap wins over the share, so a capped long run can be under 35%. With no VDOT there is no pace, so only the share applies. Nothing calls it yet; #185 wires it in.
- **Never ramp all three at once:** when weekly volume rises more than the early 5% and quality steps up in the same week, the long run is no longer than last week's. The caller passes this in as `othersRamping`. The quality progression that sets it comes in #184.

## Quality runs (#184)

- **`qualitySession`** (`packages/engine/src/run/quality.ts`) builds the week's threshold or interval run from a work total W, in metres at the target pace. `nextQualityType` alternates the two, starting with threshold. `easyStrides` gives 6 × 20 s strides on the easy run, but not in a deload week. Nothing calls these yet; #185 wires them in.
- **Progression:**
  - **First session:** 10 minutes of work.
  - **Advance:** W grows 10%, the low end of SPEC's 10–15%, after a finished session at or under target RPE.
  - **Repeat:** W stays the same after a session over target RPE, or one with no RPE logged.
  - **Step back:** W drops one step after an unfinished session or on a red day.
- **Repeat range:** SPEC only says to repeat when RPE is more than 1 over target. Anything over target repeats here, because advancing after a session that felt harder than planned is the riskier choice.
- **Caps:** threshold W is at most 10% of the week. Interval W is at most 8% of the week or 10 km, whichever is less. The 10-minute floor beats a cap, so a low-volume week still gets a real session.
- **Repetition:** the 5% / 8 km repetition cap isn't used yet, because the 3-run week has no repetition session.
- **Reps get longer** every 2 advances:
  - **Threshold:** 6, then 10, then 20 minutes, so 3 × 6, then 2 × 10, then 20 minutes continuous.
  - **Intervals:** 3, then 4, then 5 minutes.
  - **Recovery jogs:** a fifth of the rep for threshold, equal time for intervals.
- **Deload weeks** do 20% less work, and the progression state is carried over unchanged.
- **Hills** aren't included; SPEC lists them as optional.
- **For the long run:** `outcome === "advance"` is the "quality steps up" signal for #183's `othersRamping`.

## Real run sessions on Today and Plan (#185)

- **The run engine replaces the stub** (`run-1`, `packages/engine/src/run/plan.ts`). `planRunWeek` takes the week's volume from `weeklyVolume` and splits it into three runs:
  - **Long run:** sized by `longRun`.
  - **Quality run:** threshold or intervals, sized by `qualitySession`. Its work sits inside 30% of the week, or 1.5× the work if that's more; the rest is warm-up and cool-down.
  - **Easy run:** whatever is left of the week, with optional strides.
- **Each run carries:** distance, expected minutes, a pace range for its zone, reps for quality runs, and reasons.
- **History:** `planWeek` builds it from the logs before the week, using the last 6 weeks of actual distance. The block calendar marks which weeks were deloads. Last week's planned volume isn't kept, so the cap on last week's plan doesn't apply yet.
- **Quality progression:** a logged quality run carries its planned W and rep step (`planned` on the run log, read from the planned item), plus the logged RPE.
- **Quality type:** alternates from the last quality run done, not the block week. A week with no quality run logged repeats the same type, so progression isn't skipped.
- **No setup run:** with no VDOT there are no paces and runs are by RPE. With no volume at all, runs have no distance.
- **Setup changes replan runs:** a new setup run now replans this week's upcoming, unstarted runs as well as lifts (`replanUpcoming`, which was `replanLifts`), so the paces show up straight away.
- **Older plans:** `stub-1` plans have no paces or reps, so the UI fields for them are optional.

## Open-block mode (#186)

- **Time trials are their own workout type,** `time_trial`, in the run player's type chips (owner's choice). Only a logged time trial (1500 m or longer) sets VDOT, and it sets it either way, up or down. Its date and source `time_trial` go with it. No other run raises VDOT.
- **Fitness check:** once 6 weeks have passed since the last VDOT date, the next loading week's quality run becomes a 5K time trial. It isn't scheduled in deloads. It stays due each week until one is logged, so in practice it lands between weeks 6 and 8.
  - **Defaults:** 6 weeks is the low end of SPEC's 6–8. The 5K is the shorter of SPEC's two options.
  - **No VDOT, or a setup run without a date:** the check is due straight away, because a time trial is how you get paces.
  - **What the session shows:** 5 km all-out inside about 1.6 × 5 km of running, with a goal time from the current VDOT (`raceTime`) in its reasons. It has no pace range.
- **VDOT drop:** after 3 quality sessions in a row logged over target RPE, VDOT drops by 1 point (owner's choice). Then the count starts again. A session at or under target, or a time trial, resets the count. Only planned threshold and interval runs with an RPE count.
- **Engine version:** VDOT now comes from the logs, not just setup, so the run engine is now `run-2`.

## Post-run feedback (#188)

- **`runFeedback`** (`packages/engine/src/run/feedback.ts`) turns a logged run and its plan into feedback lines, shown under "Run logged" in the run player:
  - **Plan vs actual:** distance, time and pace against the plan, compared in the logged unit.
  - **Slow down:** shown on an easy or long run more than 15 s/mi faster than the fast end of easy pace. 15 is the top of SPEC's 10–15, so the note only shows when the run was clearly too fast.
  - **Rep consistency:** on a threshold or interval run with 2 or more splits. Reps count as even if their paces are within 3% of the mean pace.
  - **The week's volume:** planned run distance against what was logged, from the session's week on the device.
- **Didn't finish:** threshold and interval runs get a "Didn't finish the workout" checkbox. It's saved as `run_log.completed` (migration `0011_run_log_completed`; older rows read as finished). An unfinished session steps back next time instead of advancing, which settles the Devin Review finding on #197.
- **Defaults:** the 3% rep spread and the 15 s/mi margin live in `ENGINE_CONFIG.run.feedback`.

## Run simulation and golden plans (#190)

- **`apps/server/src/run-simulation.test.ts`** runs synthetic runners through `planWeek` for 12 weeks and logs every run. Each runner's true VDOT grows with training and fades in missed weeks. Logged distance and time are noisy, and quality RPE runs a set amount over or under target. Some runners don't finish every quality session.
- **What it checks:**
  - **Weekly volume:** within 10% of the trailing loading-week average, and 20% under it in deloads.
  - **Long run:** at most 150 minutes, and at most 10 minutes over the last one logged.
  - **Quality W:** within its cap or the 10-minute floor, and at most 10% over the last session of its type.
  - **Quality type:** threshold and intervals alternate.
  - **Deloads** land in weeks 3, 7 and 11.
  - **Fitness check:** comes 6 weeks after the setup run.
  - **VDOT:** a time trial raises it, and a runner who keeps going over target loses a point.
  - **Missed weeks** aren't made up.
  - **Determinism:** the same inputs give the same plans.
- **Golden plans:** `__run_golden__/<RUN_VERSION>.txt` holds a 12-week plan, with one missed week, for a runner with a dated setup run. It sits next to the lift harness's goldens, which have no setup run, and fails CI if run plan output changes without a run engine version bump.

## Race mode (#187)

- **Race goal:** Settings → Race goal saves `goals.race`: name, distance (5K, 10K, half, marathon or custom), date and an optional `targetSec`. One race at a time. Race mode starts planning from `startDate`, the Monday after the race is saved; editing only the name or target time keeps it. Both new fields are optional in the JSON column, so there's no migration.
- **Phases, back from race day** (`packages/engine/src/run/race.ts`, owner-approved defaults on #187):
  - **Taper:** 1 week up to 10K, else 2. Volume is 25% less the week before race week and 40% less in race week. Quality keeps its intensity but repeats instead of advancing.
  - **Base, build, specific:** the weeks before the taper in about equal thirds, extra weeks to base. Base is threshold only, build alternates, and specific is intervals every week up to 10K and threshold for longer races.
  - **No fitness check** in specific or taper weeks.
- **Calendar:** race mode owns the global calendar. Blocks of 4 (3 loading weeks and a deload) are laid back from the taper. A leftover of 3 makes a shorter first block; 1–2 leftover weeks join the first block. Taper weeks are week type `taper`; lifting treats them as deloads (`isDeloadWeek`), as do climbs once the climbing engine reads the week type. The week after race week is a recovery deload, then open-block mode starts a new block.
- **Race week:** the race replaces the long run on race day as a `time_trial` session at the race distance, with the target time (or VDOT's prediction) as its goal. A run already on race day moves to the long run's day, and runs after the race are easy. Logging it as a time trial sets VDOT, as in open-block mode.
- **Warnings** (in Settings and in every run's reasons; planning goes on either way): lead time under 6, 8, 12 or 16 weeks for 5K, 10K, half or marathon, with a custom distance using the next standard distance up; or a target time needing more than 1 VDOT point per 4 weeks of lead time above current VDOT. Settings uses the setup run's VDOT; the plan uses VDOT from the logs.
- **Engine versions:** `run-3` and `plan-6`, which regenerate both golden files.

## Running pain flags (#189)

- **Lower body is hip, knee, shin and ankle/foot.** Low back doesn't count for running. The worst flag on those regions decides. (§5.2, §5.5)
- **1–3/10 freezes progression.** Weekly volume doesn't rise, the quality run repeats its last W, and the long run doesn't grow. Deload and taper cuts still apply.
- **4+/10 swaps every run, the race included, for `cross_train`.** A new run workout type: non-impact aerobic work (bike, elliptical or pool) at easy effort for the run's planned minutes, "or rest" in its reason. Logged cross-training doesn't count toward run volume, quality progression, the long run or VDOT.
- **Pain is an engine input now.** `planWeek` takes `pain` flags, empty until the Phase 5 check-in (#67) supplies them. Engine versions: run-4.

## Climbing level model (#204)

- **Per-scale state from every logged session** (`packages/engine/src/climb/state.ts`, engine `climb-1`, replacing the climb stub). Each scale keeps its own sessions, so V-scale and YDS never mix (#119). Session types still follow the scale most of their latest climbs were on.
- **Limit grade** is the hardest send in the last 6 weeks. **Volume grade** is the highest grade with 3 sends at it or harder in one session in the last 3 weeks, never above limit. Sends across sessions don't add up. Attempts never count as sends.
- **Grades hold through a break.** With nothing qualifying in the window, the grade stays at its value on the last day the latest qualifying session was still in the window (owner-approved on #66). A break never moves a grade; only new climbing does.
- **Setup grades are a session on the onboarding date**: one send at the limit grade and three at the volume grade, so they set both grades until real climbing replaces them. Without an onboarding date they stand until something is logged.
- **Hard attempts** are attempts at limit−1 or harder (owner-approved on #66), judged against the limit the day before the session. The weekly count runs Monday to Sunday.
- **The pyramid** counts sends per grade over the last 4 weeks, setup grades excluded.
- **`fitness_state` stores grades as indexes on their scale** (`V0` = 0, `5.6` = 0) under `limit_grade_boulder`, `limit_grade_route`, `volume_grade_boulder` and `volume_grade_route`, one point per day climbed on that scale plus the onboarding date. Ascent pushes now refresh `fitness_state`.
- **Projects** get attempts and sessions summed across sessions in engine state, for the project tracker (#211).
- **Prescriptions are unchanged in shape**: limit sessions are limit−1 to limit+1 and volume sessions volume−2 to volume−1, with the first reason saying where the grade came from. Limit and volume session structure comes in #205 and #206.

## Limit session (#205)

- **Structure** (`packages/engine/src/climb/limit.ts`, engine `climb-2`): a warm-up pyramid of 6–8 problems from limit−5 to limit−3 (owner-approved "limit−3 and easier" on #66; the 2-grade span is a default), then 3–5 problems in the band, 3–5 minute rests, and a cap of 12 hard attempts, stopping from 10 once quality drops. Prescriptions gained `warmup` and `restSec`, both null for volume sessions.
- **The band is centre−1 to centre+1.** The centre starts at the limit grade. A limit session qualifies when it sends above the centre, or the centre within 3 attempts. Two qualifying limit sessions in a row move the centre up one grade and restart the count; a non-qualifying one restarts it. Only logs from a planned limit session count.
- **The centre stays at limit or limit+1**, so it follows the limit grade both ways. A send above the centre raises the limit grade itself, so the band moves with it straight away.
- **Yellow readiness swaps the limit session for a volume session** (§5.5), effective once the check-in (#67) supplies readiness. Red readiness and pain flags come with #210.

## Volume session (#206)

- **Formats alternate weekly**, with parity anchored to Monday 2024-01-01: pyramid, then 4×4. The format depends on the planned session date, not on whether the previous session was logged.
- **Pyramids start at 12 problems and add 2 after a full session**, up to 16. A 4×4 is always 4 problems × 4 rounds (16 climbs) and never adds sends.
- **At 16 problems, two full sessions at RPE 7 or below shift a third of the problems up one grade.** The shift caps at two thirds, keeping the layout within volume−2 to volume−1. Shifts reset when the volume grade changes, while the problem count stays.
- **Sessions are judged against their stored planned layout.** Logs without a stored layout fall back to the volume grade at the start of their week. A full session must send the prescribed grade mix, and harder sends can substitute for easier targets. Only sends at volume−2 or harder count; attempts and sends below that grade do not. Missing RPE does not count toward a shift.
- **Rest is 1–2 minutes between pyramid problems** and **3–4 minutes between 4×4 rounds**.

## Emphasis and deloads (#207)

- **The limit-to-volume grade gap uses each session's scale.** A gap above 2 tilts content toward volume, a gap of 1 or less tilts toward limit, and a gap of 2 stays balanced.
- **A volume tilt trims the limit session** to 3 problems and a 10-hard-attempt cap, with a 4-problem back-off at volume−2 to volume−1. A limit tilt gives the limit session 5 problems. Volume-session content otherwise stays unchanged.
- **Deload and taper weeks keep about two thirds of the problems, rounded.** Limit work is limit−3 to limit−2 with no hard attempts. Volume layouts are clamped to limit−2 on the volume session's scale; a 4×4 keeps 4 problems and uses 3 rounds.
- **Deload and taper sends still count toward grade and pyramid metrics**, but their logs do not move the limit band or volume progression, matching lifting.

## Planner verification (#249)

- **Invariants are checked independently.** `scheduler.invariants.test.ts` has its own hard-constraint checker and a brute-force "can a valid week exist?" search, so the scheduler isn't graded by its own `evaluateSchedule`.
- **"A valid week" applies when one exists.** With too few slots or gym days for all 11 sessions (weekdays only, one slot a day, one gym day), only the 300 ms budget is asserted. Owner (#249): this is mainly a home-gym app, and if a usual gym is closed they train at home, so closed-gym weeks aren't a case to design for and no test pins one.
- **Unified golden snapshot** (`apps/server/src/__planner_golden__/`): 12 weeks covering the calendar, placement explanations, replans, pain, readiness and a reactive deload. Named by engine versions like the lift golden, which covers per-exercise targets in more detail.

## Exercise network design

- **Added at the owner's request** as [EXERCISE-NETWORK.md](EXERCISE-NETWORK.md), with a pointer in SPEC §9. No behaviour changes yet.
- **Estimates cover stale lifts too** (owner), not only never-logged ones: the point is to approximate lifts not done lately, and a session may get logged under the wrong variation. "Recent" is 120 days, a starting guess.
- **Onboarding answers count as real history, and exercises added mid-workout get estimates** (owner).
- **No weighted versions of bodyweight exercises in the progression web** (owner).
- **Custom library entries are expected** (owner), since free-exercise-db is a basic set.
- **Its "Current state" section was not written from the source.** Differences found in the code are recorded on the epic's tasks.
