// A working token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library. The whole set is built in a fresh staging
// directory first, validated, and only then published; a failure leaves the previous output untouched.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board. A starting
// point, not a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
// Change the model, the page or the plan; keep the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

/** A refusal raised inside the build: caught once at the bottom, after the staging directory is removed. */
class Refusal extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Write board.json and data.js, the two files built from the scored board. */
function writeBoard(dir: string, board: BoardRow[], dataJs: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(dir, 'data.js'), dataJs);
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot; a missing directory is refused. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Refusal(1, `${from} is missing: the entry must ship it`);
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

/** The image format named by the file's first bytes (PNG, JPEG, GIF or WebP), or null. */
function imageFormat(path: string): string | null {
  const fd = openSync(path, 'r');
  try {
    const b = Buffer.alloc(12);
    const n = readSync(fd, b, 0, 12, 0);
    if (n >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (n >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (n >= 6 && (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'gif';
    if (n >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Copy dashboard/ and screenshots/ beside the board and validate them; returns both name lists. */
function writeAssets(dir: string): { dashboard: string[]; shots: string[] } {
  const dashboard = copyFiles(join(here, 'dashboard'), join(dir, 'dashboard'));
  for (const need of ['index.html', 'app.js', 'app.css']) if (!dashboard.includes(need)) throw new Refusal(1, `dashboard/${need} is missing`);
  const shots = copyFiles(join(here, 'screenshots'), join(dir, 'screenshots'));
  if (shots.length < 3 || shots.length > SCREENSHOT_CAPS.max) throw new Refusal(1, `screenshots/ holds ${shots.length} file${shots.length === 1 ? '' : 's'}: hand in 3 or 4, the board, a detail view and a filtered view`);
  for (const name of shots) {
    if (!IMAGE_NAME.test(name)) throw new Refusal(1, `screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
    const path = join(dir, 'screenshots', name);
    const size = statSync(path).size;
    if (size > SCREENSHOT_CAPS.max_bytes) throw new Refusal(1, `screenshots/${name} is ${size} bytes, over the ${SCREENSHOT_CAPS.max_bytes} cap`);
    if (imageFormat(path) === null) throw new Refusal(1, `screenshots/${name} is not a real image (PNG, JPEG, GIF or WebP by its first bytes)`);
  }
  return { dashboard, shots };
}

/** Build dossier.json from what is already in `dir`; returns its size in bytes. */
function writeDossier(dir: string): number {
  const caps = { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
  let body: string;
  try {
    body = buildDossier(dir, caps);
  } catch (err) {
    throw new Refusal(1, `the dossier does not build: ${(err as Error).message}`);
  }
  writeFileSync(join(dir, 'dossier.json'), body);
  return Buffer.byteLength(body);
}

/** Replace the output directory's contents with the staged set; on a failure the previous contents come back. */
function publish(staging: string, out: string): void {
  const stagedName = staging.slice(out.length + 1);
  const keep = mkdtempSync(join(out, '.previous-'));
  const keepName = keep.slice(out.length + 1);
  const moved: string[] = [];
  const placed: string[] = [];
  try {
    for (const name of readdirSync(out)) {
      if (name === stagedName || name === keepName) continue;
      renameSync(join(out, name), join(keep, name));
      moved.push(name);
    }
    for (const name of readdirSync(staging)) {
      renameSync(join(staging, name), join(out, name));
      placed.push(name);
    }
  } catch (err) {
    for (const name of placed) rmSync(join(out, name), { recursive: true, force: true });
    for (const name of moved) renameSync(join(keep, name), join(out, name));
    rmSync(keep, { recursive: true, force: true });
    throw new Refusal(1, `publishing failed, the previous output is restored: ${(err as Error).message}`);
  }
  rmSync(keep, { recursive: true, force: true });
}

function main(): void {
  const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const snapshot = loadSnapshot(snapshotPath());
  if (snapshot.protocols.length === 0) throw new Refusal(1, 'the snapshot has no protocols: nothing to rank, nothing written');
  const { board, radar } = buildRadar(snapshot);
  if (board.length === 0) throw new Refusal(1, 'the board has no eligible candidates: nothing to rank, nothing written');
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Refusal(1, `the model wrote a board the gate refuses: ${issue}`);
  const faults = boardFaults(board, snapshot.watchlist);
  if (faults.length > 0) throw new Refusal(1, `board integrity: ${faults.length} fault(s), first: ${faults[0]}`);

  mkdirSync(out, { recursive: true });
  const staging = mkdtempSync(join(out, '.staging-'));
  try {
    writeBoard(staging, board, dataScript(radar));
    const { dashboard, shots } = writeAssets(staging);
    // The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
    const dossierBytes = writeDossier(staging);
    publish(staging, out);
    process.stdout.write(`${JSON.stringify({ protocols: snapshot.protocols.length, watchlist: snapshot.watchlist.length, rows: board.length, dossier_bytes: dossierBytes })}\n`);
    process.stdout.write(
      `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.summary.outside_watchlist} outside the watchlist, ${radar.live.length} with a recorded token)\n` +
        `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashboard.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
    );
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  if (err instanceof Refusal) refuse(err.code, err.message);
  refuse(1, `unexpected failure: ${(err as Error).message}`);
}
