// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
//
// Approach: Herbert Kociemba's two-phase algorithm, implemented from scratch in
// this file. Phase 1 drives the cube into the subgroup G1 = <U, D, R2, F2, L2, B2>
// (all corners oriented, all edges oriented, the four UD-slice edges in the slice).
// Phase 2 then solves inside G1, where only U/D quarter turns and half turns of
// the other faces are allowed. Both phases are iterative-deepening searches
// (IDA*) guided by pruning tables built at runtime.
//
// To beat the house baseline (which stops at its FIRST solution of at most 22
// moves), each cube is solved twice -- once directly and once via its inverse
// (the inverse cube's search tree is different, so a budgeted search often finds
// a shorter solution there) -- and each search keeps improving on its first
// solution until a fixed NODE budget is spent. Budgets are counted in search
// nodes, never wall-clock time, so the program is fully deterministic: two runs
// on the same set write byte-identical outputs.
//
// Node budgets (per cube): first solution up to 40M nodes (safety cap; a first
// solution normally costs well under 3M), then up to 10M nodes improving the
// forward solution and 10M improving the inverse solution. Table building costs
// about 1.5 s once; a full 10-cube run takes roughly 11 s on this machine, well
// inside the 60 s wall budget.
//
// Move numbering: move = face * 3 + power, faces U R F D L B = 0..5, power 0 a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ constants

const FACES = 'URFDLB';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB. Edge positions:
// UR UF UL UB DR DF DL DB FR FL BL BR. A facelet index is face * 9 + row * 3
// + col, faces in U R F D L B order, each face read row by row from outside.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation deltas. For a turn,
// newCubie[to] = oldCubie[from] with the orientation delta added (mod 3 corners,
// mod 2 edges). cp[to] names the corner that moves INTO position `to`.
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// ---------------------------------------------------------------- combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) s = (s * i) / j;
  return s;
}

// Rank of a sorted k-subset of {0..n-1}: sum of C(pos[i], i + 1).
function combRank(pos: number[]): number {
  let r = 0;
  for (let i = 0; i < pos.length; i++) r += cnk(pos[i], i + 1);
  return r;
}

// Inverse of combRank: the sorted k-subset of {0..n-1} with the given rank.
function combUnrank(rank: number, k: number, n: number): number[] {
  const pos = new Array<number>(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= rank) p++;
    pos[i] = p;
    rank -= cnk(p, i + 1);
  }
  return pos;
}

// Lehmer code rank of a permutation of 0..k-1.
function permRank(p: number[]): number {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}

// Inverse of permRank.
function permUnrank(rank: number, k: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < k; i++) avail.push(i);
  const p = new Array<number>(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const c = (rank / f) | 0;
    rank -= c * f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}

// ------------------------------------------------------------------ cubie cube

class Cube {
  cp: number[] = [0, 1, 2, 3, 4, 5, 6, 7];
  co: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  ep: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  eo: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  applyFace(face: number): void {
    const b = BASIC[face];
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = b.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + b.co[to]) % 3;
    }
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = b.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + b.eo[to]) % 2;
    }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
  }

  // Apply move m (face * 3 + power) once.
  applyMove(m: number): void {
    const times = (m % 3) + 1;
    const face = (m / 3) | 0;
    for (let i = 0; i < times; i++) this.applyFace(face);
  }

  applyMoves(moves: number[]): void {
    for (const m of moves) this.applyMove(m);
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    }
    return out.join('');
  }

  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// The inverse cube: solving it and inverting the solution solves this cube.
function invertCube(c: Cube): Cube {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// Invert a move list: reverse the order, invert each move (quarter turns swap
// direction, half turns stay).
function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const p = m % 3;
    out[i] = (m / 3 | 0) * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  }
  return out;
}

// ------------------------------------------------------------------ coordinates
//
// A coordinate packs one aspect of the cube into a small integer:
//   twist  (2187): corner orientations as a base-3 number of co[0..6]
//   flip   (2048): edge orientations as a base-2 number of eo[0..10]
//   slice  (11880): positions of the 4 UD-slice edges (FR, FL, BL, BR) among the
//                   12 edge slots, plus their order. The combination is ranked
//                   from the far end, so the solved slice (edges in slots
//                   8..11) has combination 0 and the coordinate is just the
//                   permutation (0..23) for any cube already in G1.
//   urfDlf (20160): positions of corners URF..DLF among the 8 corner slots,
//                   plus their order
//   urDf   (20160): positions of edges UR..DF among the 8 UD edge slots, plus
//                   their order -- meaningful only inside G1, where those six
//                   edges never leave slots 0..7
//   urUl   (1320):  positions of edges UR, UF, UL among the 12 slots + order
//   ubDf   (1320):  positions of edges UB, DR, DF among the 12 slots + order
// Each coordinate has a get (cube -> index) and a set (index -> cube with only
// that aspect defined; other pieces are left as -1 so get() still reads right).

