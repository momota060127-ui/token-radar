// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// Candidates are the protocols whose record shows no token at all (no CoinGecko id and no symbol), minus the
// kinds a launch radar cannot score (bridges, staking wrappers, exchanges, versioned pools). Nothing is capped.
// The snapshot's official watchlist is not forced onto the board: a watchlist slug the rules do not rank makes
// the entry refuse, so no board ships unless all of the watchlist is covered.
//
// Implied value follows only from the snapshot's own figures, and the same function scores every row:
//
//   implied    = max(1, round_half_up(tvl x base x growth x maturity))        one rounding, at the end
//   base       = m^(n/(n+K)) x G^(K/(n+K))      geometric shrinkage of the category's median mcap/TVL
//                toward the global median G; m and G are clamped to [0.05, 1] first; n = 0 gives G
//   growth     = 1 + 0.5 x g / (100 + |g|)      g = seven-day change in points; unknown: g = 0
//   maturity   = 0.5 + 0.5 x ln(1 + t/90) / ln(1 + 905/90)    t = days listed, clamped to [0, 905]; unknown: 180
//
// The peers are every protocol with a token, a recorded market cap and a positive TVL. The valuation formula
// never special-cases a protocol name; the candidate filter does read name prefixes, suffixes and words.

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
  peers_zero_mcap: number;
  peers_negative_mcap: number;
  categories_one_peer: number;
  categories_zero_peers: number;
  categories_clamped: number;
  rows_unknown_age: number;
  rows_age_capped: number;
  rows_tied_implied: number;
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

/** Round half up to a whole number: for a non-negative value Math.round rounds .5 up and adds nothing that could be lost at 2^52. */
function roundHalfUp(x: number): number {
  return Math.round(x);
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

function compareSlug(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A strict calendar date YYYY-MM-DD (impossible dates such as 2026-02-30 fail the round trip) as UTC milliseconds, else null. */
export function strictDate(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m === null) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (!Number.isFinite(t) || back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** Whole days from the listing date to the snapshot date; null (unknown age) when the listing date is missing, not a real date, or after the snapshot date. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = strictDate(asOf);
  const b = strictDate(listedAt);
  if (a === null || b === null || b > a) return null;
  return Math.floor((a - b) / DAY_MS);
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
  return normalizeCategory(p.category);
}

/** The one category key: trimmed, and 'Uncategorized' when missing, blank or whitespace-only. The dashboard uses the same rule. */
export function normalizeCategory(category: unknown): string {
  return typeof category === 'string' && category.trim() !== '' ? category.trim() : 'Uncategorized';
}

/** The market's own anchors: category medians of mcap/TVL over the valuation peers, and the global one. */
export interface Calibration {
  globalMedian: number;
  peers: number;
  byCategory: Map<string, number[]>;
  zeroMcapPeers: number;
  negativeMcapPeers: number;
}

/** Every protocol with a token, a recorded market cap and a positive TVL contributes one ratio. */
export function calibrate(snapshot: Snapshot): Calibration {
  const all: number[] = [];
  const byCategory = new Map<string, number[]>();
  let zeroMcapPeers = 0;
  let negativeMcapPeers = 0;
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || !(p.tvl_usd > 0)) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio)) continue;
    if (p.mcap_usd === 0) zeroMcapPeers++;
    if (p.mcap_usd < 0) negativeMcapPeers++;
    all.push(ratio);
    const key = categoryKey(p);
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  return { globalMedian: all.length === 0 ? 0.25 : upperMedian(all), peers: all.length, byCategory, zeroMcapPeers, negativeMcapPeers };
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
  chain: string | null;
  tier: 'mainnet' | 'cheap' | 'other';
}

function routeOf(p: SnapshotProtocol): Route {
  const chain = p.chains.length > 0 ? p.chains[0]! : null;
  const tier = chain === null ? 'other' : chain === 'Ethereum' ? 'mainnet' : CHEAP_CHAINS.has(chain) ? 'cheap' : 'other';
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
  if (tier === 'cheap') return { perTx: '$0.01-1 per transaction', total: `$${money(Math.round(txs * 1) / 100)}-${txs}`, one: '$0.01-1' };
  return { perTx: 'the wallet quote per transaction', total: `the sum of ${txs} wallet quotes`, one: 'one wallet quote' };
}

