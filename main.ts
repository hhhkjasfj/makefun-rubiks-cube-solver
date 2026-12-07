// Rubik's Cube solver — from-scratch Kociemba two-phase (IDA*) in one file.
// Built for make.fun "Build the best Rubik's Cube solver, 6 December 2026".
// Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt (54-letter Kociemba facelet string),
// writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves separated by spaces, HTM).
// Deterministic: every search cut-off is a node count, never the wall clock.
// No network, no clock reads, no randomness. Plain JS in a .ts file (erasable syntax only).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B (Kociemba order). A move number is face*3 + power
// (power 0 = quarter turn clockwise, 1 = half turn, 2 = counter-quarter).
const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);

// The six quarter turns as cubie permutations / orientation deltas.
// cp/co: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// ep/eo: edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet positions of each corner / edge (Kociemba net, face*9 + n, n 0..8).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Compose two cubie moves: apply A then B (the kit's cornerMultiply convention:
// newCp[to] = A.cp[B.cp[to]], newCo[to] = (A.co[B.cp[to]] + B.co[to]) % 3).
function composeMove(A, B) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// The 18 moves: face*3 + power, power 0/1/2 = quarter / half / counter-quarter.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let m = IDENTITY;
  for (let p = 0; p < 3; p++) { m = composeMove(m, BASIC[f]); MOVES.push(m); }
}
// Apply move m to a cubie state (returns a fresh state).
function applyMoveTo(s, m) {
  const M = MOVES[m];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = s.cp[M.cp[i]]; co[i] = (s.co[M.cp[i]] + M.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = s.ep[M.ep[i]]; eo[i] = (s.eo[M.ep[i]] + M.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
function applyMoves(s, moves) {
  let cur = s;
  for (const m of moves) cur = applyMoveTo(cur, m);
  return cur;
}

// Parse a 54-letter facelet string into a cubie state (null when invalid).
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// Corner orientation 0..2186 (base 3 over co[0..6]).
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// Edge orientation 0..2047 (base 2 over eo[0..10]).
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
// E-slice edge positions 0..494: the 4 middle-slice edges (FR FL BL BR = 8..11)
// sit in 4 of the 12 slots. The coordinate is 494 minus the combinadic rank of
// the sorted slot list, so the solved arrangement (slots 8,9,10,11) is 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function sliceToEp(s) {
  const pos = new Array(4);
  let rem = 494 - s;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (binom(n + 1, k) <= rem) n++;
    pos[k - 1] = n;
    rem -= binom(n, k);
  }
  const ep = new Array(12);
  const sliceEdges = [8, 9, 10, 11];
  const udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0; let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = sliceEdges[si]; si++; }
    else { ep[i] = udEdges[ui]; ui++; }
  }
  return ep;
}
// Permutation index 0..n!-1 (Lehmer code over the piece-at-position array).
function permOf(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permToArr(idx, n) {
  const rest = [];
  for (let i = 0; i < n; i++) rest.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    p[i] = rest[c];
    rest.splice(c, 1);
  }
  return p;
}
// Phase-2 coordinates of a G1 state: corner perm (0..40319), UD-edge perm (0..40319),
// E-slice edge perm (0..23).
function cpOf(cp) { return permOf(cp); }
function epUDOf(ep) { return permOf(ep.slice(0, 8)); }
function slicePermOf(ep) { return permOf(ep.slice(8, 12).map((e) => e - 8)); }

// ---------------------------------------------------------------- move tables
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
function buildMoveTables() {
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  const cpMove = new Uint16Array(40320 * 10);
  const epMove = new Uint16Array(40320 * 10);
  const spMove = new Uint8Array(24 * 10);
  const idCp = [0, 1, 2, 3, 4, 5, 6, 7];
  const idEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const zeroCo = [0, 0, 0, 0, 0, 0, 0, 0];
  const zeroEo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0; t < 2187; t++) {
    const base = { cp: idCp, co: twistToCo(t), ep: idEp, eo: zeroEo };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMoveTo(base, m).co);
  }
  for (let f = 0; f < 2048; f++) {
    const base = { cp: idCp, co: zeroCo, ep: idEp, eo: flipToEo(f) };
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMoveTo(base, m).eo);
  }
  for (let s = 0; s < 495; s++) {
    const base = { cp: idCp, co: zeroCo, ep: sliceToEp(s), eo: zeroEo };
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMoveTo(base, m).ep);
  }
  for (let c = 0; c < 40320; c++) {
    const base = { cp: permToArr(c, 8), co: zeroCo, ep: idEp, eo: zeroEo };
    for (let g = 0; g < 10; g++) cpMove[c * 10 + g] = cpOf(applyMoveTo(base, G1[g]).cp);
  }
  for (let e = 0; e < 40320; e++) {
    const base = { cp: idCp, co: zeroCo, ep: permToArr(e, 8).concat([8, 9, 10, 11]), eo: zeroEo };
    for (let g = 0; g < 10; g++) epMove[e * 10 + g] = epUDOf(applyMoveTo(base, G1[g]).ep);
  }
  for (let s = 0; s < 24; s++) {
    const base = { cp: idCp, co: zeroCo, ep: [0, 1, 2, 3, 4, 5, 6, 7].concat(permToArr(s, 4).map((x) => x + 8)), eo: zeroEo };
    for (let g = 0; g < 10; g++) spMove[s * 10 + g] = slicePermOf(applyMoveTo(base, G1[g]).ep);
  }
  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove };
}

