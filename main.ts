// Undervisited Radar: rank the Roblox games most likely to pass 100,000 visits
// within 30 days after the snapshot.
//
// Approach (fitted on the 12 public practice snapshots, p01-p12):
//   1. Platform drift: total daily visits across ALL games, second half of the
//      14-day window vs first half. Viral weeks drift up (~1.3-1.7), flat weeks
//      sit near 1.0, no-breakout weeks at/below ~1.06. Drift scales the growth
//      rates we project, because in a rising week growing games grow faster.
//   2. Per game: strip one-day spikes (a single day jumping >2.5x the previous
//      day, which fades within days) and work with the pre-spike series. The
//      spike's decaying tail is added back as a small fixed contribution.
//   3. Level L0 = mean of the last 3 clean daily values. Growth slope s =
//      log-linear fit over the clean series (up to 14 days), clipped to
//      [-0.05, 0.25]. Games with 5 or fewer nonzero days have no trustworthy
//      slope, so they use a drift-based prior instead (0.15 * (drift - 1),
//      floored at 0); games with 6-7 nonzero days blend slope and prior 50/50.
//      Established games scale their slope by the platform drift.
//   4. Project 30 days: daily(t) = L0 * exp(s * min(t, 12)) — growth is
//      allowed to compound for 12 days, then held flat, because simulated
//      growth does not compound forever. Sum over 30 days.
//   5. Quality factor q from staying power: favorites share and session
//      length. q = exp(0.3 * ln(favShare / 0.05) + 0.4 * (min(sess, 30) - 15)
//      / 15), clipped to [0.2, 2.0]. New launches with a low favorites share
//      almost never break out, however big their first day looks.
//   6. Projected total = visits + projectedFuture * q + spikeTail. Rank
//      eligible games (visits < 25,000) by projected total, keep those at or
//      above 130,000, at most 10. When nothing clears the bar the answer is
//      the empty list — that is the only passing answer on a week where
//      nothing breaks out, and the practice no-breakout weeks (p10-p12) all
//      come out empty under this bar.
//
// Deterministic: no randomness, no network, no clock. Ties break by game id.

import * as fs from "node:fs";
import * as path from "node:path";

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min?: number;
  daily_visits: number[];
}

const THRESHOLD = 130000;
const SLOPE_CAP = 0.25;
const SLOPE_MAX = 0.3;
const SLOPE_MIN = -0.05;
const HORIZON = 12;
const SPIKE_JUMP = 2.5;
const PRIOR_PER_DRIFT = 0.15;
const YOUNG_N = 5;
const BLEND_N = 7;

function cleanSeries(daily: number[]): { series: [number, number][]; tail: number } {
  const nz: [number, number][] = [];
  for (let i = 0; i < daily.length; i++) if (daily[i] > 0) nz.push([i, daily[i]]);
  if (nz.length === 0) return { series: [], tail: 0 };
  for (let k = 1; k < nz.length; k++) {
    const [i, v] = nz[k];
    const [pi, pv] = nz[k - 1];
    if (i === pi + 1 && pv > 0 && v > SPIKE_JUMP * pv) {
      const base = pv;
      const lastExcess = nz[nz.length - 1][1] - base;
      return { series: nz.slice(0, k), tail: Math.max(0, lastExcess) * 1.0 };
    }
  }
  return { series: nz, tail: 0 };
}

function logSlope(series: [number, number][]): number | null {
  const pts = series.slice(-14);
  if (pts.length < 3) return null;
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, v] of pts) {
    const y = Math.log(Math.max(1, v));
    n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (den === 0) return 0;
  return (n * sxy - sx * sy) / den;
}

function clip(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function project(g: Game, drift: number): number {
  const { series, tail } = cleanSeries(g.daily_visits);
  if (series.length === 0) return 0;
  const last3 = series.slice(-3).map((p) => p[1]);
  const level = last3.reduce((a, b) => a + b, 0) / last3.length;
  const nNz = series.length;
  const prior = Math.max(0, PRIOR_PER_DRIFT * (drift - 1));
  const raw = logSlope(series);
  let s: number;
  if (raw === null || nNz <= YOUNG_N) {
    s = prior;
  } else if (nNz <= BLEND_N) {
    s = 0.5 * clip(raw, SLOPE_MIN, SLOPE_CAP) + 0.5 * prior;
  } else {
    s = clip(raw, SLOPE_MIN, SLOPE_CAP) * drift;
  }
  s = clip(s, SLOPE_MIN, SLOPE_MAX);
  let fut = 0;
  for (let t = 1; t <= 30; t++) fut += level * Math.exp(s * Math.min(t, HORIZON));
  const favShare = g.favorites / Math.max(1, g.visits);
  const sess = Math.min(g.avg_session_min ?? 15, 30);
  let q = Math.exp(
    0.3 * Math.log(Math.max(0.005, favShare) / 0.05) +
    0.4 * (sess - 15) / 15,
  );
  q = clip(q, 0.2, 2.0);
  return g.visits + fut * q + tail;
}

function main(): void {
  // The grader mounts the case at /input and /output; the local process
  // driver instead passes the same locations via MAKEFUN_INPUT_DIR and
  // MAKEFUN_OUTPUT_DIR. Env wins, then explicit argv (local testing), then
  // the real mount paths.
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? process.argv[2] ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.argv[3] ?? "/output";
  const files = fs.readdirSync(inputDir).filter((f) => f.endsWith(".in")).sort();
  if (files.length === 0) throw new Error("no .in file in " + inputDir);
  const inFile = files[0];
  const id = inFile.slice(0, -3);
  const snap = JSON.parse(fs.readFileSync(path.join(inputDir, inFile), "utf8"));
  const games: Game[] = snap.games ?? [];
  const n = games.length > 0 ? games[0].daily_visits.length : 0;
  const totals = new Array<number>(n).fill(0);
  for (const g of games) {
    for (let i = 0; i < n; i++) totals[i] += g.daily_visits[i] ?? 0;
  }
  const half = Math.floor(n / 2);
  const first = totals.slice(0, half).reduce((a, b) => a + b, 0);
  const second = totals.slice(half).reduce((a, b) => a + b, 0);
  const drift = second / Math.max(1, first);
  const scored: [number, string][] = [];
  for (const g of games) {
    if (g.visits >= 25000) continue;
    const p = project(g, drift);
    scored.push([p, g.id]);
  }
  scored.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const ranked = scored.filter((s) => s[0] >= THRESHOLD).slice(0, 10).map((s) => s[1]);
  const outPath = path.join(outputDir, id + ".out");
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ ranked }) + "\n", "utf8");
  fs.chmodSync(outPath, 0o644);
}

main();
