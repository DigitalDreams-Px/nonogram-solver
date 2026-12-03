// Nonogram solver — entry for make.fun bounty "Build the best nonogram solver"
// (nonogram-solver-01-run-20261202). Written from scratch for this bounty.
//
// Method: exact line solving by forward/backward placement DP, propagation of
// forced cells to a fixed point, then depth-first search. At each search node
// the solver branches on the placements of the most constrained line (the line
// with the fewest consistent placements); when a line has too many placements
// to enumerate it branches on a single balanced cell instead. The search is
// bounded by deterministic work counts (nodes and line solves), never by the
// clock, so two executions write the same bytes; the clock is only an
// emergency brake far from the 60 s wall budget.
//
// Usage (as the kit's starter): MAKEFUN_INPUT_DIR=<dir> MAKEFUN_OUTPUT_DIR=<dir>
//   node main.ts
// Input:  <input>/<id>/puzzle.txt — "W H", then H row clues, then W column clues.
// Output: <output>/<id>/solution.txt — H lines of '#' / '.'.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solving: exact DP over block placements.
// ---------------------------------------------------------------------------

// Scratch buffers reused by solveLine / countLine (single-threaded, the two
// functions are never re-entrant with each other).
let fwdB = new Uint8Array(0);
let bwdB = new Uint8Array(0);
let fwdC = new Float64Array(0);
let bwdC = new Float64Array(0);
let emptyPref = new Int32Array(0);
let filledPref = new Int32Array(0);
let fillMark = new Int32Array(0);

const COUNT_CAP = 1e12;

function ensureScratch(L: number, k: number): void {
  const needB = (k + 1) * (L + 2);
  if (fwdB.length < needB) {
    fwdB = new Uint8Array(needB * 2);
    bwdB = new Uint8Array(needB * 2);
  }
  if (fwdC.length < needB) {
    fwdC = new Float64Array(needB * 2);
    bwdC = new Float64Array(needB * 2);
  }
  if (emptyPref.length < L + 1) {
    emptyPref = new Int32Array((L + 1) * 2);
    filledPref = new Int32Array((L + 1) * 2);
    fillMark = new Int32Array((L + 1) * 2);
  }
}

function prefixSums(line: Int8Array): void {
  const L = line.length;
  emptyPref[0] = 0;
  filledPref[0] = 0;
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
}

/**
 * Solve one line exactly: every arrangement of `clue` consistent with the
 * known cells is weighed; cells every arrangement agrees on are written into
 * `out` (FILLED / EMPTY / UNKNOWN). Returns false on contradiction.
 */
function solveLine(line: Int8Array, clue: number[], out: Int8Array): boolean {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  ensureScratch(L, k);
  prefixSums(line);
  const noEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] === 0;

  // fwd[j*(L+1)+i]: blocks 0..j-1 fit in [0, i).
  for (let i = 0; i <= L; i++) fwdB[i] = filledPref[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) fwdB[j * W1] = 0; // no block fits in an empty prefix
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (fwdB[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1; // cell i-1 empty
      if (ok === 0) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) {
            if (fwdB[s] === 1) ok = 1;
          } else if (s >= 1 && line[s - 1] !== FILLED && fwdB[prev + s - 1] === 1) {
            ok = 1;
          }
        }
      }
      fwdB[base + i] = ok;
    }
  }
  if (fwdB[k * W1 + L] !== 1) return false;

  // bwd[j*(L+2)+i]: blocks j..k-1 fit in [i, L).
  for (let i = 0; i <= L; i++) bwdB[k * W2 + i] = filledPref[L] - filledPref[i] === 0 ? 1 : 0;
  for (let j = 0; j < k; j++) bwdB[j * W2 + L] = 0; // blocks remain, no cells left
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwdB[base + i + 1] === 1) ok = 1; // cell i empty
      if (ok === 0) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) {
            if (bwdB[k * W2 + e] === 1) ok = 1;
          } else if (e < L && line[e] !== FILLED && bwdB[next + e + 1] === 1) {
            ok = 1;
          }
        }
      }
      bwdB[base + i] = ok;
    }
  }

  // Cells every placement agrees on.
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const e = s + len;
      let left = false;
      if (j === 0) left = fwdB[s] === 1;
      else if (s >= 1 && line[s - 1] !== FILLED && fwdB[j * W1 + s - 1] === 1) left = true;
      if (!left) continue;
      let right = false;
      if (j === k - 1) right = bwdB[k * W2 + e] === 1;
      else if (e < L && line[e] !== FILLED && bwdB[(j + 1) * W2 + e + 1] === 1) right = true;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = line[c] !== EMPTY && run > 0;
    let canEmpty = false;
    if (line[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (fwdB[j * W1 + c] === 1 && bwdB[j * W2 + c + 1] === 1) {
          canEmpty = true;
          break;
        }
      }
    }
    if (!canFill && !canEmpty) return false;
    out[c] = canFill && !canEmpty ? FILLED : !canFill && canEmpty ? EMPTY : UNKNOWN;
  }
  return true;
}