/** One on-chain action in a farm plan. The budget, the steps and the fee totals all read this one list. */
export interface FarmAction {
  kind: 'approval' | 'deposit' | 'trade' | 'exit';
  chain: string;
  approvals: number;
  transactions: number;
  label: string;
  phase: 'enter' | 'exit';
}

/** How the plan ends: a withdrawal, a redemption, a settlement, or an expiry that needs no transaction. */
type ExitWord = 'withdrawal' | 'redemption' | 'settlement' | 'expiry';

interface Branch {
  look: string;
  act: string;
  actions: FarmAction[];
  exitWord: ExitWord;
}

const SHORT_PROTOCOL = 'the selected protocol';
const SHORT_CHAIN = 'the confirmed network';
const STEP_MAX = 600;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The category's concrete first-look and deposit actions, as text and as the list of transactions they need. */
function branch(category: string | null, name: string, principal: number, chain: string): Branch {
  const c = (category ?? '').toLowerCase();
  const has = (...words: string[]) => words.some((w) => c.includes(w));
  const act = (kind: FarmAction['kind'], label: string, transactions: number, phase: FarmAction['phase'], approvals = 0): FarmAction => ({ kind, chain, approvals, transactions, label, phase });
  const approve1 = act('approval', '1 approval', 1, 'enter', 1);
  const approve2 = act('approval', '2 approvals', 2, 'enter', 2);
  const withdraw = act('exit', 'withdrawal', 1, 'exit');
  if (has('curator', 'allocator')) {
    return {
      look: `Open the curator's published vault list, match the manager and the chain, and check the accepted asset and the withdrawal terms. If you cannot confirm the asset the vault accepts, stop here.`,
      act: `Approve once the asset you confirmed in step 1 (if none was confirmed, stop), then deposit $${principal} of it into one ${name} vault on ${chain}; keep the share token and note its withdrawal queue.`,
      actions: [approve1, act('deposit', 'deposit', 1, 'enter'), withdraw],
      exitWord: 'withdrawal',
    };
  }
  if (has('lend', 'cdp', 'collateral', 'borrow')) {
    return {
      look: `Open ${name}'s app on ${chain}, find the supply market for a stable asset and read its supply cap and utilization.`,
      act: `Approve the stable asset once, supply $${principal} to that market and do not borrow against it.`,
      actions: [approve1, act('deposit', 'supply deposit', 1, 'enter'), withdraw],
      exitWord: 'withdrawal',
    };
  }
  if (has('prediction')) {
    return {
      look: `Open ${name}'s market list, pick one liquid market that settles within the hold, and read its settlement rules.`,
      act: `Approve the stable asset once, then buy $${principal} of one side of that market; size it as money you can lose.`,
      actions: [approve1, act('trade', 'buy one side', 1, 'enter'), act('exit', 'settlement', 1, 'exit')],
      exitWord: 'settlement',
    };
  }
  if (has('derivative', 'perp', 'option')) {
    return {
      look: `Open ${name}'s app, find its points or trading-rewards page and check which wallet actions count.`,
      act: `Approve the margin asset once, deposit $${principal} as margin, open one position at 1x leverage or less and close it.`,
      actions: [approve1, act('deposit', 'margin deposit', 1, 'enter'), act('trade', 'open position', 1, 'enter'), act('trade', 'close position', 1, 'enter'), withdraw],
      exitWord: 'withdrawal',
    };
  }
  if (has('dex', 'yield', 'leveraged', 'farm', 'amm', 'liquidity')) {
    return {
      look: `Open ${name}'s pool list on ${chain}, choose the deepest stable or major-asset pool and read its fee tier and reward terms.`,
      act: `Approve both pool assets (two approvals), then add $${principal} of liquidity in one deposit; keep the LP token.`,
      actions: [approve2, act('deposit', 'liquidity deposit', 1, 'enter'), withdraw],
      exitWord: 'withdrawal',
    };
  }
  if (has('rwa', 'real world', 'treasury')) {
    return {
      look: `Open ${name}'s mint page and read its eligibility, minimum ticket and redemption terms without connecting a wallet.`,
      act: `If the mint is open to your wallet, approve the stable asset once and mint $${principal} of the yield-bearing asset on ${chain}.`,
      actions: [approve1, act('deposit', 'mint', 1, 'enter'), act('exit', 'redemption', 1, 'exit')],
      exitWord: 'redemption',
    };
  }
  if (has('stable', 'algo')) {
    return {
      look: `Open ${name}'s mint or savings page on ${chain} and read the collateral, the peg mechanism and the redemption terms.`,
      act: `Approve the collateral once, then mint or deposit $${principal} of the stable asset into the one route the published reward terms name; that single transaction is the whole position.`,
      actions: [approve1, act('deposit', 'mint or deposit', 1, 'enter'), act('exit', 'redemption', 1, 'exit')],
      exitWord: 'redemption',
    };
  }
  if (has('insurance', 'cover')) {
    return {
      look: `Open ${name}'s cover list on ${chain} and check which risks are covered and what the claim process requires.`,
      act: `Approve the payment asset once, buy $${principal} of cover for the cheapest term that matches the hold, and keep the policy token.`,
      actions: [approve1, act('deposit', 'cover purchase', 1, 'enter'), act('exit', 'expiry, no transaction', 0, 'exit')],
      exitWord: 'expiry',
    };
  }
  if (has('launchpad')) {
    return {
      look: `Open ${name}'s sale or staking page and check whether allocation depends on a lock, a snapshot date or a wallet history.`,
      act: `Approve the staking asset once and lock $${principal} for the shortest term that qualifies; note the unlock date.`,
      actions: [approve1, act('deposit', 'lock', 1, 'enter'), act('exit', 'unlock and withdrawal', 1, 'exit')],
      exitWord: 'withdrawal',
    };
  }
  if (has('bridge')) {
    return {
      look: `Open ${name}'s bridge page and compare the quoted fee and time for a small transfer to ${chain}.`,
      act: `Approve the asset once and bridge $${principal} to ${chain}; keep it idle there and do not use it in another app.`,
      actions: [approve1, act('deposit', 'bridge out', 1, 'enter'), act('exit', 'bridge back', 1, 'exit')],
      exitWord: 'withdrawal',
    };
  }
  if (has('staking', 'restak')) {
    return {
      look: `Open ${name}'s staking page on ${chain} and read the unbonding period and the fee on rewards.`,
      act: `Approve the staking asset once, stake $${principal} and keep the receipt token.`,
      actions: [approve1, act('deposit', 'stake', 1, 'enter'), act('exit', 'unstake and withdrawal', 1, 'exit')],
      exitWord: 'withdrawal',
    };
  }
  return {
    look: `Open ${name}'s app on ${chain} and find where a deposit or a first action is rewarded; read its published terms.`,
    act: `Approve the deposit asset once, then make one deposit of $${principal} into the main route on ${chain}.`,
    actions: [approve1, act('deposit', 'deposit', 1, 'enter'), withdraw],
    exitWord: 'withdrawal',
  };
}

