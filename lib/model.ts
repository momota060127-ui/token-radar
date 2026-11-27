// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// Candidates are the protocols whose record shows no token at all (no CoinGecko id and no symbol), minus the
// kinds a launch radar cannot score (bridges, staking wrappers, exchanges, versioned pools). The snapshot's
// official watchlist is always on the board; nothing else is capped.
//
// Implied value follows only from the snapshot's own figures, and the same function scores every row:
//
//   implied    = max(1, round_half_up(tvl x base x growth x maturity))        one rounding, at the end
//   base       = m^(n/(n+K)) x G^(K/(n+K))      geometric shrinkage of the category's median mcap/TVL
//                toward the global median G; m and G are clamped to [0.05, 1] first; n = 0 gives G
//   growth     = 1 + 0.5 x g / (100 + |g|)      g = seven-day change in points; unknown: g = 0
//   maturity   = 0.5 + 0.5 x ln(1 + t/90) / ln(1 + 905/90)    t = days listed, clamped to [0, 905]; unknown: 180
//
// The peers are every protocol with a token, a recorded market cap and a positive TVL. No protocol name is
// ever special-cased.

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

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  prior_strength: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_scale: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_scale_days: number;
  maturity_cap_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  prior_strength: 5,
  multiple_floor: 0.05,
  multiple_cap: 1,
  growth_weight: 0.5,
  growth_scale: 100,
  maturity_floor: 0.5,
  maturity_range: 0.5,
  maturity_scale_days: 90,
  maturity_cap_days: 905,
  unknown_age_days: 180,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** Categories the board never ranks: wrappers and venues, not launches. */
export const EXCLUDED_CATEGORIES: readonly string[] = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];

/** One board row's valuation inputs and outputs. */
export interface ModelBreakdown {
  base_multiple: number;
  peer_n: number;
  category_median: number | null;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

/** One row of board.json. */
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
  model: ModelBreakdown;
  farm_steps: string[];
}

/** The dashboard's view of one row: the figures plus the exact farm steps board.json carries. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  peer_n: number;
  category_median: number | null;
  farm_steps: string[];
}

/** A protocol with a recorded token: the market's own value, never mixed into the ranking. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
  peer: boolean;
}

/** One line of the calibration table. */
export interface CalibrationRow {
  category: string;
  n: number;
  median: number | null;
  applied: number;
}

/** The headline figures, all computed from the snapshot. */
export interface RadarSummary {
  protocols: number;
  no_token: number;
  token_bearing: number;
  candidates: number;
  watchlist: number;
  outside_watchlist: number;
  below_floor: number;
  above_floor_extra: number;
  peers: number;
}

/** Everything the dashboard needs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median: number;
  watchlist: string[];
  summary: RadarSummary;
  calibration: CalibrationRow[];
  rows: RadarRow[];
  live: LiveRow[];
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

/** Round half up to a whole number (Math.round already rounds .5 toward +infinity). */
function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

function compareSlug(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole days from the listing date to the snapshot date, never negative; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** growth = 1 + 0.5 g / (100 + |g|); a null change is exactly neutral. */
export function growthFactor(change7d: number | null, model: ModelConstants = MODEL): number {
  const g = finite(change7d, 0);
  return 1 + (model.growth_weight * g) / (model.growth_scale + Math.abs(g));
}

/** maturity = 0.5 + 0.5 ln(1 + t/90) / ln(1 + 905/90); the denominator is computed, not typed. */
export function maturityFactor(age: number | null, model: ModelConstants = MODEL): number {
  const t = Math.min(Math.max(age ?? model.unknown_age_days, 0), model.maturity_cap_days);
  const top = Math.log(1 + model.maturity_cap_days / model.maturity_scale_days);
  return model.maturity_floor + (model.maturity_range * Math.log(1 + t / model.maturity_scale_days)) / top;
}

/** The upper median: sort ascending, take index floor(n/2). */
export function upperMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function clampMultiple(x: number, model: ModelConstants): number {
  return Math.min(model.multiple_cap, Math.max(model.multiple_floor, x));
}

/** Whether a protocol records no token at all: no CoinGecko id and no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;
/** A terminal version: V3 or v2.1 even attached to a word, or a space-separated number such as " 2" or " 2.0". */
const VERSION_SUFFIX = /([Vv]\d+(\.\d+)?|\s[1-9]\d*(\.\d+)?)$/;

/** Whether a pre-token protocol is one the board may rank. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.includes(p.category)) return false;
  if (WRAPPER_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return !VERSION_SUFFIX.test(p.name);
}

/** The category label the calibration groups by. */
function categoryKey(p: SnapshotProtocol): string {
  return p.category ?? 'Uncategorized';
}

/** The market's own anchors: category medians of mcap/TVL over the valuation peers, and the global one. */
export interface Calibration {
  globalMedian: number;
  peers: number;
  byCategory: Map<string, number[]>;
}

/** Every protocol with a token, a recorded market cap and a positive TVL contributes one ratio. */
export function calibrate(snapshot: Snapshot): Calibration {
  const all: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || !(p.tvl_usd > 0)) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = categoryKey(p);
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  return { globalMedian: all.length === 0 ? 0.25 : upperMedian(all), peers: all.length, byCategory };
}