// ---------------------------------------------------------------- pruning tables
// BFS distances (255 = unreached) from the solved state under the phase's moves.
function bfsPrune(size, nMoves, next) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = next(s, m);
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
function buildPruneTables(T) {
  const p1a = bfsPrune(2048 * 495, 18, (s, m) => {
    const fl = (s / 495) | 0; const sl = s % 495;
    return T.flipMove[fl * 18 + m] * 495 + T.sliceMove[sl * 18 + m];
  });
  const p1b = bfsPrune(2187 * 495, 18, (s, m) => {
    const tw = (s / 495) | 0; const sl = s % 495;
    return T.twistMove[tw * 18 + m] * 495 + T.sliceMove[sl * 18 + m];
  });
  const p2a = bfsPrune(24 * 40320, 10, (s, g) => {
    const sp = (s / 40320) | 0; const cp = s % 40320;
    return T.spMove[sp * 10 + g] * 40320 + T.cpMove[cp * 10 + g];
  });
  const p2b = bfsPrune(24 * 40320, 10, (s, g) => {
    const sp = (s / 40320) | 0; const ep = s % 40320;
    return T.spMove[sp * 10 + g] * 40320 + T.epMove[ep * 10 + g];
  });
  return { p1a, p1b, p2a, p2b };
}

// ---------------------------------------------------------------- search
// Node budgets are the only cut-offs (deterministic: no clock, no randomness).
// Per cube: at most NODE_BUDGET nodes across all depth iterations.
const NODE_BUDGET = 30000000;
const RESCUE_BUDGET = 3000000; // rescue pass budget per view (find any valid solution)
const P1_SOLUTIONS_PER_DEPTH = 200; // phase-1 solutions tried per depth before giving up
const P1_MAX_DEPTH = 12;
const P2_MAX_DEPTH = 18;
const TOTAL_MAX = 22;   // first pass: solutions up to 22 moves
const TOTAL_RESCUE = 28; // rescue pass if nothing found yet

let T; let P;
let nodes = 0;
let cumNodes = 0;
let nodeLimit = 6000000;
let aborted = false;

function faceOf(m) { return (m / 3) | 0; }
function axisOf(m) { return faceOf(m) % 3; }

// Phase 1 DFS: reach G1 (twist 0, flip 0, slice 0) at any depth up to maxDepth.
// Collects move sequences into `out` (each a list of move numbers).
function dfs1(depth, maxDepth, lastFace, lastAxis, tw, fl, sl, path, out) {
  if (out.length >= P1_SOLUTIONS_PER_DEPTH || aborted) return;
  if (++nodes > nodeLimit) { aborted = true; return; }
  const pr = Math.max(P.p1a[fl * 495 + sl], P.p1b[tw * 495 + sl]);
  if (pr === 0) { out.push(path.slice(0, depth)); return; }
  if (depth + pr > maxDepth) return;
  for (let m = 0; m < 18; m++) {
    const face = faceOf(m);
    const axis = axisOf(m);
    if (axis === lastAxis && face <= lastFace) continue; // same face, or opposite face out of canonical order
    path[depth] = m;
    dfs1(depth + 1, maxDepth, face, axis,
      T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], T.sliceMove[sl * 18 + m],
      path, out);
    if (out.length >= P1_SOLUTIONS_PER_DEPTH || aborted) return;
  }
}

// Phase 2 DFS: from a G1 state, solve within maxDepth using the 10 G1 moves.
// Returns the move list, or null.
function dfs2(depth, maxDepth, lastFace, lastAxis, cp, ep, sp, path) {
  if (aborted) return null;
  if (++nodes > nodeLimit) { aborted = true; return null; }
  const pr = Math.max(P.p2a[sp * 40320 + cp], P.p2b[sp * 40320 + ep]);
  if (pr === 0) return path.slice(0, depth);
  if (depth + pr > maxDepth) return null;
  for (let g = 0; g < 10; g++) {
    const m = G1[g];
    const face = faceOf(m);
    const axis = axisOf(m);
    if (axis === lastAxis && face <= lastFace) continue;
    path[depth] = m;
    const r = dfs2(depth + 1, maxDepth, face, axis,
      T.cpMove[cp * 10 + g], T.epMove[ep * 10 + g], T.spMove[sp * 10 + g], path);
    if (r !== null) return r;
    if (aborted) return null;
  }
  return null;
}