function step(text: string, cost: string, time: string): string {
  return `${text} Cost: ${cost}. Time: ${time}.`;
}

/** Sum of the transactions in a list of actions. */
function txCount(actions: FarmAction[]): number {
  return actions.reduce((sum, a) => sum + a.transactions, 0);
}

/** The investigation plan for a protocol whose record names no chain: it stops before any signature. */
function investigationSteps(who: string, principal: number): string[] {
  return [
    step(`Stop before signing: the snapshot names no chain for ${who}, so the chain is missing and no route can be confirmed from it. This is an investigation plan, not a deposit plan.`, '$0', '5 minutes'),
    step(`Find the network and the deposit route on ${who}'s own site or docs, then confirm the network, wallet eligibility, minimum ticket, accepted asset, exit window and published reward terms. If no route is confirmed, stop: the route is missing.`, '$0', '20 minutes'),
    step(`Budget nothing yet: no funding transfer, approval or deposit is planned until a chain and a route are both confirmed; a $${principal} test position would be the planning size once they are.`, '$0 committed', '5 minutes'),
    step(`Do not fund a wallet and do not sign anything. If a chain and a route are confirmed later, build the full plan for them before any transfer.`, 'no fee', '5 minutes'),
    step(`Once a week, check the protocol's own points or rewards page for a published route; any action it asks for is a new decision with its own extra cost.`, 'no fee to check', 'about 10 minutes a week'),
    step(`If a token launches, claim only from the link the protocol itself publishes; the claim itself costs at most one network transaction fee; never pay a third party to claim.`, 'one network fee at most', '15 minutes'),
    step(`Nothing to exit: no position was opened, so there is no withdrawal, redemption, settlement or expiry. Record what you found and when.`, 'no fee', '5 minutes'),
  ];
}

