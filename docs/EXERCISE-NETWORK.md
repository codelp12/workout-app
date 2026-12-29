# Exercise network: progression web and strength families

Design draft for codelp12/workout-app · December 29, 2026

## For the implementing agent

- Read `docs/SPEC.md` (§5.1, §6, §7), `docs/DECISIONS.md` and `packages/engine/src/lift/` first. The “Current state” section comes from the README, issues and pull request descriptions, not from the source, so confirm it.
- Follow the repo’s conventions: a pure engine, offline reads from the device’s copy, tunables in `ENGINE_CONFIG`, table-driven tests, and SPEC and DECISIONS updated for any rule change.
- File the build plan as an epic with one issue per task. Ship one task per PR, in order. Ask before adding a dependency.
- Prescriptions for exercises with recent history (logged in the last 120 days) must not change.
- Every ratio and threshold here is a starting guess, not a measured value. Keep them in data or config and list them for the owner to review.

## Problem and goals

1. A variation with no logged history, or none recently, has no current weight to start from, even when the owner trains a close relative of it. **Goal:** approximate where the owner is on lifts they haven't done, from related lifts.
2. Nothing shows which movements lead to which. **Goal:** a web of progressions showing what is achieved, what is next and what is left to reach a chosen skill.
3. **Goal:** show progress over time, per movement and per group of variations.

Not in v1: machine learning, a new progression model, automatic plan changes, climbing and running nodes.

## Current state (confirm in code)

- The library is free-exercise-db. Each exercise has `movementPattern`, `substitutionGroup` (`<pattern>:<primary muscle>`), equipment and `progressionModel`. 152 exercises form the core set.
- The engine keeps state per exercise: a smoothed Epley e1RM, with a single-session rise capped at 3% (1.5% in the first 14 days).
- A set not taken to failure counts as 2 reps in reserve (RIR). Sets where reps + RIR exceed 12 don’t update the e1RM.
- Accessories use double progression, which falls back only to the last logged load. With no history there is no load.
- Plateau variations, pain swaps and equipment substitutions move to another exercise in the same substitution group, which may have no history.

## Model: three relationships

Keep these separate, because each answers a different question.

| Relationship       | Question                        | Example                      | Status              |
| ------------------ | ------------------------------- | ---------------------------- | ------------------- |
| Substitution group | What can replace this?          | Another biceps move          | Exists, leave as is |
| Strength family    | What predicts my strength here? | Dumbbell curl to hammer curl | New                 |
| Progression edge   | What should come first?         | Pull-up before chest-to-bar  | New                 |

A family is narrower than a substitution group: one member’s numbers must say something useful about another’s.

## Data format

Ship the network as static, typed data in `packages/exercise-data`, validated on load like the importer. The network itself needs no database tables.

```ts
type StrengthFamily = {
  id: string; // "curl"
  anchor: ExerciseId; // ratio 1.0
  // ratio = member e1RM / anchor e1RM, using each lift's logged number
  // (per hand for dumbbells, total for barbells)
  members: { exerciseId: ExerciseId; ratio: number }[];
};

type Requirement =
  | { type: "reps"; min: number } // best single working set
  | { type: "hold"; seconds: number };

type SkillNode = {
  id: string; // "pull_up"
  name: string;
  branch: "pull" | "push" | "legs" | "core";
  exerciseIds: ExerciseId[]; // sets of any of these count
  goal: Requirement; // what "achieved" means
  requires: { nodeId: string; need: Requirement }[]; // all must be met
  lane: number; // left-to-right position
};
```

**Validator:** every id resolves; the graph has no cycles; each anchor is a member at 1.0; no exercise is in two families; band, stack (cable or machine) and bodyweight exercises are in no family; each requirement matches how the exercise is logged (reps or time).

Use the existing stable ids. A skill missing from free-exercise-db becomes a custom library entry with its own stable id, source and license. free-exercise-db is a basic set, so adding entries is expected.

## Strength transfer

When an exercise has no logged history, or none in the last 120 days:

1. Find its family. If it has none, behave as today. So does a lift with recent history.
2. Pick the family member with real history trained most recently, within 120 days. If there is none, behave as today.
3. Take that member’s e1RM. If it has none because every set was above the 12-rep cutoff, compute Epley from its last working set.
4. Estimate `e1RM(target) = e1RM(source) / ratio(source) * ratio(target)`, converting units if needed.
5. Compute the load with the engine’s `loadFor` at the slot’s reps (bottom of the range for double progression) and target RIR. Multiply by `firstExposureDiscount` (0.85), then `roundDownToLoadable`.
6. Attach a reason: “Estimated from your dumbbell curl. First time on hammer curl.” (or “First time on hammer curl in a while.”)

**Rules**

- Never write the estimate to `fitness_state` or blend it with real sets. The rise cap would hold a low guess down. After the first logged session, the exercise uses only its own history.
- For a lift that had gone stale, the first session after an estimate replaces its old e1RM, up or down, so the rise cap doesn’t pull it back to the old number.
- Onboarding answers are real history, dated the day onboarding was finished.
- Never estimate from an estimate.
- Block, deload, readiness and pain rules still apply on top.
- Resolve the load in one engine function used by templates, manual swaps, exercises added mid-workout, plateau variations, pain swaps and equipment substitution. A swap never carries the old exercise’s number across: the new exercise shows its own load if its history is recent, and otherwise an estimate.

