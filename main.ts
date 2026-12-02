// Nonogram (picross) solver for make.fun's "Build the best nonogram solver" bounty.
//
// Pipeline per puzzle:
//   1. line propagation to a fixed point (exact arc consistency on rows/cols);
//   2. probing: every still-unknown cell is tried both ways with propagation,
//      a value that contradicts is ruled out, and cells both trials agree on are
//      set — repeated until nothing moves (stops early on a puzzle it cannot
//      help, so a hard instance does not eat the whole wall budget);
//   3. if anything is still unknown, depth-first search branching on the line
//      with the fewest candidate arrangements (minimum remaining values).
//
// Everything is counted in "work" steps, never wall time, so the answer is
// deterministic: the same set always writes the same bytes. Puzzles are
// processed smallest first, so the cheap points are banked before the budget
// runs out.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Clue = number[];

interface Puzzle {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const head = lines[0]!.trim().split(/\s+/).map(Number);
  const width = head[0]!;
  const height = head[1]!;
  const clue = (l: string): Clue => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/**
 * Solve one line: 1 when the clues and the decided cells are consistent, 0 when
 * they contradict. With `forced`, its `fill`/`empty` flags mark every cell some
 * satisfying arrangement fills, respectively leaves empty; a cell is forced
 * exactly when one flag is set and the other is not.
 *
 * Suffix-feasibility DP over (i, j) = "blocks i..m-1 fit in cells [j, n)", with
 * an explicit empty gap cell between blocks, then a prefix reachability pass.
 * A block placement is on some arrangement exactly when it is reachable from
 * the left and feasible to the right.
 */
function lineSolve(
  n: number,
  clue: Clue,
  cells: ArrayLike<number>,
  forced?: { fill: Uint8Array; empty: Uint8Array },
): number {
  const m = clue.length;
  const pf = new Int32Array(n + 1);
  const pe = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = cells[i];
    pf[i + 1] = pf[i]! + (v === FILLED ? 1 : 0);
    pe[i + 1] = pe[i]! + (v === EMPTY ? 1 : 0);
  }
  const hasFilled = (a: number, b: number) => pf[b]! - pf[a]! > 0;
  const hasEmpty = (a: number, b: number) => pe[b]! - pe[a]! > 0;
  const need = new Int32Array(m + 1);
  for (let i = m - 1; i >= 0; i--) need[i] = clue[i]! + (i + 1 <= m - 1 ? need[i + 1]! + 1 : 0);

  const W = n + 1;
  const F = new Uint8Array((m + 1) * W);
  for (let j = 0; j <= n; j++) F[m * W + j] = hasFilled(j, n) ? 0 : 1;
  for (let i = m - 1; i >= 0; i--) {
    const c = clue[i]!;
    const pmax = n - need[i]!;
    const base = i * W;
    const next = (i + 1) * W;
    for (let j = 0; j <= n; j++) {
      let ok = 0;
      for (let p = j; p <= pmax; p++) {
        if (hasFilled(j, p)) break;
        if (hasEmpty(p, p + c)) continue;
        const end = p + c;
        if (i + 1 === m) {
          if (!hasFilled(end, n)) { ok = 1; break; }
        } else {
          if (end >= n) continue;
          if (cells[end] === FILLED) continue;
          if (F[next + end + 1]) { ok = 1; break; }
        }
      }
      F[base + j] = ok;
    }
  }
  if (!F[0]) return 0;
  if (!forced) return 1;
  if (m === 0) { for (let x = 0; x < n; x++) forced.empty[x] = 1; return 1; }

  const FR = new Uint8Array((m + 1) * W);
  FR[0] = 1;
  for (let i = 0; i < m; i++) {
    const c = clue[i]!;
    const pmax = n - need[i]!;
    const base = i * W;
    const next = (i + 1) * W;
    for (let j = 0; j <= n; j++) {
      if (!FR[base + j]) continue;
      for (let p = j; p <= pmax; p++) {
        if (hasFilled(j, p)) break;
        if (hasEmpty(p, p + c)) continue;
        const end = p + c;
        if (i + 1 === m) continue;
        if (end >= n) continue;
        if (cells[end] === FILLED) continue;
        if (!F[next + end + 1]) continue;
        FR[next + end + 1] = 1;
      }
    }
  }

