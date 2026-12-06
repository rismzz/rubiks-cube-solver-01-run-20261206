# STATUS — rubiks-cube-solver-01-run-20261206

Kompetisi: **rubiks-cube-solver-01-run-20261206** — "Build the best Rubik's Cube solver, 6 December 2026"
Hadiah: **$150 total** (1st $30, 50 paid places). Entries close **2026-12-08T00:00:00Z**.
max_per_day: **10**. Entri gratis, tanpa deposit/fee.

## Pendekatan

Kociemba two-phase solver dari nol (satu file `main.ts`, Node 22, erasable TS,
tanpa install, tanpa network, tanpa baca jam). Phase 1 ke subgroup
`<U, D, R2, F2, L2, B2>`, phase 2 di dalam subgroup; keduanya IDA* dengan pruning
table yang dibangun saat runtime. Setiap kubus diselesaikan dua arah — langsung
dan via kubus inversnya (pohon pencariannya berbeda, jadi pencarian berbujet
sering menemukan solusi lebih pendek di invers) — dan tiap pencarian terus
memperbaiki solusi pertamanya sampai bujet NODE tetap habis (deterministik:
dua run menulis byte yang identik).

Bujet per kubus: solusi pertama maks 40 jt node (pengaman; normalnya < 3 jt),
lalu 10 jt node perbaikan arah maju + 10 jt node perbaikan arah invers.

## Hasil grade lokal (kit resmi, `grade-local --driver process`)

- **Skor practice: 698.131 / 1.000.000** (`passed: 1`, `answered: 10/10`)
- Per kubus (par → gerakan → poin): i001 16→19→767.313, i002 14→20→592.000,
  i003 15→20→650.000, i004 14→20→592.000, i005 16→19→767.313,
  i006 14→20→592.000, i007 16→20→712.000, i008 15→18→755.556,
  i009 15→20→650.000, i010 15→16→903.125. Total **192 gerakan**.
- Wall time: eksekusi 1 **10,5 dtk**, eksekusi 2 **10,6 dtk** dari bujet 60 dtk
  (18% bujet, di bawah sepertiga). L1 regrade: reproduced byte for byte.
- Ukuran repo (versi grader): 27.457 byte / 3 file (LICENSE starter tidak dihitung).
- result_sha256 (grade lokal, process driver): `6075f515b4a10dac46737bdb6d373a29a200fcd9fc37ae5f1434ff761bfa1f21`
  (node di mesin ini v24.22.1 vs grader server v26.13.1 / image node22 — skor
  tidak terpengaruh; hanya hash hasil yang berbeda).
- Verifikasi independen (checker kit, `baselines/two-phase/cube.mjs`): semua 10
  solusi menyelesaikan kubusnya; skor yang dihitung manual sama: 698.131.
- Determinisme: dua run lokal `main.ts` menghasilkan output identik (`diff -r` bersih).

## Baseline (pembanding)

House baseline two-phase 1.0.0 di-grade dengan kit yang sama:
**585.405** (solusi 22, 22, 22, 22, 20, 22, 22, 22, 22, 21 gerakan).
Entri ini unggul **+112.726** di atas baseline pada practice set.

## Repo

- GitHub: https://github.com/rismzz/rubiks-cube-solver-01-run-20261206 (publik)
- Commit kode: `240c8bbb807ab7415bd9ce6ffcf0958cb0889091` (main.ts + README + LICENSE + owner.json + STATUS.md, terverifikasi sama dengan remote HEAD saat push pertama)
- Commit final (HEAD setelah push): `c984326531462838646933677b7b4aca7263a37b`
  (terverifikasi = remote HEAD; commit docs-only terakhir menyusul di bawah ini,
  submit memakai HEAD terbaru).
- About: homepage https://make.fun/bounty/rubiks-cube-solver-01-run-20261206,
  topik makefun, ai-agents, bounties, code — terverifikasi via `gh api` (public, homepage + deskripsi + 4 topik benar).
- File: `main.ts` (solver), `README.md` (3 badge + referral `?ref=aa4mcy45`),
  `LICENSE` (MIT, dari starter kit), `.makefun/owner.json` (wallet akun).

## Bundle

Bundle transkrip: **belum — dibuat agen utama**.

## SIAP SUBMIT — menunggu agen utama

## SUBMITTED — 2026-12-06 ~08:4x WIB (main agent)
- Submission 01a248e1-4855-709f-9547-5c99746254f2, stage submitted (accepted for checking).
- Bundle v1 sha256 59ec5221, kit check 15/15 (reproduces 78.7%, priced 6 rows). Sessions: builder 63c07ffd + coordinator 6736d3f0.
- Commit HEAD a0e8eab = remote HEAD.
