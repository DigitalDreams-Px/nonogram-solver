# Nonogram solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/DigitalDreams-Px/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/DigitalDreams-Px/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Bounty: [Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202)

One program that answers a set of 10 nonogram puzzles. Each puzzle gives its
width and height, then the block lengths of every row and every column; the
program writes a grid of `#` (filled) and `.` (empty) that satisfies every
clue.

## How it works

- **Exact line solving** — a forward/backward placement DP over each row and
  column settles every cell that all consistent placements agree on.
- **Propagation** to a fixed point, with dirty-line tracking so only lines
  whose cells changed are re-solved.
- **Probing** — every unknown cell is tried both ways on a copy; a value that
  contradicts is ruled out and the surviving trial's whole propagated grid is
  adopted, and cells both trials agree on are set. This collapses the medium
  puzzles almost entirely.
- **Depth-first search** — when propagation and probing stall, the solver
  branches on the placements of the most constrained line (fewest consistent
  placements), falling back to a single balanced cell when a line has too many
  placements to enumerate.
- **Deterministic budgets** — the search is bounded by work counts (nodes and
  line solves), never by the clock, so two executions write the same bytes;
  the clock is only an emergency brake inside the 60 s wall budget.

Practice set (kit): **600,000** — the six smallest puzzles solved, the four
60–70-a-side puzzles left as valid-format partial grids.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is TypeScript with only erasable syntax (no install step, standard
library only) and runs under Node 22+ as `node main.ts`. It reads
`<input>/<id>/puzzle.txt` for each instance and writes
`<output>/<id>/solution.txt`.