**Worked example** (dumbbells in 5 lb steps, 8–12 range, 2 RIR): a curl of 30 lb × 10, not to failure, gives an e1RM of 42. The hammer curl ratio is 1.0, so its estimate is 42. The load for 8 reps is 42 / (1 + 10/30) = 31.5. With the discount that is 26.8, rounded down to **25 lb**.

**Seed families**

| Family      | Exercise                     | Ratio |
| ----------- | ---------------------------- | ----- |
| Curl        | Dumbbell curl (anchor)       | 1.00  |
| Curl        | Hammer curl                  | 1.00  |
| Curl        | Incline dumbbell curl        | 0.80  |
| Curl        | Concentration curl           | 0.75  |
| Curl        | Barbell curl                 | 2.00  |
| Curl        | EZ-bar curl                  | 2.00  |
| Chest press | Barbell bench press (anchor) | 1.00  |
| Chest press | Incline barbell press        | 0.80  |
| Chest press | Dumbbell bench press         | 0.38  |
| Chest press | Incline dumbbell press       | 0.32  |

Leave out anything doubtful. A missing estimate costs one light set, while a bad ratio can suggest too much. The inventory has no EZ bar, so the engine has no loading rule for it yet.

## Progression web

Seed graph, easiest on the left:

```
dead hang ── pull-up ──┬── wide pull-up
                       ├── clap pull-up
                       └── chest-to-bar ─────┐
                                             ├── muscle-up
push-up ── dip ── straight-bar dip ──────────┘
```

| Node                 | Requires                                        |
| -------------------- | ----------------------------------------------- |
| Pull-up              | 30 s dead hang                                  |
| Wide pull-up         | 5 pull-ups                                      |
| Chest-to-bar pull-up | 8 pull-ups                                      |
| Clap pull-up         | 10 pull-ups                                     |
| Dip                  | 15 push-ups                                     |
| Straight-bar dip     | 8 dips                                          |
| Muscle-up            | 5 chest-to-bar pull-ups and 8 straight-bar dips |

The dead hang’s goal is 30 s. Every other goal is 1 clean rep. The pull-up node also counts sets of harder versions (wide). Weighted versions of bodyweight exercises get no nodes. Add easier on-ramps (incline push-up, negative and band-assisted pull-up) as their own nodes.

**Status**, computed by a pure function from set logs and manual marks, checked in this order:

- **Achieved:** the goal is met, the owner marked it, or a node further along is achieved.
- **In progress:** it has logged sets.
- **Ready:** every requirement is met.
- **Locked:** anything else.

**Rules**

- Warm-ups don’t count. Band-assisted reps never count toward the unassisted node.
- Achieved stays achieved. The detail view shows when the movement was last done.
- Locked is guidance only and never blocks logging or swapping.
- “I can already do this” writes a `skill_mark` row (node id, date), synced like other user data. This is the only new table.

## Visualizations

- **Skill web** (new section on Progress): one branch at a time, easiest at the bottom, sized for a 390 px screen. Draw it in SVG, with row = longest path from a root and column = `lane`. Show status with an icon or label as well as color.
- **Node detail:** requirement bars (“5 of 8 pull-ups”), best set, and a chart of best reps or hold time with the next threshold drawn as a line.
- **Goal path:** pick a goal, highlight everything leading to it and list what is left. Progress is the average of `min(best / target, 1)` over those requirements (an implied or marked node counts as 1), labeled as a rough guide.
- **Family view** (on the exercise page): each variation’s best set and last date, one trend line per variation, and estimates clearly marked.
- **Unlock timeline:** achieved nodes by date.

Reuse the Progress screen’s chart components. Everything reads the device’s copy so it works offline.

## Build plan

| Task                        | Scope                                                                   | Done when                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Confirm behavior         | Trace how a never-logged exercise gets its load, including after a swap | A written note, no behavior change                                                                                                                          |
| 2. Network data             | Types, validator, seed families and graph                               | Validator tests pass and the PR lists every ratio and threshold                                                                                             |
| 3. Strength transfer        | The algorithm and rules above                                           | The worked example tests as 25 lb × 8, lifts with recent history are unchanged, no `fitness_state` is written for estimates, the reason shows in the player |
| 4. Skill status             | Status function and `skill_mark`                                        | Table tests cover all four states, two-parent nodes, implied achievement and band assistance                                                                |
| 5. Skill web                | Web, node detail, goal path                                             | Offline end-to-end test passes at 390 × 844                                                                                                                 |
| 6. Family view and timeline | Exercise page block and unlock list                                     | Component tests cover empty, estimated and logged states                                                                                                    |
| 7. Coverage                 | Propose families and nodes across the core set                          | Owner has reviewed them                                                                                                                                     |

## Decisions for Cody

- Check the seed ratios and thresholds when Task 2 lists them.
- Later, should the web supply the “harder variation” the lifting rules call for when the next load step is too big or doesn’t exist?
- What comes after lifting: climbing nodes (from the grade pyramid) or running milestones (from VDOT)?