function twistGet(c: Cube): number {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c: Cube, idx: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = idx % 3;
    idx = (idx / 3) | 0;
    parity += c.co[i];
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}

function flipGet(c: Cube): number {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c: Cube, idx: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = idx % 2;
    idx = (idx / 2) | 0;
    parity += c.eo[i];
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
}

// A subset coordinate over `pieces` (contiguous ids [lo..hi]) placed in `slots`
// positions. get() returns combRank(positions) * k! + permRank(order).
function subsetGet(
  perm: number[], lo: number, hi: number, slots: number, fromEnd: boolean,
): number {
  const k = hi - lo + 1;
  const pos: number[] = [];
  const order: number[] = [];
  for (let j = 0; j < slots; j++) {
    const p = perm[j];
    if (p >= lo && p <= hi) {
      pos.push(j);
      order.push(p - lo);
    }
  }
  if (pos.length !== k) return 0; // not a state this coordinate describes
  let comb: number;
  if (fromEnd) {
    // Rank the mirrored positions so the "home" slots (the last k slots) rank 0.
    const mir: number[] = [];
    for (let i = 0; i < k; i++) mir.push(slots - 1 - pos[k - 1 - i]);
    comb = combRank(mir);
  } else {
    comb = combRank(pos);
  }
  return comb * FACT[k] + permRank(order);
}

function subsetSet(
  perm: number[], lo: number, hi: number, slots: number, fromEnd: boolean, idx: number,
): void {
  const k = hi - lo + 1;
  const pr = idx % FACT[k];
  const cr = (idx / FACT[k]) | 0;
  const order = permUnrank(pr, k);
  let pos: number[];
  if (fromEnd) {
    const mir = combUnrank(cr, k, slots);
    pos = new Array<number>(k);
    for (let i = 0; i < k; i++) pos[i] = slots - 1 - mir[k - 1 - i];
  } else {
    pos = combUnrank(cr, k, slots);
  }
  for (let j = 0; j < slots; j++) perm[j] = -1;
  for (let i = 0; i < k; i++) perm[pos[i]] = lo + order[i];
}

const sliceGet = (c: Cube): number => subsetGet(c.ep, 8, 11, 12, true);
const sliceSet = (c: Cube, i: number): void => subsetSet(c.ep, 8, 11, 12, true, i);
const urfDlfGet = (c: Cube): number => subsetGet(c.cp, 0, 5, 8, false);
const urfDlfSet = (c: Cube, i: number): void => subsetSet(c.cp, 0, 5, 8, false, i);
const urDfGet = (c: Cube): number => subsetGet(c.ep, 0, 5, 8, false);
const urDfSet = (c: Cube, i: number): void => subsetSet(c.ep, 0, 5, 8, false, i);
const urUlGet = (c: Cube): number => subsetGet(c.ep, 0, 2, 12, false);
const urUlSet = (c: Cube, i: number): void => subsetSet(c.ep, 0, 2, 12, false, i);
const ubDfGet = (c: Cube): number => subsetGet(c.ep, 3, 5, 12, false);
const ubDfSet = (c: Cube, i: number): void => subsetSet(c.ep, 3, 5, 12, false, i);

// Corner parity: the parity of the corner permutation (a quarter turn flips
// it, a half turn does not).
function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) {
    for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  }
  return s % 2;
}

