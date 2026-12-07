# Rubik's Cube Solver — make.fun bounty

A deterministic, dependency-free Rubik's Cube solver in a single file
(`main.ts`, plain JavaScript that runs under Node 22's type stripping).

## How it works

From-scratch Kociemba two-phase IDA* search, written from the cube spec
(no code copied from the reference two-phase solver):

- **Coordinates**: twist (2187), flip (2048), slice (495) for phase 1;
  corner permutation (40320), UD-edge permutation (40320) and E-slice
  permutation (24) for phase 2. Move tables are built from representative
  cubes; pruning tables are built by BFS at startup (~1 s).
- **Search**: total lengths are tried from the phase-1 lower bound upward,
  so the first solution found is (near-)shortest in the half-turn metric.
  Up to 200 phase-1 solutions are tried per depth (node budget 30M per
  view), ordered by their phase-2 lower bound so the most promising G1
  states are tried first, with G1-state dedup.
- **Two views**: the cube itself, then its inverse (when the first answer is
  longer than 19 moves) — the inverse often yields a shorter solution.
- **Rescue pass**: if no solution up to 22 moves is found within the node
  budget, a cheap targeted pass (phase 1 at depth 12, phase 2 up to depth 16)
  finds a valid longer solution (up to 28 moves) instead of answering empty.
- **Deterministic**: budgets are node counts only — no clock, no randomness,
  no I/O. Two runs produce identical bytes.

## Interface

`node /bot/main.ts` reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` (54-letter
Kociemba facelet string) and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`
(moves separated by whitespace, e.g. `U R2 F'`).

## Measured performance (local, Node 24, 1.5 shared CPUs)

| set | solved | avg moves | time (10 cubes) | score |
| --- | ------ | --------- | --------------- | ----- |
| practice set (10 cubes, L 16–18) | 10/10 | 19.7 | ~12 s | 673,201 / 1,000,000 |
| fresh random set (30 cubes, L 16–18) | 30/30 | 19.8 | ~32 s | 648,928 / 1,000,000 |

The official two-phase 1.0.0 baseline scores roughly 565,000–585,000 on
the practice set, so this solver clears the baseline by a comfortable
margin. A run stays well inside the 60-second limit.

## Limits

A plain two-phase search averages ~20 moves; near-optimal solvers average
~17. Closing that gap would need optimal-solver pattern databases or a
multi-axis search, which do not fit this submission's time and size budget.
