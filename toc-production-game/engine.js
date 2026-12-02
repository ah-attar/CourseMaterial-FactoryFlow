/* ToC Production Game — simulation engine
 *
 * Pure, deterministic, DOM-free. Replicates the mechanics of the 2003
 * "Production Simulation Game" exe, calibrated against it on 2026-11-04:
 *
 *  - 1 tick = 1 simulated minute; day = 480 min (clock 00:00..08:00);
 *    week = 5 days. End of days 1-4 raise a modal and pause; end of day 5
 *    deducts weekly expenses and raises the Weekly Report.
 *  - Machine states: Idle / SettingUp / Waiting / Processing. Transitions
 *    chain within one tick (setup done -> start unit; unit done -> start
 *    next unit), so a 120-min setup plus 3 x 4-min units finishes at
 *    exactly minute 132.
 *  - A machine remembers the op it was last set up for (setupFor); running
 *    the same op again needs no setup.
 *  - An op with several inputs is an assembly and consumes one of each.
 *  - Shipping: each tick, each product ships while demand remains and every
 *    feeding buffer has stock. Unmet demand carries into the next week.
 *  - Material cost of a unit = sum of the costs of all root raw materials in
 *    its bill of materials. Weekly "Material Costs" = shipped units x that;
 *    inventory values each buffer the same way. Investment is a fixed 20000.
 *  - Utilisation is cumulative: avail = weeksElapsed x 2400 x machines;
 *    waiting counts as idle.
 */