function buildSteps(p: SnapshotProtocol, age: number | null, who: string, where: string | null): string[] {
  const route = routeOf(p);
  const principal = principalFor(p.tvl_usd);
  if (route.chain === null || where === null) return investigationSteps(who, principal);
  const hold = holdDaysFor(age);
  const b = branch(p.category, who, principal, where);
  const enter = b.actions.filter((a) => a.phase === 'enter');
  const leave = b.actions.filter((a) => a.phase === 'exit');
  const txs = txCount(b.actions);
  const enterTxs = txCount(enter);
  const exitTxs = txCount(leave);
  const fees = feeNote(route.tier, txs);
  const enterFees = feeNote(route.tier, enterTxs);
  const one = feeNote(route.tier, 1).one;
  const names = b.actions.filter((a) => a.transactions > 0).map((a) => a.label).join(', ');
  const spent = b.exitWord === 'expiry';
  const exitFee = exitTxs === 0 ? 'no fee: the exit is not a transaction' : `${exitTxs === 1 ? 'one' : exitTxs} ${b.exitWord} fee${exitTxs === 1 ? '' : 's'}`;
  const exitText: Record<ExitWord, string> = {
    withdrawal: `Exit even if no token ever launches: after the hold and any lock, queue or unbonding period you noted in step 1, make the withdrawal and record the wallet, dates and every transaction.`,
    redemption: `Exit even if no token ever launches: after the hold, redeem the position once its redemption window is open (a redemption, not a withdrawal) and record the wallet, dates and every transaction.`,
    settlement: `Exit even if no token ever launches: let the market settle, then settle or redeem any winning payout. If your side loses the payout may be nothing and the principal is not returned; record the wallet, dates and every transaction.`,
    expiry: `Exit even if no token ever launches: let the cover run to its expiry. The premium is consumed and there is no withdrawal, so the exit needs no transaction; record the wallet, dates and every transaction.`,
  };
  return [
    step(`${b.look} Before any transfer or signature, confirm the network (${where}), wallet eligibility, the minimum ticket, the accepted asset, the exit window and the published reward terms. If no public route is confirmed, stop here: the route is missing.`, '$0', '10 minutes'),
    step(`Budget the run before you sign: ${spent ? `premium $${principal} spent` : `principal $${principal} committed`}, ${plural(txs, 'transaction')} (${names}) at ${fees.perTx}, so about ${fees.total} in fees. The funding transfer (about ${one}) and the optional claim (about ${one}) are listed separately and are not counted in those ${txs}; any weekly repeat is extra.${exitTxs === 0 ? ' The exit costs no transaction (the cover expires), so no withdrawal is counted.' : ''} Planning estimates.`, `$${principal} ${spent ? 'premium' : 'principal'} plus fees`, '5 minutes'),
    step(`Use a fresh wallet holding only this budget, with the seed phrase kept offline, and fund it on ${where} only after step 1 confirmed the network, the asset and the exit window.`, `one transfer fee (about ${one})`, '10 minutes'),
    step(b.act, `$${principal} ${spent ? 'is spent on the premium' : 'stays committed'}, plus ${plural(enterTxs, 'transaction fee')} (${enter.map((a) => a.label).join(', ')}; about ${enterFees.total})`, '15 minutes'),
    step(`Hold for ${hold} days and, once a week, check the protocol's own points or rewards page; repeat the qualifying action only if its published terms ask for it, and label every repeat as an extra cost outside the budget.`, 'no fee to check; each repeat is an extra transaction fee, not in the budget', `${hold} days elapsed, about 10 minutes a week active`),
    step(`If a token launches, claim only from the link the protocol itself publishes and read the claim terms first. The claim itself costs at most one network transaction fee (about ${one}); never pay a third party to claim.`, `one network fee at most (about ${one}); no third-party fee`, '15 minutes'),
    step(exitText[b.exitWord], exitFee, '15 minutes'),
  ];
}