/** The applied multiple for a category: geometric shrinkage toward the global median. */
export function baseMultiple(category: string, cal: Calibration, model: ModelConstants = MODEL): { base: number; n: number; median: number | null } {
  const g = clampMultiple(cal.globalMedian, model);
  const ratios = cal.byCategory.get(category) ?? [];
  const n = ratios.length;
  if (n === 0) return { base: g, n: 0, median: null };
  const median = upperMedian(ratios);
  const m = clampMultiple(median, model);
  const k = model.prior_strength;
  return { base: Math.pow(m, n / (n + k)) * Math.pow(g, k / (n + k)), n, median };
}

/** One protocol's implied value and the factors behind it. */
export function impliedValue(p: SnapshotProtocol, asOf: string, cal: Calibration, model: ModelConstants = MODEL): { implied: number; base: number; peerN: number; median: number | null; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const { base, n, median } = baseMultiple(categoryKey(p), cal, model);
  const growthMult = growthFactor(p.change_7d, model);
  const maturityMult = maturityFactor(age, model);
  const implied = Math.max(1, roundHalfUp(p.tvl_usd * base * growthMult * maturityMult));
  return { implied, base, peerN: n, median, growthPct: finite(p.change_7d, 0), growthMult, maturityMult, age };
}

/** The rows the board scores: every rankable protocol. A watchlist slug that fails the rules is reported by the coverage check, not smuggled in. */
export function candidates(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => isRankable(p));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const cal = calibrate(snapshot);
  const scored = candidates(snapshot).map((p) => ({ p, v: impliedValue(p, snapshot.as_of, cal, model) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || compareSlug(a.p.slug, b.p.slug));
  return scored.map(({ p, v }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: v.age,
    implied_value_usd: v.implied,
    model: {
      base_multiple: v.base,
      peer_n: v.peerN,
      category_median: v.median,
      growth_pct: v.growthPct,
      growth_multiplier: round6(v.growthMult),
      maturity_multiplier: round6(v.maturityMult),
      age_days: v.age,
    },
    farm_steps: farmSteps(p, v.age),
  }));
}

// ---------------------------------------------------------------------------------------------------------
// Farm plans: derived from the protocol's own record (category, chains, TVL, age), never from a name list.