  const fill = forced.fill;
  const empty = forced.empty;
  for (let i = 0; i < m; i++) {
    const c = clue[i]!;
    const pmax = n - need[i]!;
    const base = i * W;
    const next = (i + 1) * W;
    for (let j = 0; j <= n; j++) {
      if (!FR[base + j]) continue;
      for (let p = j; p <= pmax; p++) {
        if (hasFilled(j, p)) break;
        if (hasEmpty(p, p + c)) continue;
        const end = p + c;
        const feasible = i + 1 === m
          ? !hasFilled(end, n)
          : end < n && cells[end] !== FILLED && F[next + end + 1]! === 1;
        if (!feasible) continue;
        for (let x = p; x < end; x++) fill[x] = 1;
        for (let x = j; x < p; x++) empty[x] = 1;
        if (i + 1 < m) empty[end] = 1;
        else for (let x = end; x < n; x++) empty[x] = 1;
      }
    }
  }
  return 1;
}

/** How many arrangements a line admits, capped: values above `cap` come back as `cap + 1`. */
function countLine(n: number, clue: Clue, cells: ArrayLike<number>, cap: number): number {
  const m = clue.length;
  const pf = new Int32Array(n + 1);
  const pe = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = cells[i];
    pf[i + 1] = pf[i]! + (v === FILLED ? 1 : 0);
    pe[i + 1] = pe[i]! + (v === EMPTY ? 1 : 0);
  }
  const hasFilled = (a: number, b: number) => pf[b]! - pf[a]! > 0;
  const hasEmpty = (a: number, b: number) => pe[b]! - pe[a]! > 0;
  const need = new Int32Array(m + 1);
  for (let i = m - 1; i >= 0; i--) need[i] = clue[i]! + (i + 1 <= m - 1 ? need[i + 1]! + 1 : 0);
  const W = n + 1;
  let cur = new Float64Array(W);
  for (let j = 0; j <= n; j++) cur[j] = hasFilled(j, n) ? 0 : 1;
  for (let i = m - 1; i >= 0; i--) {
    const c = clue[i]!;
    const pmax = n - need[i]!;
    const nxt = new Float64Array(W);
    for (let j = 0; j <= n; j++) {
      let sum = 0;
      for (let p = j; p <= pmax; p++) {
        if (hasFilled(j, p)) break;
        if (hasEmpty(p, p + c)) continue;
        const end = p + c;
        if (i + 1 === m) {
          if (hasFilled(end, n)) continue;
        } else {
          if (end >= n) continue;
          if (cells[end] === FILLED) continue;
        }
        sum += cur[(i + 1 === m ? end : end + 1)]!;
        if (sum > cap) { sum = cap + 1; break; }
      }
      nxt[j] = sum;
    }
    cur = nxt;
  }
  return cur[0]!;
}

/**
 * Line propagation to a fixed point, seeded from the given dirty rows and
 * columns (all of them when null). Changed rows enqueue their columns and vice
 * versa. Returns 0 when some line contradicts its clues.
 */
function propagate(
  grid: Uint8Array,
  width: number,
  height: number,
  rows: Clue[],
  cols: Clue[],
  seedRows?: Uint8Array,
  seedCols?: Uint8Array,
): number {
  const inQ = new Uint8Array(width + height);
  const q: number[] = [];
  const push = (t: number) => { if (!inQ[t]) { inQ[t] = 1; q.push(t); } };
  if (seedRows && seedCols) {
    for (let y = 0; y < height; y++) if (seedRows[y]) push(y);
    for (let x = 0; x < width; x++) if (seedCols[x]) push(height + x);
  } else {
    for (let i = 0; i < width + height; i++) push(i);
  }

  const fillR = new Uint8Array(width);
  const emptyR = new Uint8Array(width);
  const fillC = new Uint8Array(height);
  const emptyC = new Uint8Array(height);
  const bufR = new Uint8Array(width);
  const bufC = new Uint8Array(height);

  let head = 0;
  while (head < q.length) {
    const t = q[head++]!;
    inQ[t] = 0;
    if (t < height) {
      const y = t;
      const off = y * width;
      for (let x = 0; x < width; x++) bufR[x] = grid[off + x]!;
      fillR.fill(0); emptyR.fill(0);
      if (!lineSolve(width, rows[y]!, bufR, { fill: fillR, empty: emptyR })) return 0;
      for (let x = 0; x < width; x++) {
        if (grid[off + x] !== UNKNOWN) continue;
        if (fillR[x] && !emptyR[x]) { grid[off + x] = FILLED; push(height + x); }
        else if (emptyR[x] && !fillR[x]) { grid[off + x] = EMPTY; push(height + x); }
      }
    } else {
      const x = t - height;
      for (let y = 0; y < height; y++) bufC[y] = grid[y * width + x]!;
      fillC.fill(0); emptyC.fill(0);
      if (!lineSolve(height, cols[x]!, bufC, { fill: fillC, empty: emptyC })) return 0;
      for (let y = 0; y < height; y++) {
        const idx = y * width + x;
        if (grid[idx] !== UNKNOWN) continue;
        if (fillC[y] && !emptyC[y]) { grid[idx] = FILLED; push(y); }
        else if (emptyC[y] && !fillC[y]) { grid[idx] = EMPTY; push(y); }
      }
    }
  }
  return 1;
}