/**
 * Count the placements of a line (capped at COUNT_CAP) and, per cell, how
 * many of them fill it. Used only to pick the branching line / cell.
 */
function countLine(
  line: Int8Array,
  clue: number[],
  fill: Float64Array,
): number {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  ensureScratch(L, k);
  prefixSums(line);
  const noEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] === 0;
  const cap = (v: number): number => (v > COUNT_CAP ? COUNT_CAP : v);

  for (let i = 0; i <= L; i++) fwdC[i] = filledPref[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) fwdC[j * W1] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += fwdC[base + i - 1]!;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += fwdC[s]!;
        else if (s >= 1 && line[s - 1] !== FILLED) v += fwdC[prev + s - 1]!;
      }
      fwdC[base + i] = cap(v);
    }
  }
  const total = fwdC[k * W1 + L]!;
  if (total === 0) {
    fill.fill(0);
    return 0;
  }
  for (let i = 0; i <= L; i++) bwdC[k * W2 + i] = filledPref[L] - filledPref[i] === 0 ? 1 : 0;
  for (let j = 0; j < k; j++) bwdC[j * W2 + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let v = 0;
      if (line[i] !== FILLED) v += bwdC[base + i + 1]!;
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) v += bwdC[k * W2 + e]!;
        else if (e < L && line[e] !== FILLED) v += bwdC[next + e + 1]!;
      }
      bwdC[base + i] = cap(v);
    }
  }
  fill.fill(0);
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const e = s + len;
      let left = 0;
      if (j === 0) left = fwdC[s]!;
      else if (s >= 1 && line[s - 1] !== FILLED) left = fwdC[j * W1 + s - 1]!;
      if (left === 0) continue;
      let right = 0;
      if (j === k - 1) right = bwdC[k * W2 + e]!;
      else if (e < L && line[e] !== FILLED) right = bwdC[(j + 1) * W2 + e + 1]!;
      if (right === 0) continue;
      const ways = cap(left * right);
      for (let c = s; c < e; c++) fill[c] = cap(fill[c]! + ways);
    }
  }
  return total;
}

/**
 * Enumerate every placement of a line consistent with its known cells, as
 * arrays of block start positions, in deterministic (leftmost-first) order.
 * Returns null when there are more than `cap` placements.
 */
function enumPlacements(line: Int8Array, clue: number[], cap: number): number[][] | null {
  const L = line.length;
  const k = clue.length;
  const out: number[][] = [];
  const starts = new Array<number>(k).fill(0);
  const minLen = new Array<number>(k + 1).fill(0);
  for (let j = k - 1; j >= 0; j--) {
    // Blocks j..k-1 need their lengths plus one separator between each pair.
    minLen[j] = minLen[j + 1]! + clue[j]! + (j < k - 1 ? 1 : 0);
  }

  const rec = (j: number, pos: number): void => {
    if (out.length > cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(starts.slice());
      return;
    }
    const len = clue[j]!;
    for (let s = pos; s + minLen[j]! <= L; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break; // a filled cell blocks every later start too
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (j < k - 1 && line[s + len] === FILLED) continue; // separator must be empty
      starts[j] = s;
      // After the last block there is no separator: the tail check starts
      // right after the block, not one cell later.
      rec(j + 1, j === k - 1 ? s + len : s + len + 1);
      if (out.length > cap) return;
    }
  };
  rec(0, 0);
  return out.length > cap ? null : out;
}

