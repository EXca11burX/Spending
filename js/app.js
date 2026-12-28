/* UI for the income/expense app. Depends on core.js (window.Core). */
(function () {
  'use strict';
  var C = window.Core;
  var store;
  var ui = {
    tab: 'summary',
    month: C.monthKey(C.todayStr()),
    chartType: 'expense',
    q: '',
    filter: 'all',
    limit: 150,
    page: null,        // settings sub-page
    catType: 'expense' // categories page
  };
  var INCOME_PALETTE = ['#1a9c4a', '#0a84ff', '#30b0c7', '#5e5ce6', '#a2845e', '#34c759'];
  var PALETTE = ['#ff6b5a', '#ff9f0a', '#ffcc00', '#34c759', '#00c7be', '#30b0c7', '#0a84ff', '#5e5ce6', '#bf5af2', '#ff375f', '#a2845e', '#8e8e93'];

  // ---------- helpers ----------
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n, opts) {
    n = C.round2(n || 0);
    var abs = Math.abs(n);
    var s = abs.toLocaleString('en-US', { minimumFractionDigits: abs % 1 ? 2 : 0, maximumFractionDigits: 2 });
    var sign = '';
    if (opts && opts.sign) sign = n > 0 ? '+' : n < 0 ? '−' : '';
    else if (n < 0) sign = '−';
    return sign + '฿' + s;
  }
  function parseAmount(s) {
    var v = parseFloat(String(s || '').replace(/[,\s฿]/g, ''));
    return isFinite(v) ? v : 0;
  }
  function monthLabel(key) {
    var d = C.parseD(key + '-01');
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  function dayLabel(s) {
    var t = C.todayStr();
    if (s === t) return 'Today';
    if (s === C.addDays(t, -1)) return 'Yesterday';
    if (s === C.addDays(t, 1)) return 'Tomorrow';
    var d = C.parseD(s);
    var o = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' };
    if (s.slice(0, 4) !== t.slice(0, 4)) o.year = 'numeric';
    return d.toLocaleDateString('en-GB', o);
  }
  function shortDate(s) {
    if (!s) return '';
    return C.parseD(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  function catColor(cat) {
    if (!cat) return '#8e8e93';
    var pal = cat.type === 'income' ? INCOME_PALETTE : PALETTE;
    var i = store.catsOf(cat.type).findIndex(function (x) { return x.id === cat.id; });
    return pal[((i % pal.length) + pal.length) % pal.length];
  }
  var ICON_CHOICES = ['🍜', '🍚', '🍔', '☕', '🧋', '🍺', '🛒', '🚌', '🚇', '🚕', '⛽', '🚗', '✈️', '🛍️', '👕', '💄', '🏠', '💡', '💧',
    '📱', '🌐', '📺', '🎵', '💊', '🏥', '🏋️', '🎬', '🎮', '🎁', '🐶', '👶', '🎓', '📚', '✏️', '💼', '💰', '🏦', '📈', '🧾', '💳',
    '🔧', '❤️', '🙏', '🎉', '📦'];
  function catDot(c) {
    if (!c) return '<span class="dot" style="background:#8e8e93">?</span>';
    var col = catColor(c);
    if (c.image && C.isIconImage(c.image)) return '<span class="dot img"><img src="' + esc(c.image) + '" alt=""></span>';
    if (c.icon) return '<span class="dot icon" style="background:' + col + '33">' + esc(c.icon) + '</span>';
    return '<span class="dot" style="background:' + col + '">' + esc(c.name.charAt(0)) + '</span>';
  }
  function catIconInline(c) {
    if (c && c.image && C.isIconImage(c.image)) return '<img class="mini" src="' + esc(c.image) + '" alt=""> ';
    if (c && c.icon) return esc(c.icon) + ' ';
    return '';
  }
  function catLabel(c) {
    return c ? catIconInline(c) + esc(c.name) : '—';
  }
  // shrink a picture to a square icon (center crop) and return it as a small JPEG data URL
  function makeIcon(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var S = 128, side = Math.min(img.naturalWidth, img.naturalHeight);
        if (!side) { URL.revokeObjectURL(url); reject(new Error('empty')); return; }
        var cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        var ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, S, S);
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
        URL.revokeObjectURL(url);
        resolve(cv.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }
  function save(msg) {
    return store.commit().then(function () {
      if (msg) toast(msg);
      render();
    }).catch(function (e) {
      alertBox('Couldn\'t save', String(e && e.message || e));
    });
  }
  function isStandalone() {
    return window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  }
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  // ---------- layers (sheets and action dialogs) ----------
  function openLayer(inner, cls) {
    var ov = document.createElement('div');
    ov.className = 'overlay';
    var box = document.createElement('div');
    box.className = cls;
    box.innerHTML = inner;
    ov.appendChild(box);
    $('#layers').appendChild(ov);
    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      ov.remove();
    }
    ov.addEventListener('click', function (ev) { if (ev.target === ov) close(); });
    return { el: box, close: close, overlay: ov };
  }
  function closeAllLayers() { $('#layers').innerHTML = ''; }

  // choices: [{label, value, style}] -> resolves value or null
  function choose(title, message, choices) {
    return new Promise(function (resolve) {
      var html = '<div class="group">' +
        (title || message ? '<div class="msg">' + (title ? '<b>' + esc(title) + '</b>' : '') + esc(message || '') + '</div>' : '') +
        choices.map(function (c, i) {
          return '<button data-i="' + i + '" class="' + (c.style || '') + (i === 0 && (title || message) ? ' after-msg' : '') + '">' + esc(c.label) + '</button>';
        }).join('') + '</div><div class="group"><button data-i="-1" class="bold">Cancel</button></div>';
      var L = openLayer(html, 'actions');
      L.overlay.addEventListener('click', function (ev) { if (ev.target === L.overlay) resolve(null); });
      $$('button', L.el).forEach(function (b) {
        b.addEventListener('click', function () {
          var i = +b.getAttribute('data-i');
          L.close();
          resolve(i < 0 ? null : choices[i].value);
        });
      });
    });
  }
  function confirmBox(title, message, okLabel, danger) {
    return choose(title, message, [{ label: okLabel || 'OK', value: true, style: danger ? 'danger' : '' }]).then(function (v) { return !!v; });
  }
  function alertBox(title, message) {
    return new Promise(function (resolve) {
      var L = openLayer('<div class="group"><div class="msg"><b>' + esc(title) + '</b>' + esc(message || '') +
        '</div><button class="bold after-msg">OK</button></div>', 'actions');
      $('button', L.el).addEventListener('click', function () { L.close(); resolve(); });
      L.overlay.addEventListener('click', function (ev) { if (ev.target === L.overlay) resolve(); });
    });
  }
  function askScope(verb) {
    return choose('Repeating entry', verb === 'delete' ? 'Which entries do you want to delete?' : 'Apply the change to which entries?', [
      { label: 'This entry only', value: 'one', style: verb === 'delete' ? 'danger' : '' },
      { label: 'This and following', value: 'following', style: verb === 'delete' ? 'danger' : '' },
      { label: 'All entries in the series', value: 'all', style: verb === 'delete' ? 'danger' : '' }
    ]);
  }

  // ---------- render dispatch ----------
  function render() {
    $$('#tabbar .tab[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === ui.tab);
    });
    var v = $('#view');
    if (ui.tab === 'summary') v.innerHTML = viewSummary();
    else if (ui.tab === 'history') v.innerHTML = viewHistory();
    else if (ui.tab === 'budgets') v.innerHTML = viewBudgets();
    else v.innerHTML = viewSettings();
  }

  function monthNav() {
    return '<div class="monthnav"><button data-act="month" data-d="-1" aria-label="Previous month">‹</button>' +
      '<span>' + esc(monthLabel(ui.month)) + '</span>' +
      '<button data-act="month" data-d="1" aria-label="Next month">›</button></div>';
  }

  // ---------- Summary ----------
  function viewSummary() {
    var s = store.monthSummary(ui.month);
    var h = '';
    if (isIOS() && !isStandalone() && !store.meta.hideInstall) {
      h += '<div class="banner"><div>To install, tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>.</div>' +
        '<button class="x" data-act="hide-install" aria-label="Dismiss">×</button></div>';
    }
    h += '<div class="topbar"><h1>Summary</h1>' + monthNav() + '</div>';
    h += '<div class="stats">' +
      '<div class="stat"><div class="k">Income</div><div class="v pos">' + money(s.income) + '</div></div>' +
      '<div class="stat"><div class="k">Expense</div><div class="v neg">' + money(s.expense) + '</div></div>' +
      '<div class="stat wide"><div class="k">Net</div><div class="v ' + (s.net < 0 ? 'neg' : '') + '">' + money(s.net, { sign: true }) + '</div></div>' +
      '</div>';

    // category chart
    h += '<div class="section-title">By category</div><div class="card">';
    h += '<div class="pad" style="padding-bottom:0"><div class="seg" data-seg="chart">' +
      '<button data-v="expense" class="' + (ui.chartType === 'expense' ? 'on' : '') + '">Expense</button>' +
      '<button data-v="income" class="' + (ui.chartType === 'income' ? 'on' : '') + '">Income</button></div></div>';
    var by = s.byCat[ui.chartType];
    var total = ui.chartType === 'expense' ? s.expense : s.income;
    var items = Object.keys(by).map(function (id) { return { cat: store.cat(id), amt: by[id] }; })
      .sort(function (a, b) { return b.amt - a.amt; });
    if (!items.length) {
      h += '<div class="empty">No ' + (ui.chartType === 'expense' ? 'expenses' : 'income') + ' this month.</div>';
    } else {
      var acc = 0;
      var segs = items.map(function (it) {
        var pct = total ? (it.amt / total) * 100 : 0;
        var seg = '<circle r="15.915" cx="18" cy="18" fill="none" stroke="' + catColor(it.cat) + '" stroke-width="5.2" ' +
          'stroke-dasharray="' + Math.max(pct - 0.4, 0.01).toFixed(3) + ' ' + (100 - Math.max(pct - 0.4, 0.01)).toFixed(3) + '" stroke-dashoffset="' + (-acc).toFixed(3) + '"/>';
        acc += pct;
        return seg;
      }).join('');
      h += '<div class="chart"><svg viewBox="-1 -1 38 38" role="img" aria-label="Category chart">' +
        '<circle r="15.915" cx="18" cy="18" fill="none" stroke="var(--track)" stroke-width="5.2"/>' + segs + '</svg>' +
        '<div class="legend">' + items.slice(0, 6).map(function (it) {
          return '<div class="li"><span class="sw" style="background:' + catColor(it.cat) + '"></span><span class="nm">' +
            esc(it.cat ? it.cat.name : '—') + '</span><span class="pc">' + Math.round(total ? it.amt / total * 100 : 0) + '%</span></div>';
        }).join('') + (items.length > 6 ? '<div class="li muted small">+' + (items.length - 6) + ' more</div>' : '') + '</div></div>';
      var notesOf = s.byNote[ui.chartType];
      h += '<div class="catlist">' + items.map(function (it) {
        var row = '<div class="row"><span class="sw" style="width:10px;height:10px;border-radius:3px;background:' + catColor(it.cat) + '"></span>' +
          '<div class="grow"><div class="title">' + catLabel(it.cat) + '</div></div>' +
          '<div class="amt">' + money(it.amt) + '</div></div>';
        var groups = notesOf[it.cat ? it.cat.id : null] || {};
        var keys = Object.keys(groups);
        // show the breakdown only when at least one entry has a note
        if (!keys.some(function (k) { return k; })) return '<div class="catblock">' + row + '</div>';
        keys.sort(function (a, b) { return (a ? 0 : 1) - (b ? 0 : 1) || groups[b].amount - groups[a].amount; });
        return '<div class="catblock">' + row + '<div class="notes">' + keys.map(function (k) {
          var g = groups[k];
          return '<div class="noteline"><span class="nn' + (k ? '' : ' muted') + '">• ' + esc(k || 'No note') + '</span>' +
            (g.count > 1 ? '<span class="nc">' + g.count + '×</span>' : '') + '<span class="na">' + money(g.amount) + '</span></div>';
        }).join('') + '</div></div>';
      }).join('') + '</div>';
    }
    h += '</div>';

    // budgets needing attention
    var alerts = store.budgetStatus(ui.month).filter(function (b) { return b.level === 'warn' || b.level === 'over'; });
    if (alerts.length) {
      h += '<div class="section-title">Budgets to watch</div><div class="card">' + alerts.map(budgetRow).join('') + '</div>';
    }

    // balances
    var bal = store.balances();
    var methods = store.methodsSorted();
    var net = methods.reduce(function (a, m) { return a + (bal[m.id] || 0); }, 0);
    h += '<div class="section-title">Balances today</div><div class="card">' + methods.map(function (m) {
      var b = bal[m.id] || 0;
      var label = m.kind === 'card' ? (b <= 0 ? 'Owed ' + money(-b) : 'Credit ' + money(b)) : money(b);
      return '<div class="row"><div class="grow"><div class="title">' + esc(m.name) + '</div>' +
        (m.name === C.KIND_LABEL[m.kind] ? '' : '<div class="sub">' + esc(C.KIND_LABEL[m.kind]) + '</div>') + '</div><div class="amt ' + (m.kind === 'card' && b < 0 ? 'neg' : b < 0 ? 'neg' : '') + '">' + label + '</div></div>';
    }).join('') + '<div class="row"><div class="grow"><div class="title"><b>Total</b></div><div class="sub">Cash and bank minus card debt</div></div>' +
      '<div class="amt ' + (net < 0 ? 'neg' : '') + '">' + money(net) + '</div></div></div>';
    return h;
  }

  // ---------- History ----------
  function entryRow(e) {
    var c = store.cat(e.categoryId), m = store.method(e.methodId), t = store.method(e.toMethodId);
    var title, sub, amtCls, amt, dot;
    if (e.type === 'transfer') {
      title = C.TYPE_LABEL.transfer;
      sub = (m ? m.name : '?') + ' → ' + (t ? t.name : '?');
      amt = money(e.amount);
      amtCls = 'muted';
      dot = '<span class="dot" style="background:#8e8e93">⇄</span>';
    } else {
      title = c ? c.name : '—';
      sub = (m ? m.name : '?');
      amt = money(e.type === 'income' ? e.amount : -e.amount, { sign: true });
      amtCls = e.type === 'income' ? 'pos' : '';
      dot = catDot(c);
    }
    if (e.note) sub += ' · ' + e.note;
    return '<button class="row" data-act="edit-entry" data-id="' + esc(e.id) + '">' + dot +
      '<div class="grow"><div class="title">' + esc(title) + (e.recurringId ? ' <span class="badge">↻</span>' : '') + '</div>' +
      '<div class="sub">' + esc(sub) + '</div></div><div class="amt ' + amtCls + '">' + amt + '</div></button>';
  }

  function viewHistory() {
    var h = '<div class="topbar"><h1>History</h1>' + monthNav() + '</div>';
    h += '<input id="q" class="search" type="search" placeholder="Search" value="' + esc(ui.q) + '" autocomplete="off">';
    h += '<div class="chips" style="margin-bottom:4px">' + ['all', 'expense', 'income', 'transfer'].map(function (t) {
      return '<button class="chip ' + (ui.filter === t ? 'on' : '') + '" data-act="filter" data-v="' + t + '">' + (t === 'all' ? 'All' : C.TYPE_LABEL[t]) + '</button>';
    }).join('') + '</div>';
    if (ui.filter !== 'transfer') {
      var cats = ui.filter === 'all' ? store.catsOf('expense').concat(store.catsOf('income')) : store.catsOf(ui.filter);
      h += '<div class="chips" style="margin-bottom:4px"><button class="chip ' + (!ui.cat ? 'on' : '') + '" data-act="catfilter" data-v="">All categories</button>' +
        cats.map(function (c) {
          return '<button class="chip ' + (ui.cat === c.id ? 'on' : '') + '" data-act="catfilter" data-v="' + esc(c.id) + '">' + catLabel(c) + '</button>';
        }).join('') + '</div>';
    }
    return h + '<div id="hist-list">' + historyList() + '</div>';
  }

  function dateGroups(items) {
    var h = '', groups = [];
    items.forEach(function (e) {
      var g = groups[groups.length - 1];
      if (!g || g.date !== e.date) groups.push(g = { date: e.date, items: [] });
      g.items.push(e);
    });
    groups.forEach(function (g) {
      var net = g.items.reduce(function (a, e) { return a + (e.type === 'income' ? e.amount : e.type === 'expense' ? -e.amount : 0); }, 0);
      h += '<div class="datehead"><span>' + esc(dayLabel(g.date)) + '</span><span>' + (net ? money(net, { sign: true }) : '') + '</span></div>';
      h += '<div class="card list">' + g.items.map(swipeRow).join('') + '</div>';
    });
    return h;
  }

  // History row with swipe actions: swipe right shows Duplicate, swipe left shows Delete (a tap opens Edit)
  function swipeRow(e) {
    return '<div class="swipe" data-id="' + esc(e.id) + '">' +
      '<div class="sw-left"><button data-act="sw-dup" class="sw-dup">Duplicate</button></div>' +
      '<div class="sw-right"><button data-act="sw-del" class="sw-del">Delete</button></div>' +
      entryRow(e).replace('class="row"', 'class="row fg"') + '</div>';
  }

  var SW_LEFT = 100, SW_RIGHT = 88;
  var swipe = { el: null, open: null };
  function setX(el, x, anim) {
    el.style.transition = anim ? 'transform .2s ease' : 'none';
    el.style.transform = x ? 'translateX(' + x + 'px)' : '';
    var box = el.parentNode;
    box.classList.toggle('show-left', x > 0);
    box.classList.toggle('show-right', x < 0);
  }
  function closeSwipe(except) {
    $$('#view .swipe .fg').forEach(function (fg) { if (fg !== except && fg.style.transform) setX(fg, 0, true); });
    if (!except) swipe.open = null;
  }
  function bindSwipe() {
    var v = $('#view');
    var st = null;
    v.addEventListener('pointerdown', function (ev) {
      var fg = ev.target.closest('.swipe .fg');
      if (!fg || ev.pointerType === 'mouse' && ev.button !== 0) { if (!ev.target.closest('.swipe')) closeSwipe(); return; }
      var m = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(fg.style.transform || '');
      st = { fg: fg, x0: ev.clientX, y0: ev.clientY, base: m ? +m[1] : 0, dx: 0, horiz: null, id: ev.pointerId };
    });
    v.addEventListener('pointermove', function (ev) {
      if (!st || ev.pointerId !== st.id) return;
      var dx = ev.clientX - st.x0, dy = ev.clientY - st.y0;
      if (st.horiz === null) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        st.horiz = Math.abs(dx) > Math.abs(dy);
        if (st.horiz) { closeSwipe(st.fg); try { st.fg.setPointerCapture(ev.pointerId); } catch (e) {} }
      }
      if (!st.horiz) return;
      st.dx = dx;
      var x = Math.max(-SW_RIGHT - 30, Math.min(SW_LEFT + 30, st.base + dx));
      setX(st.fg, x, false);
    });
    function end(ev) {
      if (!st || ev.pointerId !== st.id) return;
      var s0 = st;
      st = null;
      if (!s0.horiz) return;
      swipe.justSwiped = Date.now();
      var x = s0.base + s0.dx;
      var target = x > 50 ? SW_LEFT : x < -50 ? -SW_RIGHT : 0;
      setX(s0.fg, target, true);
      swipe.open = target ? s0.fg : null;
    }
    v.addEventListener('pointerup', end);
    v.addEventListener('pointercancel', end);
  }

  // entries split into upcoming (nearest first) and today-and-earlier (newest first)
  function splitByToday(list) {
    var today = C.todayStr();
    return {
      up: list.filter(function (e) { return e.date > today; }).reverse(),
      past: list.filter(function (e) { return e.date <= today; })
    };
  }

  function historyList() {
    var h = '';
    var searching = !!ui.q.trim();
    var list = searching ? store.search(ui.q, ui.filter) : store.monthEntries(ui.month, ui.filter);
    if (ui.cat) list = list.filter(function (e) { return e.categoryId === ui.cat; });
    if (searching) h += '<p class="note" style="margin-top:4px">Results from all months</p>';
    else {
      var inc = 0, exp = 0;
      list.forEach(function (e) { if (e.type === 'income') inc += e.amount; else if (e.type === 'expense') exp += e.amount; });
      h += '<div class="monthsum"><span>Income <b class="pos">' + money(inc) + '</b></span><span>Expense <b class="neg">' + money(exp) + '</b></span></div>';
    }
    if (!list.length) {
      return h + '<div class="empty">' + (searching ? 'No entries match your search.' :
        store.entries.length ? 'No entries in ' + esc(monthLabel(ui.month)) + '.' : 'No entries yet. Tap + to add one.') + '</div>';
    }
    var parts = splitByToday(list);
    var up = parts.up, past = parts.past;
    if (up.length) {
      // when searching across months, show the nearest few; in a month view, show them all
      var collapse = searching && up.length > 3 && !ui.upAll;
      h += '<div class="section-title" style="margin-top:12px">Upcoming (' + up.length + ')</div>';
      h += dateGroups(collapse ? up.slice(0, 3) : up);
      if (searching && up.length > 3) {
        h += '<div style="margin-top:10px"><button class="btn secondary" data-act="up-all">' +
          (ui.upAll ? 'Show fewer upcoming' : 'Show all upcoming (' + up.length + ')') + '</button></div>';
      }
      if (past.length) h += '<div class="section-title">Today and earlier</div>';
    }
    var shown = past.slice(0, ui.limit);
    h += dateGroups(shown);
    if (past.length > shown.length) {
      h += '<div style="margin-top:14px"><button class="btn secondary" data-act="more">Show more (' + (past.length - shown.length) + ')</button></div>';
    }
    return h;
  }

  // ---------- Budgets ----------
  function budgetRow(b) {
    var pct = Math.min(b.pct, 1) * 100;
    var left = b.budget - b.spent;
    return '<div class="budget"><div class="top"><b>' + catLabel(b.cat) + '</b><span class="' + (b.level === 'over' ? 'lvl-over' : b.level === 'warn' ? 'lvl-warn' : '') + '">' +
      money(b.spent) + ' <span class="muted">/ ' + money(b.budget) + '</span></span></div>' +
      '<div class="bar ' + b.level + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span>' + Math.round(b.pct * 100) + '% used</span><span class="' + (left < 0 ? 'lvl-over' : '') + '">' +
      (left < 0 ? money(-left) + ' over' : money(left) + ' left') + '</span></div></div>';
  }

  function viewBudgets() {
    var h = '<div class="topbar"><h1>Budgets</h1>' + monthNav() + '</div>';
    var st = store.budgetStatus(ui.month);
    var withB = st.filter(function (b) { return b.budget; });
    var without = st.filter(function (b) { return !b.budget && b.spent; });
    if (!withB.length) {
      h += '<div class="card"><div class="empty">No budgets yet. Set a monthly budget for any expense category.</div></div>';
    } else {
      var tb = withB.reduce(function (a, b) { return a + b.budget; }, 0);
      var ts = withB.reduce(function (a, b) { return a + b.spent; }, 0);
      var tp = tb ? ts / tb : 0;
      var lvl = tp > 1 ? 'over' : tp >= 0.8 ? 'warn' : 'ok';
      h += '<div class="card">' + budgetRow({ cat: { name: 'All budgets' }, spent: C.round2(ts), budget: C.round2(tb), pct: tp, level: lvl }) + '</div>';
      h += '<div class="section-title">Categories</div><div class="card">' + withB.map(budgetRow).join('') + '</div>';
    }
    if (without.length) {
      h += '<div class="section-title">Spending without a budget</div><div class="card">' + without.map(function (b) {
        return '<div class="row"><div class="grow"><div class="title">' + catLabel(b.cat) + '</div></div><div class="amt">' + money(b.spent) + '</div></div>';
      }).join('') + '</div>';
    }
    h += '<div style="margin-top:18px"><button class="btn" data-act="edit-budgets">Set budgets</button></div>';
    h += '<p class="note">The same budget applies every month. The bar turns yellow at 80% and red when you go over.</p>';
    return h;
  }

  function openBudgetSheet() {
    var cats = store.catsOf('expense');
    var html = '<div class="sheethead"><button class="cancel">Cancel</button><h2>Monthly budgets</h2><button class="save">Save</button></div>' +
      '<div class="card">' + cats.map(function (c) {
        return '<div class="field"><label>' + catLabel(c) + '</label><input inputmode="decimal" data-cat="' + esc(c.id) + '" placeholder="No budget" value="' +
          (c.budget ? esc(c.budget) : '') + '"></div>';
      }).join('') + '</div><p class="note">Leave a field empty for no budget.</p>';
    var L = openLayer(html, 'sheet');
    $('.cancel', L.el).onclick = L.close;
    $('.save', L.el).onclick = function () {
      $$('input[data-cat]', L.el).forEach(function (inp) { store.setBudget(inp.getAttribute('data-cat'), parseAmount(inp.value)); });
      L.close();
      save('Budgets saved');
    };
  }

  // ---------- Settings ----------
  function viewSettings() {
    if (ui.page === 'methods') return pageMethods();
    if (ui.page === 'categories') return pageCategories();
    if (ui.page === 'recurring') return pageRecurring();
    if (ui.page === 'export') return pageExport();
    if (ui.page === 'backup') return pageBackup();
    var last = store.meta.lastBackup;
    var lastTxt = last ? 'Last backup ' + shortDate(last.slice(0, 10)) : 'Never backed up';
    function link(page, title, sub) {
      return '<button class="row" data-act="page" data-v="' + page + '"><div class="grow"><div class="title">' + title + '</div>' +
        (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div><span class="chev">›</span></button>';
    }
    var activeRules = store.recurring.filter(function (r) { return !r.endDate || r.endDate >= C.todayStr(); }).length;
    return '<div class="topbar"><h1>Settings</h1></div>' +
      '<div class="card">' +
      link('methods', 'Payment methods', store.methods.length + ' method' + (store.methods.length === 1 ? '' : 's')) +
      link('categories', 'Categories', store.categories.length + ' categories') +
      link('recurring', 'Recurring', activeRules + ' active') +
      '</div><div class="section-title">Data</div><div class="card">' +
      link('export', 'Export', 'Excel or CSV by date range') +
      link('backup', 'Backup & restore', lastTxt) +
      '</div><p class="note">Your data is stored only on this iPhone. Make a backup now and then, because deleting the app or changing phones without a backup loses the data.</p>';
  }

  function subTop(title, extra) {
    return '<div class="topbar"><button class="back" data-act="page" data-v="">‹ Settings</button>' + (extra || '') + '</div>' +
      '<div class="topbar" style="margin-top:0"><h1>' + esc(title) + '</h1></div>';
  }

  function pageMethods() {
    var bal = store.balances();
    var h = subTop('Payment methods');
    h += '<div class="card">' + store.methodsSorted().map(function (m) {
      var b = bal[m.id] || 0;
      var label = m.kind === 'card' ? (b <= 0 ? 'Owed ' + money(-b) : 'Credit ' + money(b)) : money(b);
      return '<button class="row" data-act="edit-method" data-id="' + esc(m.id) + '"><div class="grow"><div class="title">' + esc(m.name) + '</div>' +
        '<div class="sub">' + esc(C.KIND_LABEL[m.kind]) + '</div></div><div class="amt">' + label + '</div><span class="chev">›</span></button>';
    }).join('') + '</div>';
    h += '<div style="margin-top:14px"><button class="btn" data-act="add-method">Add payment method</button></div>';
    h += '<p class="note">For a credit card, the balance shows how much you owe. Card spending counts as an expense when you pay. Paying the card from a bank account is a transfer.</p>';
    return h;
  }

  function openMethodSheet(m) {
    var isNew = !m;
    m = m ? Object.assign({}, m) : { name: '', kind: 'bank', opening: 0 };
    function body() {
      return '<div class="sheethead"><button class="cancel">Cancel</button><h2>' + (isNew ? 'New payment method' : 'Edit payment method') + '</h2><button class="save">Save</button></div>' +
        '<div class="card"><div class="field"><label>Name</label><input id="m-name" placeholder="e.g. KBank" value="' + esc(m.name) + '"></div>' +
        '<div class="field"><label>Kind</label><select id="m-kind">' + ['cash', 'bank', 'card'].map(function (k) {
          return '<option value="' + k + '"' + (m.kind === k ? ' selected' : '') + '>' + C.KIND_LABEL[k] + '</option>';
        }).join('') + '</select></div>' +
        '<div class="field"><label id="m-open-l">' + (m.kind === 'card' ? 'Owed at start' : 'Opening balance') + '</label><input id="m-open" inputmode="decimal" value="' +
        (m.opening ? esc(m.opening) : '') + '" placeholder="0"></div></div>' +
        '<div class="err" id="m-err"></div>' +
        (isNew ? '' : '<div style="margin-top:20px"><button class="btn danger" id="m-del">Delete payment method</button></div>');
    }
    var L = openLayer(body(), 'sheet');
    $('#m-kind', L.el).onchange = function () {
      $('#m-open-l', L.el).textContent = this.value === 'card' ? 'Owed at start' : 'Opening balance';
    };
    $('.cancel', L.el).onclick = L.close;
    $('.save', L.el).onclick = function () {
      m.name = $('#m-name', L.el).value;
      m.kind = $('#m-kind', L.el).value;
      m.opening = parseAmount($('#m-open', L.el).value);
      if (!m.name.trim()) { $('#m-err', L.el).textContent = 'Enter a name.'; return; }
      store.saveMethod(m);
      L.close();
      save('Saved');
    };
    var del = $('#m-del', L.el);
    if (del) del.onclick = function () {
      confirmBox('Delete ' + m.name + '?', '', 'Delete', true).then(function (ok) {
        if (!ok) return;
        var err = store.deleteMethod(m.id);
        if (err) { alertBox('Can\'t delete', err); return; }
        L.close();
        save('Deleted');
      });
    };
  }

  function pageCategories() {
    var h = subTop('Categories');
    h += '<div class="seg" data-seg="cattype" style="margin-bottom:12px">' +
      '<button data-v="expense" class="' + (ui.catType === 'expense' ? 'on' : '') + '">Expense</button>' +
      '<button data-v="income" class="' + (ui.catType === 'income' ? 'on' : '') + '">Income</button></div>';
    var cats = store.catsOf(ui.catType);
    h += '<div class="card">' + cats.map(function (c, i) {
      return '<div class="row">' + catDot(c) +
        '<button class="grow linkbtn" style="text-align:left;color:var(--text)" data-act="edit-cat" data-id="' + esc(c.id) + '">' + esc(c.name) + '</button>' +
        '<button class="linkbtn" data-act="move-cat" data-id="' + esc(c.id) + '" data-d="-1" aria-label="Move up"' + (i === 0 ? ' disabled style="opacity:.3"' : '') + '>↑</button>' +
        '<button class="linkbtn" data-act="move-cat" data-id="' + esc(c.id) + '" data-d="1" aria-label="Move down"' + (i === cats.length - 1 ? ' disabled style="opacity:.3"' : '') + '>↓</button></div>';
    }).join('') + '</div>';
    h += '<div style="margin-top:14px"><button class="btn" data-act="add-cat">Add category</button></div>';
    h += '<p class="note">Tap a name to change its icon, rename it or delete it. Entries in a deleted category move to อื่นๆ.</p>';
    return h;
  }

  function openCategorySheet(c) {
    var isNew = !c;
    c = c ? Object.assign({}, c) : { name: '', type: ui.catType, icon: '' };
    var icon = c.icon || '';
    var image = c.image && C.isIconImage(c.image) ? c.image : '';
    var html = '<div class="sheethead"><button class="cancel">Cancel</button><h2>' + (isNew ? 'New category' : 'Edit category') + '</h2><button class="save">Save</button></div>' +
      '<div class="iconhead"><span id="c-prev"></span></div>' +
      '<div class="card"><div class="field"><label>Name</label><input id="c-name" value="' + esc(c.name) + '" placeholder="Category name"></div>' +
      '<div class="field"><label>Type</label><input disabled value="' + esc(C.TYPE_LABEL[c.type]) + '"></div>' +
      '<div class="field"><label>Own emoji</label><input id="c-emoji" placeholder="Type one" maxlength="16" value=""></div></div>' +
      '<div class="card"><button class="row" id="c-photo"><div class="grow"><div class="title" style="color:var(--accent)">Use a picture…</div>' +
      '<div class="sub">From Photos or Files. It is shrunk to icon size.</div></div></button>' +
      '<button class="row" id="c-photo-x"><div class="grow"><div class="title" style="color:var(--red)">Remove picture</div></div></button></div>' +
      '<input type="file" id="c-file" accept="image/*" hidden>' +
      '<div class="section-title" style="margin-top:4px">Icon</div><div class="iconpick">' +
      '<button data-icon="" class="none">None</button>' +
      ICON_CHOICES.map(function (e) { return '<button data-icon="' + esc(e) + '">' + esc(e) + '</button>'; }).join('') + '</div>' +
      '<div class="err" id="c-err"></div>' +
      (isNew ? '' : '<div style="margin-top:20px"><button class="btn danger" id="c-del">Delete category</button></div>');
    var L = openLayer(html, 'sheet');
    function preview() {
      var name = $('#c-name', L.el).value.trim() || c.name || '?';
      var fake = Object.assign({}, isNew ? { type: c.type } : store.cat(c.id), { name: name, icon: icon, image: image });
      if (isNew) fake.id = '__new';
      $('#c-prev', L.el).innerHTML = catDot(isNew ? Object.assign(fake, { type: c.type }) : fake);
      $$('[data-icon]', L.el).forEach(function (b) { b.classList.toggle('on', !image && b.getAttribute('data-icon') === icon); });
      $('#c-photo-x', L.el).style.display = image ? '' : 'none';
    }
    function firstGlyph(str) {
      str = (str || '').trim();
      if (!str) return '';
      if (typeof Intl !== 'undefined' && Intl.Segmenter) {
        var it = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str)[Symbol.iterator]().next();
        return it.value ? it.value.segment : '';
      }
      return Array.from(str).slice(0, 2).join('');
    }
    $$('[data-icon]', L.el).forEach(function (b) {
      b.onclick = function () { icon = b.getAttribute('data-icon'); image = ''; $('#c-emoji', L.el).value = ''; preview(); };
    });
    $('#c-emoji', L.el).addEventListener('input', function () { var g = firstGlyph(this.value); if (g) { icon = g; image = ''; preview(); } });
    $('#c-photo', L.el).onclick = function () { $('#c-file', L.el).click(); };
    $('#c-photo-x', L.el).onclick = function () { image = ''; preview(); };
    $('#c-file', L.el).onchange = function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      makeIcon(f).then(function (data) { image = data; preview(); })
        .catch(function () { $('#c-err', L.el).textContent = 'That picture couldn\'t be opened. Try another one.'; });
    };
    $('#c-name', L.el).addEventListener('input', preview);
    preview();
    $('.cancel', L.el).onclick = L.close;
    $('.save', L.el).onclick = function () {
      var name = $('#c-name', L.el).value.trim();
      if (!name) { $('#c-err', L.el).textContent = 'Enter a name.'; return; }
      var dup = store.catsOf(c.type).some(function (x) { return x.name === name && x.id !== c.id; });
      if (dup) { $('#c-err', L.el).textContent = 'That category already exists.'; return; }
      var pic = image || undefined;
      if (isNew) store.saveCategory({ name: name, type: c.type, icon: icon, image: pic });
      else {
        var real = store.cat(c.id);
        Object.assign(real, { name: name, icon: icon });
        if (pic) real.image = pic; else delete real.image;
        store.saveCategory(real);
      }
      L.close();
      save('Saved');
    };
    var del = $('#c-del', L.el);
    if (del) del.onclick = function () {
      var n = store.categoryUsage(c.id);
      confirmBox('Delete ' + c.name + '?', n ? n + ' item(s) will move to อื่นๆ.' : '', 'Delete', true).then(function (ok) {
        if (!ok) return;
        var err = store.deleteCategory(c.id);
        if (err) { alertBox('Can\'t delete', err); return; }
        L.close();
        save('Deleted');
      });
    };
  }

  function pageRecurring() {
    var h = subTop('Recurring');
    var today = C.todayStr();
    var rules = store.recurring.slice().sort(function (a, b) {
      var ae = a.endDate && a.endDate < today, be = b.endDate && b.endDate < today;
      if (ae !== be) return ae ? 1 : -1;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    if (!rules.length) {
      h += '<div class="card"><div class="empty">No recurring entries. Add an entry and choose a Repeat option.</div></div>';
      return h;
    }
    h += '<div class="card">' + rules.map(function (r) {
      var c = store.cat(r.categoryId), m = store.method(r.methodId), t = store.method(r.toMethodId);
      var title = r.type === 'transfer' ? C.TYPE_LABEL.transfer + ' ' + (m ? m.name : '?') + ' → ' + (t ? t.name : '?') : (c ? c.name : '—');
      var ended = r.endDate && r.endDate < today;
      var next = C.nextOccurrence(r, today);
      var sub = C.FREQ_LABEL[r.freq] + (ended ? ' · Ended ' + shortDate(r.endDate) : next ? ' · Next ' + shortDate(next) : '') + (r.note ? ' · ' + r.note : '');
      var amt = r.type === 'income' ? money(r.amount, { sign: true }) : r.type === 'expense' ? money(-r.amount, { sign: true }) : money(r.amount);
      return '<button class="row" data-act="edit-rule" data-id="' + esc(r.id) + '"' + (ended ? ' style="opacity:.55"' : '') + '><div class="grow"><div class="title">' + esc(title) + '</div>' +
        '<div class="sub">' + esc(sub) + '</div></div><div class="amt ' + (r.type === 'income' ? 'pos' : '') + '">' + amt + '</div><span class="chev">›</span></button>';
    }).join('') + '</div><p class="note">Every entry up to the End date is already in History (or up to Dec 31 of this year when there is no End date), so you can edit or delete an upcoming one early. Editing here changes the whole series.</p>';
    return h;
  }

  function pageExport() {
    var t = C.todayStr();
    var from = ui.exFrom || t.slice(0, 8) + '01';
    var to = ui.exTo || t;
    var fmt = ui.exFmt || 'xlsx';
    var n = store.exportRows(from, to).length;
    var h = subTop('Export');
    h += '<div class="card"><div class="field"><label>From</label><input type="date" id="ex-from" value="' + from + '"></div>' +
      '<div class="field"><label>To</label><input type="date" id="ex-to" value="' + to + '"></div>' +
      '<div class="field"><label>Format</label><div class="seg" data-seg="exfmt" style="flex:1">' +
      '<button data-v="xlsx" class="' + (fmt === 'xlsx' ? 'on' : '') + '">Excel</button><button data-v="csv" class="' + (fmt === 'csv' ? 'on' : '') + '">CSV</button></div></div></div>';
    h += '<p class="note">' + n + ' entr' + (n === 1 ? 'y' : 'ies') + ' in this range. Columns: Date, Type, Category, Payment method, Amount, Note.</p>';
    h += '<div style="margin-top:14px"><button class="btn" data-act="do-export"' + (n ? '' : ' disabled style="opacity:.5"') + '>Export</button></div>';
    h += '<p class="note">On iPhone, choose <b>Save to Files</b> in the share sheet.</p>';
    return h;
  }

  function pageBackup() {
    var last = store.meta.lastBackup;
    var h = subTop('Backup & restore');
    h += '<div class="card pad"><div class="title">Back up</div><div class="sub muted small" style="margin-top:4px">One file with all entries, categories, payment methods, budgets and recurring entries. ' +
      (last ? 'Last backup: ' + esc(shortDate(last.slice(0, 10))) + '.' : 'You haven\'t made a backup yet.') + '</div>' +
      '<div style="margin-top:12px"><button class="btn" data-act="do-backup">Back up now</button></div></div>';
    h += '<div class="card pad"><div class="title">Restore</div><div class="sub muted small" style="margin-top:4px">Replaces everything in the app with the data in a backup file.</div>' +
      '<div style="margin-top:12px"><button class="btn secondary" data-act="do-restore">Restore from backup…</button></div>' +
      '<input type="file" id="restore-file" hidden></div>';
    h += '<p class="note">On iPhone, choose <b>Save to Files</b> and pick iCloud Drive to keep the backup off the phone.</p>';
    return h;
  }

  // ---------- file delivery ----------
  function deliver(data, name, type) {
    var blob = new Blob([data], { type: type });
    var file = null;
    try { file = new File([blob], name, { type: type }); } catch (e) { file = null; }
    var touch = navigator.maxTouchPoints > 0;
    if (file && touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file] }).then(function () { return true; }).catch(function (err) {
        if (err && err.name === 'AbortError') return false;
        download(blob, name);
        return true;
      });
    }
    download(blob, name);
    return Promise.resolve(true);
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
  }

  function doExport() {
    var from = $('#ex-from').value, to = $('#ex-to').value;
    if (!from || !to || from > to) { alertBox('Check the dates', 'The From date must be on or before the To date.'); return; }
    var rows = store.exportRows(from, to);
    var fmt = ui.exFmt || 'xlsx';
    var base = 'money-' + from + '_to_' + to;
    if (fmt === 'csv') deliver(C.toCSV(rows), base + '.csv', 'text/csv');
    else deliver(C.toXLSX(rows), base + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  function doBackup() {
    var obj = store.backupObject();
    var name = 'money-backup-' + C.todayStr() + '.json';
    deliver(JSON.stringify(obj), name, 'application/json').then(function (done) {
      if (!done) return;
      store.setMeta('lastBackup', C.todayStr());
      save('Backup created');
    });
  }

  function doRestore(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var obj;
      try { obj = JSON.parse(reader.result); } catch (e) { alertBox('Can\'t restore', 'This file isn\'t a valid backup.'); return; }
      var err = C.checkBackup(obj);
      if (err) { alertBox('Can\'t restore', err); return; }
      var when = obj.exportedAt ? ' made on ' + shortDate(obj.exportedAt.slice(0, 10)) : '';
      confirmBox('Replace all data?', 'Everything in the app will be replaced by this backup' + when + ' (' + obj.entries.length + ' entries).', 'Replace', true)
        .then(function (ok) {
          if (!ok) return;
          store.restore(obj).then(function (e2) {
            if (e2) { alertBox('Can\'t restore', e2); return; }
            toast('Restored');
            render();
          });
        });
    };
    reader.readAsText(file);
  }

  // ---------- entry form ----------
  // opts: { entry } | { rule } | {}
  function openEntryForm(opts) {
    opts = opts || {};
    var e = opts.entry, rule = opts.rule, copy = opts.copyOf;
    var seriesRule = e && e.recurringId ? store.rule(e.recurringId) : rule || null;
    var mode = rule ? 'rule' : e ? 'edit' : 'new';
    var src = rule || e;
    var lastM = store.meta.lastMethod || {};
    var f = copy ? {
      type: copy.type, amount: copy.amount, categoryId: copy.categoryId, methodId: copy.methodId, toMethodId: copy.toMethodId,
      date: C.todayStr(), note: copy.note || '', freq: 'none', endDate: ''
    } : src ? {
      type: src.type, amount: src.amount, categoryId: src.categoryId, methodId: src.methodId, toMethodId: src.toMethodId,
      date: rule ? rule.startDate : e.date, note: src.note || '',
      freq: seriesRule ? seriesRule.freq : 'none', endDate: seriesRule ? (seriesRule.endDate || '') : ''
    } : {
      type: 'expense', amount: '', categoryId: null, methodId: null, toMethodId: null,
      date: C.todayStr(), note: '', freq: 'none', endDate: ''
    };
    function defaultMethod(type) {
      var ms = store.methodsSorted();
      var id = lastM[type];
      if (id && store.method(id)) return id;
      return ms.length ? ms[0].id : null;
    }
    if (!f.methodId) f.methodId = defaultMethod(f.type);

    var title = copy ? 'Duplicate entry' : mode === 'new' ? 'New entry' : mode === 'rule' ? 'Edit series' : 'Edit entry';
    var L = openLayer('', 'sheet');

    function methodOptions(sel, placeholder) {
      return (sel ? '' : '<option value="" selected disabled>' + placeholder + '</option>') + store.methodsSorted().map(function (m) {
        return '<option value="' + esc(m.id) + '"' + (m.id === sel ? ' selected' : '') + '>' + esc(m.name) + '</option>';
      }).join('');
    }

    function draw() {
      var cats = f.type === 'transfer' ? [] : store.catsOf(f.type);
      var h = '<div class="sheethead"><button class="cancel">Cancel</button><h2>' + title + '</h2><button class="save">Save</button></div>';
      h += '<div class="seg type" data-seg="type">' + ['expense', 'income', 'transfer'].map(function (t) {
        return '<button data-v="' + t + '" class="' + (f.type === t ? 'on' : '') + '">' + C.TYPE_LABEL[t] + '</button>';
      }).join('') + '</div>';
      h += '<div class="amount-wrap"><span class="cur">฿</span><input id="f-amount" inputmode="decimal" placeholder="0" aria-label="Amount" value="' + esc(f.amount === '' ? '' : f.amount) + '"></div>';
      if (f.type !== 'transfer') {
        h += '<div class="section-title" style="margin-top:4px">Category</div><div class="catgrid">' + cats.map(function (c) {
          return '<button data-cat="' + esc(c.id) + '" class="' + (f.categoryId === c.id ? 'on' : '') + '">' + (c.image && C.isIconImage(c.image) ? '<img class="ci-img" src="' + esc(c.image) + '" alt="">' : c.icon ? '<span class="ci">' + esc(c.icon) + '</span>' : '') + '<span>' + esc(c.name) + '</span></button>';
        }).join('') + '</div>';
      }
      h += '<div class="card" style="margin-top:16px">';
      if (f.type === 'transfer') {
        h += '<div class="field"><label>From</label><select id="f-method">' + methodOptions(f.methodId, 'Choose') + '</select></div>';
        h += '<div class="field"><label>To</label><select id="f-to">' + methodOptions(f.toMethodId, 'Choose') + '</select></div>';
      } else {
        h += '<div class="field"><label>Payment method</label><select id="f-method">' + methodOptions(f.methodId, 'Choose') + '</select></div>';
      }
      h += '<div class="field"><label>' + (mode === 'rule' ? 'Start date' : 'Date') + '</label><input type="date" id="f-date" value="' + esc(f.date) + '"></div>';
      h += '<div class="field"><label>Note</label><input id="f-note" placeholder="Optional" value="' + esc(f.note) + '"></div>';
      h += '</div>';
      // repeat
      var freqs = seriesRule ? ['daily', 'weekly', 'monthly', 'yearly'] : ['none', 'daily', 'weekly', 'monthly', 'yearly'];
      h += '<div class="card"><div class="field"><label>Repeat</label><select id="f-freq">' + freqs.map(function (q) {
        return '<option value="' + q + '"' + (f.freq === q ? ' selected' : '') + '>' + (q === 'none' ? 'Never' : C.FREQ_LABEL[q]) + '</option>';
      }).join('') + '</select></div>';
      if (f.freq !== 'none') {
        h += '<div class="field"><label>End date</label><input type="date" id="f-end" value="' + esc(f.endDate) + '"></div>';
      }
      h += '</div>';
      if (f.freq !== 'none') {
        h += '<p class="note">' + (mode === 'new'
          ? 'All entries up to the End date are added as soon as you save. With no End date, entries up to Dec 31 of this year are added, and the next year\'s are added when it starts.'
          : seriesRule ? 'Changes to Repeat and End date apply when you choose “This and following” or “All entries”.' : 'This entry becomes the first of a repeating series.') + '</p>';
      }
      h += '<div class="err" id="f-err"></div>';
      if (mode !== 'new') {
        h += '<div style="margin-top:18px"><button class="btn danger" id="f-del">' + (mode === 'rule' ? 'Delete series' : 'Delete entry') + '</button></div>';
      }
      L.el.innerHTML = h;
      bind();
    }

    function readInputs() {
      var a = $('#f-amount', L.el); if (a) f.amount = a.value;
      var m = $('#f-method', L.el); if (m) f.methodId = m.value || null;
      var t = $('#f-to', L.el); if (t) f.toMethodId = t.value || null;
      var d = $('#f-date', L.el); if (d) f.date = d.value;
      var n = $('#f-note', L.el); if (n) f.note = n.value;
      var q = $('#f-freq', L.el); if (q) f.freq = q.value;
      var en = $('#f-end', L.el); if (en) f.endDate = en.value;
    }

    function fitAmount() {
      var a = $('#f-amount', L.el);
      if (a) a.style.width = (Math.max((a.value || a.placeholder).length, 1) + 0.5) + 'ch';
    }

    function bind() {
      fitAmount();
      $('#f-amount', L.el).addEventListener('input', fitAmount);
      $('.cancel', L.el).onclick = L.close;
      $$('[data-seg="type"] button', L.el).forEach(function (b) {
        b.onclick = function () {
          readInputs();
          var t = b.getAttribute('data-v');
          if (t === f.type) return;
          f.type = t;
          var c = store.cat(f.categoryId);
          if (!c || c.type !== t) f.categoryId = null;
          if (t !== 'transfer' && !src) f.methodId = defaultMethod(t);
          draw();
        };
      });
      $$('[data-cat]', L.el).forEach(function (b) {
        b.onclick = function () {
          f.categoryId = b.getAttribute('data-cat');
          $$('[data-cat]', L.el).forEach(function (x) { x.classList.toggle('on', x === b); });
        };
      });
      $('#f-freq', L.el).onchange = function () { readInputs(); draw(); };
      $('.save', L.el).onclick = onSave;
      var del = $('#f-del', L.el);
      if (del) del.onclick = onDelete;
    }

    function values() {
      return {
        type: f.type, amount: parseAmount(f.amount), categoryId: f.categoryId, methodId: f.methodId,
        toMethodId: f.toMethodId, date: f.date, note: f.note, freq: f.freq, endDate: f.endDate || ''
      };
    }

    function onSave() {
      readInputs();
      var v = values();
      var err = store.validate(v);
      if (err) { $('#f-err', L.el).textContent = err; return; }
      var lm = Object.assign({}, store.meta.lastMethod || {});
      if (v.type !== 'transfer') { lm[v.type] = v.methodId; store.setMeta('lastMethod', lm); }
      if (mode === 'new') {
        if (v.freq === 'none') store.addEntry(v); else store.addRecurring(v);
        L.close();
        save(v.freq === 'none' ? 'Saved' : 'Saved as repeating');
      } else if (mode === 'rule') {
        store.updateSeries(rule.id, v);
        L.close();
        save('Series updated');
      } else if (!seriesRule) {
        if (v.freq === 'none') store.updateEntry(e.id, v); else store.convertToSeries(e.id, v);
        L.close();
        save('Saved');
      } else {
        askScope('edit').then(function (scope) {
          if (!scope) return;
          store.editRecurringEntry(e.id, v, scope);
          L.close();
          save('Saved');
        });
      }
    }

    function onDelete() {
      if (mode === 'rule') {
        confirmBox('Delete this series?', 'All its entries, past and future, will be deleted.', 'Delete series', true).then(function (ok) {
          if (!ok) return;
          store.deleteSeriesFrom(rule.id, null);
          L.close();
          save('Deleted');
        });
      } else if (seriesRule) {
        askScope('delete').then(function (scope) {
          if (!scope) return;
          store.deleteEntry(e.id, scope);
          L.close();
          save('Deleted');
        });
      } else {
        confirmBox('Delete this entry?', '', 'Delete', true).then(function (ok) {
          if (!ok) return;
          store.deleteEntry(e.id);
          L.close();
          save('Deleted');
        });
      }
    }

    draw();
  }

  // ---------- events ----------
  function onViewClick(ev) {
    // the click that ends a swipe gesture lands on the row itself; ignore it
    if (swipe.justSwiped && Date.now() - swipe.justSwiped < 350 && ev.target.closest('.swipe .fg')) { ev.preventDefault(); return; }
    var openFg = ev.target.closest('.swipe .fg');
    if (openFg && openFg.style.transform) { closeSwipe(); return; }
    var t = ev.target.closest('[data-act]');
    var seg = ev.target.closest('[data-seg] button');
    if (seg && !t) {
      var which = seg.parentNode.getAttribute('data-seg');
      var v = seg.getAttribute('data-v');
      if (which === 'chart') ui.chartType = v;
      if (which === 'cattype') ui.catType = v;
      if (which === 'exfmt') { ui.exFmt = v; ui.exFrom = $('#ex-from').value; ui.exTo = $('#ex-to').value; }
      render();
      return;
    }
    if (!t) return;
    var act = t.getAttribute('data-act');
    var id = t.getAttribute('data-id');
    switch (act) {
      case 'month': ui.month = C.addMonthsKey(ui.month, +t.getAttribute('data-d')); ui.limit = 150; render(); break;
      case 'filter':
        ui.filter = t.getAttribute('data-v'); ui.limit = 150;
        var sel = store.cat(ui.cat);
        if (!sel || ui.filter === 'transfer' || (ui.filter !== 'all' && sel.type !== ui.filter)) ui.cat = null;
        render(); break;
      case 'catfilter': ui.cat = t.getAttribute('data-v') || null; ui.limit = 150; render(); break;
      case 'more': ui.limit += 300; render(); break;
      case 'up-all': ui.upAll = !ui.upAll; render(); break;
      case 'edit-entry': closeSwipe(); openEntryForm({ entry: store.entry(id) }); break;
      case 'sw-dup': closeSwipe(); openEntryForm({ copyOf: store.entry(t.closest('.swipe').getAttribute('data-id')) }); break;
      case 'sw-del': swipeDelete(t.closest('.swipe').getAttribute('data-id')); break;
      case 'edit-budgets': openBudgetSheet(); break;
      case 'page': ui.page = t.getAttribute('data-v') || null; render(); window.scrollTo(0, 0); break;
      case 'add-method': openMethodSheet(null); break;
      case 'edit-method': openMethodSheet(store.method(id)); break;
      case 'add-cat': openCategorySheet(null); break;
      case 'edit-cat': openCategorySheet(store.cat(id)); break;
      case 'move-cat': store.moveCategory(id, +t.getAttribute('data-d')); save(); break;
      case 'edit-rule': openEntryForm({ rule: store.rule(id) }); break;
      case 'do-export': doExport(); break;
      case 'do-backup': doBackup(); break;
      case 'do-restore': $('#restore-file').click(); break;
      case 'hide-install': store.setMeta('hideInstall', true); save(); break;
    }
  }

  function swipeDelete(id) {
    var e = store.entry(id);
    if (!e) return;
    var done = function () { swipe.open = null; save('Deleted'); };
    if (e.recurringId && store.rule(e.recurringId)) {
      askScope('delete').then(function (scope) {
        if (!scope) { closeSwipe(); return; }
        store.deleteEntry(id, scope);
        done();
      });
    } else {
      confirmBox('Delete this entry?', '', 'Delete', true).then(function (ok) {
        if (!ok) { closeSwipe(); return; }
        store.deleteEntry(id);
        done();
      });
    }
  }

  function bindGlobal() {
    bindSwipe();
    $('#view').addEventListener('click', onViewClick);
    $('#view').addEventListener('input', function (ev) {
      if (ev.target.id === 'q') { ui.q = ev.target.value; ui.limit = 150; $('#hist-list').innerHTML = historyList(); }
    });
    $('#view').addEventListener('change', function (ev) {
      if (ev.target.id === 'restore-file' && ev.target.files[0]) { doRestore(ev.target.files[0]); ev.target.value = ''; }
      if (ev.target.id === 'ex-from' || ev.target.id === 'ex-to') {
        ui.exFrom = $('#ex-from').value; ui.exTo = $('#ex-to').value; render();
      }
    });
    $$('#tabbar .tab[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        var tab = b.getAttribute('data-tab');
        if (tab === ui.tab && tab === 'settings') ui.page = null;
        ui.tab = tab;
        render();
        window.scrollTo(0, 0);
      });
    });
    $('#addBtn').addEventListener('click', function () { openEntryForm({}); });
    // new day while the app stays open: add due recurring entries
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !store) return;
      if (store.generateRecurring()) save();
      else render();
    });
  }

  // ---------- boot ----------
  function boot(backend) {
    store = new C.Store(backend);
    window.__store = store;
    bindGlobal();
    return store.load().then(function () {
      render();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    }).catch(function (e) {
      $('#view').innerHTML = '<div class="empty">The app couldn\'t open its storage. ' + esc(e && e.message || e) + '</div>';
    });
  }

  window.App = { boot: boot, render: render, ui: ui, openEntryForm: openEntryForm, closeAllLayers: closeAllLayers };

  if (!window.__NO_AUTOBOOT) {
    var backend = window.indexedDB ? new C.IDBBackend(window.indexedDB) : new C.MemoryBackend();
    boot(backend);
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
    }
  }
})();