/**
 * Probing: line solve, then try each unknown cell filled and empty on a copy;
 * a value that contradicts is ruled out, cells both trials agree on are set.
 * Repeats until a pass moves nothing. Stops after `abortAfter` cells examined
 * in a pass that moved nothing (a puzzle probing cannot help), so hard
 * instances do not spend the whole budget. Returns 'solved', 'stuck' or
 * 'contradiction', and counts a propagation in `work`.
 */
function probe(
  grid: Uint8Array,
  width: number,
  height: number,
  rows: Clue[],
  cols: Clue[],
  budget: number,
  abortAfter: number,
): { status: string; work: number } {
  let work = 0;
  if (!propagate(grid, width, height, rows, cols)) return { status: 'contradiction', work };
  work++;
  for (let pass = 0; pass < 30; pass++) {
    let moved = false;
    let examined = 0;
    let movedThisPass = 0;
    for (let idx = 0; idx < grid.length; idx++) {
      if (grid[idx] !== UNKNOWN) continue;
      examined++;
      const y = (idx / width) | 0;
      const x = idx - y * width;
      const sr = new Uint8Array(height); sr[y] = 1;
      const sc = new Uint8Array(width); sc[x] = 1;

      const a = grid.slice(); a[idx] = FILLED;
      const okA = propagate(a, width, height, rows, cols, sr, sc);
      work++;
      if (!okA) {
        grid[idx] = EMPTY;
        moved = true; movedThisPass++;
        if (!propagate(grid, width, height, rows, cols, sr, sc)) return { status: 'contradiction', work };
        work++;
        continue;
      }

      const b = grid.slice(); b[idx] = EMPTY;
      const okB = propagate(b, width, height, rows, cols, sr, sc);
      work++;
      if (!okB) {
        grid[idx] = FILLED;
        moved = true; movedThisPass++;
        if (!propagate(grid, width, height, rows, cols, sr, sc)) return { status: 'contradiction', work };
        work++;
        continue;
      }

      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) { grid[i] = a[i]!; changed = true; }
      }
      if (changed) {
        moved = true; movedThisPass++;
        if (!propagate(grid, width, height, rows, cols, sr, sc)) return { status: 'contradiction', work };
        work++;
      }
      if (work > budget) return { status: 'stuck', work };
      if (movedThisPass === 0 && examined >= abortAfter) return { status: 'stuck', work };
    }
    if (!moved) return { status: 'stuck', work };
    let unknown = false;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) { unknown = true; break; }
    if (!unknown) return { status: 'solved', work };
    if (work > budget) return { status: 'stuck', work };
  }
  return { status: 'stuck', work };
}

interface Branch { row: boolean; index: number; cell: number; }