// ---------------------------------------------------------------------------
// Puzzle, propagation, search.
// ---------------------------------------------------------------------------

interface Puzzle {
  id: string;
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

type PropStatus = "solved" | "stuck" | "contradiction" | "overwork";

interface Work {
  lineSolves: number;
  lineSolveLimit: number;
  nodes: number;
  nodeLimit: number;
  aborted: boolean;
}

const ENUM_CAP = 512; // branch on placements while a line has at most this many
const CANDIDATE_LINES = 8; // lines considered when picking the branch line

function readPuzzle(id: string, text: string): Puzzle {
  const lines = text.trim().split("\n");
  const [width, height] = lines[0]!.split(" ").map(Number);
  const clue = (l: string): number[] => (l.trim() === "0" ? [] : l.trim().split(" ").map(Number));
  return {
    id,
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height!).map(clue),
    cols: lines.slice(1 + height!, 1 + height! + width!).map(clue),
  };
}

/**
 * Line solving to a fixed point. Only lines flagged dirty are (re)solved;
 * every cell a line settles flags the crossing line dirty. `rowBuf`/`colBuf`
 * are scratch; the grid is changed in place.
 */
function propagate(
  g: Int8Array,
  p: Puzzle,
  rowDirty: Uint8Array,
  colDirty: Uint8Array,
  rowBuf: Int8Array,
  rowOut: Int8Array,
  colBuf: Int8Array,
  colOut: Int8Array,
  work: Work,
): PropStatus {
  const W = p.width;
  const H = p.height;
  for (;;) {
    let changed = false;
    for (let y = 0; y < H; y++) {
      if (rowDirty[y] === 0) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = g[y * W + x]!;
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.lineSolves > work.lineSolveLimit) return "overwork";
      if (!solveLine(rowBuf, p.rows[y]!, rowOut)) return "contradiction";
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          g[y * W + x] = rowOut[x]!;
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (colDirty[x] === 0) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = g[y * W + x]!;
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.lineSolves > work.lineSolveLimit) return "overwork";
      if (!solveLine(colBuf, p.cols[x]!, colOut)) return "contradiction";
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          g[y * W + x] = colOut[y]!;
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) return "stuck";
  // No unknown cells: verify every line once (a full line may never have
  // been solved since its last change).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) rowBuf[x] = g[y * W + x]!;
    if (!solveLine(rowBuf, p.rows[y]!, rowOut)) return "contradiction";
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) colBuf[y] = g[y * W + x]!;
    if (!solveLine(colBuf, p.cols[x]!, colOut)) return "contradiction";
  }
  return "solved";
}

