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

/** Print one refusal line and leave with the given exit code. */
function bail(code: number, message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** Resolve --input to a snapshot file, failing fast and plainly when it cannot be read. */
function resolveInput(): string {
  const flagGiven = process.argv.some((a) => a === '--input' || a.startsWith('--input='));
  const raw = arg('input', '/input');
  if (flagGiven && raw.trim() === '') bail(2, '--input is empty: pass --input <snapshot.json|directory>');
  const target = raw.endsWith('.json') ? raw : join(raw, 'snapshot.json');
  if (!existsSync(target)) bail(2, `--input points at ${target}, which does not exist: pass --input <snapshot.json|directory> or mount the sealed /input`);
  if (!statSync(target).isFile()) bail(2, `--input ${target} is not a regular file`);
  return target;
}

/** Read the snapshot text and check it is JSON of the minimal shape before the model sees it. */
function loadSnapshotText(file: string): string {
  const text = readFileSync(file, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    bail(2, `${file} is not valid JSON: ${(err as Error).message}`);
  }
  const shape = parsed as { protocols?: unknown; watchlist?: unknown } | null;
  if (shape === null || typeof shape !== 'object' || Array.isArray(shape)) bail(2, `${file} must hold a JSON object`);
  if (!Array.isArray(shape.protocols) || shape.protocols.length === 0) bail(2, `${file}: "protocols" must be a non-empty array`);
  if (!Array.isArray(shape.watchlist) || shape.watchlist.some((s) => typeof s !== 'string')) bail(2, `${file}: "watchlist" must be an array of slugs`);
  return text;
}

const inputFile = resolveInput();
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(loadSnapshotText(inputFile));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

/** Structural invariants of the finished board, checked a second time behind boardIssue. Returns every violation found. */
function integrityFaults(rows: typeof board, watch: string[]): string[] {
  const faults: string[] = [];
  const total = rows.length;
  rows.forEach((row, idx) => {
    if (row.rank !== idx + 1) faults.push(`position ${idx + 1} carries rank ${row.rank}, expected ${idx + 1}`);
    if (idx > 0 && row.implied_value_usd > rows[idx - 1]!.implied_value_usd) faults.push(`implied value rises at position ${idx + 1}`);
    const stepCount = row.farm_steps.length;
    if (stepCount < 3 || stepCount > 12) faults.push(`${row.slug}: ${stepCount} farm steps, allowed 3 to 12`);
    row.farm_steps.forEach((text, n) => {
      if (text.length < 20 || text.length > 600) faults.push(`${row.slug}: farm step ${n + 1} is ${text.length} characters, allowed 20 to 600`);
    });
  });
  const present = new Set(rows.map((r) => r.slug));
  if (present.size !== total) faults.push(`${total - present.size} duplicate slug(s) on the board`);
  const covered = new Set(watch.filter((s) => present.has(s))).size;
  const wanted = new Set(watch).size;
  if (covered !== wanted) faults.push(`watchlist coverage is ${covered} of ${wanted}`);
  return faults;
}

const faults = integrityFaults(board, snapshot.watchlist);
if (faults.length > 0) {
  bail(1, `integrity check failed with ${faults.length} violation(s): ${faults.slice(0, 5).join('; ')}`);
}

/** Write board.json and data.js, the two files built from the scored board. */
function writeBoard(dir: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(dir, 'data.js'), dataScript(radar));
}
writeBoard(out);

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

/** Copy dashboard/ and screenshots/ next to the board; refuse a screenshot set the gate would not take. */
function writeDashboard(dir: string): string[] {
  copyFiles(join(here, 'dashboard'), join(dir, 'dashboard'));
  const images = copyFiles(join(here, 'screenshots'), join(dir, 'screenshots'));
  if (images.length < 3) bail(1, `screenshots/ holds ${images.length} image${images.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
  const badName = images.find((n) => !IMAGE_NAME.test(n));
  if (badName !== undefined) bail(1, `screenshots/${badName}: a name is letters, digits and . _ -, 1 to 128 characters`);
  return images;
}

/** Build dossier.json from what is already in `dir`; returns its size in bytes. */
function writeDossier(dir: string): number {
  const caps = { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
  const body = buildDossier(dir, caps);
  writeFileSync(join(dir, 'dossier.json'), body);
  return Buffer.byteLength(body);
}

const shots = writeDashboard(out);
// The dossier goes last: the scorer rebuilds it from this directory and compares bytes.
const dossierBytes = writeDossier(out);

const summary = {
  protocols: snapshot.protocols.length,
  watchlist: snapshot.watchlist.length,
  rows: board.length,
  top5: board.slice(0, 5).map((r) => ({ slug: r.slug, implied_value_usd: r.implied_value_usd })),
  dossier_bytes: dossierBytes,
};
process.stdout.write(`${JSON.stringify(summary)}\n`);
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
