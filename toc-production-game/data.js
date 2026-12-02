/* ToC Production Game — scenario data
 *
 * Numbers mirror config_a.dat / config_v.dat from the original 2003
 * "Production Simulation Game". Plant structure (groups, machine counts,
 * op->group membership, routing, grid layout) is hard-coded in the original
 * exe and was transcribed from its screens on 2026-11-04.
 *
 * Routing is a list of [from, to] edges. "from" is a raw material id or an
 * operation id; "to" is an operation id or a product id. An operation with
 * two or more inputs is an assembly and consumes one unit from each input.
 * A buffer that feeds several operations is shared first-come-first-served
 * in machine iteration order.
 */
(function () {
  'use strict';
  var TOC = (typeof globalThis !== 'undefined' ? globalThis : window);
  TOC.TOC = TOC.TOC || {};

  var A = {
    id: 'A',
    enabled: true,
    title: 'A Plant',
    subtitle: 'Assembly',
    description: 'Four alloys converge through two assembly points into three washer products. Classic A-plant: feeding the assemblies in balance is the challenge.',
    cash: 3000,
    lengthWeeks: 2,
    expenses: 11000,
    paceChangeable: true,
    revealConstraint: false, // the coach keeps the planned constraint to itself until the player has found it
    materials: [
      { id: 'Alloy 1', cost: 30, initial: 0 },
      { id: 'Alloy 2', cost: 30, initial: 0 },
      { id: 'Alloy 3', cost: 35, initial: 0 },
      { id: 'Alloy 4', cost: 65, initial: 0 }
    ],
    products: [
      { id: 'T1', name: 'Big Washer', price: 180, demand: 40 },
      { id: 'T3', name: 'Washer',     price: 240, demand: 52 },
      { id: 'T2', name: 'Mid Washer', price: 180, demand: 40 }
    ],
    ops: [
      { id: 'A1', mins: 4,  initial: 0 },
      { id: 'A3', mins: 15, initial: 0 },
      { id: 'A4', mins: 15, initial: 0 },
      { id: 'A5', mins: 20, initial: 0 },
      { id: 'A6', mins: 18, initial: 0 },
      { id: 'B2', mins: 8,  initial: 25 },
      { id: 'C1', mins: 5,  initial: 0 },
      { id: 'C4', mins: 6,  initial: 0 },
      { id: 'D5', mins: 9,  initial: 2 },
      { id: 'D6', mins: 6,  initial: 0 },
      { id: 'E1', mins: 9,  initial: 0 },
      { id: 'E2', mins: 18, initial: 15 },
      { id: 'E4', mins: 28, initial: 0 },
      { id: 'F1', mins: 15, initial: 0 },
      { id: 'F2', mins: 12, initial: 0 },
      { id: 'F3', mins: 20, initial: 10 },
      { id: 'F4', mins: 14, initial: 0 },
      { id: 'F5', mins: 7,  initial: 0 },
      { id: 'F6', mins: 10, initial: 0 }
    ],
    // Display order as in the original left-hand panel.
    groups: [
      { id: 'Laser',    setup: 15,  machines: 1, colour: 'blue',   ops: ['C4', 'E4', 'F4'] },
      { id: 'Milling',  setup: 120, machines: 2, colour: 'green',  ops: ['A1', 'A3', 'C1', 'F1'] },
      { id: 'Trim',     setup: 60,  machines: 2, colour: 'teal',   ops: ['A4', 'A6', 'D6', 'E1', 'F2', 'F6'] },
      { id: 'Drill',    setup: 30,  machines: 2, colour: 'purple', ops: ['A5', 'E2', 'F3', 'F5'] },
      { id: 'Assembly', setup: 1,   machines: 1, colour: 'olive',  ops: ['B2', 'D5'] }
    ],
    routing: [
      ['Alloy 2', 'A1'], ['Alloy 3', 'C1'], ['Alloy 1', 'E1'], ['Alloy 4', 'F1'],
      ['A1', 'B2'], ['C1', 'B2'],
      ['B2', 'A3'], ['A3', 'A4'], ['A4', 'A5'], ['A5', 'A6'], ['A6', 'T1'],
      ['B2', 'C4'], ['E1', 'E2'], ['E2', 'E4'],
      ['C4', 'D5'], ['E4', 'D5'], ['D5', 'D6'], ['D6', 'T3'],
      ['F1', 'F2'], ['F2', 'F3'], ['F3', 'F4'], ['F4', 'F5'], ['F5', 'F6'], ['F6', 'T2']
    ],
    grid: {
      cols: ['A', 'B', 'C', 'D', 'E', 'F'],
      rows: [1, 2, 3, 4, 5, 6],
      // products sit above the column of their last op; materials below the first op
      productCol: { T1: 'A', T3: 'D', T2: 'F' },
      materialCol: { 'Alloy 2': 'A', 'Alloy 3': 'C', 'Alloy 1': 'E', 'Alloy 4': 'F' }
    }
  };

  var V = {
    id: 'V',
    enabled: false, // transcribed from the original but not exposed in this build
    title: 'V Plant',
    subtitle: 'Process',
    description: 'Two raw sugars diverge through hot mill, cold mill and annealing into eight packaged products. Classic V-plant: every divergence point is a chance to mis-allocate.',
    cash: 4000,
    lengthWeeks: 1,
    expenses: 8000,
    paceChangeable: true,
    materials: [
      { id: 'Hypol 1', cost: 100, initial: 0 },
      { id: 'Hypol 2', cost: 100, initial: 0 }
    ],
    products: [
      { id: 'A', name: 'Brown 2.5kg',  price: 240, demand: 13 },
      { id: 'B', name: 'Brown 1kg',    price: 250, demand: 10 },
      { id: 'C', name: 'Golden 1kg',   price: 230, demand: 15 },
      { id: 'D', name: 'Caster 1kg',   price: 180, demand: 5 },
      { id: 'E', name: 'Caster 500g',  price: 150, demand: 15 },
      { id: 'F', name: 'Caster 250g',  price: 250, demand: 10 },
      { id: 'G', name: 'Caster 2.5kg', price: 300, demand: 20 },
      { id: 'H', name: 'Golden 500g',  price: 280, demand: 4 }
    ],
    ops: [
      { id: 'C1', mins: 10, initial: 3 },
      { id: 'E1', mins: 10, initial: 10 },
      { id: 'C2', mins: 15, initial: 0 },
      { id: 'E2', mins: 15, initial: 0 },
      { id: 'F2', mins: 20, initial: 0 },
      { id: 'B3', mins: 30, initial: 5 },
      { id: 'C3', mins: 25, initial: 0 },
      { id: 'E3', mins: 15, initial: 0 },
      { id: 'F3', mins: 30, initial: 0 },
      { id: 'G3', mins: 45, initial: 0 },
      { id: 'A4', mins: 5,  initial: 0 },
      { id: 'B4', mins: 7,  initial: 0 },
      { id: 'C4', mins: 5,  initial: 0 },
      { id: 'D4', mins: 6,  initial: 0 },
      { id: 'E4', mins: 3,  initial: 0 },
      { id: 'F4', mins: 4,  initial: 0 },
      { id: 'G4', mins: 5,  initial: 0 },
      { id: 'H4', mins: 3,  initial: 0 }
    ],
    groups: [
      { id: 'Finishing', setup: 60,  machines: 1, colour: 'teal',   ops: ['A4', 'B4', 'C4', 'D4', 'E4', 'F4', 'G4', 'H4'] },
      { id: 'Annealing', setup: 240, machines: 2, colour: 'blue',   ops: ['B3', 'C3', 'E3', 'F3', 'G3'] },
      { id: 'Cold Mill', setup: 60,  machines: 1, colour: 'olive',  ops: ['C2', 'E2', 'F2'] },
      { id: 'Hot Mill',  setup: 10,  machines: 1, colour: 'purple', ops: ['C1', 'E1'] }
    ],
    routing: [
      ['Hypol 1', 'C1'], ['C1', 'C2'], ['C2', 'B3'], ['C2', 'C3'],
      ['B3', 'A4'], ['B3', 'B4'], ['C3', 'C4'],
      ['A4', 'A'], ['B4', 'B'], ['C4', 'C'],
      ['Hypol 2', 'E1'], ['E1', 'E2'], ['E1', 'F2'],
      ['E2', 'E3'], ['E3', 'D4'], ['E3', 'E4'],
      ['F2', 'F3'], ['F2', 'G3'], ['F3', 'F4'], ['G3', 'G4'], ['G3', 'H4'],
      ['D4', 'D'], ['E4', 'E'], ['F4', 'F'], ['G4', 'G'], ['H4', 'H']
    ],
    grid: {
      cols: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      rows: [1, 2, 3, 4],
      productCol: { A: 'A', B: 'B', C: 'C', D: 'D', E: 'E', F: 'F', G: 'G', H: 'H' },
      materialCol: { 'Hypol 1': 'C', 'Hypol 2': 'E' }
    }
  };

  /* Pace: simulated minutes per real second, as in the original (ms per tick). */
  var PACE_MS = [null, 1000, 500, 200, 100, 34, 16];

  /* ---- .dat import / export -------------------------------------------- */

  /* Parse the original key=value format into { settings, raw, fin, op, mg }.
   * Lines beginning with '_' are properties of the preceding item.
   * Pseudo-materials listed under @asm are dropped. */
  function parseDat(text) {
    var out = { settings: {}, raw: [], fin: [], asm: [], op: [], mg: [], errors: [] };
    var section = null, current = null;
    String(text).split(/\r?\n/).forEach(function (line, i) {
      var s = line.trim();
      if (!s || s[0] === '#') return;
      if (s[0] === '@') { section = s.slice(1); current = null; return; }
      var eq = s.indexOf('=');
      if (eq < 0) { out.errors.push('line ' + (i + 1) + ': expected key=value'); return; }
      var key = s.slice(0, eq).trim(), val = s.slice(eq + 1).trim();
      if (key[0] === '_') {
        var prop = key.slice(1);
        var num = Number(val);
        if (!section) { out.settings[prop] = isNaN(num) ? val : num; return; }
        if (!current) { out.errors.push('line ' + (i + 1) + ': property without item'); return; }
        current[prop] = isNaN(num) ? val : num;
        return;
      }
      if (!section || !out[section]) { out.errors.push('line ' + (i + 1) + ': unknown section'); return; }
      current = { key: key, value: val };
      out[section].push(current);
    });
    var asmIds = {};
    out.asm.forEach(function (a) { asmIds[a.value] = true; });
    out.raw = out.raw.filter(function (r) { return !asmIds[r.value]; });
    return out;
  }

  /* Apply parsed numbers onto a copy of a built-in scenario. Structure stays. */
  function applyDat(scenario, parsed) {
    var sc = JSON.parse(JSON.stringify(scenario));
    var errors = [];
    var st = parsed.settings;
    if (st.cash != null) sc.cash = st.cash;
    if (st.length != null) sc.lengthWeeks = st.length;
    if (st.expenses != null) sc.expenses = st.expenses;
    if (st.pace != null) sc.paceChangeable = !!st.pace;
    parsed.raw.forEach(function (r) {
      var m = sc.materials.filter(function (x) { return x.id === r.value; })[0];
      if (!m) { errors.push('unknown material ' + r.value); return; }
      if (r.money != null) m.cost = r.money;
      if (r.initial != null) m.initial = r.initial;
    });
    parsed.fin.forEach(function (f) {
      var p = sc.products.filter(function (x) { return x.id === f.value; })[0];
      if (!p) { errors.push('unknown product ' + f.value); return; }
      p.name = f.key;
      if (f.money != null) p.price = f.money;
      if (f.required != null) p.demand = f.required;
    });
    parsed.op.forEach(function (o) {
      var op = sc.ops.filter(function (x) { return x.id === o.key; })[0];
      if (!op) { errors.push('unknown operation ' + o.key); return; }
      op.mins = Number(o.value);
      if (o.initial != null) op.initial = o.initial;
    });
    parsed.mg.forEach(function (g) {
      var grp = sc.groups.filter(function (x) { return x.id === g.value; })[0];
      if (!grp) { errors.push('unknown machine group ' + g.value); return; }
      if (g.sut != null) grp.setup = g.sut;
    });
    return { scenario: sc, errors: errors.concat(parsed.errors) };
  }

  function toDat(sc) {
    var L = ['# config starts - edit at your peril',
      '_cash=' + sc.cash, '_length=' + sc.lengthWeeks, '_expenses=' + sc.expenses,
      '_pace=' + (sc.paceChangeable ? 1 : 0), '@raw'];
    sc.materials.forEach(function (m) { L.push(m.id + '=' + m.id, '_money=' + m.cost, '_initial=' + m.initial); });
    L.push('@fin');
    sc.products.forEach(function (p) { L.push(p.name + '=' + p.id, '_money=' + p.price, '_required=' + p.demand); });
    L.push('@asm', '@op');
    sc.ops.forEach(function (o) { L.push(o.id + '=' + o.mins, '_initial=' + o.initial); });
    L.push('@mg');
    sc.groups.forEach(function (g) { L.push(g.colour + '=' + g.id, '_sut=' + g.setup); });
    return L.join('\n') + '\n';
  }

  TOC.TOC.DATA = {
    SCENARIOS: { A: A, V: V },
    PACE_MS: PACE_MS,
    DAY_MINUTES: 480,
    DAYS_PER_WEEK: 5,
    INVESTMENT: 20000,
    parseDat: parseDat,
    applyDat: applyDat,
    toDat: toDat
  };
})();