/** Layer-2s and Solana: transactions there cost cents. Everything else uses the wallet's own quote. */
const CHEAP_CHAINS = new Set(['Arbitrum', 'Base', 'Optimism', 'OP Mainnet', 'Polygon', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mantle', 'Unichain', 'Starknet', 'Mode', 'Ink', 'Soneium', 'Solana']);

interface Route {
  chain: string;
  tier: 'mainnet' | 'cheap' | 'other';
}

function routeOf(p: SnapshotProtocol): Route {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const tier = chain === 'Ethereum' ? 'mainnet' : CHEAP_CHAINS.has(chain) ? 'cheap' : 'other';
  return { chain, tier };
}

/** Principal tiers, a planning assumption: bigger pools take a bigger test position. */
export function principalFor(tvl: number): number {
  if (tvl >= 5e9) return 250;
  if (tvl >= 1e9) return 150;
  if (tvl >= 1e8) return 100;
  return 50;
}

/** Hold in days: young protocols need longer to show whether they last. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function money(v: number): string {
  return Number.isInteger(v) ? `${v}` : `${v}`.replace(/(\.\d*?)0+$/, '$1');
}

/** Fee text for `txs` transactions on a route: per-transaction range and the summed range. */
function feeNote(tier: Route['tier'], txs: number): { perTx: string; total: string; one: string } {
  if (tier === 'mainnet') return { perTx: '$5-15 per transaction', total: `$${5 * txs}-${15 * txs}`, one: '$5-15' };
  if (tier === 'cheap') return { perTx: '$0.01-1 per transaction', total: `$${money(0.01 * txs)}-${txs}`, one: '$0.01-1' };
  return { perTx: 'the wallet quote per transaction', total: `the sum of ${txs} wallet quotes`, one: 'one wallet quote' };
}

/** The category's concrete first-look and deposit actions. */
function branch(p: SnapshotProtocol, principal: number, chain: string): { look: string; act: string; approvals: number } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const has = (...words: string[]) => words.some((w) => c.includes(w));
  if (has('curator', 'allocator')) {
    return {
      look: `Open the curator's published vault list, match the manager and the chain, and check the accepted asset and the withdrawal terms. If you cannot confirm the asset the vault accepts, stop here.`,
      act: `Approve once the asset you confirmed in step 1 (if none was confirmed, stop), then deposit $${principal} of it into one ${name} vault on ${chain}; keep the share token and note its withdrawal queue.`,
      approvals: 1,
    };
  }
  if (has('lend', 'cdp', 'collateral', 'borrow')) {
    return {
      look: `Open ${name}'s app on ${chain}, find the supply market for a stable asset and read its supply cap and utilization.`,
      act: `Approve the stable asset once, supply $${principal} to that market and do not borrow against it.`,
      approvals: 1,
    };
  }
  if (has('prediction')) {
    return {
      look: `Open ${name}'s market list, pick one liquid market that settles within the hold, and read its settlement rules.`,
      act: `Approve the stable asset once, then buy $${principal} of one side of that market; size it as money you can lose.`,
      approvals: 1,
    };
  }
  if (has('derivative', 'perp', 'option')) {
    return {
      look: `Open ${name}'s app, find its points or trading-rewards page and check which wallet actions count.`,
      act: `Approve the margin asset once, deposit $${principal} as margin and open one position at 1x leverage or less, then close it.`,
      approvals: 1,
    };
  }
  if (has('dex', 'yield', 'leveraged', 'farm', 'amm', 'liquidity')) {
    return {
      look: `Open ${name}'s pool list on ${chain}, choose the deepest stable or major-asset pool and read its fee tier and reward terms.`,
      act: `Approve both pool assets (two approvals), then add $${principal} of liquidity in one deposit; keep the LP token.`,
      approvals: 2,
    };
  }
  if (has('rwa', 'real world', 'treasury')) {
    return {
      look: `Open ${name}'s mint page and check the eligibility, the minimum ticket and the redemption window before you connect.`,
      act: `If the mint is open to your wallet, approve the stable asset once and mint $${principal} of the yield-bearing asset on ${chain}.`,
      approvals: 1,
    };
  }
  if (has('stable', 'algo')) {
    return {
      look: `Open ${name}'s mint or savings page on ${chain} and read the collateral, the peg mechanism and the redemption terms.`,
      act: `Approve the collateral once, mint or deposit $${principal} of the stable asset and place it in the protocol's savings or reward route.`,
      approvals: 1,
    };
  }
  if (has('insurance', 'cover')) {
    return {
      look: `Open ${name}'s cover list on ${chain} and check which risks are covered and what the claim process requires.`,
      act: `Approve the payment asset once, buy $${principal} of cover for the cheapest term that matches the hold, and keep the policy token.`,
      approvals: 1,
    };
  }
  if (has('launchpad')) {
    return {
      look: `Open ${name}'s sale or staking page and check whether allocation depends on a lock, a snapshot date or a wallet history.`,
      act: `Approve the staking asset once and lock $${principal} for the shortest term that qualifies; note the unlock date.`,
      approvals: 1,
    };
  }
  if (has('bridge')) {
    return {
      look: `Open ${name}'s bridge page and compare the quoted fee and time for a small transfer to ${chain}.`,
      act: `Approve the asset once, bridge $${principal} to ${chain} and use it in one app there.`,
      approvals: 1,
    };
  }
  if (has('staking', 'restak')) {
    return {
      look: `Open ${name}'s staking page on ${chain} and read the unbonding period and the fee on rewards.`,
      act: `Approve the staking asset once, stake $${principal} and keep the receipt token.`,
      approvals: 1,
    };
  }
  return {
    approvals: 1,
    look: `Open ${name}'s app on ${chain} and find where a deposit or a first action is rewarded; read its published terms.`,
    act: `Approve the deposit asset once, then make one deposit of $${principal} into the main route on ${chain}.`,
  };
}

function step(text: string, cost: string, time: string): string {
  return `${text} Cost: ${cost}. Time: ${time}.`;
}

/** A protocol's farm plan: seven steps, each an action with a cost and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const route = routeOf(p);
  const principal = principalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const b = branch(p, principal, route.chain);
  const txs = b.approvals + 2;
  const fees = feeNote(route.tier, txs);
  return [
    step(`${b.look} If there is no public route to deposit, stop here.`, '$0', '5 minutes'),
    step(`Budget the run before you sign: principal $${principal} committed, ${txs} transactions (${b.approvals} approval${b.approvals === 1 ? '' : 's'}, 1 deposit, 1 withdrawal) at ${fees.perTx}, so about ${fees.total} in fees; the funding transfer (about ${fees.one}) and the claim, only if a token launches (about ${fees.one}), come on top; planning estimates.`, `$${principal} principal plus fees`, '5 minutes'),
    step(`Use a fresh wallet holding only this budget, with the seed phrase kept offline, and fund it on ${route.chain}.`, `one transfer fee (about ${fees.one})`, '10 minutes'),
    step(b.act, `$${principal} stays committed, plus ${b.approvals + 1} transaction fees (${b.approvals} approval${b.approvals === 1 ? '' : 's'} and 1 deposit)`, '15 minutes'),
    step(`Hold for ${hold} days and, once a week, check the protocol's own points or rewards page; repeat the qualifying action only if its published terms ask for it.`, 'no fee to check', `${hold} days elapsed, about 10 minutes a week active`),
    step(`If a token launches, claim only from the link the protocol itself publishes and read the claim terms first; never pay to claim.`, 'one claim fee at most', '15 minutes'),
    step(`Exit even if no token ever launches: withdraw the position (one withdrawal) after the hold and record the wallet, dates and every transaction.`, 'one withdrawal fee', '15 minutes'),
  ];
}

// ---------------------------------------------------------------------------------------------------------

/** Every protocol with a recorded token, by market cap: the market's own values. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || compareSlug(a.slug, b.slug))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
      peer: p.mcap_usd !== null && p.tvl_usd > 0,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,
    peer_n: row.model.peer_n,
    category_median: row.model.category_median,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const cal = calibrate(snapshot);
  const watch = new Set(snapshot.watchlist);
  const categories = new Set<string>([...cal.byCategory.keys()]);
  for (const r of board) categories.add(r.category ?? 'Uncategorized');
  const calibration: CalibrationRow[] = [...categories].sort().map((category) => {
    const m = baseMultiple(category, cal, model);
    return { category, n: m.n, median: m.median, applied: m.base };
  });
  const outside = board.filter((r) => !watch.has(r.slug));
  const noToken = snapshot.protocols.filter(isPreToken).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median: cal.globalMedian,
    watchlist: snapshot.watchlist,
    summary: {
      protocols: snapshot.protocols.length,
      no_token: noToken,
      token_bearing: snapshot.protocols.length - noToken,
      candidates: board.length,
      watchlist: snapshot.watchlist.length,
      outside_watchlist: outside.length,
      below_floor: outside.filter((r) => r.tvl_usd < snapshot.floor_usd).length,
      above_floor_extra: outside.filter((r) => r.tvl_usd >= snapshot.floor_usd).length,
      peers: cal.peers,
    },
    calibration,
    rows: board.map(radarRow),
    live: liveRows(snapshot),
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
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string') throw new SnapshotError('snapshot.json lacks as_of or source');
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new SnapshotError('snapshot.json lacks protocols or watchlist');
  const protocols: SnapshotProtocol[] = o.protocols.map((entry: unknown, i: number) => {
    if (typeof entry !== 'object' || entry === null) throw new SnapshotError(`protocol ${i} is not an object`);
    const e = entry as Record<string, unknown>;
    if (typeof e.slug !== 'string' || typeof e.name !== 'string') throw new SnapshotError(`protocol ${i} lacks a slug or name`);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
      slug: e.slug,
      name: e.name,
      category: str(e.category),
      chains: Array.isArray(e.chains) ? e.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: finite(e.tvl_usd, 0),
      change_7d: num(e.change_7d),
      mcap_usd: num(e.mcap_usd),
      listed_at: str(e.listed_at),
      gecko_id: str(e.gecko_id),
      symbol: str(e.symbol),
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: finite(o.floor_usd, 0),
    protocols,
    watchlist: o.watchlist.filter((s): s is string => typeof s === 'string'),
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
    if (steps.length < 6 || steps.length > 8) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