(function () {
  'use strict';
  var root = (typeof globalThis !== 'undefined' ? globalThis : window);
  var TOC = root.TOC = root.TOC || {};
  var DATA = TOC.DATA;

  var DAY = DATA ? DATA.DAY_MINUTES : 480;
  var DAYS = DATA ? DATA.DAYS_PER_WEEK : 5;
  var WEEK = DAY * DAYS;
  var INVESTMENT = DATA ? DATA.INVESTMENT : 20000;

  var MSG = {
    insufficientCash: 'Insufficient cash to buy this quantity',
    badQty: 'Enter a whole number greater than 0',
    override: 'Override Schedule - are you sure?',
    restart: 'Are you sure?',
    endOfDay: function (d) { return 'End of day ' + d; },
    pressOk: "Press 'OK' to continue"
  };

  /* ---- derived structure ------------------------------------------------ */
  function derive(sc) {
    var d = {
      materialById: {}, productById: {}, opById: {}, groupById: {}, groupOfOp: {},
      inputsOf: {}, consumersOf: {}, feedersOf: {}, matCostOf: {}, productsDownstream: {},
      productIds: sc.products.map(function (p) { return p.id; }),
      opIds: sc.ops.map(function (o) { return o.id; })
    };
    sc.materials.forEach(function (m) { d.materialById[m.id] = m; d.consumersOf[m.id] = []; });
    sc.products.forEach(function (p) { d.productById[p.id] = p; d.feedersOf[p.id] = []; });
    sc.ops.forEach(function (o) { d.opById[o.id] = o; d.inputsOf[o.id] = []; d.consumersOf[o.id] = []; });
    sc.groups.forEach(function (g) {
      d.groupById[g.id] = g;
      g.ops.forEach(function (op) { d.groupOfOp[op] = g.id; });
    });
    sc.routing.forEach(function (e) {
      var from = e[0], to = e[1];
      if (d.productById[to]) d.feedersOf[to].push(from);
      else if (d.opById[to]) d.inputsOf[to].push(from);
      else throw new Error('routing: unknown target ' + to);
      if (!d.consumersOf[from]) throw new Error('routing: unknown source ' + from);
      d.consumersOf[from].push(to);
    });
    // material cost (sum of root raw costs) per node, memoised
    function cost(node) {
      if (d.matCostOf[node] != null) return d.matCostOf[node];
      var c;
      if (d.materialById[node]) c = d.materialById[node].cost;
      else if (d.opById[node]) c = d.inputsOf[node].reduce(function (s, i) { return s + cost(i); }, 0);
      else c = d.feedersOf[node].reduce(function (s, i) { return s + cost(i); }, 0);
      d.matCostOf[node] = c;
      return c;
    }
    sc.materials.concat(sc.ops, sc.products).forEach(function (x) { cost(x.id); });
    // products reachable downstream of each node
    function down(node, seen) {
      if (d.productById[node]) { seen[node] = true; return; }
      (d.consumersOf[node] || []).forEach(function (n) { down(n, seen); });
    }
    sc.materials.concat(sc.ops).forEach(function (x) {
      var seen = {}; down(x.id, seen); d.productsDownstream[x.id] = Object.keys(seen);
    });
    return d;
  }

  /* ---- state ----------------------------------------------------------- */
  function freshState(sc) {
    var s = {
      week: 1, day: 1, minute: 0, tick: 0,
      running: false, started: false, finished: false, pace: 1,
      cash: sc.cash, cumExpenses: 0,
      weekSales: 0, weekMaterial: 0, cumSales: 0, cumMaterial: 0,
      materials: {}, buffers: {}, products: {}, machines: [],
      pendingModal: null, reports: [], openingInventory: 0, actions: 0
    };
    sc.materials.forEach(function (m) {
      s.materials[m.id] = { stock: m.initial, weekBought: 0, cumBought: 0 };
    });
    sc.ops.forEach(function (o) { s.buffers[o.id] = o.initial; });
    sc.products.forEach(function (p) {
      s.products[p.id] = { required: p.demand, shipped: 0, weekShipped: 0, cumShipped: 0 };
    });
    sc.groups.forEach(function (g) {
      for (var i = 1; i <= g.machines; i++) {
        s.machines.push({
          id: g.id + '-' + i, name: g.id + ' ' + i, group: g.id, index: i,
          status: 'Idle', op: null, setupFor: null, remaining: 0,
          target: 0, count: 0, stopRequested: false,
          queue: [], queueIdx: 0, pendingQueue: null,
          setupMins: 0, procMins: 0, weekSetupMins: 0, weekProcMins: 0,
          setups: 0, weekSetups: 0, totalMade: 0, idleSince: 0, waitingSince: 0
        });
      }
    });
    return s;
  }

  function Game(scenario) {
    this.scenario = JSON.parse(JSON.stringify(scenario));
    this.d = derive(this.scenario);
    this.listeners = [];
    this.reset();
  }

  Game.prototype.reset = function () {
    this.s = freshState(this.scenario);
    this.s.openingInventory = this.inventoryValue();
    this.notify('reset');
  };

  Game.prototype.subscribe = function (fn) {
    this.listeners.push(fn);
    var self = this;
    return function () { self.listeners = self.listeners.filter(function (f) { return f !== fn; }); };
  };
  Game.prototype.notify = function (type, payload) {
    for (var i = 0; i < this.listeners.length; i++) this.listeners[i](type, this.s, payload);
  };

  /* ---- queries --------------------------------------------------------- */
  Game.prototype.machine = function (id) {
    for (var i = 0; i < this.s.machines.length; i++) if (this.s.machines[i].id === id) return this.s.machines[i];
    return null;
  };
  Game.prototype.groupOf = function (m) { return this.d.groupById[m.group]; };
  Game.prototype.opsForMachine = function (m) { return this.groupOf(m).ops; };
  Game.prototype.stockOf = function (node) {
    if (this.d.materialById[node]) return this.s.materials[node].stock;
    return this.s.buffers[node] || 0;
  };
  Game.prototype.inputsAvailable = function (op) {
    var ins = this.d.inputsOf[op];
    for (var i = 0; i < ins.length; i++) if (this.stockOf(ins[i]) < 1) return false;
    return ins.length > 0;
  };
  Game.prototype.clock = function () {
    var m = this.s.minute, h = Math.floor(m / 60), mm = m % 60;
    return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm;
  };
  Game.prototype.weeksElapsed = function () { return this.s.week - 1 + (this.s.minute + (this.s.day - 1) * DAY) / WEEK; };
  Game.prototype.inventoryValue = function () {
    var s = this.s, d = this.d, v = 0, self = this;
    this.scenario.materials.forEach(function (m) { v += s.materials[m.id].stock * m.cost; });
    this.scenario.ops.forEach(function (o) { v += (s.buffers[o.id] || 0) * d.matCostOf[o.id]; });
    return v;
  };
  Game.prototype.backlog = function () {
    var s = this.s, b = 0;
    this.d.productIds.forEach(function (id) { b += Math.max(0, s.products[id].required - s.products[id].shipped); });
    return b;
  };

  /* ---- machine mechanics ---------------------------------------------- */
  Game.prototype.consumeInputs = function (op) {
    var ins = this.d.inputsOf[op];
    for (var i = 0; i < ins.length; i++) {
      if (this.d.materialById[ins[i]]) this.s.materials[ins[i]].stock--;
      else this.s.buffers[ins[i]]--;
    }
  };
  Game.prototype.tryStart = function (m) {
    if (!this.inputsAvailable(m.op)) { m.status = 'Waiting'; m.remaining = 0; return false; }
    this.consumeInputs(m.op);
    m.status = 'Processing';
    m.remaining = this.d.opById[m.op].mins;
    return true;
  };
  Game.prototype.beginItem = function (m, item) {
    var g = this.groupOf(m);
    m.op = item.op; m.target = item.qty > 0 ? item.qty : 0; m.count = 0; m.stopRequested = false;
    if (g.setup > 0 && m.setupFor !== m.op) {
      m.status = 'SettingUp'; m.remaining = g.setup; m.setups++; m.weekSetups++;
    } else {
      m.status = 'Waiting'; m.remaining = 0; this.tryStart(m);
    }
    if (m.status === 'Waiting') m.waitingSince = this.s.tick;
  };
  Game.prototype.goIdle = function (m) {
    m.status = 'Idle'; m.op = null; m.remaining = 0; m.target = 0; m.count = 0;
    m.queue = []; m.queueIdx = 0; m.stopRequested = false; m.pendingQueue = null;
    m.idleSince = this.s.tick;
  };
  Game.prototype.advance = function (m) {
    m.stopRequested = false;
    if (m.pendingQueue) { m.queue = m.pendingQueue; m.queueIdx = 0; m.pendingQueue = null; }
    else m.queueIdx++;
    if (m.queueIdx < m.queue.length) this.beginItem(m, m.queue[m.queueIdx]);
    else this.goIdle(m);
  };
  Game.prototype.stepMachine = function (m) {
    if (m.status === 'SettingUp') {
      m.remaining--; m.setupMins++; m.weekSetupMins++;
      if (m.remaining <= 0) { m.setupFor = m.op; m.status = 'Waiting'; m.waitingSince = this.s.tick; this.tryStart(m); }
    } else if (m.status === 'Processing') {
      m.remaining--; m.procMins++; m.weekProcMins++;
      if (m.remaining <= 0) {
        m.count++; m.totalMade++; this.s.buffers[m.op]++;
        var done = m.stopRequested || (m.target > 0 && m.count >= m.target);
        if (done) this.advance(m);
        else { m.status = 'Waiting'; m.waitingSince = this.s.tick; this.tryStart(m); }
      }
    } else if (m.status === 'Waiting') {
      var was = m.waitingSince;
      if (this.tryStart(m)) { /* started */ } else m.waitingSince = was;
    }
  };

  Game.prototype.ship = function () {
    var s = this.s, d = this.d, self = this;
    this.d.productIds.forEach(function (id) {
      var p = s.products[id], price = d.productById[id].price, feeders = d.feedersOf[id];
      var guard = 0;
      while (p.shipped < p.required && guard++ < 100000) {
        var ok = feeders.length > 0;
        for (var i = 0; i < feeders.length; i++) if (self.stockOf(feeders[i]) < 1) { ok = false; break; }
        if (!ok) break;
        for (var j = 0; j < feeders.length; j++) s.buffers[feeders[j]]--;
        p.shipped++; p.weekShipped++; p.cumShipped++;
        s.cash += price; s.weekSales += price; s.cumSales += price;
        s.weekMaterial += d.matCostOf[id]; s.cumMaterial += d.matCostOf[id];
      }
    });
  };

  /* ---- time ------------------------------------------------------------ */
  Game.prototype.tick = function () {
    var s = this.s;
    if (!s.running || s.finished || s.pendingModal) return false;
    s.tick++; s.minute++;
    for (var i = 0; i < s.machines.length; i++) this.stepMachine(s.machines[i]);
    this.ship();
    if (s.minute >= DAY) {
      if (s.day >= DAYS) this.endWeek();
      else { s.pendingModal = { type: 'dayEnd', day: s.day, title: MSG.endOfDay(s.day), body: MSG.pressOk }; this.notify('dayEnd'); }
    }
    this.notify('tick');
    return true;
  };

  Game.prototype.endWeek = function () {
    var s = this.s;
    s.cumExpenses += this.scenario.expenses;
    s.cash -= this.scenario.expenses;
    var report = this.buildReport();
    s.reports.push(report);
    s.pendingModal = { type: 'weekEnd', report: report, lastWeek: s.week >= this.scenario.lengthWeeks };
    this.notify('weekEnd', report);
  };

  Game.prototype.buildReport = function () {
    var s = this.s, sc = this.scenario, d = this.d, self = this;
    var weeksElapsed = s.week;
    var cumProfit = s.cumSales - s.cumMaterial - s.cumExpenses;
    var inv = this.inventoryValue();
    var avgInvestment = ((INVESTMENT + s.openingInventory) + (INVESTMENT + inv)) * 0.5;
    var util = sc.groups.map(function (g) {
      var ms = s.machines.filter(function (m) { return m.group === g.id; });
      var avail = weeksElapsed * WEEK * g.machines;
      var setup = 0, proc = 0, wSetup = 0, wProc = 0;
      ms.forEach(function (m) { setup += m.setupMins; proc += m.procMins; wSetup += m.weekSetupMins; wProc += m.weekProcMins; });
      var wAvail = WEEK * g.machines;
      return {
        group: g.id, machines: g.machines,
        idle: (avail - setup - proc) / avail * 100, setup: setup / avail * 100, proc: proc / avail * 100,
        weekIdle: (wAvail - wSetup - wProc) / wAvail * 100, weekSetup: wSetup / wAvail * 100, weekProc: wProc / wAvail * 100
      };
    });
    var demand = this.d.productIds.map(function (id) {
      var p = s.products[id];
      return { id: id, name: d.productById[id].name, price: d.productById[id].price, required: p.required, shipped: p.shipped, backlog: Math.max(0, p.required - p.shipped), weekShipped: p.weekShipped };
    });
    return {
      week: s.week, lastWeek: s.week >= sc.lengthWeeks,
      sales: { week: s.weekSales, cum: s.cumSales },
      material: { week: s.weekMaterial, cum: s.cumMaterial },
      throughput: { week: s.weekSales - s.weekMaterial, cum: s.cumSales - s.cumMaterial },
      expenses: { week: sc.expenses, cum: s.cumExpenses },
      profit: { week: s.weekSales - s.weekMaterial - sc.expenses, cum: cumProfit },
      cash: s.cash, inventory: inv, openingInventory: s.openingInventory,
      investment: INVESTMENT, avgInvestment: avgInvestment,
      roi: cumProfit / avgInvestment * 100,
      utilisation: util, demand: demand,
      rawStock: sc.materials.map(function (m) { return { id: m.id, stock: s.materials[m.id].stock, value: s.materials[m.id].stock * m.cost, weekBought: s.materials[m.id].weekBought }; }),
      wip: sc.ops.map(function (o) { return { id: o.id, units: s.buffers[o.id], value: s.buffers[o.id] * d.matCostOf[o.id] }; })
    };
  };

  Game.prototype.dismissModal = function () {
    var s = this.s, modal = s.pendingModal;
    if (!modal) return;
    s.pendingModal = null;
    if (modal.type === 'dayEnd') {
      s.day++; s.minute = 0;
    } else if (modal.type === 'weekEnd') {
      if (modal.lastWeek) { s.finished = true; s.running = false; this.notify('finished'); return; }
      var self = this;
      this.d.productIds.forEach(function (id) {
        var p = s.products[id];
        p.required = self.d.productById[id].demand + (p.required - p.shipped);
        p.shipped = 0; p.weekShipped = 0;
      });
      this.scenario.materials.forEach(function (m) { s.materials[m.id].weekBought = 0; });
      s.machines.forEach(function (m) { m.weekSetupMins = 0; m.weekProcMins = 0; m.weekSetups = 0; });
      s.weekSales = 0; s.weekMaterial = 0;
      s.week++; s.day = 1; s.minute = 0;
    }
    this.notify('modalDismissed', modal);
  };

  /* ---- player actions -------------------------------------------------- */
  Game.prototype.start = function () {
    if (this.s.finished || this.s.pendingModal) return { ok: false };
    this.s.running = true; this.s.started = true; this.notify('action', 'start'); return { ok: true };
  };
  Game.prototype.pause = function () { this.s.running = false; this.notify('action', 'pause'); return { ok: true }; };
  Game.prototype.toggleRun = function () { return this.s.running ? this.pause() : this.start(); };

  Game.prototype.setPace = function (n) {
    if (!this.scenario.paceChangeable) return { ok: false, error: 'Pace is locked for this game' };
    n = Math.max(1, Math.min(6, n | 0));
    this.s.pace = n; this.notify('action', 'pace'); return { ok: true };
  };

  Game.prototype.buy = function (materialId, qty) {
    var m = this.d.materialById[materialId];
    if (!m) return { ok: false, error: 'Unknown material' };
    if (typeof qty !== 'number' || !isFinite(qty) || qty !== Math.floor(qty) || qty <= 0) return { ok: false, error: MSG.badQty };
    if (qty * m.cost > this.s.cash) return { ok: false, error: MSG.insufficientCash };
    this.s.materials[materialId].stock += qty;
    this.s.materials[materialId].weekBought += qty;
    this.s.materials[materialId].cumBought += qty;
    this.s.cash -= qty * m.cost;
    this.s.actions++;
    this.notify('action', { type: 'buy', material: materialId, qty: qty });
    // a waiting machine may now be able to start, but only at the next tick (as in the original)
    return { ok: true };
  };

  function validItems(self, m, items) {
    var ops = self.opsForMachine(m);
    for (var i = 0; i < items.length; i++) {
      if (ops.indexOf(items[i].op) < 0) return 'Operation ' + items[i].op + ' cannot run on ' + m.name;
      var q = items[i].qty;
      if (q != null && (typeof q !== 'number' || !isFinite(q) || q !== Math.floor(q) || q < 0)) return MSG.badQty;
    }
    return null;
  }

  /* Replace the machine's work with a new queue of {op, qty} items.
   * qty 0 / null = run until stopped. If the machine is busy, needs force. */
  Game.prototype.setQueue = function (machineId, items, force) {
    var m = this.machine(machineId);
    if (!m) return { ok: false, error: 'Unknown machine' };
    if (this.s.finished) return { ok: false, error: 'The game is over' };
    items = (items || []).map(function (it) { return { op: it.op, qty: it.qty > 0 ? it.qty : 0 }; });
    var err = validItems(this, m, items);
    if (err) return { ok: false, error: err };
    if (m.status !== 'Idle' && !force) return { ok: false, needsConfirm: true, error: MSG.override };
    this.s.actions++;
    if (items.length === 0) { return this.stop(machineId); }
    if (m.status === 'Processing') {
      // finish the unit in hand, then switch
      m.stopRequested = true; m.pendingQueue = items;
    } else {
      m.queue = items; m.queueIdx = 0; m.pendingQueue = null;
      this.beginItem(m, items[0]);
    }
    this.notify('action', { type: 'queue', machine: machineId });
    return { ok: true };
  };

  /* Append an item to the machine's queue without disturbing current work. */
  Game.prototype.appendQueue = function (machineId, item) {
    var m = this.machine(machineId);
    if (!m) return { ok: false, error: 'Unknown machine' };
    if (this.s.finished) return { ok: false, error: 'The game is over' };
    var it = { op: item.op, qty: item.qty > 0 ? item.qty : 0 };
    var err = validItems(this, m, [it]);
    if (err) return { ok: false, error: err };
    if (m.status === 'Idle') return this.setQueue(machineId, [it], true);
    if (m.pendingQueue) m.pendingQueue.push(it); else m.queue.push(it);
    this.s.actions++;
    this.notify('action', { type: 'queue', machine: machineId });
    return { ok: true };
  };

  /* Remove a not-yet-started queue item (index > queueIdx). */
  Game.prototype.removeQueueItem = function (machineId, idx) {
    var m = this.machine(machineId);
    if (!m || idx <= m.queueIdx || idx >= m.queue.length) return { ok: false };
    m.queue.splice(idx, 1);
    this.notify('action', { type: 'queue', machine: machineId });
    return { ok: true };
  };

  /* Allocate a single op now (quantity optional). */
  Game.prototype.allocate = function (machineId, op, qty, force) {
    return this.setQueue(machineId, [{ op: op, qty: qty || 0 }], force);
  };

  /* Stop: finish the unit in hand (if any) then go idle. */
  Game.prototype.stop = function (machineId) {
    var m = this.machine(machineId);
    if (!m) return { ok: false, error: 'Unknown machine' };
    if (m.status === 'Idle') return { ok: true };
    this.s.actions++;
    if (m.status === 'Processing') { m.stopRequested = true; m.pendingQueue = null; m.queue = m.queue.slice(0, m.queueIdx + 1); }
    else this.goIdle(m);
    this.notify('action', { type: 'stop', machine: machineId });
    return { ok: true };
  };

  Game.prototype.restart = function () {
    this.reset();
    this.notify('action', 'restart');
    return { ok: true };
  };

  /* Replace numbers (cash, length, expenses, prices, demands...) and restart. */
  Game.prototype.applySettings = function (patch) {
    var sc = this.scenario;
    if (patch.cash != null) sc.cash = patch.cash;
    if (patch.lengthWeeks != null) sc.lengthWeeks = patch.lengthWeeks;
    if (patch.expenses != null) sc.expenses = patch.expenses;
    if (patch.paceChangeable != null) sc.paceChangeable = !!patch.paceChangeable;
    if (patch.products) {
      sc.products.forEach(function (p) {
        var q = patch.products[p.id];
        if (!q) return;
        if (q.price != null) p.price = q.price;
        if (q.demand != null) p.demand = q.demand;
      });
    }
    if (patch.materials) {
      sc.materials.forEach(function (m) {
        var q = patch.materials[m.id];
        if (q && q.cost != null) m.cost = q.cost;
      });
    }
    this.d = derive(sc);
    this.reset();
    return { ok: true };
  };

  TOC.Engine = {
    Game: Game,
    create: function (scenario) { return new Game(scenario); },
    derive: derive,
    MSG: MSG,
    DAY: DAY, DAYS: DAYS, WEEK: WEEK, INVESTMENT: INVESTMENT
  };
})();
