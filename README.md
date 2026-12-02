# nonogram-solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/salarsi/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/salarsi/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A deterministic nonogram (picross) solver, written for make.fun's
[Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202)
bounty. `main.ts` at the repository root answers a whole set of ten puzzles in
one run, on Node 22, with nothing installed.

## How it solves

1. **Line propagation.** Every row and every column is solved exactly, to a
   fixed point: a suffix-feasibility DP over `(block, position)` states, with an
   explicit empty gap cell between blocks, plus a prefix reachability pass. A
   cell is set when every arrangement of its line's clues agrees on it. Changed
   rows enqueue their columns and changed columns their rows.
2. **Probing.** Each still-unknown cell is tried filled and empty with
   propagation on a copy; a value that contradicts is ruled out, and cells both
   trials agree on are set. This repeats until a pass moves nothing, and stops
   early on a puzzle probing cannot help, so a hard instance does not spend the
   whole wall budget.
3. **Depth-first search.** Anything still open is searched by branching on the
   line with the fewest candidate arrangements (minimum remaining values),
   filled tried before empty, under a work budget.

Every budget is counted in work steps, never wall time, so a run is
deterministic: the same set always writes the same bytes. Puzzles are processed
smallest first.

## Run it

```sh
node main.ts            # reads /input, writes /output/<id>/solution.txt
```

or against the kit's practice set:

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=practice/reference \
  MAKEFUN_SCORES_DIR=scores node program/scorer/score.ts
```

`puzzle.txt` is `"<width> <height>"`, then one line of block lengths a row
(top to bottom), then one a column (left to right). `solution.txt` is the grid,
one line a row, `#` filled and `.` empty.

## Practice score

On the kit's ten practice instances the solver answers all ten in the stated
format and solves the six smaller ones (15–50 a side) in under ten seconds; the four
60–70 instances are dense, uniquely-solvable drawings whose line structure
leaves almost nothing to propagation, and are answered with a valid partial
grid. See `screenshots/`.

## Licence

MIT, see [LICENSE](LICENSE).