// One two-phase pass on a cube with a fixed node budget. Returns the shortest
// move list found (up to TOTAL_MAX), or null. If the first pass finds nothing,
// a cheap rescue runs on its own small budget: phase 1 once at depth 12,
// phase 2 at depth 16 per state found — a valid (if longer) solution is worth
// far more than an empty one.
function solveWithBudget(cube, budget, rescueBudget) {
  if (!T) { T = buildMoveTables(); P = buildPruneTables(T); }
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  const p1lb = Math.max(P.p1a[fl0 * 495 + sl0], P.p1b[tw0 * 495 + sl0]);
  const path1 = new Array(P1_MAX_DEPTH + 1);
  const path2 = new Array(P2_MAX_DEPTH + 1);
  // One shared node budget for the first pass.
  nodes = 0; aborted = false; nodeLimit = budget;

  for (let total = p1lb; total <= TOTAL_MAX; total++) {
    for (let d1 = Math.max(p1lb, total - P2_MAX_DEPTH); d1 <= Math.min(P1_MAX_DEPTH, total); d1++) {
      const d2 = total - d1;
      const sols1 = [];
      dfs1(0, d1, -1, -1, tw0, fl0, sl0, path1, sols1);
      if (aborted) break;
      const seen = new Set();
      const cand = [];
      for (const s1 of sols1) {
        const g = applyMoves(cube, s1);
        const cp = cpOf(g.cp); const ep = epUDOf(g.ep); const sp = slicePermOf(g.ep);
        const key = (cp * 40320 + ep) * 24 + sp; // one G1 state, one phase-2 try
        if (seen.has(key)) continue;
        seen.add(key);
        const lb2 = Math.max(P.p2a[sp * 40320 + cp], P.p2b[sp * 40320 + ep]);
        cand.push({ s1, cp, ep, sp, lb2 });
      }
      cand.sort((a, b) => a.lb2 - b.lb2);
      for (const c of cand) {
        if (c.lb2 > d2) continue;
        const sol2 = dfs2(0, d2, -1, -1, c.cp, c.ep, c.sp, path2);
        if (sol2 !== null) { cumNodes += nodes; return c.s1.concat(sol2); }
        if (aborted) break;
      }
      if (aborted) break;
    }
    if (aborted) break;
  }
  cumNodes += nodes;

  // Rescue pass on its own small budget.
  nodes = 0; aborted = false; nodeLimit = rescueBudget;
  const sols1 = [];
  dfs1(0, P1_MAX_DEPTH, -1, -1, tw0, fl0, sl0, path1, sols1);
  const seen = new Set();
  for (const s1 of sols1) {
    const g = applyMoves(cube, s1);
    const cp = cpOf(g.cp); const ep = epUDOf(g.ep); const sp = slicePermOf(g.ep);
    const key = (cp * 40320 + ep) * 24 + sp;
    if (seen.has(key)) continue;
    seen.add(key);
    const sol2 = dfs2(0, TOTAL_RESCUE - s1.length, -1, -1, cp, ep, sp, path2);
    if (sol2 !== null) { cumNodes += nodes; return s1.concat(sol2); }
    if (aborted) break;
  }
  cumNodes += nodes;
  return null; // caller writes an empty (0-point, valid-format) answer
}

// The inverse cube: solving it and inverting the moves solves the original.
// (cp'/co'/ep'/eo' invert the piece permutation and its orientations.)
function invertCube(s) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[s.cp[i]] = i; co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[s.ep[i]] = i; eo[s.ep[i]] = s.eo[i]; }
  return { cp, co, ep, eo };
}
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m - (m % 3)) + [2, 1, 0][m % 3];
  }
  return out;
}

// Solve one cube. Returns a move list (empty only if the cube is already solved).
// Two views: the cube itself, then (when the first view's answer is longer than
// 20 moves) its inverse — the two-phase search often finds a shorter solution
// on the inverse, and inverting those moves solves the original.
function solveOne(cube) {
  cumNodes = 0;
  let best = solveWithBudget(cube, NODE_BUDGET, RESCUE_BUDGET);
  if (best === null || best.length > 19) {
    const inv = solveWithBudget(invertCube(cube), NODE_BUDGET, RESCUE_BUDGET);
    if (inv !== null) {
      const back = invertMoves(inv);
      if (best === null || back.length < best.length) best = back;
    }
  }
  return best;
}

// ---------------------------------------------------------------- main
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  T = buildMoveTables();
  P = buildPruneTables(T);
  for (const id of readdirSync(I).sort()) {
    let moves = [];
    try {
      const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cube = fromFacelets(text);
      if (cube !== null) {
        const sol = solveOne(cube);
        if (sol !== null) moves = sol;
      }
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

// Exported for local diagnostics only; the grader runs this file directly.
export { buildMoveTables, buildPruneTables, twistOf, flipOf, sliceOf, cpOf, epUDOf, slicePermOf, fromFacelets, applyMoveTo, applyMoves, MOVES, MOVE_NAMES, G1, solveOne };
export function __debugNodes() { return nodes; }
export function __debugAborted() { return aborted; }
export function __debugCumNodes() { return cumNodes; }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