/** A protocol's farm plan: seven steps, each an action with a cost and a time. Over-long steps fall back to short references. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const route = routeOf(p);
  const full = buildSteps(p, age, p.name, route.chain);
  if (full.every((s) => s.trim().length <= STEP_MAX)) return full;
  return buildSteps(p, age, SHORT_PROTOCOL, route.chain === null ? null : SHORT_CHAIN);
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
  for (const r of board) categories.add(normalizeCategory(r.category));
  const calibration: CalibrationRow[] = [...categories].sort().map((category) => {
    const m = baseMultiple(category, cal, model);
    return { category, n: m.n, median: m.median, applied: m.base };
  });
  const outside = board.filter((r) => !watch.has(r.slug));
  const noToken = snapshot.protocols.filter(isPreToken).length;
  const valueCount = new Map<number, number>();
  for (const r of board) valueCount.set(r.implied_value_usd, (valueCount.get(r.implied_value_usd) ?? 0) + 1);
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
      peers_zero_mcap: cal.zeroMcapPeers,
      peers_negative_mcap: cal.negativeMcapPeers,
      categories_one_peer: calibration.filter((c) => c.n === 1).length,
      categories_zero_peers: calibration.filter((c) => c.n === 0).length,
      categories_clamped: calibration.filter((c) => c.median !== null && (c.median < model.multiple_floor || c.median > model.multiple_cap)).length,
      rows_unknown_age: board.filter((r) => r.age_days === null).length,
      rows_age_capped: board.filter((r) => r.age_days !== null && r.age_days >= model.maturity_cap_days).length,
      rows_tied_implied: board.filter((r) => (valueCount.get(r.implied_value_usd) ?? 0) > 1).length,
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
  if (strictDate(o.as_of) === null) throw new SnapshotError(`as_of ${JSON.stringify(o.as_of)} is not a real YYYY-MM-DD date`);
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json protocols is not an array');
  if (!Array.isArray(o.watchlist)) throw new SnapshotError('snapshot.json watchlist is not an array');
  if (typeof o.floor_usd !== 'number' || !Number.isFinite(o.floor_usd)) throw new SnapshotError('floor_usd is missing, not a number, or not finite');
  const slugs = new Set<string>();
  const protocols: SnapshotProtocol[] = o.protocols.map((entry: unknown, i: number) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new SnapshotError(`protocol ${i} is not an object`);
    const e = entry as Record<string, unknown>;
    if (typeof e.slug !== 'string' || e.slug.trim() === '') throw new SnapshotError(`protocol ${i} has a missing, non-string or empty slug`);
    if (typeof e.name !== 'string' || e.name.trim() === '') throw new SnapshotError(`protocol ${e.slug} has a missing, non-string or empty name`);
    if (slugs.has(e.slug)) throw new SnapshotError(`duplicate slug ${e.slug}`);
    slugs.add(e.slug);
    if (typeof e.tvl_usd !== 'number' || !Number.isFinite(e.tvl_usd) || e.tvl_usd < 0) throw new SnapshotError(`protocol ${e.slug} has a missing, non-numeric, non-finite or negative tvl_usd`);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
      slug: e.slug,
      name: e.name,
      category: normalizeCategory(e.category),
      chains: Array.isArray(e.chains) ? e.chains.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map((c) => c.trim()) : [],
      tvl_usd: e.tvl_usd,
      change_7d: num(e.change_7d),
      mcap_usd: num(e.mcap_usd),
      listed_at: str(e.listed_at),
      gecko_id: str(e.gecko_id),
      symbol: str(e.symbol),
    };
  });
  const watch = new Set<string>();
  for (const member of o.watchlist) {
    if (typeof member !== 'string' || member.trim() === '') throw new SnapshotError('watchlist holds a member that is not a non-empty string');
    if (watch.has(member)) throw new SnapshotError(`watchlist lists ${member} twice`);
    watch.add(member);
  }
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: [...watch] };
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