// ------------------------------------------------------------------ tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 11880;
const N_SLICE_COMB = 495; // C(12,4): where the slice edges sit
const N_SLICE_PERM = 24; // 4!: their order (the whole slice coordinate in G1)
const N_URFDLF = 20160;
const N_URDF = 20160;
const N_URUL = 1320;
const N_UBDF = 1320;

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (7 = no previous move): never the
// same face twice, and opposite faces only in the order U D, R L, F B, so
// commuting sequences are not searched twice.
function nextMoves(moves: number[]): Int8Array[] {
  const out: Int8Array[] = [];
  for (let last = 0; last < 7; last++) {
    const list: number[] = [];
    for (const m of moves) {
      const f = (m / 3) | 0;
      if (last === 6 || (f !== last && f !== last - 3)) list.push(m);
    }
    out.push(Int8Array.from(list));
  }
  return out;
}
const NEXT1 = nextMoves(Array.from({ length: 18 }, (_, i) => i));
const NEXT2 = nextMoves(MOVES2);

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  slice: Int32Array;
  urfDlf: Int32Array;
  urDf: Int32Array;
  urUl: Int32Array;
  ubDf: Int32Array;
  merge: Int32Array;
  pruneSliceTwist: Uint8Array;
  pruneSliceFlip: Uint8Array;
  pruneUrfDlf: Uint8Array;
  pruneUrDf: Uint8Array;
}

function buildMoveTable(
  size: number,
  set: (c: Cube, i: number) => void,
  get: (c: Cube) => number,
): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let k = 0; k < 3; k++) {
        cube.applyFace(face);
        table[i * 18 + face * 3 + k] = get(cube);
      }
      cube.applyFace(face); // fourth quarter turn restores the set state
    }
  }
  return table;
}

function buildPrune(
  size: number, moves: number[], next: (i: number, m: number) => number,
): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  // Every state these tables describe is reachable from 0 (the solved cube's
  // coordinates) by the moves given, so the loop always finishes with done =
  // size. The depth cap is only a guard against hanging the whole run if a
  // transition ever left a state unreachable: a state left at 255 can only be
  // one the search itself can never reach either, so it prunes nothing real.
  for (let depth = 0; done < size && depth < 40; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (j < size && table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

let T: Tables | null = null;

function initTables(): Tables {
  if (T) return T;
  const twist = buildMoveTable(N_TWIST, twistSet, twistGet);
  const flip = buildMoveTable(N_FLIP, flipSet, flipGet);
  const slice = buildMoveTable(N_SLICE, sliceSet, sliceGet);
  const urfDlf = buildMoveTable(N_URFDLF, urfDlfSet, urfDlfGet);
  const urDf = buildMoveTable(N_URDF, urDfSet, urDfGet);
  const urUl = buildMoveTable(N_URUL, urUlSet, urUlGet);
  const ubDf = buildMoveTable(N_UBDF, ubDfSet, ubDfGet);

  // merge[urUl * 336 + ubDf] = the URtoDF coordinate of the combined cube, or
  // -1 when the two halves claim the same slot. Inside G1 the six edges
  // UR..DF never leave slots 0..7, so both halves are below 336 there (their
  // combination index is at most C(5,1)+C(6,2)+C(7,3) = 55, times 6 orders).
  const merge = new Int32Array(336 * 336).fill(-1);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      urUlSet(a, x);
      ubDfSet(b, y);
      let clash = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            clash = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      if (!clash) merge[x * 336 + y] = urDfGet(b);
    }
  }

  const all18 = Array.from({ length: 18 }, (_, i) => i);
  // Phase-1 pruning: (slice position, twist) and (slice position, flip). The
  // slice after a move depends only on the slice before it, so the move table
  // is read at the representative state with permutation 0.
  const pruneSliceTwist = buildPrune(N_SLICE_COMB * N_TWIST, all18, (i, m) => {
    const sl = i % N_SLICE_COMB;
    const tw = (i / N_SLICE_COMB) | 0;
    return twist[tw * 18 + m] * N_SLICE_COMB + ((slice[sl * 24 * 18 + m] / 24) | 0);
  });
  const pruneSliceFlip = buildPrune(N_SLICE_COMB * N_FLIP, all18, (i, m) => {
    const sl = i % N_SLICE_COMB;
    const fl = (i / N_SLICE_COMB) | 0;
    return flip[fl * 18 + m] * N_SLICE_COMB + ((slice[sl * 24 * 18 + m] / 24) | 0);
  });
  // Phase-2 pruning: (URtoDF, slice order, parity) and (URFtoDLF, slice order,
  // parity). Inside G1 the slice coordinate is just its permutation (0..23).
  const pruneUrfDlf = buildPrune(N_SLICE_PERM * N_URFDLF * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const sl = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (urfDlf[c * 18 + m] * N_SLICE_PERM + slice[sl * 18 + m]) * 2 + (par ^ ((m % 3) === 1 ? 0 : 1));
  });
  const pruneUrDf = buildPrune(N_SLICE_PERM * N_URDF * 2, MOVES2, (i, m) => {
    const par = i % 2;
    const sl = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (urDf[c * 18 + m] * N_SLICE_PERM + slice[sl * 18 + m]) * 2 + (par ^ ((m % 3) === 1 ? 0 : 1));
  });

  T = { twist, flip, slice, urfDlf, urDf, urUl, ubDf, merge, pruneSliceTwist, pruneSliceFlip, pruneUrfDlf, pruneUrDf };
  return T;
}

