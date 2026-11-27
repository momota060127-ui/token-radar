// A working token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board. A starting
// point, not a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
// Change the model, the page or the plan; keep the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import type { BoardRow, Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Refuse with one plain line on stderr and the given exit code. */
function refuse(code: number, message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** The snapshot file --input names (a .json file, or a directory holding snapshot.json); refuse when unreadable. */
function snapshotPath(): string {
  const given = process.argv.some((a) => a === '--input' || a.startsWith('--input='));
  const value = arg('input', '/input');
  if (given && value.trim() === '') refuse(2, '--input is empty: pass --input <snapshot.json|directory>');
  const file = value.endsWith('.json') ? value : join(value, 'snapshot.json');
  if (!existsSync(file)) refuse(2, `no snapshot at ${file}: pass --input <snapshot.json|directory> or mount the sealed /input`);
  if (!statSync(file).isFile()) refuse(2, `${file} is not a regular file`);
  return file;
}

/** Parse the snapshot, turning a malformed one into a refusal instead of a stack trace. */
function loadSnapshot(file: string): Snapshot {
  try {
    return parseSnapshot(readFileSync(file, 'utf8'));
  } catch (err) {
    return refuse(2, `${file}: ${(err as Error).message}`);
  }
}

/** Every structural fault left on a finished board, checked again behind the model's own boardIssue. */
function boardFaults(rows: BoardRow[], watchlist: string[]): string[] {
  const faults: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.rank !== i + 1) faults.push(`row ${i + 1} has rank ${row.rank}`);
    if (i > 0 && row.implied_value_usd > rows[i - 1]!.implied_value_usd) faults.push(`implied value rises at row ${i + 1}`);
    if (seen.has(row.slug)) faults.push(`${row.slug} appears twice`);
    seen.add(row.slug);
    if (row.farm_steps.length < 6 || row.farm_steps.length > 8) faults.push(`${row.slug} has ${row.farm_steps.length} farm steps`);
    for (const s of row.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) faults.push(`${row.slug} has a farm step of ${s.trim().length} characters`);
  }
  const covered = new Set(watchlist.filter((s) => seen.has(s))).size;
  if (covered !== new Set(watchlist).size) faults.push(`watchlist coverage is ${covered} of ${new Set(watchlist).size}`);
  return faults;
}

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = loadSnapshot(snapshotPath());
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) refuse(1, `the model wrote a board the gate refuses: ${issue}`);
const faults = boardFaults(board, snapshot.watchlist);
if (faults.length > 0) refuse(1, `board integrity: ${faults.length} fault(s), first: ${faults[0]}`);

/** Write board.json and data.js, the two files built from the scored board. */
function writeBoard(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(dir, 'data.js'), dataScript(radar));
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** Copy dashboard/ and screenshots/ beside the board; returns the screenshot names after checking them. */
function writeAssets(dir: string): string[] {
  copyFiles(join(here, 'dashboard'), join(dir, 'dashboard'));
  const shots = copyFiles(join(here, 'screenshots'), join(dir, 'screenshots'));
  if (shots.length < 3) refuse(1, `screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
  const bad = shots.find((name) => !IMAGE_NAME.test(name));
  if (bad !== undefined) refuse(1, `screenshots/${bad}: a name is letters, digits and . _ -, 1 to 128 characters`);
  return shots;
}

writeBoard(out);
const shots = writeAssets(out);

/** Build dossier.json from what is already in `dir`; returns its size in bytes. */
function writeDossier(dir: string): number {
  const caps = { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
  const body = buildDossier(dir, caps);
  writeFileSync(join(dir, 'dossier.json'), body);
  return Buffer.byteLength(body);
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const dossierBytes = writeDossier(out);

process.stdout.write(`${JSON.stringify({ protocols: snapshot.protocols.length, watchlist: snapshot.watchlist.length, rows: board.length, dossier_bytes: dossierBytes })}\n`);
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.summary.outside_watchlist} outside the watchlist, ${radar.live.length} with a recorded token)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
