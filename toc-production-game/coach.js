/* ToC Production Game — coach
 *
 * Read-only observer over the engine state. Never changes mechanics.
 * Produces short tips framed around the five focusing steps when play is
 * going badly, plus a debrief for each Weekly Report.
 */
(function () {
  'use strict';
  var root = (typeof globalThis !== 'undefined' ? globalThis : window);
  var TOC = root.TOC = root.TOC || {};
  var WEEK = 2400, DAY = 480;
  var GRACE = 240; // the coach stays quiet for the first half day of each game

  var STEPS = {
    1: 'Step 1 · Identify', 2: 'Step 2 · Exploit', 3: 'Step 3 · Subordinate',
    4: 'Step 4 · Elevate', 5: 'Step 5 · Repeat', 0: 'Cash'
  };

  /* ---- static analysis of the plant --------------------------------- */
  function analyse(game) {
    var sc = game.scenario, d = game.d;
    var demandThrough = {}; // units per week that must pass through each op/material
    sc.ops.concat(sc.materials).forEach(function (x) {
      demandThrough[x.id] = d.productsDownstream[x.id].reduce(function (s, p) { return s + d.productById[p].demand; }, 0);
    });
    var loads = sc.groups.map(function (g) {
      var mins = 0;
      g.ops.forEach(function (op) { mins += d.opById[op].mins * demandThrough[op] + g.setup; });
      var perMachine = mins / g.machines;
      return { group: g.id, machines: g.machines, mins: mins, perMachine: perMachine, pct: perMachine / WEEK * 100 };
    });
    loads.sort(function (a, b) { return b.perMachine - a.perMachine; });
    var cg = loads[0];
    var heaviest = null, best = -1;
    d.groupById[cg.group].ops.forEach(function (op) {
      var l = d.opById[op].mins * demandThrough[op];
      if (l > best) { best = l; heaviest = op; }
    });
    return { demandThrough: demandThrough, loads: loads, constraintGroup: cg.group, constraintOp: heaviest, constraintPct: cg.pct };
  }

  function Coach(game) {
    this.game = game;
    this.analysis = analyse(game);
    this.revealed = !!game.scenario.revealConstraint; // the player has to find the constraint before the coach names it
    this.muted = false;
    this.memory = {};       // ruleId|subject -> tick last fired
    this.lastTipTick = -1e9;
    this.lastEval = -1;
    this.prevBacklog = null;
    this.history = [];
    this.firedOnce = {};
    this.perDay = {};
  }

  Coach.prototype.reset = function () {
    this.memory = {}; this.lastTipTick = -1e9; this.lastEval = -1; this.prevBacklog = null; this.history = []; this.firedOnce = {}; this.perDay = {};
    this.analysis = analyse(this.game);
    this.revealed = !!this.game.scenario.revealConstraint;
  };

  Coach.prototype.when = function () {
    var s = this.game.s;
    return 'W' + s.week + ' D' + s.day + ' ' + this.game.clock();
  };

  /* Returns new tips (possibly empty). type/payload from the engine event. */
  Coach.prototype.observe = function (type, payload) {
    var g = this.game, s = g.s, tips = [];
    if (type === 'reset') { this.reset(); return tips; }
    var onEvent = type === 'action' || type === 'dayEnd' || type === 'weekEnd';
    if (type === 'tick' && (s.tick - this.lastEval < 10)) return tips;
    if (type !== 'tick' && !onEvent) return tips;
    this.lastEval = s.tick;

    var cand = [];
    var self = this;
    function propose(rule, subject, sev, step, title, body, cooldown, once) {
      cand.push({ rule: rule, subject: subject || '', sev: sev, step: step, title: title, body: body, cooldown: cooldown, once: once });
    }

    var A = this.analysis, d = g.d, sc = g.scenario;
    var cgId = A.constraintGroup;
    var revealed = this.revealed, revealTip = null;
    var CN = revealed ? 'the constraint' : 'it';
    var backlog = g.backlog();
    var totalDemandUnmet = backlog > 0;

    if (type === 'tick' || type === 'action') {
      // 1. nothing at all has been done after two hours
      if (s.tick >= 120 && s.actions === 0) {
        propose('no-start', '', 'info', 1, 'Nothing is running yet',
          'Buy raw material at the bottom of the plant and assign machines to operations.' + (revealed ? ' Start with the constraint: ' + cgId + ' is the most heavily loaded group.' : ' Trace each product back to the raw material it needs and think about which machine group has the most work per machine.'), 1e9, true);
      }
      var pastGrace = s.tick >= GRACE;
      s.machines.forEach(function (m) {
        var isC = m.group === cgId;
        // 2. constraint idle while material is waiting for it
        if (pastGrace && isC && m.status === 'Idle' && s.tick - m.idleSince >= 120 && totalDemandUnmet) {
          var ready = d.groupById[cgId].ops.filter(function (op) { return g.inputsAvailable(op) && d.productsDownstream[op].some(function (p) { return s.products[p].required > s.products[p].shipped; }); });
          if (ready.length) {
            var detail = ready.map(function (op) { return op + ' (' + d.inputsOf[op].map(function (i) { return g.stockOf(i) + ' at ' + i; }).join(', ') + ')'; }).join('; ');
            propose('constraint-idle', m.id, 'warn', 2, m.name + ' is idle while work waits for it',
              'Material is ready for ' + detail + '. ' + (revealed ? 'Every idle minute on the constraint is a minute of throughput the whole plant loses.' : 'An idle machine with work waiting in front of it is throughput lost.'), 480);
          }
        }
        // 3. constraint starved: say what would fix it
        if (pastGrace && isC && m.status === 'Waiting' && s.tick - m.waitingSince >= 60) {
          var empty = d.inputsOf[m.op].filter(function (i) { return g.stockOf(i) < 1; });
          var fixes = [];
          empty.forEach(function (inp) {
            if (d.materialById[inp]) { fixes.push('buy ' + inp); return; }
            var upGroup = d.groupOfOp[inp];
            var running = s.machines.some(function (x) { return x.op === inp && x.status !== 'Idle'; });
            var free = s.machines.filter(function (x) { return x.group === upGroup && x.status === 'Idle'; })[0];
            if (running) fixes.push(inp + ' is running but has not delivered yet');
            else if (free && g.inputsAvailable(inp)) fixes.push(free.name + ' is free and could run ' + inp + ' now');
            else if (free) fixes.push(inp + ' needs ' + d.inputsOf[inp].filter(function (i) { return g.stockOf(i) < 1; }).join(' and ') + ' first');
            else fixes.push('all ' + upGroup + ' machines are busy elsewhere; one should switch to ' + inp);
          });
          propose('constraint-starved', m.id, 'warn', 3, m.name + ' is starved at ' + m.op,
            'It has been waiting ' + (s.tick - m.waitingSince) + ' min for ' + empty.join(' and ') + '. ' + fixes.join('; ') + '. ' + (revealed ? 'Subordinate the upstream work to the constraint so a buffer is always waiting in front of it.' : 'Keep a buffer of material waiting in front of the machines that matter most.'), 480);
        }
        // 4. setup churn on the constraint
        if (isC && m.weekSetups >= 3 && d.groupById[cgId].setup >= 15) {
          propose('constraint-setup-churn', m.id + '|' + s.week, 'info', 2, 'Changeovers are eating ' + m.name + '\'s time',
            m.name + ' has been set up ' + m.weekSetups + ' times this week. Every changeover costs ' + d.groupById[cgId].setup + ' minutes' + (revealed ? ' of plant throughput, because this is the constraint' : '') + '. Run larger batches there.', 1e9, true);
        }
        // 5. over-release upstream of the constraint
        if (pastGrace && !isC && m.status !== 'Idle' && m.target === 0) {
          var downstreamC = d.productsDownstream[m.op].length > 0 && d.groupById[cgId].ops.some(function (cop) { return reaches(d, m.op, cop); });
          if (downstreamC && (s.buffers[m.op] || 0) > 20) {
            propose('over-release', m.id + '|' + s.week, 'info', 3, m.name + ' is running ahead of ' + (revealed ? 'the constraint' : 'the plant'),
              'Its output buffer at ' + m.op + ' holds ' + s.buffers[m.op] + ' units. Work released faster than ' + (revealed ? 'the constraint' : 'the operations after it') + ' can take it only ties up cash as inventory.', 1e9, true);
          }
        }
      });
      // 6. WIP piling in front of the constraint op
      var cop = A.constraintOp, copMins = d.opById[cop].mins;
      d.inputsOf[cop].forEach(function (inp) {
        if (!d.opById[inp]) return;
        var units = s.buffers[inp] || 0, dailyCap = Math.max(1, Math.floor(DAY / copMins));
        if (pastGrace && units > 2 * dailyCap) {
          propose('wip-pile', inp + '|' + s.week, 'info', 3, 'WIP is piling up in front of ' + cop,
            units + ' units are queued at ' + inp + ', more than two days of work for ' + cop + '. Hold back release upstream and keep cash for what sells.', 1e9, true);
        }
      });
      // 8. unbalanced assembly feed
      sc.ops.forEach(function (o) {
        var ins = d.inputsOf[o.id];
        if (ins.length < 2) return;
        var stocks = ins.map(function (i) { return g.stockOf(i); });
        var max = Math.max.apply(null, stocks), min = Math.min.apply(null, stocks);
        var running = s.machines.some(function (m) { return m.op === o.id && m.status !== 'Idle'; });
        if (pastGrace && max >= 5 && min === 0 && running) {
          var starvedInput = ins[stocks.indexOf(0)];
          propose('unbalanced-feed', o.id, 'info', 3, 'Assembly ' + o.id + ' has an unbalanced feed',
            'One input has ' + max + ' units while ' + starvedInput + ' is empty. An assembly can only go as fast as its emptiest input: balance the two feeding lines.', 480);
        }
      });
      // 10. cash low (not yet negative)
      var exp = sc.expenses;
      if (s.cash >= 0 && s.cash < 0.25 * exp && s.day >= 3) {
        var maxSales = 0;
        d.productIds.forEach(function (p) { maxSales += (s.products[p].required - s.products[p].shipped) * d.productById[p].price; });
        propose('cash-low', 'd' + s.week + '-' + s.day, 'warn', 0, 'Cash is running low',
          'You hold £' + fmt(s.cash) + ' against £' + fmt(exp) + ' of expenses at the end of day 5. Only shipments bring cash in: focus every machine on finishing units that can ship this week.', 1e9, true);
      }
    }

    if (type === 'action' && payload && payload.type === 'buy') {
      // 9. over-buying
      var need = 0;
      d.productsDownstream[payload.material].forEach(function (p) { need += Math.max(0, s.products[p].required - s.products[p].shipped); });
      var stock = s.materials[payload.material].stock;
      if (need > 0 && stock > 1.5 * need) {
        propose('overbuy', payload.material, 'info', 3, 'That is more ' + payload.material + ' than you can sell',
          'Stock is now ' + stock + ' units against ' + need + ' units of remaining demand downstream. Raw material is inventory, not throughput: it costs cash now and earns nothing until it ships.', 480);
      } else if (need === 0 && stock > 0) {
        propose('overbuy', payload.material, 'info', 3, 'No demand left for ' + payload.material + ' this week',
          'Everything downstream of it has already shipped. Any more only adds inventory.', 480);
      }
    }

    if (type === 'dayEnd') {
      if (!revealed) {
        var daysDone = s.day, shares = sc.groups.map(function (grp) {
          var busy = 0; s.machines.forEach(function (m) { if (m.group === grp.id) busy += m.weekSetupMins + m.weekProcMins; });
          return { group: grp.id, share: busy / (daysDone * DAY * grp.machines) };
        }).sort(function (a, b) { return b.share - a.share; });
        if (shares[0].group === cgId && shares[0].share >= 0.75 && (shares.length < 2 || shares[0].share - shares[1].share >= 0.15)) {
          this.revealed = true;
          revealTip = { rule: 'constraint-found', subject: '', sev: 'praise', step: 1, title: 'You have found the constraint: ' + cgId,
            body: cgId + ' has been busy ' + Math.round(shares[0].share * 100) + '% of the time so far this week, well ahead of every other group, and the plant plan needs ' + A.constraintPct.toFixed(0) + '% of it to meet demand. Everything else should now serve it: keep it fed, keep it running, and release upstream work at its pace.' };
        }
      }
      if (s.week === 1 && s.day === 1 && s.cumSales === 0) {
        propose('day1-nosales', '', 'info', 1, 'Day 1 is over with no sales',
          'Finished units ship automatically while demand remains. Look for the shortest path from stock to a product: D5 and F3 start the week with WIP already in them.', 1e9, true);
      }
    }

    if (type === 'weekEnd' && payload) {
      var r = payload;
      if (!revealed) {
        this.revealed = true;
        var busiestU = r.utilisation.slice().sort(function (a, b) { return a.idle - b.idle; })[0];
        revealTip = { rule: 'constraint-revealed', subject: '', sev: 'info', step: 1, title: 'Constraint identified: ' + cgId,
          body: 'The utilisation table shows ' + busiestU.group + ' with the least idle time this week. On paper, meeting demand needs ' + A.constraintPct.toFixed(0) + '% of ' + cgId + ' (' + A.constraintOp + ' is its heaviest operation), so that is the constraint to exploit next week. From now on the coach refers to it by name.' };
      }
      // 11. negative cash
      if (r.cash < 0) {
        propose('cash-negative', 'w' + s.week, 'critical', 0, 'Cash is negative: £' + fmt(r.cash),
          'Expenses of £' + fmt(sc.expenses) + ' were deducted. Throughput this week was £' + fmt(r.throughput.week) + '. You need roughly ' + Math.ceil(sc.expenses / avgMargin(g)) + ' shipped units a week just to break even.', 1e9, true);
      }
      // 12. backlog growing
      var bl = 0; r.demand.forEach(function (x) { bl += x.backlog; });
      if (this.prevBacklog != null && bl > this.prevBacklog) {
        propose('backlog-growing', 'w' + s.week, 'warn', 1, 'Backlog grew to ' + bl + ' units',
          'Unmet demand carries into next week. Check the utilisation table: the group with the least idle time is your constraint. Everything else should serve it.', 1e9, true);
      }
      this.prevBacklog = bl;
      // 13. overproduction
      var over = [];
      d.productIds.forEach(function (p) {
        var last = d.feedersOf[p];
        var units = last.reduce(function (a, f) { return a + (s.buffers[f] || 0); }, 0);
        if (units > 0 && s.products[p].shipped >= s.products[p].required) over.push(p + ' (' + units + ')');
      });
      if (over.length) {
        propose('overproduction', 'w' + s.week, 'info', 3, 'Finished stock with no demand: ' + over.join(', '),
          'These units cannot ship until next week. Capacity spent on them could have gone to products still in backlog.', 1e9, true);
      }
      // 14. good week
      if (bl === 0 && r.profit.week > 0) {
        propose('good-week', 'w' + s.week, 'praise', 5, 'All demand met and a profit of £' + fmt(r.profit.week),
          'Now go back to step 1: has the constraint moved? Keep inventory lean and look for the next limit.', 1e9, true);
      } else if (r.profit.week > 0) {
        propose('profit-week', 'w' + s.week, 'praise', 4, 'Profit this week: £' + fmt(r.profit.week),
          'Throughput beat expenses. ' + bl + ' units are still in backlog: more throughput at the constraint turns straight into profit.', 1e9, true);
      }
    }

    // ---- throttle ----------------------------------------------------
    var order = { critical: 0, warn: 1, info: 2, praise: 3 };
    cand.sort(function (a, b) { return order[a.sev] - order[b.sev]; });
    var dayKey = 'w' + s.week + 'd' + s.day;
    this.perDay[dayKey] = this.perDay[dayKey] || 0;
    var fromTick = type === 'tick' || type === 'action';
    var maxNow = fromTick ? 1 : 2;
    for (var i = 0; i < cand.length; i++) {
      var c = cand[i], key = c.rule + '|' + c.subject;
      if (c.once && this.firedOnce[key]) continue;
      var last = this.memory[key];
      if (last != null && s.tick - last < c.cooldown) continue;
      var urgent = c.sev === 'critical' || c.sev === 'praise';
      if (fromTick && !urgent) {
        if (s.tick - this.lastTipTick < 120) continue;          // breathe between tips
        if (this.perDay[dayKey] >= 3) continue;                   // at most three tips a day
      }
      if (tips.length >= maxNow) break;
      this.memory[key] = s.tick; this.firedOnce[key] = true; this.lastTipTick = s.tick;
      if (fromTick) this.perDay[dayKey]++;
      var tip = { id: key + '|' + s.tick, rule: c.rule, severity: c.sev, step: STEPS[c.step], title: c.title, body: c.body, when: this.when(), tick: s.tick };
      tips.push(tip); this.history.push(tip);
    }
    if (revealTip) {
      var rt = { id: revealTip.rule + '|' + s.tick, rule: revealTip.rule, severity: revealTip.sev, step: STEPS[revealTip.step], title: revealTip.title, body: revealTip.body, when: this.when(), tick: s.tick };
      tips.unshift(rt); this.history.push(rt);
    }
    return tips;
  };

  function reaches(d, from, to) {
    if (from === to) return true;
    var seen = {}, stack = [from];
    while (stack.length) {
      var n = stack.pop();
      if (seen[n]) continue; seen[n] = true;
      var cs = d.consumersOf[n] || [];
      for (var i = 0; i < cs.length; i++) { if (cs[i] === to) return true; stack.push(cs[i]); }
    }
    return false;
  }
  function avgMargin(g) {
    var d = g.d, t = 0, n = 0;
    d.productIds.forEach(function (p) { t += d.productById[p].price - d.matCostOf[p]; n++; });
    return n ? t / n : 1;
  }
  function fmt(n) { return Math.round(n).toLocaleString('en-GB'); }

  /* ---- weekly debrief ---------------------------------------------- */
  Coach.prototype.debrief = function (r) {
    var g = this.game, d = g.d, A = this.analysis, lines = [];
    var util = {}; r.utilisation.forEach(function (u) { util[u.group] = u; });
    var busiest = r.utilisation.slice().sort(function (a, b) { return a.idle - b.idle; })[0];
    var cu = util[A.constraintGroup];
    lines.push('Planned constraint: <b>' + A.constraintGroup + '</b> (' + A.constraintPct.toFixed(0) + '% of a week needed to meet demand). This week it was busy ' + (cu.setup + cu.proc).toFixed(1) + '% of the time' + (busiest.group !== A.constraintGroup ? ', while <b>' + busiest.group + '</b> was the busiest group at ' + (busiest.setup + busiest.proc).toFixed(1) + '%.' : '.'));
    if (cu.setup > cu.proc && cu.setup > 5) lines.push('The constraint spent more time setting up (' + cu.setup.toFixed(1) + '%) than processing (' + cu.proc.toFixed(1) + '%). Fewer, larger batches on ' + A.constraintGroup + '.');
    var totalReq = 0, totalShip = 0; r.demand.forEach(function (x) { totalReq += x.required; totalShip += x.shipped; });
    lines.push('Demand met: <b>' + totalShip + ' of ' + totalReq + '</b> units' + (totalShip < totalReq ? '; ' + (totalReq - totalShip) + ' carry into next week as backlog.' : '. Nothing carries over.'));
    var wipBefore = 0;
    d.inputsOf[A.constraintOp].forEach(function (i) { if (d.opById[i]) { var w = r.wip.filter(function (x) { return x.id === i; })[0]; if (w) wipBefore += w.value; } });
    lines.push('Inventory is worth £' + fmt(r.inventory) + ' (opening £' + fmt(r.openingInventory) + '), of which £' + fmt(wipBefore) + ' sits directly in front of ' + A.constraintOp + '. Throughput this week was £' + fmt(r.throughput.week) + '.');
    if (r.throughput.week < r.expenses.week) lines.push('Throughput (£' + fmt(r.throughput.week) + ') did not cover expenses (£' + fmt(r.expenses.week) + '). Break-even needs about ' + Math.ceil(r.expenses.week / avgMargin(g)) + ' shipped units a week.');
    // next week suggestion
    var next;
    if (cu.setup + cu.proc < 50) next = 'Next week, keep ' + A.constraintGroup + ' loaded from the first minute: queue its work before you press Start and buy enough material for the whole queue.';
    else if (totalShip < totalReq) next = 'Next week, subordinate: release material only as fast as ' + A.constraintGroup + ' can consume it, and move units through the operations after it without delay.';
    else next = 'Next week, repeat step 1: with demand met, the limit may have moved to cash or to a different group. Trim inventory.';
    lines.push('<b>Try this:</b> ' + next);
    return lines;
  };

  TOC.Coach = { create: function (game) { return new Coach(game); }, analyse: analyse, STEPS: STEPS };
})();
