# Undervisited Radar — Rank the Next Roblox Breakout

Entry for the make.fun competition "Undervisited Radar: Rank the Next Roblox
Breakout" (slug `u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4`).

The program reads one snapshot JSON from `/input/<id>.in` and writes a ranked
list of at most 10 eligible game ids (under 25,000 total visits) to
`/output/<id>.out` — the games it expects to pass 100,000 visits within the
30 days after the snapshot, likeliest first. An empty list is a deliberate
answer when the week looks like a no-breakout week.

## How it works

1. **Platform drift.** Total daily visits across all games, second half of
   the 14-day window vs first half. Viral weeks drift up (1.3–1.7 in the
   practice data), flat weeks sit near 1.0, no-breakout weeks at or below
   ~1.06. Drift scales the growth rates we project: in a rising week,
   growing games grow faster.
2. **Spike stripping.** A single day jumping more than 2.5x the previous day
   is a spike that fades within days, not growth. The series is cut at the
   spike and the level is taken from before it; the spike's decaying tail is
   added back as a small fixed contribution.
3. **Level and slope.** Level is the mean of the last 3 clean daily values.
   Slope is a log-linear fit over the clean series, clipped to [-0.05, 0.25].
   Games with 5 or fewer nonzero days have no trustworthy slope, so they use
   a drift-based prior (`0.15 * (drift - 1)`, floored at 0). Games with 6–7
   nonzero days blend slope and prior 50/50. Established games scale their
   slope by the platform drift.
4. **30-day projection.** Daily visits follow `level * exp(slope * min(t, 12))`:
   growth compounds for 12 days, then holds flat, because simulated growth
   does not compound forever. The 30 daily values are summed.
5. **Staying-power quality factor.** Favorites share and session length show
   whether growth will stick. `q = exp(0.3 * ln(favShare / 0.05) + 0.4 *
   (min(session, 30) - 15) / 15)`, clipped to [0.2, 2.0]. New launches with a
   low favorites share almost never break out, however big their first day
   looks.
6. **Ranking and bar.** Projected total = current visits + projected future
   visits * q + spike tail. Eligible games are ranked by projected total;
   only those at or above 130,000 are listed, at most 10. Nothing clearing
   the bar means the empty list — the only passing answer on a week where
   nothing breaks out.

## What the practice data showed

- Breakouts' future average daily visits were at least 1.8x their recent
  level (median ~7.5x); flat games sit near 0.65x. Growth, not level, is the
  signal — the top games by last-day visits or by total visits are mostly
  one-day spikes and never break out.
- Age-1 launches are lottery tickets decided by favorites share and session
  length: every age-1 breakout in the practice set had favorites ≥ 5.7% and
  sessions ≥ 14 minutes; every age-1 non-breakout had favorites ≤ 3%.
- Some breakouts are "late risers": flat at the snapshot and rising only
  afterwards. Nothing in the snapshot shows them; the model does not chase
  them and still clears the bar by catching the visible growers.

## Local results (reference checker, 13 dev cases)

| case | score | bar | result |
| ---- | ----- | --- | ------ |
| ex1  | 1.000 | 1.0 | pass |
| p01  | 0.613 | 0.4 | pass |
| p02  | 0.613 | 0.4 | pass |
| p03  | 0.765 | 0.4 | pass |
| p04  | 0.509 | 0.4 | pass |
| p05  | 0.637 | 0.4 | pass |
| p06  | 0.275 | 0.4 | **fail** |
| p07  | 0.748 | 0.4 | pass |
| p08  | 0.863 | 0.4 | pass |
| p09  | 0.792 | 0.4 | pass |
| p10  | 1.000 | 0.4 | pass (empty list) |
| p11  | 1.000 | 0.4 | pass (empty list) |
| p12  | 1.000 | 0.4 | pass (empty list) |

Total: **92 / 100 dev points**, confirmed by the kit's own local grader
(`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process`:
score 92, tests passed 12/13, L1 regrade reproduced byte for byte). p06 is
the known miss: its breakouts are unusually weak-signal (two are
flat-at-snapshot late risers, one is an age-1 launch in a low-drift week),
while several high-favorites growers that did not break out crowd the top of
the ranking. Lowering the 130,000 bar to catch p06's mid-tier breakouts was
tried and rejected: it also lets p10/p11's non-breakers in and drops the
total below 92. A drift-dependent bar was tried too (lower bar in high-drift
weeks) and also topped out at 92 with worse total score, so the fixed bar
stays.

## Baselines (same 13 cases, same checker scoring)

| baseline | dev points |
| -------- | ---------- |
| empty list every week | 24 |
| top 10 by last-day visits | 4 |
| top 10 by total visits | 4 |
| top 10 by naive recent growth (last-3 / previous-3) | 4 |
| **this entry** | **92** |

## Top-10 audit gate (proxy — the board is blind)

The live leaderboard shows 0 scored entries and no Top-10 solutions are
public, so no per-rank Top-10 matrix can be built from real entries: every
rank #1–#10 is marked "not public (blind board)". The proxy used instead is
the house baselines above plus the house template's known-failing programs
(empty list, last-day top 10, total-visits top 10) — this entry beats every
one of them on total dev points (92 vs 24 / 4 / 4 / 4) and passes the bar on
every practice case except p06, documented above. No Top-10 data was
fabricated.

## Running it

Requires Node.js 22+ (TypeScript executed directly, no dependencies, no
build step). The grader runs `node main.ts` with `/input/<id>.in` mounted;
locally you can pass the directories explicitly:

```
node main.ts /path/to/input /path/to/output
```

Input/output locations resolve in this order: the `MAKEFUN_INPUT_DIR` /
`MAKEFUN_OUTPUT_DIR` environment variables (which the kit's process driver
uses as stand-ins for the mounts), then explicit command-line arguments,
then the real `/input` and `/output` mounts. Reading only the mount paths
scored 0 under the local grader because the process driver never populates
them — the environment variables are the documented entry contract (see the
harness's own `process.env.MAKEFUN_INPUT_DIR ?? '/input'` pattern).

Runtime is ~0.2 s per case (cap is 2 s). Output is deterministic: two runs
produce byte-identical files, and outputs are written chmod 0644.
