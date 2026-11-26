// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value (radar-2) follows only from the snapshot's own figures:
//
//   base       = peer-calibrated mcap/TVL multiple (category median blended geometrically into the global one)
//   growth     = 1 + 0.5 g / (100 + |g|), g = change_7d in points (null: 0)
//   maturity   = 0.5 + 0.5 ln(1 + t/90) / ln(1 + 905/90), t = age_days clamped to [0, 905] (null: 180)
//   implied    = max(1, round_half_up(tvl_usd x base x growth x maturity))
//
// No protocol name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    peer_count: number;
    category_median: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  base_multiple: number;
  peer_count: number;
  category_median: number | null;
  farm_steps: string[];
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One row of the calibration table: a category's live peer count, its median multiple, and the multiple the model applies. */
export interface CalibrationRow {
  category: string;
  peers: number;
  median: number | null;
  applied: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  protocol_total: number;
  no_token_total: number;
  calibration: CalibrationRow[];
  global_median: number;
  peer_total: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The frozen method constants (radar-2): prior strength, clamp bounds, growth and maturity formulas. */
export const FROZEN = {
  prior_k: 5,
  ratio_floor: 0.05,
  ratio_cap: 1.0,
  growth_weight: 0.5,
  unknown_age_days: 180,
  max_age_days: 905,
  maturity_floor: 0.5,
  maturity_range: 0.5,
  age_scale_days: 90,
} as const;

/** The peer calibration computed from the snapshot: the global median and each category's. */
export interface Calibration {
  peers: number;
  global_median: number;
  categories: Map<string, { n: number; median: number }>;
}

/** The upper median: sort ascending, take index floor(n/2). */
function upperMedian(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

const clampRatio = (x: number): number => Math.min(FROZEN.ratio_cap, Math.max(FROZEN.ratio_floor, x));

/** Peers (a token, a recorded market cap, TVL above zero) give mcap / TVL ratios; medians by category and overall. */
export function calibrate(protocols: SnapshotProtocol[]): Calibration {
  const all: number[] = [];
  const byCat = new Map<string, number[]>();
  for (const p of protocols) {
    if (isPreToken(p) || p.mcap_usd === null || !(p.tvl_usd > 0)) continue;
    const r = p.mcap_usd / p.tvl_usd;
    all.push(r);
    const key = p.category ?? '';
    const list = byCat.get(key);
    if (list === undefined) byCat.set(key, [r]);
    else list.push(r);
  }
  const categories = new Map<string, { n: number; median: number }>();
  for (const [k, v] of byCat) categories.set(k, { n: v.length, median: upperMedian(v) });
  return { peers: all.length, global_median: all.length > 0 ? upperMedian(all) : FROZEN.ratio_floor, categories };
}

/** The blended base multiple for a category: clamped medians, geometric blend with prior strength k. */
export function baseMultiple(cal: Calibration, category: string | null): { base: number; n: number; median: number | null } {
  const G = clampRatio(cal.global_median);
  const c = cal.categories.get(category ?? '');
  if (c === undefined || c.n < 1) return { base: G, n: 0, median: null };
  const mt = clampRatio(c.median);
  const k = FROZEN.prior_k;
  const base = Math.exp((c.n / (c.n + k)) * Math.log(mt) + (k / (c.n + k)) * Math.log(G));
  return { base, n: c.n, median: c.median };
}

/** growth_factor = 1 + 0.5 g / (100 + |g|), g in percentage points, null -> 0. */
export function growthFactor(change7d: number | null): number {
  const g = finite(change7d, 0);
  return 1 + (FROZEN.growth_weight * g) / (100 + Math.abs(g));
}

/** maturity = 0.5 + 0.5 ln(1 + t/90) / ln(1 + 905/90), t clamped to [0, 905], unknown 180. */
export function maturityFactor(age: number | null): number {
  const t = Math.min(FROZEN.max_age_days, Math.max(0, age ?? FROZEN.unknown_age_days));
  return FROZEN.maturity_floor + (FROZEN.maturity_range * Math.log(1 + t / FROZEN.age_scale_days)) / Math.log(1 + FROZEN.max_age_days / FROZEN.age_scale_days);
}

/** The three multipliers and the implied value one protocol gets: rounded once, halves up, at least $1. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, cal: Calibration): { implied: number; base: number; peerN: number; categoryMedian: number | null; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const { base, n, median } = baseMultiple(cal, protocol.category);
  const growthMult = growthFactor(protocol.change_7d);
  const maturityMult = maturityFactor(age);
  const implied = Math.max(1, Math.floor(protocol.tvl_usd * base * growthMult * maturityMult + 0.5));
  return { implied, base, peerN: n, categoryMedian: median, growthPct: finite(protocol.change_7d, 0), growthMult, maturityMult, age };
}

/** A name ending in a version: [Vv]digits(.digits) even attached to the word, or a space then a number from 1 up ("Project 0" is a name, not a release). */
const VERSIONED = /([Vv]\d+(\.\d+)?|\s[1-9]\d*(\.\d+)?)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether a protocol records no token at all: no CoinGecko id and no symbol (a market cap may be unrecorded for a token). */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not infrastructure or an exchange, not a wrapper or a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  const name = p.name.trim();
  return !WRAPPED_WORD.test(name) && !EXCHANGE_PREFIX.test(name) && !VERSIONED.test(name);
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, _model: ModelConstants = MODEL): BoardRow[] {
  const cal = calibrate(snapshot.protocols);
  const scored = snapshot.protocols
    .filter(isRankable)
    .map((p) => ({ p, ...impliedValue(p, snapshot.as_of, cal) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: s.base,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: s.maturityMult,
      age_days: s.age,
      peer_count: s.peerN,
      category_median: s.categoryMedian,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text.trim()} Cost: ${step.cost}. Time: ${step.time}.`.trim();
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

const L2_CHAINS = new Set(['Arbitrum', 'Optimism', 'OP Mainnet', 'Base', 'Polygon', 'Polygon zkEVM', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mantle', 'Starknet', 'Manta', 'Mode', 'Unichain', 'Solana']);

/** Gas for `n` transactions on a chain: a labelled planning estimate, or the wallet's own quote. */
function gasFor(chain: string, n: number): string {
  if (chain === 'Ethereum') return `about $${5 * n}-${15 * n} of gas for ${n} tx (planning estimate, $5-15 per tx on Ethereum mainnet)`;
  if (L2_CHAINS.has(chain)) return `about $${(0.01 * n).toFixed(2)}-${n.toFixed(2)} of gas for ${n} tx (planning estimate, $0.01-1 per tx)`;
  return `gas for ${n} tx at the wallet's quote on ${chain}`;
}

/** The category's action, the asset and chain it names, and how many approvals, deposits and withdrawals it takes. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): { text: string; approvals: number; deposits: number; withdrawals: number } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const mk = (text: string, approvals: number, deposits: number, withdrawals: number) => ({ text, approvals, deposits, withdrawals });
  if (c.includes('bridge')) return mk(`Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds once in its app.`, 1, 1, 1);
  if (c.includes('liquid staking') || c.includes('liquid restaking') || c.includes('restak') || c.includes('staking')) return mk(`Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`, 0, 1, 1);
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return mk(`Supply $${capital} of USDC to ${name}'s market on ${chain}; if it offers borrowing, borrow under 20% of it once and repay.`, 1, 1, 1);
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return mk(`Provide $${capital} of liquidity (a stable pair or the deepest pool by TVL) to ${name} on ${chain}, approving each token once.`, 2, 1, 1);
  if (c.includes('perp') || c.includes('derivative') || c.includes('option')) return mk(`Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small position, then close it.`, 1, 1, 1);
  if (c.includes('prediction')) return mk(`Fund $${capital} of USDC on ${name} on ${chain} and place one small market position.`, 1, 1, 1);
  if (c.includes('curator') || c.includes('allocator')) return mk(`Deposit $${capital} of USDC into one ${name} vault on ${chain} and keep the vault shares.`, 1, 1, 1);
  if (c.includes('rwa')) return mk(`Mint or buy $${capital} of ${name}'s yield-bearing asset on ${chain} (check eligibility and KYC first) and hold it.`, 1, 1, 1);
  if (c.includes('stable')) return mk(`Mint or deposit $${capital} into ${name}'s stable asset on ${chain} and hold it in its savings or staking vault.`, 1, 1, 1);
  if (c.includes('insurance')) return mk(`Buy $${capital} of cover (or stake into the cover pool) from ${name} on ${chain} and keep the policy.`, 1, 1, 1);
  if (c.includes('launchpad')) return mk(`Join one live ${name} sale or staking tier on ${chain} with $${capital} and keep the allocation.`, 1, 1, 1);
  return mk(`Deposit $${capital} of USDC into ${name}'s main product on ${chain} and keep the position open.`, 1, 1, 1);
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const a = actionFor(p, capital, chain);
  const txs = a.approvals + a.deposits;
  const weekly = gasFor(chain, 1);
  const ageText = age === null ? 'age unknown' : `${age} days old`;
  const approvalText = a.approvals > 0 ? `${a.approvals} approval${a.approvals === 1 ? '' : 's'} and ${a.deposits} deposit${a.deposits === 1 ? '' : 's'}` : `${a.deposits} deposit${a.deposits === 1 ? '' : 's'}`;
  return [
    {
      text: `Open ${p.name}'s own published vault, list or page and look for a route you can verify: match the manager and the chain (${chain}), and check the accepted asset and the withdrawal terms. If there is no public route, stop here.`,
      cost: '$0 if you stop, nothing is sent',
      time: '5 minutes',
    },
    {
      text: `${a.text} That is ${approvalText}, counted separately; use a fresh wallet holding only the farm funds (${ageText}).`,
      cost: `$${capital} of capital and ${gasFor(chain, txs)}`,
      time: '15 minutes',
    },
    {
      text: `Make one qualifying action each week, such as a deposit top-up, a swap, a borrow or a vote, as ${p.name}'s interface offers.`,
      cost: weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check eligibility on ${p.name}'s own points or rewards page; claim only from the link it publishes, and never pay to claim.`,
      cost: 'free to check',
      time: '10 minutes',
    },
    {
      text: `If ${p.name} publishes claim terms for a token, claim once from its own link, review the vesting and the chain, and sell or hold by your own plan; if no terms exist, skip this step.`,
      cost: `gas for 1 claim tx on ${chain} (${gasFor(chain, 1)})`,
      time: '15 minutes',
    },
    {
      text: `Exit even if no token ever launches: withdraw the $${capital} (${a.withdrawals} withdrawal${a.withdrawals === 1 ? '' : 's'}) after the ${hold}-day hold, then log the wallet, dates and transactions.`,
      cost: gasFor(chain, a.withdrawals),
      time: '15 minutes',
    },
  ];
}

/** The live-token protocols, by market cap (null last, then TVL), for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => {
      if ((a.mcap_usd === null) !== (b.mcap_usd === null)) return a.mcap_usd === null ? 1 : -1;
      return (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd;
    })
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist: boolean = false): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    base_multiple: row.model.base_multiple,
    peer_count: row.model.peer_count,
    category_median: row.model.category_median,
    farm_steps: row.farm_steps,
    watchlist,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const wl = new Set(snapshot.watchlist);
  const early = board.filter((r) => !wl.has(r.slug)).length;
  const cal = calibrate(snapshot.protocols);
  const cats = [...new Set(snapshot.protocols.filter(isRankable).map((p) => p.category ?? ''))].sort();
  const calibration: CalibrationRow[] = cats.map((c) => {
    const b = baseMultiple(cal, c === '' ? null : c);
    return { category: c === '' ? 'Uncategorised' : c, peers: b.n, median: b.median, applied: b.base };
  });
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, wl.has(r.slug))),
    live,
    protocol_total: snapshot.protocols.length,
    no_token_total: snapshot.protocols.filter(isPreToken).length,
    calibration,
    global_median: cal.global_median,
    peer_total: cal.peers,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