// ------------------------------------------------------------------ search

const FIRST_NODE_CAP = 40_000_000;
const IMPROVE_NODES = 10_000_000;

interface SearchResult {
  moves: number[] | null;
  nodes: number;
}

// Two-phase IDA* search. With `firstOnly` it stops at the first solution of at
// most maxLength moves; otherwise it keeps searching until the node budget is
// spent, recording every shorter solution it finds.
function search(
  cube: Cube, maxLength: number, nodeBudget: number, firstOnly: boolean,
): SearchResult {
  const t = initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const slice0 = sliceGet(cube);
  const sliceComb0 = (slice0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urfDlf0 = urfDlfGet(cube);
  const urUl0 = urUlGet(cube);
  const ubDf0 = ubDfGet(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (fl: number, tw: number, sl: number): number => Math.max(
    t.pruneSliceFlip[fl * N_SLICE_COMB + sl],
    t.pruneSliceTwist[tw * N_SLICE_COMB + sl],
  );
  const dist2 = (ud: number, uc: number, sl: number, par: number): number => Math.max(
    t.pruneUrDf[(ud * N_SLICE_PERM + sl) * 2 + par],
    t.pruneUrfDlf[(uc * N_SLICE_PERM + sl) * 2 + par],
  );

  function phase2(
    depth: number, togo: number, urDf: number, urfDlf: number,
    sl: number, par: number, last: number,
  ): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urDf, urfDlf, sl, par) === 0;
    if (dist2(urDf, urfDlf, sl, par) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(
        depth + 1, togo - 1,
        t.urDf[urDf * 18 + m], t.urfDlf[urfDlf * 18 + m], t.slice[sl * 18 + m],
        par ^ ((m % 3) === 1 ? 0 : 1), (m / 3) | 0,
      )) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urfDlf = urfDlf0;
    let sl = slice0;
    let par = parity0;
    let urUl = urUl0;
    let ubDf = ubDf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urfDlf = t.urfDlf[urfDlf * 18 + m];
      sl = t.slice[sl * 18 + m];
      par ^= (m % 3) === 1 ? 0 : 1;
      urUl = t.urUl[urUl * 18 + m];
      ubDf = t.ubDf[ubDf * 18 + m];
    }
    const urDf = t.merge[urUl * 336 + ubDf];
    if (urDf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urDf, urfDlf, sl, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urDf, urfDlf, sl, par, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstOnly) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(
    depth: number, togo: number, fl: number, tw: number, sl: number, last: number,
  ): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      // A phase-1 solution whose last move is itself a phase-2 move is found
      // again with that move counted in phase 2, so it is skipped here.
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1, togo - 1,
        t.flip[fl * 18 + m], t.twist[tw * 18 + m],
        (t.slice[sl * 24 * 18 + m] / 24) | 0, (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, sliceComb0, 6);
  }
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// Solve one cube: secure a first solution of at most 22 moves, then spend a
// fixed node budget looking for a shorter one, on the cube and on its inverse,
// and keep the shorter of the two.
function improveSearch(cube: Cube): number[] | null {
  const first = search(cube, 22, FIRST_NODE_CAP, true);
  if (!first.moves) return null;
  let best = first.moves;
  if (best.length > 17) {
    const better = search(cube, best.length - 1, IMPROVE_NODES, false);
    if (better.moves) best = better.moves;
  }
  return best;
}

function solveCube(cube: Cube): number[] | null {
  const forward = improveSearch(cube);
  const inverse = improveSearch(invertCube(cube));
  const candidates: number[][] = [];
  if (forward) candidates.push(forward);
  if (inverse) candidates.push(invertMoves(inverse));
  if (candidates.length === 0) return null;
  let best = candidates[0];
  for (const c of candidates) if (c.length < best.length) best = c;
  return best;
}

// ------------------------------------------------------------------ main

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(IN_DIR).sort()) {
  let moves: number[] | null = null;
  try {
    const cube = Cube.fromFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(cube);
  } catch {
    moves = null;
  }
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