/** Pick the branch line: fewest placements among the most constrained lines. */
function pickBranch(
  g: Int8Array,
  p: Puzzle,
  rowBuf: Int8Array,
  colBuf: Int8Array,
  fill: Float64Array,
): { isRow: boolean; index: number; total: number } | null {
  const W = p.width;
  const H = p.height;
  // Candidate lines: the ones with the fewest unknown cells.
  const cands: { isRow: boolean; index: number; unknown: number }[] = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (g[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: true, index: y, unknown: n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (g[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: false, index: x, unknown: n });
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.unknown - b.unknown);
  let best: { isRow: boolean; index: number; total: number } | null = null;
  const take = Math.min(CANDIDATE_LINES, cands.length);
  for (let i = 0; i < take; i++) {
    const c = cands[i]!;
    let total: number;
    if (c.isRow) {
      for (let x = 0; x < W; x++) rowBuf[x] = g[c.index * W + x]!;
      total = countLine(rowBuf, p.rows[c.index]!, fill);
    } else {
      for (let y = 0; y < H; y++) colBuf[y] = g[y * W + c.index]!;
      total = countLine(colBuf, p.cols[c.index]!, fill);
    }
    if (total <= 1) continue; // already forced; propagation would have settled it
    if (best === null || total < best.total) {
      best = { isRow: c.isRow, index: c.index, total };
      if (total <= 2) break; // cannot do better than a binary split
    }
  }
  return best;
}

/**
 * Probing: for each unknown cell, try both values with propagation on a
 * copy. A value that contradicts is ruled out (the other is set); cells both
 * trials agree on are set too. Repeats until a full pass sets nothing, the
 * puzzle is solved, or the work budget runs out. Returns "solved",
 * "stuck", "contradiction" or "overwork". The grid is changed in place.
 */
function probeGrid(
  g: Int8Array,
  p: Puzzle,
  rowBuf: Int8Array,
  rowOut: Int8Array,
  colBuf: Int8Array,
  colOut: Int8Array,
  work: Work,
  probeLimit: number,
): PropStatus {
  const W = p.width;
  const H = p.height;
  const rd = new Uint8Array(H);
  const cd = new Uint8Array(W);
  for (let pass = 0; pass < 100; pass++) {
    let changed = false;
    for (let cell = 0; cell < g.length; cell++) {
      if (work.lineSolves > probeLimit) return "overwork";
      if (g[cell] !== UNKNOWN) continue;
      const y = (cell / W) | 0;
      const x = cell % W;
      // Trial FILLED.
      const gF = g.slice();
      gF[cell] = FILLED;
      rd.fill(0);
      cd.fill(0);
      rd[y] = 1;
      cd[x] = 1;
      const sF = propagate(gF, p, rd, cd, rowBuf, rowOut, colBuf, colOut, work);
      if (sF === "solved") {
        g.set(gF);
        return "solved";
      }
      if (sF === "overwork") return "overwork";
      // Trial EMPTY.
      const gE = g.slice();
      gE[cell] = EMPTY;
      rd.fill(0);
      cd.fill(0);
      rd[y] = 1;
      cd[x] = 1;
      const sE = propagate(gE, p, rd, cd, rowBuf, rowOut, colBuf, colOut, work);
      if (sE === "solved") {
        g.set(gE);
        return "solved";
      }
      if (sE === "overwork") return "overwork";
      if (sF === "contradiction" && sE === "contradiction") return "contradiction";
      if (sF === "contradiction" || sE === "contradiction") {
        // The surviving trial's whole propagated grid is forced, not just
        // the tried cell: adopt all of its consequences at once.
        g.set(sF === "contradiction" ? gE : gF);
        changed = true;
        continue;
      }
      // Both trials live: set every cell they agree on.
      for (let i = 0; i < g.length; i++) {
        if (g[i] === UNKNOWN && gF[i] !== UNKNOWN && gF[i] === gE[i]) {
          g[i] = gF[i]!;
          changed = true;
        }
      }
    }
    if (!changed) return "stuck";
    // The agreed / forced cells may unlock more: propagate to a fixed point.
    rd.fill(1);
    cd.fill(1);
    const s = propagate(g, p, rd, cd, rowBuf, rowOut, colBuf, colOut, work);
    if (s === "solved") return "solved";
    if (s === "contradiction") return "contradiction";
    if (s === "overwork") return "overwork";
  }
  return "stuck";
}

/** Depth-first search for one solution. Returns the solved grid or null. */
function search(p: Puzzle, work: Work, deadlineMs: number): Int8Array | null {
  const W = p.width;
  const H = p.height;
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  const fill = new Float64Array(Math.max(W, H));

  const visit = (g: Int8Array, rowDirty: Uint8Array, colDirty: Uint8Array): Int8Array | null => {
    if (work.aborted) return null;
    if (++work.nodes > work.nodeLimit) {
      work.aborted = true;
      return null;
    }
    if ((work.nodes & 255) === 0 && Date.now() > deadlineMs) {
      work.aborted = true;
      return null;
    }
    const status = propagate(g, p, rowDirty, colDirty, rowBuf, rowOut, colBuf, colOut, work);
    if (status === "solved") return g;
    if (status === "contradiction") return null;
    if (status === "overwork") {
      work.aborted = true;
      return null;
    }
    const branch = pickBranch(g, p, rowBuf, colBuf, fill);
    if (branch === null) return null; // should not happen: stuck means unknowns exist

    if (branch.total <= ENUM_CAP) {
      // Branch on the line's placements.
      const line = branch.isRow ? rowBuf : colBuf;
      const len = branch.isRow ? W : H;
      const clue = branch.isRow ? p.rows[branch.index]! : p.cols[branch.index]!;
      for (let i = 0; i < len; i++) {
        line[i] = branch.isRow ? g[branch.index * W + i]! : g[i * W + branch.index]!;
      }
      const placements = enumPlacements(line, clue, ENUM_CAP);
      if (placements === null) return null; // count said few; treat as failure
      for (const starts of placements) {
        const g2 = g.slice();
        const rd = new Uint8Array(H);
        const cd = new Uint8Array(W);
        // Apply the placement: blocks filled, everything else empty. Only
        // the perpendicular lines whose cells actually change go dirty.
        const clueLen = clue.length;
        let pos = 0;
        for (let j = 0; j < clueLen; j++) {
          const s = starts[j]!;
          const e = s + clue[j]!;
          for (let i = pos; i < s; i++) setCellDirty(g2, branch, i, EMPTY, W, rd, cd);
          for (let i = s; i < e; i++) setCellDirty(g2, branch, i, FILLED, W, rd, cd);
          pos = e + 1;
        }
        for (let i = pos; i < len; i++) setCellDirty(g2, branch, i, EMPTY, W, rd, cd);
        const found = visit(g2, rd, cd);
        if (found !== null) return found;
        if (work.aborted) return null;
      }
      return null;
    }

    // Too many placements: branch on one balanced cell of the line.
    const line = branch.isRow ? rowBuf : colBuf;
    const len = branch.isRow ? W : H;
    const clue = branch.isRow ? p.rows[branch.index]! : p.cols[branch.index]!;
    for (let i = 0; i < len; i++) {
      line[i] = branch.isRow ? g[branch.index * W + i]! : g[i * W + branch.index]!;
    }
    countLine(line, clue, fill);
    let bestCell = -1;
    let bestScore = Infinity;
    let bestRatio = 0.5;
    for (let i = 0; i < len; i++) {
      if (line[i] !== UNKNOWN) continue;
      const ratio = fill[i]! / branch.total;
      const score = Math.abs(ratio - 0.5);
      if (score < bestScore) {
        bestScore = score;
        bestCell = i;
        bestRatio = ratio;
      }
    }
    if (bestCell < 0) return null;
    const order = bestRatio >= 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const v of order) {
      const g2 = g.slice();
      setCell(g2, branch, bestCell, v, W);
      const rd = new Uint8Array(H);
      const cd = new Uint8Array(W);
      if (branch.isRow) {
        rd[branch.index] = 1;
        cd[bestCell] = 1;
      } else {
        cd[branch.index] = 1;
        rd[bestCell] = 1;
      }
      const found = visit(g2, rd, cd);
      if (found !== null) return found;
      if (work.aborted) return null;
    }
    return null;
  };

  const setCell = (
    g: Int8Array,
    branch: { isRow: boolean; index: number },
    i: number,
    v: number,
    W: number,
  ): void => {
    g[branch.isRow ? branch.index * W + i : i * W + branch.index] = v;
  };

  // Like setCell, but only flags the crossing line dirty when the cell was
  // unknown before (an already-known cell cannot change a line's outcome).
  const setCellDirty = (
    g: Int8Array,
    branch: { isRow: boolean; index: number },
    i: number,
    v: number,
    W: number,
    rd: Uint8Array,
    cd: Uint8Array,
  ): void => {
    const cell = branch.isRow ? branch.index * W + i : i * W + branch.index;
    if (g[cell] === UNKNOWN) {
      g[cell] = v;
      if (branch.isRow) cd[i] = 1;
      else rd[i] = 1;
    }
  };

  const g0 = new Int8Array(W * H);
  const rd0 = new Uint8Array(H).fill(1);
  const cd0 = new Uint8Array(W).fill(1);
  // Root first: propagate, then probe. Probing collapses the medium puzzles
  // almost entirely; on the big ones it costs a bounded amount of work and
  // the search below takes over.
  const rootStatus = propagate(g0, p, rd0, cd0, rowBuf, rowOut, colBuf, colOut, work);
  if (rootStatus === "solved") return g0;
  if (rootStatus === "contradiction" || rootStatus === "overwork") return null;
  const probeBudget = W * H <= 2500 ? 60_000 + W * H * 15 : 60_000;
  const probeStatus = probeGrid(
    g0,
    p,
    rowBuf,
    rowOut,
    colBuf,
    colOut,
    work,
    work.lineSolves + probeBudget,
  );
  if (probeStatus === "solved") return g0;
  if (probeStatus === "contradiction") return null;
  rd0.fill(1);
  cd0.fill(1);
  return visit(g0, rd0, cd0);
}

