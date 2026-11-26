// Token Radar dashboard. Reads window.RADAR (data.js, written by main.ts) and renders the radar-2 board.
// Every number and farm step comes from data.js; the page only recomputes implied values to check them.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chains: [], wl: false, tab: 'pre', sort: 'rank', dir: 1, selected: null };

  // Frozen radar-2 constants (the page states them in the model panel and uses them to recompute rows).
  var K = { growthWeight: 0.5, maturityFloor: 0.5, maturityRange: 0.5, ageScale: 90, maxAge: 905, unknownAge: 180 };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e4) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function fmt4(n) { return n === null || n === undefined ? 'n/a' : n.toFixed(4); }
  function fmtDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return iso;
    return parseInt(m[3], 10) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][parseInt(m[2], 10) - 1] + ' ' + m[1];
  }
  function chainsOf(r, n) { return r.chains && r.chains.length ? (n ? r.chains.slice(0, n) : r.chains).join(', ') : 'an unnamed chain'; }

  // The frozen model, recomputed from the row's own figures.
  function growthOf(g) {
    g = g === null || g === undefined ? 0 : g;
    return 1 + (K.growthWeight * g) / (100 + Math.abs(g));
  }
  function maturityOf(age) {
    var t = Math.min(K.maxAge, Math.max(0, age === null || age === undefined ? K.unknownAge : age));
    return K.maturityFloor + (K.maturityRange * Math.log(1 + t / K.ageScale)) / Math.log(1 + K.maxAge / K.ageScale);
  }
  function impliedOf(row) {
    return Math.max(1, Math.floor(row.tvl_usd * row.base_multiple * growthOf(row.change_7d) * maturityOf(row.age_days) + 0.5));
  }
  function mismatch(row) { return impliedOf(row) !== row.implied_value_usd; }
  var mismatches = DATA.rows.filter(mismatch).length;

  function anchorLabel(r) {
    if (r.peer_count < 1) return 'no category peer \u00b7 global fallback';
    return r.peer_count + ' category peer' + (r.peer_count === 1 ? '' : 's') + (r.peer_count < 5 ? ' \u00b7 shrunk toward global median' : ' \u00b7 category-led');
  }
  function pctVal(g) { return g === null || g === undefined ? '7-day change unavailable \u00b7 neutral multiplier' : fmtPct(g); }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }

  function readHash() {
    var p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chains')) state.chains = p.get('chains').split('|');
    if (p.get('wl') === '1') state.wl = true;
    if (p.get('tab') === 'live') state.tab = 'live';
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir') === 'desc') state.dir = -1;
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chains.length) p.set('chains', state.chains.join('|'));
    if (state.wl) p.set('wl', '1');
    if (state.tab === 'live') p.set('tab', 'live');
    if (state.sort !== 'rank' || state.dir !== 1) { p.set('sort', state.sort); p.set('dir', state.dir < 0 ? 'desc' : 'asc'); }
    if (state.selected) p.set('p', state.selected);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  function matches(r) {
    if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
    if (state.chains.length && !(r.chains || []).some(function (c) { return state.chains.indexOf(c) >= 0; })) return false;
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function preRows() { return DATA.rows.filter(function (r) { return (!state.wl || r.watchlist) && matches(r); }); }
  function sortedRows(list) {
    var key = state.sort, d = state.dir;
    function val(r) {
      if (key === 'name') return r.name.toLowerCase();
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'growth') return r.change_7d === null ? -Infinity : r.change_7d;
      if (key === 'age') return r.age_days === null ? Infinity : r.age_days;
      if (key === 'implied') return r.implied_value_usd;
      return r.rank;
    }
    return list.slice().sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (av < bv) return -d;
      if (av > bv) return d;
      return a.rank - b.rank;
    });
  }

  var tokenBearing = DATA.live_size;
  var topLine = fmtDate(DATA.as_of) ;
  var wlRows = DATA.rows.filter(function (r) { return r.watchlist; }).length;
  var floorM = '$' + Math.round(DATA.floor_usd / 1e6) + 'M';
  var below = DATA.rows.filter(function (r) { return !r.watchlist && r.tvl_usd < DATA.floor_usd; }).length;
  var other = DATA.board_size - wlRows - below;

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' }, el('span', { text: 'Snapshot ' + fmtDate(DATA.as_of) }), el('span', { text: DATA.model_version + ' frozen model' }))
    );
  }
  function lede() {
    var src = String(DATA.source || 'DefiLlama').split(/[ ,]/)[0];
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Pre-token protocols, ranked by estimated token market cap' }),
        el('p', { class: 'dataline', text: src + ' \u00b7 ' + topLine + ' \u00b7 ' + DATA.protocol_total + ' protocols. ' + DATA.no_token_total + ' have no recorded token. ' + DATA.board_size + ' pass the radar filters, including ' + wlRows + '/' + DATA.watchlist_size + ' official watchlist protocols.' }),
        el('p', { text: 'The estimate is a model, not a price or a promise. Token-bearing protocols are kept in a separate view with their recorded market caps.' })
      ),
      el('div', { class: 'facts' },
        fact('Watchlist covered', wlRows + ' / ' + DATA.watchlist_size),
        fact('Rows on the board', String(DATA.board_size)),
        fact('Outside the official watchlist', String(DATA.early_size)),
        fact('Token-bearing (live view)', String(tokenBearing)),
        fact('Page recompute vs board.json', mismatches === 0 ? DATA.rows.length + ' / ' + DATA.rows.length + ' match' : mismatches + ' MISMATCH')
      )
    );
  }
  function fact(a, b) { return el('div', { class: 'fact' }, el('span', { text: a }), el('b', { text: b })); }

  var ui = {};
  function controls() {
    var cats = Array.from(new Set(DATA.rows.concat(DATA.live).map(function (r) { return r.category || 'Other'; }))).sort();
    var count = {};
    DATA.rows.concat(DATA.live).forEach(function (r) { (r.chains || []).forEach(function (c) { count[c] = (count[c] || 0) + 1; }); });
    var chains = Object.keys(count).sort(function (a, b) { return count[b] - count[a] || (a < b ? -1 : 1); });

    ui.search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search' });
    ui.search.addEventListener('input', function () { state.q = ui.search.value; refresh(); });
    ui.cat = el('select', { id: 'category', 'aria-label': 'Filter by category' }, el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category }); }));
    ui.cat.value = state.category;
    ui.cat.addEventListener('change', function () { state.category = ui.cat.value; refresh(); });

    ui.chainBoxes = chains.map(function (c) {
      var cb = el('input', { type: 'checkbox', value: c, checked: state.chains.indexOf(c) >= 0 });
      cb.addEventListener('change', function () {
        state.chains = ui.chainBoxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
        refresh();
      });
      return cb;
    });
    ui.chainSummary = el('summary');
    var chainList = el('div', { class: 'chain-list' }, chains.map(function (c, i) {
      return el('label', null, ui.chainBoxes[i], el('span', { text: c }), el('i', { text: String(count[c]) }));
    }));
    var clear = el('button', { type: 'button', class: 'link', text: 'Clear chains', onclick: function () { ui.chainBoxes.forEach(function (b) { b.checked = false; }); state.chains = []; refresh(); } });
    ui.chainWrap = el('details', { class: 'chains' }, ui.chainSummary, el('div', { class: 'chain-pop' }, clear, chainList));

    ui.wl = el('input', { type: 'checkbox', id: 'wl', checked: state.wl });
    ui.wl.addEventListener('change', function () { state.wl = ui.wl.checked; refresh(); });
    ui.wlField = el('label', { class: 'toggle', for: 'wl' }, ui.wl, el('span', { text: 'Only official watchlist (' + DATA.watchlist_size + ')' }));

    ui.btnPre = el('button', { type: 'button', text: 'Pre-token ranking', onclick: function () { state.tab = 'pre'; refresh(); } });
    ui.btnLive = el('button', { type: 'button', text: 'Live tokens (' + tokenBearing + ')', onclick: function () { state.tab = 'live'; refresh(); } });
    ui.count = el('span', { class: 'count', 'aria-live': 'polite' });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), ui.search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), ui.cat),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Chains' }), ui.chainWrap),
      ui.wlField,
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }), el('div', { class: 'tabs' }, ui.btnPre, ui.btnLive)),
      ui.count
    );
  }

  function sortTh(key, label, cls) {
    var on = state.sort === key;
    return el('th', { scope: 'col', class: cls || null, 'aria-sort': on ? (state.dir < 0 ? 'descending' : 'ascending') : 'none' },
      el('button', { type: 'button', class: on ? 'on' : null, onclick: function () {
        if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' || key === 'age' ? 1 : -1; }
        refresh();
      } }, label, el('span', { class: 'arrow', 'aria-hidden': 'true', text: on ? (state.dir < 0 ? '\u25bc' : '\u25b2') : '\u2195' })));
  }

  function bar(v, max, cls) {
    return el('div', { class: 'bar ' + (cls || ''), 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((v / (max || 1)) * 100)) + '%' }));
  }
  function nameCell(r) {
    return el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chainsOf(r, 2) }));
  }

  function emptyState() {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: 'No protocol matches those filters' }),
      el('p', { text: 'Clear the filters to see the full board again.' }),
      el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () {
        state.q = ''; state.category = 'all'; state.chains = []; state.wl = false;
        ui.search.value = ''; ui.cat.value = 'all'; ui.wl.checked = false; ui.chainBoxes.forEach(function (b) { b.checked = false; });
        refresh();
      } })));
  }

  function boardTable(list) {
    if (!list.length) return emptyState();
    var maxT = Math.max.apply(null, list.map(function (r) { return r.tvl_usd; }));
    var maxI = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; }));
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', null, el('span', { class: 'badge r' + (r.rank <= 3 ? r.rank : 'n'), text: String(r.rank) })),
        el('td', null, nameCell(r), r.watchlist ? el('span', { class: 'tag', text: 'watchlist' }) : null),
        el('td', null, el('div', { class: 'cell' }, bar(r.tvl_usd, maxT, 'tvl'), el('span', { class: 'num', text: fmtUsd(r.tvl_usd) }))),
        el('td', { class: 'num ' + (r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg'), text: r.change_7d === null ? 'n/a' : fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'cell' }, bar(r.implied_value_usd, maxI), el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })))
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('caption', { class: 'sub', text: 'Ranks are the global radar-2 ranks (1 = highest estimate) and stay fixed under any filter or sort. Select a row for its arithmetic and farm plan.' }),
      el('thead', null, el('tr', null, sortTh('rank', 'Rank'), sortTh('name', 'Protocol'), sortTh('tvl', 'TVL'), sortTh('growth', '7d'), sortTh('age', 'Age'), sortTh('implied', 'Est. market cap'))),
      tbody)));
  }

  function liveTable(list) {
    if (!list.length) return emptyState();
    var max = Math.max.apply(null, list.map(function (r) { return r.mcap_usd || 0; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', { class: 'static' },
        el('td', null, nameCell(r)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg'), text: r.change_7d === null ? 'n/a' : fmtPct(r.change_7d) }),
        el('td', null, r.mcap_usd === null ? el('span', { class: 'sub', text: 'not recorded' }) : el('div', { class: 'cell' }, bar(r.mcap_usd, max), el('span', { class: 'num', text: fmtUsd(r.mcap_usd) })))
      ));
    });
    return el('div', null,
      el('div', { class: 'note' },
        el('b', { text: 'Live tokens: recorded market cap, a fact, not a model. ' }),
        'These ' + tokenBearing + ' token-bearing protocols already trade. This view is separate from the pre-token ranking and is never ranked with it. The ' + tokenBearing + ' is not the ' + DATA.peer_total + ' usable valuation peers: only those with a recorded market cap and TVL above zero calibrate the model (see the model panel).'),
      el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Recorded market cap' }))),
        tbody))));
  }

  function modelPanel() {
    var trs = DATA.calibration.map(function (c) {
      return el('tr', null, el('td', { text: c.category }), el('td', { class: 'num', text: String(c.peers) }), el('td', { class: 'num', text: c.median === null ? 'none' : c.median.toFixed(4) }), el('td', { class: 'num', text: c.applied.toFixed(4) }));
    });
    function f(t) { return el('div', { class: 'formula', text: t }); }
    return el('section', { class: 'panel model' },
      el('h2', { text: 'The frozen radar-2 model' }),
      el('p', { class: 'sub', text: 'One function scores every row; this page shows the fixed model only. No protocol name is special-cased.' }),
      f('estimate = round( TVL x base_multiple x growth x maturity ), rounded once, halves up, minimum $1'),
      f('base_multiple = exp( n/(n+5) x ln(m_c) + 5/(n+5) x ln(G) ), geometric shrinkage, k = 5, clamped to [0.05, 1.00]'),
      el('p', { class: 'sub', text: 'm_c is the category median market cap / TVL among its n_c usable peers, G is the global median ' + DATA.global_median.toFixed(4) + '. A category with no peer takes G.' }),
      f('growth = 1 + 0.5 x g / (100 + |g|), g = 7-day TVL change in percentage points; unavailable change = factor 1'),
      f('maturity = 0.50 + 0.50 x ln(1 + t/90) / ln(1 + 905/90), t = days since DefiLlama listing, capped at 905; unknown age is modeled at 180 days'),
      el('p', { class: 'sub', text: 'Scoring: rows are ordered by estimate, highest first; ties break by slug, alphabetically; ranks are 1 to ' + DATA.board_size + ' and never renumbered by filters.' }),
      el('h3', { text: 'Peers: ' + DATA.peer_total + ' usable, not ' + tokenBearing }),
      el('p', { class: 'sub', text: 'Of the ' + tokenBearing + ' token-bearing protocols, ' + DATA.peer_total + ' record a market cap and TVL above zero. Only those are valuation peers.' }),
      el('div', { class: 'table-wrap calib' }, el('table', null,
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { text: 'Peers n_c' }), el('th', { text: 'Median m_c' }), el('th', { text: 'Applied multiple' }))),
        el('tbody', null, trs,
          el('tr', { class: 'total' }, el('td', { text: 'Global (G)' }), el('td', { class: 'num', text: String(DATA.peer_total) }), el('td', { class: 'num', text: DATA.global_median.toFixed(4) }), el('td', { class: 'num', text: '\u2014' }))))),
      el('h3', { text: 'Universe: ' + DATA.board_size + ' rows' }),
      el('p', { class: 'sub', text: wlRows + ' official watchlist + ' + below + ' below ' + floorM + ' + ' + other + ' other candidates at or above ' + floorM + ' = ' + DATA.board_size + '. The ' + DATA.early_size + ' non-watchlist rows are outside the official watchlist.' }),
      el('p', { class: 'sub', text: 'Exclusions visible in the data: token-bearing protocols, and infrastructure, exchange, wrapped or versioned entries. The snapshot\u2019s parent-protocol field is not in the data, so the page describes these observable exclusions but cannot certify that every extra candidate is independent.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var re = impliedOf(row), ok = re === row.implied_value_usd;
    var g = growthOf(row.change_7d), m = maturityOf(row.age_days);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' \u00b7 official watchlist' : ' \u00b7 outside the official watchlist') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + chainsOf(row) })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Estimated token market cap (USD)' }),
      el('div', { class: 'big num', text: usd.format(row.implied_value_usd) }),
      el('div', { class: 'equation' },
        eq('TVL', usd.format(Math.round(row.tvl_usd))),
        eq('x applied multiple', row.base_multiple.toFixed(4)),
        eq('x growth', g.toFixed(4)),
        eq('x maturity', m.toFixed(4)),
        eq('= estimate', usd.format(row.implied_value_usd))),
      el('p', { class: ok ? 'check ok' : 'check bad', text: ok ? 'The page recomputes this row as ' + usd.format(re) + ', the same number board.json carries.' : 'MISMATCH: the page recomputes this row as ' + usd.format(re) + ' but board.json carries ' + usd.format(row.implied_value_usd) + '.' }),
      el('p', { class: 'sub', text: 'An estimate from the frozen model, not a price.' })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Inputs' }),
      el('div', { class: 'equation' },
        eq('Peer count', String(row.peer_count) + ' (' + anchorLabel(row) + ')'),
        eq('Category median', row.category_median === null ? 'none (global ' + DATA.global_median.toFixed(4) + ')' : row.category_median.toFixed(4)),
        eq('Applied multiple', row.base_multiple.toFixed(4)),
        eq('7-day change', pctVal(row.change_7d)),
        eq('Days since DefiLlama listing', row.age_days === null ? 'Unknown \u00b7 modeled at 180 days' : row.age_days + ' days'))));
    var first = row.farm_steps[0];
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      stepNode(first, 'first'),
      el('ol', { class: 'steps', start: '2' }, row.farm_steps.slice(1).map(function (s) { return el('li', null, stepNode(s)); }))));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); } else dialog.setAttribute('open', '');
  }
  function eq(a, b) { return el('div', null, el('span', { text: a }), el('b', { class: 'num', text: b })); }
  function stepNode(s, cls) {
    var at = s.indexOf(' Cost: ');
    var action = at >= 0 ? s.slice(0, at) : s;
    var tail = at >= 0 ? s.slice(at + 1) : '';
    return el('div', { class: 'step ' + (cls || '') },
      cls ? el('span', { class: 'kicker', text: 'Start here: step 1' }) : null,
      el('b', { text: action }), el('span', { class: 'cost', text: tail }));
  }

  var results = el('div', { id: 'results' });
  function refresh() {
    var live = state.tab === 'live';
    ui.btnPre.setAttribute('aria-pressed', live ? 'false' : 'true');
    ui.btnLive.setAttribute('aria-pressed', live ? 'true' : 'false');
    ui.wlField.hidden = live;
    var n = state.chains.length;
    ui.chainSummary.textContent = n ? 'Chains: ' + n + ' selected' : 'All chains';
    results.textContent = '';
    if (live) {
      var list = DATA.live.filter(matches);
      ui.count.textContent = list.length + ' of ' + tokenBearing + ' token-bearing protocols';
      results.appendChild(liveTable(list));
    } else {
      var rows = preRows();
      ui.count.textContent = rows.length + ' of ' + DATA.board_size + ' rows shown' + (state.wl ? ' (watchlist only)' : '');
      results.appendChild(boardTable(sortedRows(rows)));
      results.appendChild(modelPanel());
    }
    writeHash();
  }

  readHash();
  var shell = el('div', { class: 'shell' }, header(), lede(), controls(), results);
  app.textContent = '';
  app.appendChild(shell);
  app.appendChild(dialog);
  app.setAttribute('aria-busy', 'false');
  refresh();
  if (state.selected) openDetail(state.selected);
})();
