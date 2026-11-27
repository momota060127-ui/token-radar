// Token Radar dashboard. It reads window.RADAR (data.js, written beside dashboard/ by main.ts) and draws the
// ranked board, filters, a detail drawer and the model panel. No network: every figure is in data.js.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('board');
  var S = D.summary;
  var M = D.model;
  var state = { q: '', category: 'all', chains: [], watch: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, liveSort: 'mcap', liveDir: -1 };

  // ---- formatting -------------------------------------------------------------------------------------
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function usd(n) {
    if (!isNum(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function usdFull(n) { return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pct(n) { return isNum(n) ? (n > 0 ? '+' : '') + n.toFixed(2) + '%' : 'n/a'; }
  function age(d) {
    if (!isNum(d)) return 'unknown';
    return d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd';
  }
  function dateLabel(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return iso;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    if (mo < 1 || mo > 12) return iso;
    var days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (d < 1 || d > days[mo - 1]) return iso;
    var names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return d + ' ' + names[mo - 1] + ' ' + m[1];
  }
  function four(n) { return n.toFixed(4); }
  function chainText(r, max) {
    var c = r.chains || [];
    if (!c.length) return 'an unnamed chain';
    return max && c.length > max ? c.slice(0, max).join(', ') + ' +' + (c.length - max) : c.join(', ');
  }

  // ---- the model: the same arithmetic as lib/model.ts ---------------------------------------------------
  function clampMultiple(x) { return Math.min(M.multiple_cap, Math.max(M.multiple_floor, x)); }
  function growthOf(change) {
    var g = isNum(change) ? change : 0;
    return 1 + (M.growth_weight * g) / (M.growth_scale + Math.abs(g));
  }
  function maturityOf(days) {
    var t = Math.min(Math.max(isNum(days) ? days : M.unknown_age_days, 0), M.maturity_cap_days);
    var top = Math.log(1 + M.maturity_cap_days / M.maturity_scale_days);
    return M.maturity_floor + (M.maturity_range * Math.log(1 + t / M.maturity_scale_days)) / top;
  }
  // The one category key, shared by the model, the filters, the controls, the calibration table and the detail view.
  function catKey(category) { return typeof category === 'string' && category.trim() !== '' ? category.trim() : 'Uncategorized'; }
  var calByCategory = new Map();
  D.calibration.forEach(function (c) { calByCategory.set(catKey(c.category), c); });
  function baseOf(category) {
    var g = clampMultiple(D.global_median);
    var c = calByCategory.get(catKey(category));
    if (!c || c.n === 0 || c.median === null) return g;
    var k = M.prior_strength;
    return Math.pow(clampMultiple(c.median), c.n / (c.n + k)) * Math.pow(g, k / (c.n + k));
  }
  function impliedOf(r) {
    return Math.max(1, Math.round(r.tvl_usd * baseOf(r.category) * growthOf(r.change_7d) * maturityOf(r.age_days)));
  }
  function anchor(r) {
    var k = M.prior_strength, n = r.peer_n;
    if (n === 0) return S.peers === 0 ? 'no category peers \u00b7 the fixed prior ' + D.global_median + ' (there are no global peers)' : 'no category peers \u00b7 global median';
    return n + (n === 1 ? ' category peer' : ' category peers') + ', blended ' + n + '/' + (n + k) + ' category, ' + k + '/' + (n + k) + ' global';
  }
  function globalName() { return S.peers === 0 ? 'the fixed prior ' + D.global_median.toFixed(4) : 'the global median ' + D.global_median.toFixed(4); }
  // Self-check: each row is recomputed from the calibration exported in data.js and compared with the exported row value.
  var mismatchRows = D.rows.filter(function (r) { return impliedOf(r) !== r.implied_value_usd; });
  var mismatches = mismatchRows;
  var livePeers = D.live.filter(function (r) { return r.mcap_usd !== null && r.tvl_usd > 0; }).length;
  var watchSet = new Set(D.watchlist);
  var sourceName = String(D.source).split(' ')[0];

  // ---- small DOM helper -----------------------------------------------------------------------------------
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---- state in the address hash ----------------------------------------------------------------------------
  function readHash() {
    var p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chains')) state.chains = p.get('chains').split(',');
    if (p.get('watch') === '1') state.watch = true;
    if (p.get('tab') === 'live') state.tab = 'live';
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chains.length) p.set('chains', state.chains.join(','));
    if (state.watch) p.set('watch', '1');
    if (state.tab === 'live') p.set('tab', 'live');
    if (state.selected) p.set('p', state.selected);
    var next = p.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  // ---- filtering and sorting ---------------------------------------------------------------------------------
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.watch && !watchSet.has(r.slug)) return false;
      if (state.category !== 'all' && catKey(r.category) !== state.category) return false;
      if (state.chains.length && !state.chains.some(function (c) { return (r.chains || []).indexOf(c) >= 0; })) return false;
      if (!q) return true;
      return [r.name, r.slug, catKey(r.category), (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function keyOf(r, key) {
    if (key === 'rank') return r.rank;
    if (key === 'name') return r.name.toLowerCase();
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'growth') return isNum(r.change_7d) ? r.change_7d : -Infinity;
    if (key === 'age') return isNum(r.age_days) ? r.age_days : Infinity;
    return r.implied_value_usd;
  }
  function sortRows(list) {
    return list.slice().sort(function (a, b) {
      var av = keyOf(a, state.sort), bv = keyOf(b, state.sort);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.rank - b.rank;
    });
  }
  function chainCounts() {
    var counts = new Map();
    D.rows.forEach(function (r) { new Set(r.chains || []).forEach(function (c) { counts.set(c, (counts.get(c) || 0) + 1); }); });
    return Array.from(counts.keys()).sort(function (a, b) { return counts.get(b) - counts.get(a) || (a < b ? -1 : 1); }).map(function (c) { return { chain: c, n: counts.get(c) }; });
  }
  var allChains = chainCounts();
  var topChains = allChains.slice(0, 10);

  // ---- page parts ---------------------------------------------------------------------------------------------
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' }, el('span', { text: 'Snapshot ' + D.as_of }), el('span', { text: D.model_version + ' model' }))
    );
  }
  function fact(label, value) { return el('div', { class: 'fact' }, el('span', { text: label }), el('b', { text: String(value) })); }
  function lede() {
    var covered = D.watchlist.filter(function (s) { return D.rows.some(function (r) { return r.slug === s; }); }).length;
    var line = sourceName + ' \u00b7 ' + dateLabel(D.as_of) + ' \u00b7 ' + S.protocols + ' protocols. ' + S.no_token + ' have no recorded token. ' +
      S.candidates + ' pass the radar filters, including ' + covered + '/' + S.watchlist + ' official watchlist protocols.';
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Pre-token protocols, ranked by estimated token market cap' }),
        el('p', { class: 'headline', text: line }),
        el('p', { text: S.outside_watchlist + ' of the ' + S.candidates + ' rows sit outside the official watchlist (' + S.below_floor + ' below the $' + Math.round(D.floor_usd / 1e6) + 'M floor, ' + S.above_floor_extra + ' at or above it). The estimated market cap is a model estimate, not a price; TVL and the counts are snapshot facts.' })
      ),
      el('div', { class: 'facts' },
        fact('Rows on the board', S.candidates),
        fact('Official watchlist', covered + ' / ' + S.watchlist),
        fact('Outside the watchlist', S.outside_watchlist),
        fact('Valuation peers (token + market cap)', S.peers),
        fact('Row recompute mismatches', mismatches.length + ' of ' + D.rows.length)
      )
    );
  }

  function controls() {
    var cats = Array.from(new Set(D.rows.map(function (r) { return catKey(r.category); }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(true); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var shown = topChains.concat(allChains.filter(function (c) { return state.chains.indexOf(c.chain) >= 0 && topChains.indexOf(c) < 0; }));
    var moreChains = el('select', { id: 'chain-all', 'aria-label': 'Add any chain to the filter' },
      el('option', { value: '', text: 'All ' + allChains.length + ' chains\u2026' }),
      allChains.map(function (c) { return el('option', { value: c.chain, text: c.chain + ' (' + c.n + ')', selected: state.chains.indexOf(c.chain) >= 0 ? 'selected' : null }); })
    );
    moreChains.addEventListener('change', function () {
      var v = moreChains.value;
      if (v && state.chains.indexOf(v) < 0) state.chains = state.chains.concat([v]);
      writeHash(); render();
    });
    var chips = shown.map(function (c) {
      var on = state.chains.indexOf(c.chain) >= 0;
      return el('button', {
        type: 'button', class: 'chip', 'aria-pressed': on ? 'true' : 'false', text: c.chain + ' ' + c.n,
        onclick: function () {
          state.chains = on ? state.chains.filter(function (x) { return x !== c.chain; }) : state.chains.concat([c.chain]);
          writeHash(); render();
        }
      });
    });
    var tabs = el('div', { class: 'tabs' },
      el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; writeHash(); render(); } }),
      el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } })
    );
    var pre = state.tab === 'pre-token';
    var count = pre ? visibleRows().length + ' of ' + D.rows.length + ' rows shown' : D.live.length + ' token-bearing protocols';
    var top = el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      pre ? el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select) : null,
      pre ? el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Watchlist' }),
        el('button', { type: 'button', class: 'toggle', 'aria-pressed': state.watch ? 'true' : 'false', text: 'Only watchlist (' + S.watchlist + ')', onclick: function () { state.watch = !state.watch; writeHash(); render(); } })) : null,
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), tabs),
      el('span', { class: 'count', text: count })
    );
    return el('div', null, top, pre ? el('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by chain' }, el('span', { class: 'sub', text: 'Chains' }), chips, moreChains) : null);
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col', 'aria-sort': state.sort === key ? (state.dir < 0 ? 'descending' : 'ascending') : 'none' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 1 : -1; } render(); } },
        label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null)
    );
  }

  function boardTable() {
    var list = sortRows(visibleRows());
    if (!list.length) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches those filters' }),
        el('p', { text: 'Clear the search, the category, the chain chips or the watchlist toggle to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chains = []; state.watch = false; writeHash(); render(); } })));
    }
    var max = 1, maxTvl = 1;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; if (r.tvl_usd > maxTvl) maxTvl = r.tvl_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var cls = !isNum(r.change_7d) ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', null, el('span', { class: r.rank <= 3 ? 'badge top' : 'badge', text: String(r.rank) })),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: catKey(r.category) + ' on ' + chainText(r, 2) }),
          watchSet.has(r.slug) ? el('span', { class: 'tag', text: 'official watchlist' }) : el('span', { class: 'tag out', text: 'outside the official watchlist' }))),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar muted-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round(r.tvl_usd / maxTvl * 100)) + '%' })),
          el('span', { class: 'num', text: usd(r.tvl_usd) }))),
        el('td', { class: 'num ' + cls, text: isNum(r.change_7d) ? pct(r.change_7d) : 'n/a' }),
        el('td', { class: 'num', text: age(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round(r.implied_value_usd / max * 100)) + '%' })),
          el('span', { class: 'num', text: usd(r.implied_value_usd) })))
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('caption', { class: 'sub', text: 'Estimated token market cap (USD) for protocols with no recorded token. Select a row for its arithmetic and farm plan.' }),
      el('thead', null, el('tr', null, sortHeader('rank', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d change'), sortHeader('age', 'Listed'), sortHeader('implied', 'Estimated market cap'))),
      tbody)));
  }

  function liveTable() {
    var q = state.q.trim().toLowerCase();
    var list = D.live.filter(function (r) {
      return !q || [r.name, r.slug, r.symbol, catKey(r.category), (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    function lk(r) {
      if (state.liveSort === 'tvl') return r.tvl_usd;
      if (state.liveSort === 'name') return r.name.toLowerCase();
      if (state.liveSort === 'ratio') return r.peer ? r.mcap_usd / r.tvl_usd : -Infinity;
      return r.mcap_usd === null ? -Infinity : r.mcap_usd;
    }
    list.sort(function (a, b) {
      var av = lk(a), bv = lk(b);
      return av < bv ? -state.liveDir : av > bv ? state.liveDir : 0;
    });
    function lh(key, label) {
      return el('th', { scope: 'col' }, el('button', { type: 'button', onclick: function () { if (state.liveSort === key) state.liveDir = -state.liveDir; else { state.liveSort = key; state.liveDir = key === 'name' ? 1 : -1; } render(); } },
        label, state.liveSort === key ? el('span', { 'aria-hidden': 'true', text: state.liveDir < 0 ? ' \u25bc' : ' \u25b2' }) : null));
    }
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: catKey(r.category) + ' on ' + chainText(r, 2) }))),
        el('td', { class: 'num', text: r.symbol || 'n/a' }),
        el('td', { class: 'num', text: usd(r.tvl_usd) }),
        el('td', { class: 'num', text: r.mcap_usd === null ? 'not recorded' : usd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.peer ? (r.mcap_usd / r.tvl_usd).toFixed(4) : 'n/a' }),
        el('td', null, el('span', { class: 'status', text: r.peer ? 'valuation peer' : 'no usable ratio' }))));
    });
    return el('div', null,
      el('p', { class: 'note', text: 'All ' + D.live.length + ' protocols with a recorded token, shown with their recorded market cap. Only ' + livePeers + ' of them (token, market cap and TVL above zero) are the valuation peers behind the model; the page counts ' + livePeers + ' from the exported live rows and the exported summary reports ' + S.peers + (livePeers === S.peers ? ': they agree.' : ': they DISAGREE (difference ' + (livePeers - S.peers) + '). That is an internal inconsistency in the exported values, not proof that the data is out of date.') }),
      el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { class: 'sub', text: 'Recorded market cap: a market fact, never mixed into the pre-token ranking.' }),
        el('thead', null, el('tr', null, lh('name', 'Protocol'), el('th', { scope: 'col', text: 'Symbol' }), lh('tvl', 'TVL'), lh('mcap', 'Recorded market cap'), lh('ratio', 'Mcap / TVL'), el('th', { scope: 'col', text: 'Role' }))),
        tbody))));
  }

  function modelPanel() {
    var rows = D.calibration.slice().sort(function (a, b) { return b.n - a.n || (catKey(a.category) < catKey(b.category) ? -1 : 1); });
    var tb = el('tbody');
    rows.forEach(function (c) {
      tb.appendChild(el('tr', null, el('td', { text: catKey(c.category) }), el('td', { class: 'num', text: String(c.n) }),
        el('td', { class: 'num', text: c.median === null ? 'none' : c.median.toFixed(4) }), el('td', { class: 'num', text: four(c.applied) })));
    });
    var mm = mismatchRows.slice(0, 3).map(function (r) { var v = impliedOf(r); return r.slug + ': page ' + usdFull(v) + ', exported ' + usdFull(r.implied_value_usd) + ', difference ' + usdFull(Math.abs(v - r.implied_value_usd)); });
    var selfCheck = 'Self-check: this page recomputes each row from the calibration data exported in data.js and compares the result with the exported row value; it does not read board.json. It recomputed all ' + D.rows.length + ' rows and found ' + mismatches.length + ' mismatches' + (mm.length ? ' (' + mm.join('; ') + ').' : '.');
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How the estimate is computed' }),
      el('p', { class: 'sub', text: 'One function scores every row from the snapshot figures. The valuation formula never special-cases a protocol name and no row is hand-picked. ' + selfCheck }),
      el('div', { class: 'formula', text: 'estimate = round( TVL x base x growth x maturity ), minimum $1, one rounding at the end' }),
      el('div', { class: 'formula', text: 'base = m^(n/(n+' + M.prior_strength + ')) x G^(' + M.prior_strength + '/(n+' + M.prior_strength + ')); m = category median market cap / TVL, G = ' + globalName() + ', both clamped to [' + M.multiple_floor + ', ' + M.multiple_cap + ']; n = 0 gives G' }),
      el('div', { class: 'formula', text: 'growth = 1 + ' + M.growth_weight + ' x g / (' + M.growth_scale + ' + |g|), g = 7-day change in points, unknown = 0 (neutral)' }),
      el('div', { class: 'formula', text: 'maturity = ' + M.maturity_floor + ' + ' + M.maturity_range + ' x ln(1 + t/' + M.maturity_scale_days + ') / ln(1 + ' + M.maturity_cap_days + '/' + M.maturity_scale_days + '), t = days since DefiLlama listing clamped to [0, ' + M.maturity_cap_days + '], unknown = ' + M.unknown_age_days }),
      el('p', { class: 'sub', text: 'What the formula bounds: the growth multiplier is capped at ' + (1 + M.growth_weight).toFixed(1) + ' and floored at ' + (1 - M.growth_weight).toFixed(1) + '; the maturity multiplier is about ' + maturityOf(30).toFixed(2) + ' at 30 days and rises to 1 at ' + M.maturity_cap_days + ' days. Youth is a real discount, and it is bounded by this formula.' }),
      el('p', { class: 'sub', text: 'Peers are the ' + S.peers + ' protocols with a recorded token, a recorded market cap and TVL above zero, including categories the board does not rank. Zero and negative market caps stay in the peer set: ' + S.peers_zero_mcap + ' peers record a zero market cap and ' + S.peers_negative_mcap + ' a negative one, and their ratios enter the medians before the clamp.' }),
      el('p', { class: 'sub', text: 'Rankable means no CoinGecko id and no symbol, not a bridge, liquid staking or restaking, restaked BTC or CEX category, no wrapped/staked/staking word, no exchange-name prefix and no version suffix. The input carries no field that can verify whether extra candidates are independent, so this page can describe its exclusions but cannot certify that every extra candidate is independent.' }),
      el('p', { class: 'sub', text: 'Counts computed when the board was built: ' + S.categories_one_peer + ' categories have exactly 1 peer; ' + S.categories_zero_peers + ' board categories have no peers and use ' + (S.peers === 0 ? 'the fixed prior' : 'the global median') + '; ' + S.categories_clamped + ' categories have a median clamped to the [' + M.multiple_floor + ', ' + M.multiple_cap + '] bounds; ' + S.rows_unknown_age + ' rows have an unknown age (modelled at ' + M.unknown_age_days + ' days; a missing, unreadable or future listing date counts as unknown); ' + S.rows_age_capped + ' rows have an age topped at ' + M.maturity_cap_days + ' days; ' + S.rows_tied_implied + ' rows share an implied value with another row (ties break by slug).' }),
      el('h3', { class: 'gap', text: 'Calibration table' }),
      el('p', { class: 'sub', text: 'Medians use the upper median: with an even number of samples the larger of the two middle values is taken.' }),
      el('div', { class: 'table-wrap short' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { text: 'Peers n' }), el('th', { text: 'Median mcap/TVL' }), el('th', { text: 'Applied multiple' }))), tb)));
  }

  // ---- detail drawer --------------------------------------------------------------------------------------------
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function line(label, value, note) {
    return el('div', { class: 'eq' }, el('span', { text: label }), el('b', { class: 'num', text: value }), note ? el('em', { text: note }) : null);
  }
  function openDetail(slug) {
    var r = D.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var g = growthOf(r.change_7d), m = maturityOf(r.age_days), b = baseOf(r.category);
    var recomputed = impliedOf(r);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + r.rank + ' of ' + D.rows.length }),
        el('h2', { id: 'detail-title', text: r.name }),
        el('p', { class: 'sub', text: catKey(r.category) + ' on ' + chainText(r) }),
        el('p', { class: 'sub', text: watchSet.has(r.slug) ? 'On the official watchlist' : 'Outside the official watchlist' })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Estimated token market cap (USD)' }),
      el('p', { class: 'big num', text: usdFull(r.implied_value_usd) }),
      el('div', { class: 'equation' },
        line('TVL', usdFull(r.tvl_usd)),
        line('Base multiple', four(b), anchor(r) + '; category median ' + (r.category_median === null ? 'none' : r.category_median.toFixed(4))),
        line('Growth factor', four(g), isNum(r.change_7d) ? pct(r.change_7d) + ' over 7 days' : '7-day change unavailable \u00b7 neutral multiplier'),
        line('Maturity factor', four(m), isNum(r.age_days) ? 'Days since DefiLlama listing: ' + r.age_days : 'Unknown \u00b7 modeled at ' + M.unknown_age_days + ' days')),
      el('p', { class: 'sub', text: usdFull(r.tvl_usd) + ' x ' + four(b) + ' x ' + four(g) + ' x ' + four(m) + ' \u2248 ' + usdFull(recomputed) + ' (factors shown to 4 decimals; the result is computed at full precision, so multiplying the rounded figures can differ slightly). ' +
        (recomputed === r.implied_value_usd ? 'The page recomputes this row from the calibration data exported in data.js and gets the same value as the exported row.' : 'The exported values disagree: the page computes ' + usdFull(recomputed) + ' from the exported calibration, the exported row value is ' + usdFull(r.implied_value_usd) + ' (difference ' + usdFull(Math.abs(recomputed - r.implied_value_usd)) + ').') + ' An estimate, not a price.' })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'sub', text: 'Exactly the steps exported with this row in data.js. Costs are planning estimates: use your wallet quote before signing.' }),
      el('ol', { class: 'steps' }, r.farm_steps.map(function (s) {
        var at = s.lastIndexOf(' Cost: ');
        return el('li', null, el('b', { text: at >= 0 ? s.slice(0, at) : s }), at >= 0 ? el('span', { class: 'cost', text: s.slice(at + 1) }) : null);
      }))));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); } else dialog.setAttribute('open', '');
  }

  function render(keepFocus) {
    var focusId = keepFocus && document.activeElement ? document.activeElement.id : null;
    var caret = focusId === 'q' ? document.activeElement.selectionStart : null;
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    app.appendChild(dialog);
    if (focusId) {
      var node = document.getElementById(focusId);
      if (node) { node.focus(); if (caret !== null && node.setSelectionRange) node.setSelectionRange(caret, caret); }
    }
    if (state.selected && !dialog.open) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