// ---------------------------------------------------------------------------
// Driver: one wall budget shared across the set, smallest puzzles first.
// ---------------------------------------------------------------------------

const START_MS = Date.now();
const WALL_BUDGET_MS = 55_000; // hard safety net; the work budgets bind first

function solveOne(p: Puzzle, deadlineMs: number): Int8Array {
  const t0 = Date.now();
  const area = p.width * p.height;
  // Deterministic work budgets, sized by puzzle area: these bind before the
  // clock on any reasonable machine, keeping two runs byte-identical.
  const nodeMult = Number(process.env.SOLVER_NODE_MULT ?? (area <= 2500 ? 12 : 0.5));
  const lsMult = Number(process.env.SOLVER_LS_MULT ?? (area <= 2500 ? 400 : 100));
  const work: Work = {
    lineSolves: 0,
    lineSolveLimit: 400_000 + area * lsMult,
    nodes: 0,
    nodeLimit: 2_000 + area * nodeMult,
    aborted: false,
  };
  const solved = search(p, work, deadlineMs);
  if (process.env.DEBUG_SOLVER) {
    console.error(
      `${p.id} ${p.width}x${p.height} solved=${solved !== null} nodes=${work.nodes} ` +
        `lineSolves=${work.lineSolves} aborted=${work.aborted} ms=${Date.now() - t0}`,
    );
  }
  if (solved !== null) return solved;
  // Fallback: a valid-format grid (unknowns empty) — scores 0 but keeps the
  // instance answered. Re-run plain propagation once so the output is the
  // deterministic line-solved partial grid, not search debris.
  const g = new Int8Array(p.width * p.height);
  const w2: Work = {
    lineSolves: 0,
    lineSolveLimit: 1_000_000,
    nodes: 0,
    nodeLimit: 0,
    aborted: false,
  };
  propagate(
    g,
    p,
    new Uint8Array(p.height).fill(1),
    new Uint8Array(p.width).fill(1),
    new Int8Array(p.width),
    new Int8Array(p.width),
    new Int8Array(p.height),
    new Int8Array(p.height),
    w2,
  );
  return g;
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const ids = readdirSync(inputDir).sort();
  const puzzles = ids.map((id) =>
    readPuzzle(id, readFileSync(join(inputDir, id, "puzzle.txt"), "utf8")),
  );
  // Bank the easy points first: smallest puzzles get the first time slices.
  puzzles.sort((a, b) => a.width * a.height - b.width * b.height);

  let remaining = puzzles.length;
  for (const p of puzzles) {
    const left = START_MS + WALL_BUDGET_MS - Date.now();
    // Fair share of the remaining wall time, capped per puzzle: the big
    // puzzles cannot be finished by search in any case, so they must not
    // starve the rest of the set. A puzzle may use up to 2x its share when
    // earlier puzzles finished fast.
    const share = Math.max(500, left / remaining);
    const deadline = Date.now() + Math.min(share * 2, left, 5_000);
    const solved = solveOne(p, deadline);
    const rows: string[] = [];
    for (let y = 0; y < p.height; y++) {
      let line = "";
      for (let x = 0; x < p.width; x++) {
        line += solved[y * p.width + x] === FILLED ? "#" : ".";
      }
      rows.push(line);
    }
    mkdirSync(join(outputDir, p.id), { recursive: true });
    writeFileSync(join(outputDir, p.id, "solution.txt"), rows.join("\n") + "\n");
    remaining--;
  }
}

main();
