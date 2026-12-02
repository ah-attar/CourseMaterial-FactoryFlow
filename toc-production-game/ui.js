/* ToC Production Game — UI
 * Rendering, dialogs, timer and theme. All game logic lives in engine.js.
 */
(function () {
  'use strict';
  var TOC = globalThis.TOC;
  var DATA = TOC.DATA, Engine = TOC.Engine, Coach = TOC.Coach;
  var SVGNS = 'http://www.w3.org/2000/svg';

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svg(tag, attrs) { var e = document.createElementNS(SVGNS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function money(n) { var neg = n < 0; var s = '£' + Math.abs(Math.round(n)).toLocaleString('en-GB'); return neg ? '- ' + s : s; }
  function pct(n) { return n.toFixed(1); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var STATUS_CLS = { Idle: 'idle', SettingUp: 'setup', Waiting: 'wait', Processing: 'proc' };
  var STATUS_TXT = { Idle: 'Idle', SettingUp: 'Setting up', Waiting: 'Waiting for material', Processing: 'Processing' };
  var SHORT = { Milling: 'MILL', Laser: 'LASER', Trim: 'TRIM', Drill: 'DRILL', Assembly: 'ASSY' };
  var ICON = { Milling: '#mx-mill', Laser: '#mx-laser', Trim: '#mx-trim', Drill: '#mx-drill', Assembly: '#mx-assy' };
  var CUBE_WIP = '#f5a524', CUBE_RAW = '#e8ebf0', CUBE_SHIP = '#3fb950';
  function mxIcon(id, cls) { var e = svg('svg', { 'class': 'mx' + (cls ? ' ' + cls : '') }); var u = svg('use', {}); u.setAttribute('href', id); e.appendChild(u); return e; }
  function shortName(m) { return (SHORT[m.group] || m.group.toUpperCase()) + ' ' + m.index; }
  function useIcon(id) { var e = svg('svg', { 'class': 'i' }); var u = svg('use', {}); u.setAttributeNS('http://www.w3.org/1999/xlink', 'href', id); u.setAttribute('href', id); e.appendChild(u); return e; }

  /* ---------- theme ---------- */
  function currentTheme() {
    var q = new URLSearchParams(location.search).get('theme');
    if (q === 'light' || q === 'dark') return q;
    try { return localStorage.getItem('toc-theme') === 'light' ? 'light' : 'dark'; } catch (e) { return 'dark'; }
  }
  function applyTheme(t) {
    document.body.classList.toggle('light-mode', t === 'light');
    try { localStorage.setItem('toc-theme', t); } catch (e) { /* ignore */ }
  }
  function bindThemeToggles() {
    document.querySelectorAll('.theme-toggle').forEach(function (tg) {
      tg.addEventListener('click', function () { applyTheme(document.body.classList.contains('light-mode') ? 'dark' : 'light'); });
    });
    applyTheme(currentTheme());
  }

  /* ---------- state ---------- */
  var scenario = JSON.parse(JSON.stringify(DATA.SCENARIOS.A));
  var game = null, coach = null, timer = null, dirty = false, rafPending = false;
  var ui = { machines: {}, tiles: {}, edges: [], products: {}, materials: {}, paceBtns: [] };
  var logEntries = [], prevShipped = {}, lastReport = null;

  /* ---------- start screen ---------- */
  function renderScenarioCard() {
    var c = $('scenario-card');
    c.innerHTML = '';
    var left = el('div');
    left.appendChild(el('h3', null, scenario.title + ' · ' + scenario.subtitle));
    left.appendChild(el('p', null, scenario.description));
    var groups = el('div', 'scenario-groups');
    scenario.groups.forEach(function (g) { var c = el('span', 'g-chip'); var sw = el('i'); sw.style.background = 'var(--g-' + g.colour + ')'; c.appendChild(sw); c.appendChild(document.createTextNode(g.id + ' ×' + g.machines)); groups.appendChild(c); });
    left.appendChild(groups);
    var stats = el('div', 'scenario-stats');
    [['Starting cash', money(scenario.cash)], ['Game length', scenario.lengthWeeks + (scenario.lengthWeeks === 1 ? ' week' : ' weeks')],
     ['Weekly expenses', money(scenario.expenses)], ['Products', scenario.products.length + ' · ' + scenario.products.reduce(function (s, p) { return s + p.demand; }, 0) + ' units/wk']]
      .forEach(function (kv) { var k = el('div'); k.appendChild(el('div', 'k', kv[0])); k.appendChild(el('div', 'v', kv[1])); stats.appendChild(k); });
    c.appendChild(left); c.appendChild(stats);
  }

  /* ---------- game bootstrap ---------- */
  function startGame() {
    if (timer) { clearInterval(timer); timer = null; }
    game = Engine.create(scenario);
    coach = Coach.create(game);
    logEntries = []; prevShipped = {}; lastReport = null;
    game.d.productIds.forEach(function (p) { prevShipped[p] = 0; });
    $('tips').innerHTML = '';
    $('log').innerHTML = '';
    game.subscribe(onEvent);
    buildPacePills();
    buildMachines();
    buildPlant();
    renderConstraintCard();
    showEmptyTip();
    $('start').hidden = true;
    $('app').hidden = false;
    $('over-banner').hidden = true;
    $('app-sub').textContent = 'Theory of Constraints · ' + scenario.title;
    ensureTimer();
    render();
  }

  function ensureTimer() {
    if (timer) clearInterval(timer);
    var ms = DATA.PACE_MS[game.s.pace] || 1000;
    timer = setInterval(function () { game.tick(); }, ms);
  }

  function onEvent(type, s, payload) {
    if (type === 'tick') detectShipments();
    if (type === 'dayEnd') openDayDialog();
    if (type === 'weekEnd') { lastReport = payload; openReport(payload, false); addLog('Week ' + payload.week + ' ended · expenses ' + money(payload.expenses.week) + ' deducted'); }
    if (type === 'finished') { showOver(); }
    if (type === 'action' && payload === 'pace') ensureTimer();
    if (type === 'action' && payload && payload.type === 'buy') addLog('Bought ' + payload.qty + ' × ' + payload.material + ' for ' + money(payload.qty * game.d.materialById[payload.material].cost));
    if (type === 'action' && payload && payload.type === 'queue') { var m = game.machine(payload.machine); addLog(m.name + ' → ' + (m.pendingQueue ? 'after this unit: ' + describeQueue(m.pendingQueue, 0) : describeQueue(m.queue, m.queueIdx))); }
    if (type === 'action' && payload && payload.type === 'stop') addLog(game.machine(payload.machine).name + ' stopping');
    if (type === 'action' && payload === 'start') addLog('Game running');
    if (type === 'action' && payload === 'pause') addLog('Paused');
    if (coach) {
      var tips = coach.observe(type, payload);
      tips.forEach(showTip);
      if (coach.revealed !== ui.revealed) renderConstraintCard();
    }
    markDirty();
  }
  function describeQueue(q, from) {
    return q.slice(from).map(function (it) { return it.op + (it.qty ? ' ×' + it.qty : ' (until stopped)'); }).join(', then ') || 'idle';
  }
  function detectShipments() {
    var s = game.s, d = game.d, parts = [], cash = 0;
    d.productIds.forEach(function (p) {
      var n = s.products[p].cumShipped - prevShipped[p];
      if (n > 0) { parts.push(p + ' ×' + n); cash += n * d.productById[p].price; prevShipped[p] = s.products[p].cumShipped; }
    });
    if (parts.length) addLog('Shipped ' + parts.join(', ') + ' (+' + money(cash) + ')');
  }
  function markDirty() { dirty = true; if (!rafPending) { rafPending = true; requestAnimationFrame(function () { rafPending = false; if (dirty) { dirty = false; render(); } }); } }

  /* ---------- log ---------- */
  function addLog(text) {
    var when = game ? game.clock() : '';
    var full = game ? ('W' + game.s.week + ' D' + game.s.day + ' ' + when) : '';
    logEntries.unshift({ t: full, text: text });
    if (logEntries.length > 150) logEntries.length = 150;
    var row = el('div'); var t = el('span', 't', when); t.title = full; row.appendChild(t); row.appendChild(el('span', 'x', text));
    var log = $('log'); log.insertBefore(row, log.firstChild);
    while (log.children.length > 150) log.removeChild(log.lastChild);
  }

  /* ---------- pace ---------- */
  function buildPacePills() {
    var box = $('pace-pills'); box.innerHTML = ''; ui.paceBtns = [];
    for (var i = 1; i <= 6; i++) (function (n) {
      var b = el('button', 'pace-pill', String(n));
      b.title = (1000 / DATA.PACE_MS[n]).toFixed(0) + ' sim-minutes per second';
      b.disabled = !scenario.paceChangeable;
      b.addEventListener('click', function () { game.setPace(n); });
      box.appendChild(b); ui.paceBtns.push(b);
    })(i);
  }

  /* ---------- machines panel ---------- */
  function buildMachines() {
    var panel = $('machines'); panel.innerHTML = ''; ui.machines = {};
    scenario.groups.forEach(function (g) {
      var grp = el('div', 'group'); grp.style.setProperty('--g', 'var(--g-' + g.colour + ')');
      var head = el('div', 'group-head');
      head.appendChild(mxIcon(ICON[g.id] || '#mx-mill', 'group-icon')); head.title = g.id + ': ' + g.machines + (g.machines === 1 ? ' machine' : ' machines') + ', ' + g.setup + ' min set-up, operations ' + g.ops.join(', ') + '. Click to collapse.';
      head.appendChild(el('span', 'group-name', g.id));
      head.appendChild(el('span', 'group-meta', '(' + g.machines + (g.machines === 1 ? ' machine' : ' machines') + ')'));
      head.appendChild(el('span', 'group-setup', g.setup + ' min set-up'));
      var chev = el('span', 'group-chev'); chev.appendChild(useIcon('#ic-chev')); head.appendChild(chev);
      head.addEventListener('click', function () { grp.classList.toggle('collapsed'); });
      grp.appendChild(head);
      var list = el('div', 'machines');
      var ops = el('div', 'group-ops');
      g.ops.forEach(function (op) {
        var chip = el('span', 'op-chip', op); chip.title = 'Assign a ' + g.id + ' machine to ' + op;
        chip.addEventListener('click', function () { openAssign(null, op); });
        ops.appendChild(chip);
        ui.tiles[op] = ui.tiles[op] || {}; ui.tiles[op].chip = chip;
      });
      list.appendChild(ops);
      game.s.machines.filter(function (m) { return m.group === g.id; }).forEach(function (m) {
        var t = el('div', 'machine');
        var row = el('div', 'm-row');
        var dot = el('span', 'dot');
        var name = el('span', 'm-name', m.name);
        var st = el('span', 'm-st', 'Idle');
        row.appendChild(dot); row.appendChild(name); row.appendChild(st);
        var sub = el('div', 'm-sub'); sub.hidden = true;
        var meter = el('div', 'meter'); var bar = el('span'); meter.appendChild(bar);
        var count = el('span', 'm-count', '');
        sub.appendChild(meter); sub.appendChild(count);
        var q = el('div', 'm-queue'); q.hidden = true;
        t.appendChild(row); t.appendChild(sub); t.appendChild(q);
        t.addEventListener('click', function () { openAssign(m.id, null); });
        list.appendChild(t);
        ui.machines[m.id] = { root: t, dot: dot, st: st, sub: sub, count: count, meter: meter, bar: bar, q: q };
      });
      grp.appendChild(list);
      panel.appendChild(grp);
    });
  }

  function renderMachines() {
    var s = game.s;
    s.machines.forEach(function (m) {
      var u = ui.machines[m.id]; if (!u) return;
      var cls = STATUS_CLS[m.status];
      u.root.className = 'machine ' + cls;
      u.dot.className = 'dot ' + cls;
      var g = game.groupOf(m), total = 0, txt = 'Idle', count = '';
      if (m.status === 'SettingUp') { total = g.setup; txt = 'Setting up ' + m.op; count = m.remaining + ' min'; }
      else if (m.status === 'Processing') { total = game.d.opById[m.op].mins; txt = 'Processing ' + m.op; count = m.remaining + ' min'; }
      else if (m.status === 'Waiting') { var empty = game.d.inputsOf[m.op].filter(function (i) { return game.stockOf(i) < 1; }); txt = m.op + ' waiting for ' + (empty.join(', ') || 'material'); count = 'no material'; }
      if (m.status !== 'Idle') count += ' · ' + (m.target ? m.count + ' / ' + m.target : m.count + ' / ∞');
      u.st.textContent = txt; u.st.title = txt; u.count.textContent = count;
      u.sub.hidden = m.status === 'Idle';
      u.meter.style.visibility = total ? 'visible' : 'hidden';
      u.meter.className = 'meter ' + (m.status === 'SettingUp' ? 'setup' : '');
      u.bar.style.width = total ? ((total - m.remaining) / total * 100) + '%' : '0%';
      var rest = m.pendingQueue ? m.pendingQueue : m.queue.slice(m.queueIdx + 1);
      u.q.textContent = rest.length ? (m.pendingQueue ? 'after this unit: ' : 'then: ') + describeQueue(rest, 0) : '';
      u.q.hidden = !rest.length;
    });
    scenario.groups.forEach(function (g) {
      g.ops.forEach(function (op) {
        var chip = ui.tiles[op] && ui.tiles[op].chip; if (!chip) return;
        chip.className = 'op-chip' + (s.machines.some(function (m) { return m.op === op && m.status !== 'Idle'; }) ? ' busy' : '');
      });
    });
  }

  /* ---------- plant SVG ---------- */
  var G = { COLW: 150, ROWH: 78, ML: 12, TB: 76, TILE_W: 118, TILE_H: 44, PROD_H: 48, MAT_H: 54, MAT_LBL: 26, MAT_PAD: 10 };
  function colX(letter) { return G.ML + scenario.grid.cols.indexOf(letter) * G.COLW + G.COLW / 2; }
  function rowY(r) { var n = scenario.grid.rows.length; return G.TB + (n - r) * G.ROWH + G.ROWH / 2; }
  function opPos(op) { return { x: colX(op[0]), y: rowY(parseInt(op.slice(1), 10)) }; }
  function matBoxTop() { return G.TB + scenario.grid.rows.length * G.ROWH + 10; }
  function matY() { return matBoxTop() + G.MAT_PAD + G.MAT_H / 2; }

  function buildPlant() {
    var wrap = $('plant'); wrap.innerHTML = ''; ui.tiles = ui.tiles || {}; ui.edges = []; ui.edgeMap = {}; ui.products = {}; ui.materials = {}; ui.flying = 0;
    ui.prev = { buf: {}, mat: {}, ship: {} };
    scenario.ops.forEach(function (o) { ui.prev.buf[o.id] = game.s.buffers[o.id]; });
    scenario.materials.forEach(function (m) { ui.prev.mat[m.id] = game.s.materials[m.id].stock; });
    game.d.productIds.forEach(function (p) { ui.prev.ship[p] = game.s.products[p].cumShipped; });
    var nRows = scenario.grid.rows.length, nCols = scenario.grid.cols.length;
    var W = G.ML * 2 + nCols * G.COLW, H = matY() + G.MAT_H / 2 + G.MAT_LBL + 6;
    var root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'xMidYMid meet' });
    var defs = svg('defs', {});
    ['', 'flow', 'starved'].forEach(function (k) {
      var mk = svg('marker', { id: 'arrow' + (k ? '-' + k : ''), viewBox: '0 0 10 10', refX: '8', refY: '5', markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse' });
      mk.appendChild(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', 'class': 'arrow ' + k }));
      defs.appendChild(mk);
    });
    var pat = svg('pattern', { id: 'floor-grid', width: 25, height: 25, patternUnits: 'userSpaceOnUse' });
    pat.appendChild(svg('path', { d: 'M 25 0 L 0 0 0 25', 'class': 'floor-line' })); defs.appendChild(pat);
    root.appendChild(defs);
    root.appendChild(svg('rect', { x: 0, y: 0, width: W, height: H, 'class': 'floor' }));
    var edgeLayer = svg('g', {}), tileLayer = svg('g', {}), chipLayer = svg('g', {}), flyLayer = svg('g', {});
    root.appendChild(edgeLayer); root.appendChild(tileLayer); root.appendChild(chipLayer); root.appendChild(flyLayer); ui.flyLayer = flyLayer;

    var bl = svg('text', { x: G.ML + 2, y: 12, 'class': 'band-label' }); bl.textContent = 'PRODUCTS · SHIP AUTOMATICALLY WHILE DEMAND REMAINS'; root.appendChild(bl);
    // raw-materials group box: drawn first so edges and cards sit on top of it
    var box = svg('rect', { x: G.ML, y: matBoxTop(), width: W - G.ML * 2, height: G.MAT_LBL + G.MAT_H + G.MAT_PAD, 'class': 'band-box' }); root.insertBefore(box, edgeLayer);
    var bl2 = svg('text', { x: W / 2, y: matBoxTop() + G.MAT_PAD + G.MAT_H + 17, 'class': 'band-label', 'text-anchor': 'middle' }); bl2.textContent = 'RAW MATERIALS · CLICK TO BUY'; root.appendChild(bl2);

    function anchor(node) {
      if (game.d.materialById[node]) { var x = colX(scenario.grid.materialCol[node]); return { x: x, top: matY() - G.MAT_H / 2, bottom: matY() + G.MAT_H / 2 }; }
      if (game.d.productById[node]) { var px = colX(scenario.grid.productCol[node]); return { x: px, top: 18, bottom: 18 + G.PROD_H }; }
      var p = opPos(node); return { x: p.x, top: p.y - G.TILE_H / 2, bottom: p.y + G.TILE_H / 2 };
    }
    scenario.routing.forEach(function (e) {
      var a = anchor(e[0]), b = anchor(e[1]);
      var dPath;
      if (Math.abs(a.x - b.x) < 1) dPath = 'M ' + a.x + ' ' + a.top + ' L ' + b.x + ' ' + (b.bottom + 1);
      else { var midY = (a.top + b.bottom) / 2; dPath = 'M ' + a.x + ' ' + a.top + ' V ' + midY + ' H ' + b.x + ' V ' + (b.bottom + 1); }
      var path = svg('path', { d: dPath, 'class': 'edge', 'marker-end': 'url(#arrow)' });
      edgeLayer.appendChild(path);
      ui.edges.push({ from: e[0], to: e[1], el: path }); ui.edgeMap[e[0] + '>' + e[1]] = { el: path, d: dPath };
    });

    // products
    var PW = 128;
    scenario.products.forEach(function (p) {
      var x = colX(scenario.grid.productCol[p.id]), y = 18;
      var g = svg('g', { 'class': 'prod' });
      var body = svg('rect', { x: x - PW / 2, y: y, width: PW, height: G.PROD_H, 'class': 'prod-body' });
      var id = svg('text', { x: x - PW / 2 + 10, y: y + 19, 'class': 'prod-id' }); id.textContent = p.id;
      var price = svg('text', { x: x + PW / 2 - 10, y: y + 19, 'class': 'prod-price', 'text-anchor': 'end' }); price.textContent = money(p.price);
      var sub = svg('text', { x: x - PW / 2 + 10, y: y + 37, 'class': 'prod-sub' }); sub.textContent = 'To ship: ' + p.demand;
      var sent = svg('text', { x: x + PW / 2 - 10, y: y + 37, 'class': 'prod-sub', 'text-anchor': 'end' }); sent.textContent = '';
      var title = svg('title', {}); title.textContent = p.name + ' · ' + money(p.price) + ' each · demand ' + p.demand + ' per week';
      g.appendChild(body); g.appendChild(id); g.appendChild(price); g.appendChild(sub); g.appendChild(sent); g.appendChild(title);
      tileLayer.appendChild(g);
      ui.products[p.id] = { body: body, sub: sub, sent: sent };
    });

    // materials
    var MW = 140;
    scenario.materials.forEach(function (m) {
      var x = colX(scenario.grid.materialCol[m.id]), y = matY(), top = y - G.MAT_H / 2;
      var g = svg('g', { 'class': 'mat' });
      var body = svg('rect', { x: x - MW / 2, y: top, width: MW, height: G.MAT_H, 'class': 'mat-body' });
      var name = svg('text', { x: x - MW / 2 + 10, y: top + 18, 'class': 'mat-name' }); name.textContent = m.id;
      var cost = svg('text', { x: x - MW / 2 + 10, y: top + 33, 'class': 'mat-sub' }); cost.textContent = money(m.cost) + '/unit';
      var stock = svg('text', { x: x - MW / 2 + 10, y: top + 46, 'class': 'mat-sub' }); stock.textContent = 'Stock: 0';
      var btn = svg('rect', { x: x + MW / 2 - 48, y: top + 10, width: 38, height: 20, 'class': 'mat-buy' });
      var btnT = svg('text', { x: x + MW / 2 - 29, y: top + 24, 'class': 'mat-buy-text', 'text-anchor': 'middle' }); btnT.textContent = 'BUY';
      g.appendChild(body); g.appendChild(name); g.appendChild(cost); g.appendChild(stock); g.appendChild(btn); g.appendChild(btnT);
      g.addEventListener('click', function () { openBuy(m.id); });
      tileLayer.appendChild(g);
      ui.materials[m.id] = { stock: stock, body: body };
    });

    // op tiles
    scenario.ops.forEach(function (o) {
      var p = opPos(o.id), tx = p.x - G.TILE_W / 2, ty = p.y - G.TILE_H / 2;
      var grp = game.d.groupById[game.d.groupOfOp[o.id]];
      var g = svg('g', { 'class': 'tile idle' });
      var body = svg('rect', { x: tx, y: ty, width: G.TILE_W, height: G.TILE_H, 'class': 'tile-body' });
      var band = svg('rect', { x: tx + 2, y: ty + 2, width: 6, height: G.TILE_H - 4, 'class': 'tile-band', fill: 'var(--g-' + grp.colour + ')' });
      var icon = svg('use', { x: tx + 9, y: ty + 7, width: 28, height: 28, 'class': 'tile-icon' }); icon.setAttribute('href', ICON[grp.id] || '#mx-mill'); icon.style.color = 'var(--g-' + grp.colour + ')';
      var glow = svg('circle', { cx: tx + 34, cy: ty + 9, r: 5.5, 'class': 'lamp-glow' });
      var lamp = svg('circle', { cx: tx + 34, cy: ty + 9, r: 2.6, 'class': 'lamp' });
      var ref = svg('text', { x: tx + 42, y: ty + 21, 'class': 'tile-ref' }); ref.textContent = o.id;
      var grpT = svg('text', { x: tx + 42, y: ty + 36, 'class': 'tile-grp' }); grpT.textContent = (SHORT[grp.id] || grp.id.toUpperCase()) + ' · ' + o.mins + ' MIN';
      // output buffer badge straddling the top-right corner: cube token + count
      var bufG = svg('g', { 'class': 'buf' });
      var bufBg = svg('rect', { x: tx + G.TILE_W - 48, y: ty - 9, width: 44, height: 18, rx: 9, 'class': 'buf-bg' });
      var bufCube = svg('use', { x: tx + G.TILE_W - 44, y: ty - 7, width: 14, height: 14, 'class': 'buf-cube' }); bufCube.setAttribute('href', '#mx-cube');
      var bufText = svg('text', { x: tx + G.TILE_W - 9, y: ty + 4.5, 'class': 'buf-text', 'text-anchor': 'end' }); bufText.textContent = o.initial;
      bufG.appendChild(bufBg); bufG.appendChild(bufCube); bufG.appendChild(bufText);
      var bufTitle = svg('title', {}); bufTitle.textContent = 'Finished units waiting in the ' + o.id + ' buffer'; bufG.appendChild(bufTitle);
      var made = svg('text', { x: tx + G.TILE_W - 10, y: ty + 36, 'class': 'tile-made', 'text-anchor': 'end' }); made.textContent = '';
      var track = svg('rect', { x: tx + 6, y: ty + 2, width: G.TILE_W - 58, height: 3, rx: 1.5, 'class': 'prog-track' }); track.setAttribute('visibility', 'hidden');
      var bar = svg('rect', { x: tx + 6, y: ty + 2, width: 0, height: 3, rx: 1.5, 'class': 'prog-bar' });
      g.appendChild(body); g.appendChild(band); g.appendChild(icon); g.appendChild(glow); g.appendChild(lamp); g.appendChild(ref); g.appendChild(grpT); g.appendChild(made); g.appendChild(track); g.appendChild(bar); g.appendChild(bufG);
      var title = svg('title', {}); title.textContent = o.id + ' · ' + grp.id + ' · ' + o.mins + ' min per unit. Click to assign a ' + grp.id + ' machine.'; g.appendChild(title);
      g.addEventListener('click', function () { openAssign(null, o.id); });
      tileLayer.appendChild(g);
      var chips = svg('g', {}); chipLayer.appendChild(chips);
      ui.tiles[o.id] = ui.tiles[o.id] || {};
      ui.tiles[o.id].root = g; ui.tiles[o.id].bufText = bufText; ui.tiles[o.id].bufG = bufG; ui.tiles[o.id].lamp = lamp; ui.tiles[o.id].glow = glow; ui.tiles[o.id].chips = chips; ui.tiles[o.id].made = made;
      ui.tiles[o.id].track = track; ui.tiles[o.id].bar = bar; ui.tiles[o.id].grpT = grpT;
      ui.tiles[o.id].tx = tx; ui.tiles[o.id].ty = ty; ui.tiles[o.id].group = grp; ui.tiles[o.id].chipKey = '';
    });
    wrap.appendChild(root);
    var lg = $('legend-groups'); lg.innerHTML = '';
    scenario.groups.forEach(function (g) { var sp = el('span'); var ic = mxIcon(ICON[g.id] || '#mx-mill', 'mx-legend'); ic.style.color = 'var(--g-' + g.colour + ')'; sp.appendChild(ic); sp.appendChild(document.createTextNode(g.id)); lg.appendChild(sp); });
  }

  // did node `to` just take a unit from its input? (machine just began processing, or product just shipped)
  function justTook(to) {
    var s = game.s, d = game.d;
    if (d.productById[to]) return s.products[to].cumShipped > ui.prev.ship[to];
    var mins = d.opById[to].mins;
    return s.machines.some(function (m) { return m.op === to && m.status === 'Processing' && m.remaining >= mins - 1; });
  }
  // a small cube travels along the routing edge from -> to
  function fly(from, to, colour) {
    var e = ui.edgeMap[from + '>' + to]; if (!e || ui.flying >= 40) return;
    var u = svg('use', { x: -6, y: -6, width: 12, height: 12, 'class': 'fly' }); u.setAttribute('href', '#mx-cube'); u.style.color = colour;
    var am = svg('animateMotion', { dur: '0.55s', path: e.d, begin: 'indefinite', fill: 'freeze' });
    u.appendChild(am); ui.flyLayer.appendChild(u); ui.flying++;
    try { am.beginElement(); } catch (err) { /* no SMIL: cube just sits briefly at the origin */ }
    setTimeout(function () { if (u.parentNode) u.parentNode.removeChild(u); ui.flying--; }, 600);
  }
  // pulse an element when its value changes
  function bump(node) {
    node.classList.remove('bump'); void node.getBoundingClientRect(); node.classList.add('bump');
  }

  function renderPlant() {
    var s = game.s, d = game.d;
    scenario.ops.forEach(function (o) {
      var t = ui.tiles[o.id];
      var ms = s.machines.filter(function (m) { return m.op === o.id && m.status !== 'Idle'; });
      var order = ['Waiting', 'SettingUp', 'Processing'];
      var worst = ms.length ? ms.map(function (m) { return m.status; }).sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); })[0] : 'Idle';
      t.root.setAttribute('class', 'tile ' + STATUS_CLS[worst]);
      t.lamp.setAttribute('class', 'lamp ' + STATUS_CLS[worst]); t.glow.setAttribute('class', 'lamp-glow ' + STATUS_CLS[worst]);
      var n = s.buffers[o.id], was = ui.prev.buf[o.id];
      t.bufText.textContent = n;
      t.bufG.setAttribute('class', 'buf' + (n > 0 ? '' : ' empty'));
      if (n !== was) {
        bump(t.bufG);
        if (n < was) (d.consumersOf[o.id] || []).forEach(function (to) { if (justTook(to)) fly(o.id, to, d.productById[to] ? CUBE_SHIP : CUBE_WIP); });
        ui.prev.buf[o.id] = n;
      }
      // progress bar along the top edge
      var total = 0, rem = 0, setup = false;
      ms.forEach(function (m) { if (m.status === 'Processing' && !total) { total = d.opById[o.id].mins; rem = m.remaining; } else if (m.status === 'SettingUp' && !total) { total = t.group.setup; rem = m.remaining; setup = true; } });
      t.track.setAttribute('visibility', total ? 'visible' : 'hidden');
      t.bar.setAttribute('width', total ? Math.max(0, (G.TILE_W - 58) * (total - rem) / total) : 0);
      t.bar.setAttribute('class', 'prog-bar' + (setup ? ' setup' : ''));
      // machine chips, overlapping the tile's bottom-left edge
      var key = ms.map(function (m) { return m.id + ':' + m.status; }).join('|');
      if (key !== t.chipKey) {
        t.chipKey = key;
        while (t.chips.firstChild) t.chips.removeChild(t.chips.firstChild);
            var cx = t.tx + 10, cy = t.ty + G.TILE_H - 9, ch = 18;
        ms.forEach(function (m) {
          var label = shortName(m);
          var cw = 12 + label.length * 6.2;
          var r = svg('rect', { x: cx, y: cy, width: cw, height: ch, 'class': 'chip-body' + (m.status === 'Waiting' ? ' wait' : '') });
          var tx2 = svg('text', { x: cx + cw / 2, y: cy + 12.5, 'class': 'chip-text', 'text-anchor': 'middle' }); tx2.textContent = label;
          var title = svg('title', {}); title.textContent = m.name + ' · ' + STATUS_TXT[m.status];
          r.appendChild(title);
          t.chips.appendChild(r); t.chips.appendChild(tx2);
          cx += cw + 4;
        });
      }
      var made = ms.length === 1 && ms[0].target ? ms[0].count + '/' + ms[0].target : (ms.length ? ms.reduce(function (a, m) { return a + m.count; }, 0) + ' made' : '');
      t.made.textContent = made;
      t.grpT.setAttribute('visibility', ms.length ? 'hidden' : 'visible');
    });
    ui.edges.forEach(function (e) {
      var cls = 'edge', mk = 'url(#arrow)';
      if (d.opById[e.to]) {
        var tm = s.machines.filter(function (m) { return m.op === e.to && m.status !== 'Idle'; });
        if (tm.some(function (m) { return m.status === 'Processing'; })) { cls += ' flow'; mk = 'url(#arrow-flow)'; }
        else if (tm.some(function (m) { return m.status === 'Waiting'; }) && game.stockOf(e.from) < 1) { cls += ' starved'; mk = 'url(#arrow-starved)'; }
      }
      if (e.el.getAttribute('class') !== cls) { e.el.setAttribute('class', cls); e.el.setAttribute('marker-end', mk); }
    });
    d.productIds.forEach(function (id) {
      var p = s.products[id], u = ui.products[id], left = Math.max(0, p.required - p.shipped);
      u.sub.textContent = left ? 'To ship: ' + left : 'Demand met';
      u.sent.textContent = p.shipped ? 'Sent: ' + p.shipped : '';
      u.body.setAttribute('class', 'prod-body' + (left === 0 ? ' met' : ''));
    });
    scenario.materials.forEach(function (m) {
      var st = s.materials[m.id].stock, u = ui.materials[m.id];
      u.stock.textContent = 'Stock: ' + st;
      u.stock.setAttribute('class', 'mat-sub' + (st > 0 ? '' : ' zero'));
      if (st !== ui.prev.mat[m.id]) {
        bump(u.stock);
        if (st < ui.prev.mat[m.id]) (d.consumersOf[m.id] || []).forEach(function (to) { if (justTook(to)) fly(m.id, to, CUBE_RAW); });
        ui.prev.mat[m.id] = st;
      }
    });
    d.productIds.forEach(function (id) { ui.prev.ship[id] = s.products[id].cumShipped; });
  }

  /* ---------- top-level render ---------- */
  function render() {
    if (!game) return;
    var s = game.s;
    $('clock-week').textContent = 'Week ' + s.week + ' · Day ' + s.day;
    $('clock-time').textContent = game.clock();
    var run = $('btn-run');
    $('btn-run-text').textContent = s.running ? 'Pause' : (s.started ? 'Resume' : 'Start');
    run.querySelector('use').setAttribute('href', s.running ? '#ic-pause' : '#ic-play');
    run.disabled = s.finished;
    $('kpi-cash').textContent = money(s.cash); $('kpi-cash').className = 'kpi-v' + (s.cash < 0 ? ' neg' : '');
    $('kpi-cash-box').title = s.cash < 0 ? 'Overdrawn' : 'Available to spend';
    $('kpi-exp').textContent = money(scenario.expenses);
    $('kpi-exp-box').title = 'Deducted at the end of day 5 each week';
    $('kpi-sales').textContent = money(s.weekSales);
    $('kpi-sales-box').title = 'Throughput ' + money(s.weekSales - s.weekMaterial) + ' · cumulative sales ' + money(s.cumSales);
    var bl = game.backlog();
    $('kpi-backlog').textContent = bl + ' units';
    $('kpi-backlog-box').title = d2(s);
    var inv = game.inventoryValue();
    $('kpi-inv').textContent = money(inv);
    $('kpi-inv-box').title = 'Raw stock + WIP at material cost';
    ui.paceBtns.forEach(function (b, i) { b.classList.toggle('active', s.pace === i + 1); });
    renderMachines();
    renderPlant();
  }
  function d2(s) {
    return game.d.productIds.map(function (p) { return p + ' ' + Math.max(0, s.products[p].required - s.products[p].shipped); }).join(' · ');
  }

  /* ---------- coach panel ---------- */
  var SEV = { critical: ['high', 'High'], warn: ['high', 'High'], info: ['med', 'Med'], praise: ['good', 'Good'] };
  function renderConstraintCard() {
    var A = coach.analysis, c = $('constraint-card'), grp = game.d.groupById[A.constraintGroup];
    c.innerHTML = '';
    ui.revealed = coach.revealed;
    if (!coach.revealed) {
      var h0 = el('div', 'c-head hidden-c'); h0.appendChild(useIcon('#ic-warn')); h0.appendChild(document.createTextNode('Constraint not yet identified'));
      c.appendChild(h0);
      c.appendChild(el('div', 'sub', 'Step 1 is yours: work out which machine group limits the whole plant. Compare how much work each group has per machine, watch which one never catches up, and read the utilisation table in the Weekly Report. The coach names it once your play has exposed it, or after the first report.'));
      return;
    }
    var head = el('div', 'c-head'); head.appendChild(useIcon('#ic-warn')); head.appendChild(document.createTextNode('Constraint identified'));
    c.appendChild(head);
    var row = el('div', 'c-row');
    row.appendChild(el('span', 'big', A.constraintGroup + ' – ' + A.constraintOp));
    row.appendChild(el('span', 'pct', A.constraintPct.toFixed(0) + '%'));
    c.appendChild(row);
    c.appendChild(el('div', 'sub', 'This machine group is your bottleneck: meeting the week\'s demand needs ' + A.constraintPct.toFixed(0) + '% of its ' + (grp.machines === 1 ? 'one machine' : grp.machines + ' machines') + ', with ' + A.constraintOp + ' the heaviest operation. Every minute it loses is lost for the whole plant.'));
    var loads = el('div', 'loads');
    A.loads.forEach(function (l, i) {
      var r = el('div', 'load' + (i === 0 ? ' top' : ''));
      r.appendChild(el('span', null, l.group));
      var bar = el('div', 'bar'); var fill = el('span'); fill.style.width = Math.min(100, l.pct) + '%'; bar.appendChild(fill);
      r.appendChild(bar); r.appendChild(el('span', 'pct', l.pct.toFixed(0) + '%'));
      loads.appendChild(r);
    });
    c.appendChild(loads);
  }
  function showEmptyTip() {
    var t = $('tips'); t.innerHTML = '';
    t.appendChild(el('div', 'tip-empty', 'All quiet. The coach stays silent while you set the plant up, then speaks up only when something is going wrong: the constraint starved or idle with work waiting, WIP piling up, cash running out. Tips never change the simulation.'));
  }
  function showTip(tip) {
    var box = $('tips');
    var empty = box.querySelector('.tip-empty'); if (empty) empty.remove();
    var sev = SEV[tip.severity] || SEV.info;
    var t = el('div', 'tip ' + tip.severity);
    t.appendChild(el('span', 'pill ' + sev[0], sev[1]));
    var body = el('div');
    body.appendChild(el('div', 'tip-title', tip.title));
    body.appendChild(el('div', 'tip-body', tip.body));
    body.appendChild(el('div', 'tip-meta', '(' + tip.step + ') · ' + tip.when));
    t.appendChild(body);
    box.insertBefore(t, box.firstChild);
    while (box.children.length > 40) box.removeChild(box.lastChild);
    if (!$('coach-mute').checked && tip.severity !== 'info') toast(tip.title, tip.body, tip.severity, 7000);
  }
  function toast(title, body, cls, ms) {
    var box = $('toasts');
    var t = el('div', 'toast ' + (cls || ''));
    t.appendChild(el('b', null, title)); if (body) t.appendChild(document.createTextNode(body));
    box.appendChild(t);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, ms || 4000);
  }

  /* ---------- dialogs: confirm ---------- */
  function confirmDlg(title, body) {
    return new Promise(function (resolve) {
      var dlg = $('dlg-confirm');
      $('confirm-title').textContent = title; $('confirm-body').textContent = body || '';
      function done(v) { dlg.removeEventListener('close', onClose); dlg.close(); resolve(v); }
      function onClose() { resolve(false); }
      $('confirm-yes').onclick = function () { done(true); };
      $('confirm-no').onclick = function () { done(false); };
      dlg.addEventListener('close', onClose);
      dlg.showModal();
    });
  }

  /* ---------- dialogs: assign ---------- */
  var assign = { machineId: null };
  function openAssign(machineId, opId) {
    if (!game || game.s.finished) return;
    var dlg = $('dlg-assign');
    var sel = $('assign-machine'); sel.innerHTML = '';
    var candidates = game.s.machines.filter(function (m) { return !opId || game.opsForMachine(m).indexOf(opId) >= 0; });
    if (!machineId) {
      // prefer an idle machine of the group, else the first
      var idle = candidates.filter(function (m) { return m.status === 'Idle'; })[0];
      machineId = (idle || candidates[0]).id;
    }
    game.s.machines.forEach(function (m) {
      var o = el('option', null, m.name + ' — ' + (m.op ? 'at ' + m.op : 'free'));
      o.value = m.id; if (opId && game.opsForMachine(m).indexOf(opId) < 0) o.disabled = true;
      sel.appendChild(o);
    });
    sel.value = machineId;
    assign.machineId = machineId;
    fillAssignOps(opId);
    $('assign-qty').value = '';
    $('assign-err').textContent = '';
    dlg.showModal();
  }
  function fillAssignOps(prefer) {
    var m = game.machine(assign.machineId), ops = game.opsForMachine(m), sel = $('assign-op');
    sel.innerHTML = '';
    ops.forEach(function (op) {
      var o = el('option', null, op + ' · ' + game.d.opById[op].mins + ' min/unit' + (m.setupFor === op ? ' · set up' : ''));
      o.value = op; sel.appendChild(o);
    });
    sel.value = prefer && ops.indexOf(prefer) >= 0 ? prefer : (m.op && ops.indexOf(m.op) >= 0 ? m.op : ops[0]);
    $('assign-title').textContent = m.name;
    refreshAssign();
  }
  function refreshAssign() {
    var m = game.machine(assign.machineId), op = $('assign-op').value, d = game.d, g = game.groupOf(m);
    var status = STATUS_TXT[m.status] + (m.op ? ' · ' + m.op : '') + (m.status !== 'Idle' && m.status !== 'Waiting' ? ' · ' + m.remaining + ' min left' : '');
    $('assign-status').textContent = status;
    var ins = d.inputsOf[op].map(function (i) { return i + ' (' + game.stockOf(i) + ' available)'; }).join(' + ');
    var outs = d.consumersOf[op].join(', ');
    var setupNote = g.setup > 0 ? (m.setupFor === op ? 'Already set up for ' + op + ': no changeover needed.' : 'Changeover: ' + g.setup + ' min set-up before the first unit.') : 'No set-up needed.';
    $('assign-desc').innerHTML = '<b>' + esc(op) + '</b> takes ' + esc(ins || 'nothing') + ' and makes one unit every ' + d.opById[op].mins + ' min for ' + esc(outs) + '. ' + esc(setupNote) + ' Material cost per unit ' + money(d.matCostOf[op]) + '.';
    var q = $('assign-queue'); q.innerHTML = '';
    var items = m.queue.map(function (it, i) { return { it: it, i: i, current: i === m.queueIdx && m.status !== 'Idle', pending: false }; }).filter(function (x) { return x.i >= m.queueIdx; });
    if (m.pendingQueue) m.pendingQueue.forEach(function (it, i) { items.push({ it: it, i: i, current: false, pending: true }); });
    if (!items.length) q.appendChild(el('div', 'hint', 'Nothing queued. "Assign now" starts the chosen operation; "Add to queue" lines it up after the current work.'));
    items.forEach(function (x) {
      var row = el('div', 'queue-item' + (x.current ? ' current' : ''));
      row.appendChild(el('span', 'grow', (x.pending ? 'after this unit: ' : (x.current ? 'now: ' : 'then: ')) + x.it.op + (x.it.qty ? ' × ' + x.it.qty : ' until stopped') + (x.current ? '  (' + m.count + ' done)' : '')));
      if (!x.current && !x.pending && x.i > m.queueIdx) {
        var del = el('span', 'x', '✕'); del.title = 'Remove';
        del.addEventListener('click', function () { game.removeQueueItem(m.id, x.i); refreshAssign(); });
        row.appendChild(del);
      }
      q.appendChild(row);
    });
    $('assign-stop').disabled = m.status === 'Idle';
  }
  function assignQty() {
    var v = $('assign-qty').value.trim();
    if (v === '') return 0;
    var n = Number(v);
    if (!isFinite(n) || n !== Math.floor(n) || n < 1) return NaN;
    return n;
  }
  function bindAssign() {
    $('assign-machine').addEventListener('change', function () { assign.machineId = this.value; fillAssignOps(null); });
    $('assign-op').addEventListener('change', refreshAssign);
    $('assign-cancel').addEventListener('click', function () { $('dlg-assign').close(); });
    $('assign-now').addEventListener('click', function () {
      var qty = assignQty(); if (isNaN(qty)) { $('assign-err').textContent = Engine.MSG.badQty; return; }
      var op = $('assign-op').value, mid = assign.machineId;
      var r = game.allocate(mid, op, qty);
      if (r.ok) { $('dlg-assign').close(); return; }
      if (r.needsConfirm) {
        confirmDlg(Engine.MSG.override, game.machine(mid).name + ' is busy. The unit in hand will be finished first, then it switches to ' + op + '.').then(function (yes) {
          if (!yes) return;
          var r2 = game.allocate(mid, op, qty, true);
          if (r2.ok) $('dlg-assign').close(); else $('assign-err').textContent = r2.error || '';
        });
        return;
      }
      $('assign-err').textContent = r.error || '';
    });
    $('assign-append').addEventListener('click', function () {
      var qty = assignQty(); if (isNaN(qty)) { $('assign-err').textContent = Engine.MSG.badQty; return; }
      var r = game.appendQueue(assign.machineId, { op: $('assign-op').value, qty: qty });
      if (!r.ok) { $('assign-err').textContent = r.error || ''; return; }
      $('assign-err').textContent = ''; refreshAssign();
    });
    $('assign-stop').addEventListener('click', function () {
      var m = game.machine(assign.machineId);
      game.stop(m.id);
      $('dlg-assign').close();
      toast(m.name + ' stopping', m.status === 'Processing' ? 'It finishes the unit in hand, then goes idle.' : 'It is idle now.', 'ok');
    });
  }

  /* ---------- dialogs: buy ---------- */
  var buy = { material: null };
  function openBuy(materialId) {
    if (!game || game.s.finished) return;
    buy.material = materialId;
    var m = game.d.materialById[materialId], st = game.s.materials[materialId];
    $('buy-title').textContent = m.id;
    var need = 0; game.d.productsDownstream[materialId].forEach(function (p) { need += Math.max(0, game.s.products[p].required - game.s.products[p].shipped); });
    $('buy-info').innerHTML = '<span class="k">Cost per unit</span><span class="v">' + money(m.cost) + '</span><span class="k">In stock</span><span class="v">' + st.stock + '</span><span class="k">Cash available</span><span class="v">' + money(game.s.cash) + '</span><span class="k">Feeds</span><span class="v">' + esc(game.d.consumersOf[materialId].join(', ')) + ' → ' + esc(game.d.productsDownstream[materialId].join(', ')) + '</span><span class="k">Remaining demand downstream</span><span class="v">' + need + ' units</span>';
    $('buy-qty').value = Math.max(1, Math.min(10, Math.floor(game.s.cash / m.cost)) || 1);
    $('buy-err').textContent = '';
    refreshBuy();
    $('dlg-buy').showModal();
    $('buy-qty').focus(); $('buy-qty').select();
  }
  function refreshBuy() {
    var m = game.d.materialById[buy.material], q = Number($('buy-qty').value);
    var ok = isFinite(q) && q === Math.floor(q) && q > 0;
    var total = ok ? q * m.cost : 0;
    $('buy-calc').innerHTML = '<span class="k">Total</span><span class="v">' + money(total) + '</span><span class="k">Cash after</span><span class="v' + (game.s.cash - total < 0 ? ' neg' : '') + '">' + money(game.s.cash - total) + '</span>';
    $('buy-err').textContent = ok && total > game.s.cash ? Engine.MSG.insufficientCash : '';
  }
  function bindBuy() {
    $('buy-qty').addEventListener('input', refreshBuy);
    $('buy-cancel').addEventListener('click', function () { $('dlg-buy').close(); });
    $('buy-qty').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('buy-ok').click(); } });
    $('buy-ok').addEventListener('click', function () {
      var q = Number($('buy-qty').value);
      var r = game.buy(buy.material, q);
      if (!r.ok) { $('buy-err').textContent = r.error; return; }
      $('dlg-buy').close();
    });
  }

  /* ---------- dialogs: end of day ---------- */
  function openDayDialog() {
    var s = game.s, modal = s.pendingModal;
    $('day-title').textContent = modal.title;
    var st = $('day-stats'); st.innerHTML = '';
    [['Cash', money(s.cash), s.cash < 0 ? 'neg' : ''], ['Sales this week', money(s.weekSales), ''], ['Backlog', game.backlog() + ' units', ''], ['Inventory', money(game.inventoryValue()), '']]
      .forEach(function (x) { var d = el('div', 'stat'); d.appendChild(el('div', 'stat-l', x[0])); var v = el('div', 'stat-v ' + x[2], x[1]); d.appendChild(v); st.appendChild(d); });
    var notes = $('day-notes'); notes.innerHTML = '';
    var busy = s.machines.filter(function (m) { return m.status !== 'Idle'; }).length;
    notes.appendChild(el('div', null, busy + ' of ' + s.machines.length + ' machines have work. ' + (s.day < 5 ? (5 - s.day) + ' day' + (5 - s.day === 1 ? '' : 's') + ' left before expenses of ' + money(scenario.expenses) + ' are deducted.' : '')));
    var waiting = s.machines.filter(function (m) { return m.status === 'Waiting'; });
    if (waiting.length) notes.appendChild(el('div', null, 'Waiting for material: ' + waiting.map(function (m) { return m.name + ' at ' + m.op; }).join(', ') + '.'));
    $('dlg-day').showModal();
  }

  /* ---------- dialogs: weekly report ---------- */
  function openReport(r, readonly) {
    $('report-title').textContent = 'Week ' + r.week + ' of ' + scenario.lengthWeeks + (r.lastWeek ? ' · final' : '');
    var b = $('report-body'); b.innerHTML = '';
    var top = el('div', 'report-top');
    var roi = el('div', 'roi-box'); roi.appendChild(el('div', 'eyebrow', 'ROI · cumulative'));
    roi.appendChild(el('div', 'hero-fig ' + (r.roi < 0 ? 'neg' : 'pos'), r.roi.toFixed(2) + '%'));
    roi.appendChild(el('div', 'stat-s', 'Profit ' + money(r.profit.cum) + ' ÷ average investment ' + money(r.avgInvestment) + ' (£20,000 + inventory).'));
    var st = el('div', 'stats'); st.style.marginTop = '14px'; st.style.gridTemplateColumns = '1fr 1fr';
    [['Profit this week', money(r.profit.week), r.profit.week < 0 ? 'neg' : ''], ['Cash', money(r.cash), r.cash < 0 ? 'neg' : '']]
      .forEach(function (x) { var d = el('div', 'stat'); d.appendChild(el('div', 'stat-l', x[0])); d.appendChild(el('div', 'stat-v ' + x[2], x[1])); st.appendChild(d); });
    roi.appendChild(st);
    top.appendChild(roi);
    function row(label, w, c, total) { return '<tr' + (total ? ' class="total"' : '') + '><td class="k">' + label + '</td><td class="n' + (w < 0 ? ' neg' : '') + '">' + money(w) + '</td><td class="n' + (c < 0 ? ' neg' : '') + '">' + money(c) + '</td></tr>'; }
    var kv = '<table class="kv"><tr><td class="h"></td><td class="h n">This week</td><td class="h n">Cumulative</td></tr>';
    kv += row('Sales', r.sales.week, r.sales.cum) + row('Material costs', r.material.week, r.material.cum) + row('Throughput', r.throughput.week, r.throughput.cum, true) + row('Expenses', r.expenses.week, r.expenses.cum) + row('Profit', r.profit.week, r.profit.cum, true);
    kv += '<tr><td class="k">Cash</td><td class="n"></td><td class="n' + (r.cash < 0 ? ' neg' : '') + '">' + money(r.cash) + '</td></tr>';
    kv += '<tr><td class="k">Inventory</td><td class="n muted">opening ' + money(r.openingInventory) + '</td><td class="n">' + money(r.inventory) + '</td></tr></table>';
    var pl = el('div'); pl.innerHTML = kv; top.appendChild(pl);
    b.appendChild(top);

    var ut = el('div'); ut.appendChild(el('div', 'sec-title', 'Machine utilisation'));
    var ug = el('div', 'util'); ug.style.marginTop = '8px';
    r.utilisation.forEach(function (u) {
      var d = el('div', 'u');
      d.appendChild(el('span', null, u.group + ' ×' + u.machines));
      var bar = el('div', 'bar'); var s1 = el('span', 's'); s1.style.width = u.setup + '%'; s1.title = 'Setting up ' + pct(u.setup) + '%'; var p1 = el('span', 'p'); p1.style.width = u.proc + '%'; p1.title = 'Processing ' + pct(u.proc) + '%'; bar.appendChild(s1); bar.appendChild(p1);
      d.appendChild(bar); d.appendChild(el('span', 'pct', pct(u.setup + u.proc) + '%'));
      ug.appendChild(d);
    });
    ut.appendChild(ug);
    ut.appendChild(el('div', 'stat-s', 'Busy share of each group since the start of the game: grey = setting up, red = processing. Waiting for material counts as idle.'));
    b.appendChild(ut);

    var grid = el('div', 'report-grid');
    var left = el('div');
    var dem = '<div class="sec-title">Demand</div><table class="rt" style="margin-top:8px"><tr><th>Product</th><th class="num">Required</th><th class="num">Shipped</th><th class="num">Backlog</th></tr>';
    r.demand.forEach(function (x) { dem += '<tr><td>' + esc(x.id + ' · ' + x.name) + '</td><td class="num">' + x.required + '</td><td class="num">' + x.shipped + '</td><td class="num' + (x.backlog ? ' neg' : '') + '">' + x.backlog + '</td></tr>'; });
    dem += '</table>';
    left.innerHTML = dem;
    var right = el('div'); right.appendChild(el('div', 'sec-title', 'Coach debrief'));
    var dl = el('div', 'debrief'); dl.style.marginTop = '8px';
    coach.debrief(r).forEach(function (line) { var d = el('div'); d.innerHTML = line; dl.appendChild(d); });
    right.appendChild(dl);
    grid.appendChild(left); grid.appendChild(right);
    b.appendChild(grid);
    if (r.lastWeek) {
      var banner = el('div', 'banner red');
      banner.innerHTML = '<b>Game over.</b> Final ROI ' + r.roi.toFixed(2) + '%, cumulative profit ' + money(r.profit.cum) + ', cash ' + money(r.cash) + '. Press Restart to try a different strategy.';
      b.appendChild(banner);
    }
    $('report-close').textContent = readonly ? 'Close' : (r.lastWeek ? 'Finish' : 'Close and continue');
    $('report-close').onclick = function () { $('dlg-report').close(); if (!readonly) game.dismissModal(); };
    $('dlg-report').showModal();
  }
  function showOver() {
    var r = lastReport;
    $('over-text').textContent = 'Game over · final ROI ' + (r ? r.roi.toFixed(2) + '%' : '') + ' · profit ' + (r ? money(r.profit.cum) : '') + ' · cash ' + money(game.s.cash);
    $('over-banner').hidden = false;
  }

  /* ---------- dialogs: settings ---------- */
  function openSettings() {
    var b = $('settings-body'); b.innerHTML = '';
    var sc = scenario;
    var h = '<div class="row"><div class="field"><label>Starting cash £</label><input type="number" id="set-cash" value="' + sc.cash + '"></div><div class="field"><label>Length (weeks)</label><input type="number" id="set-len" min="1" value="' + sc.lengthWeeks + '"></div><div class="field"><label>Weekly expenses £</label><input type="number" id="set-exp" value="' + sc.expenses + '"></div></div>';
    h += '<div class="row"><label class="switch"><input type="checkbox" id="set-pace" ' + (sc.paceChangeable ? 'checked' : '') + '> player can change pace</label>';
    h += '<label class="switch"><input type="checkbox" id="set-reveal" ' + (sc.revealConstraint ? 'checked' : '') + '> coach names the constraint from the start (spoiler)</label></div>';
    h += '<div class="field"><label>Products</label><table class="st"><tr><th>Product</th><th>Price £</th><th>Weekly demand</th></tr>';
    sc.products.forEach(function (p) { h += '<tr><td>' + esc(p.id + ' · ' + p.name) + '</td><td><input type="number" data-price="' + p.id + '" value="' + p.price + '"></td><td><input type="number" data-demand="' + p.id + '" value="' + p.demand + '"></td></tr>'; });
    h += '</table></div><div class="field"><label>Raw materials</label><table class="st"><tr><th>Material</th><th>Cost £ per unit</th></tr>';
    sc.materials.forEach(function (m) { h += '<tr><td>' + esc(m.id) + '</td><td><input type="number" data-cost="' + m.id + '" value="' + m.cost + '"></td></tr>'; });
    h += '</table></div>';
    h += '<div class="field"><label>Original .dat format (paste here, then "Import pasted .dat")</label><textarea id="set-dat" spellcheck="false"></textarea><div class="hint">Operation times, set-ups and initial WIP come from the .dat file; plant routing stays as built.</div></div>';
    h += '<div class="err" id="set-err"></div>';
    b.innerHTML = h;
    $('dlg-settings').showModal();
  }
  function settingsPatch() {
    var patch = { cash: Number($('set-cash').value), lengthWeeks: Math.max(1, Number($('set-len').value) | 0), expenses: Number($('set-exp').value), paceChangeable: $('set-pace').checked, revealConstraint: $('set-reveal').checked, products: {}, materials: {} };
    document.querySelectorAll('[data-price]').forEach(function (i) { patch.products[i.dataset.price] = patch.products[i.dataset.price] || {}; patch.products[i.dataset.price].price = Number(i.value); });
    document.querySelectorAll('[data-demand]').forEach(function (i) { patch.products[i.dataset.demand] = patch.products[i.dataset.demand] || {}; patch.products[i.dataset.demand].demand = Number(i.value); });
    document.querySelectorAll('[data-cost]').forEach(function (i) { patch.materials[i.dataset.cost] = { cost: Number(i.value) }; });
    return patch;
  }
  function applyPatch(patch) {
    scenario.cash = patch.cash; scenario.lengthWeeks = patch.lengthWeeks; scenario.expenses = patch.expenses; scenario.paceChangeable = patch.paceChangeable; scenario.revealConstraint = !!patch.revealConstraint;
    scenario.products.forEach(function (p) { var q = patch.products[p.id]; if (q) { if (isFinite(q.price)) p.price = q.price; if (isFinite(q.demand)) p.demand = q.demand; } });
    scenario.materials.forEach(function (m) { var q = patch.materials[m.id]; if (q && isFinite(q.cost)) m.cost = q.cost; });
  }
  function bindSettings() {
    $('btn-start-settings').addEventListener('click', openSettings);
    $('btn-settings').addEventListener('click', openSettings);
    $('settings-cancel').addEventListener('click', function () { $('dlg-settings').close(); });
    $('settings-export').addEventListener('click', function () {
      var txt = DATA.toDat(scenario); $('set-dat').value = txt;
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast('Copied', 'Scenario copied to the clipboard in the original .dat format.', 'ok'); }, function () { });
    });
    $('settings-import').addEventListener('click', function () {
      var parsed = DATA.parseDat($('set-dat').value);
      var res = DATA.applyDat(scenario, parsed);
      if (res.errors.length) { $('set-err').textContent = res.errors.join('; '); return; }
      scenario = res.scenario; $('dlg-settings').close(); openSettings(); toast('Imported', 'Numbers loaded from the pasted .dat. Press "Apply and restart" to use them.', 'ok');
    });
    $('settings-apply').addEventListener('click', function () {
      var patch = settingsPatch();
      if (!isFinite(patch.cash) || !isFinite(patch.expenses)) { $('set-err').textContent = 'Please enter numbers.'; return; }
      applyPatch(patch);
      $('dlg-settings').close();
      renderScenarioCard();
      if (game) startGame();
    });
  }

  /* ---------- top controls ---------- */
  function bindControls() {
    $('btn-start-game').addEventListener('click', startGame);
    $('btn-run').addEventListener('click', function () { game.toggleRun(); });
    $('btn-restart').addEventListener('click', function () {
      confirmDlg(Engine.MSG.restart, 'Restart the game from week 1 with the same settings.').then(function (yes) {
        if (!yes) return;
        startGame();
      });
    });
    $('btn-over-report').addEventListener('click', function () { if (lastReport) openReport(lastReport, true); });
    $('day-ok').addEventListener('click', function () { $('dlg-day').close(); game.dismissModal(); });
    $('dlg-day').addEventListener('cancel', function (e) { e.preventDefault(); });
    $('dlg-report').addEventListener('cancel', function (e) { e.preventDefault(); });
    $('log-toggle').addEventListener('click', function () {
      var log = $('log'); log.classList.toggle('short');
      this.textContent = log.classList.contains('short') ? 'View all →' : 'Show less';
    });
    $('coach-mute').addEventListener('change', function () {
      $('mute-label').classList.toggle('on', this.checked);
      $('mute-label').querySelector('use').setAttribute('href', this.checked ? '#ic-mute' : '#ic-sound');
      $('mute-text').textContent = this.checked ? 'Muted' : 'Mute';
    });
    document.addEventListener('keydown', function (e) {
      if (!game || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (document.querySelector('dialog[open]')) return;
      if (e.code === 'Space') { e.preventDefault(); game.toggleRun(); }
      if (e.key >= '1' && e.key <= '6') game.setPace(Number(e.key));
    });
  }

  /* ---------- init ---------- */
  function init() {
    bindThemeToggles();
    renderScenarioCard();
    bindControls(); bindAssign(); bindBuy(); bindSettings();
    // dev hooks: #play opens the game; #demo also loads a sample set-up and runs a few hours
    var h = location.hash.replace('#', '');
    if (h === 'play' || h.indexOf('demo') === 0) {
      startGame();
      if (h.indexOf('demo') === 0) {
        var ticks = parseInt((h.split('=')[1] || '').split(',')[0], 10) || 300;
        game.setQueue('Laser-1', [{ op: 'C4', qty: 5 }, { op: 'E4', qty: 10 }]);
        game.setQueue('Milling-1', [{ op: 'A1', qty: 3 }]);
        game.setQueue('Milling-2', [{ op: 'C1', qty: 3 }]);
        game.setQueue('Trim-1', [{ op: 'E1', qty: 10 }]);
        game.setQueue('Trim-2', [{ op: 'D6', qty: 0 }]);
        game.setQueue('Assembly-1', [{ op: 'B2', qty: 0 }]);
        game.buy('Alloy 2', 5); game.buy('Alloy 3', 5); game.buy('Alloy 1', 12);
        game.start();
        for (var i = 0; i < ticks; i++) { if (game.s.pendingModal && game.s.pendingModal.type === 'dayEnd') { $('dlg-day').close(); game.dismissModal(); } else if (game.s.pendingModal) break; game.tick(); }
        game.pause();
        render();
        var extra = h.split(',')[1];
        if (extra === 'assign') openAssign('Laser-1', null);
        if (extra === 'buy') openBuy('Alloy 2');
        if (extra === 'settings') openSettings();
        if (extra === 'light') applyTheme('light');
        if (extra === 'report' && game.s.pendingModal && game.s.pendingModal.type === 'weekEnd') { /* already open via event */ }
      }
    }
  }
  document.addEventListener('DOMContentLoaded', init);

  TOC.UI = { get game() { return game; }, get coach() { return coach; }, startGame: startGame, openReport: openReport };
})();