/** The line with the fewest arrangements (MRV), and its first unknown cell. Ties: rows, then low index. */
function chooseBranch(
  grid: Uint8Array,
  width: number,
  height: number,
  rows: Clue[],
  cols: Clue[],
): Branch | null {
  let best: Branch | null = null;
  let bestCount = Infinity;
  const bufR = new Uint8Array(width);
  const bufC = new Uint8Array(height);

  const consider = (row: boolean, index: number, n: number, clue: Clue, buf: Uint8Array) => {
    let unknown = -1;
    const off = row ? index * width : index;
    const step = row ? 1 : width;
    for (let i = 0; i < n; i++) {
      buf[i] = grid[off + i * step]!;
      if (unknown < 0 && buf[i] === UNKNOWN) unknown = i;
    }
    if (unknown < 0) return;
    const count = countLine(n, clue, buf, bestCount === Infinity ? 1 << 20 : bestCount);
    if (count < bestCount) { bestCount = count; best = { row, index, cell: unknown }; }
  };

  for (let y = 0; y < height && bestCount > 2; y++) consider(true, y, width, rows[y]!, bufR);
  for (let x = 0; x < width && bestCount > 2; x++) consider(false, x, height, cols[x]!, bufC);
  return best;
}

/** Depth-first search over undecided cells, filled tried before empty, up to a work budget. */
function search(
  grid: Uint8Array,
  width: number,
  height: number,
  rows: Clue[],
  cols: Clue[],
  state: { work: number; budget: number },
): Uint8Array | null {
  if (++state.work > state.budget) return null;
  if (!propagate(grid, width, height, rows, cols)) return null;
  const branch = chooseBranch(grid, width, height, rows, cols);
  if (!branch) return grid;
  const idx = branch.row ? branch.index * width + branch.cell : branch.cell * width + branch.index;
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[idx] = value;
    const solved = search(next, width, height, rows, cols, state);
    if (solved) return solved;
    if (state.work > state.budget) return null;
  }
  return null;
}

function render(grid: Uint8Array, width: number, height: number): string {
  const out: string[] = [];
  for (let y = 0; y < height; y++) {
    let line = '';
    for (let x = 0; x < width; x++) line += grid[y * width + x] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

/**
 * Budgets, counted in work steps instead of wall time, so the answer is
 * deterministic. They are chosen so the whole set stays well inside 60 s on one
 * CPU: probing a puzzle that does not help stops early, and the depth-first
 * search only runs on a puzzle probing has left nearly decided (a puzzle with
 * hundreds of cells still open cannot be finished by search inside the wall,
 * so it is answered with its partial grid rather than burning the budget).
 */
/**
 * Budgets, counted in work steps instead of wall time, so the answer is
 * deterministic. A single global cap on each stage keeps the whole set well
 * inside the 60 s wall even when several large instances probe expensively:
 * the server's sandbox can run slower than this machine.
 */
const PROBE_WORK_TOTAL = 22000;
const SEARCH_NODES_TOTAL = 6000;
const SEARCH_NODES_PER_PUZZLE = 3000;
const SEARCH_MAX_OPEN = 500;

function main(): void {
  const ids = readdirSync(IN).sort();
  const puzzles: { id: string; puzzle: Puzzle; size: number }[] = [];
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(IN, id, 'puzzle.txt'), 'utf8'));
    puzzles.push({ id, puzzle, size: puzzle.width * puzzle.height });
  }
  // Smallest first: the cheap points are banked before the budget runs out.
  puzzles.sort((a, b) => a.size - b.size || (a.id < b.id ? -1 : 1));

  let probeWorkLeft = PROBE_WORK_TOTAL;
  let searchNodesLeft = SEARCH_NODES_TOTAL;
  for (const { id, puzzle } of puzzles) {
    const { width, height, rows, cols } = puzzle;
    const grid = new Uint8Array(width * height);
    let solved: Uint8Array | null = null;

    if (propagate(grid, width, height, rows, cols)) {
      let open = 0;
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) open++;
      if (open === 0) solved = grid;
    }

    if (!solved && probeWorkLeft > 0) {
      const abortAfter = Math.min(300, Math.max(1, width * height));
      const r = probe(grid, width, height, rows, cols, probeWorkLeft, abortAfter);
      probeWorkLeft -= r.work;
      if (r.status === 'solved') solved = grid;
    }

    if (!solved) {
      let open = 0;
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) open++;
      if (open > 0 && open <= SEARCH_MAX_OPEN && searchNodesLeft > 0) {
        const budget = Math.min(SEARCH_NODES_PER_PUZZLE, searchNodesLeft);
        const state = { work: 0, budget };
        const found = search(grid, width, height, rows, cols, state);
        searchNodesLeft -= state.work;
        if (found) solved = found;
      }
    }

    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), render(solved ?? grid, width, height));
  }
}

main();
