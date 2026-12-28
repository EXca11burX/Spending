/* Core logic: dates, storage, recurring entries, balances, summaries, export, backup.
   Plain script (no modules) so it runs in Safari and in Node tests. */
(function (root) {
  'use strict';

  // ---------- small utils ----------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function round2(x) {
    return Math.round((Number(x) + Number.EPSILON) * 100) / 100;
  }
  function pad(n) {
    return (n < 10 ? '0' : '') + n;
  }

  // ---------- dates (strings 'YYYY-MM-DD', computed in UTC to avoid DST/TZ drift) ----------
  function parseD(s) {
    var p = s.split('-');
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  }
  function fmtD(d) {
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function todayStr(now) {
    var d = now || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function addDays(s, n) {
    var d = parseD(s);
    d.setUTCDate(d.getUTCDate() + n);
    return fmtD(d);
  }
  function daysInMonth(y, m0) {
    return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
  }
  function daysBetween(a, b) {
    return Math.round((parseD(b) - parseD(a)) / 86400000);
  }
  function monthKey(s) {
    return s.slice(0, 7);
  }
  function addMonthsKey(key, n) {
    var y = +key.slice(0, 4), m = +key.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + pad(m + 1);
  }
  function minD(a, b) {
    if (!a) return b;
    if (!b) return a;
    return a < b ? a : b;
  }

  // ---------- recurrence ----------
  // n-th occurrence (0-based) of a rule
  function occurrence(rule, n) {
    var s = rule.startDate;
    if (rule.freq === 'daily') return addDays(s, n);
    if (rule.freq === 'weekly') return addDays(s, 7 * n);
    var y = +s.slice(0, 4), m0 = +s.slice(5, 7) - 1;
    var anchor = rule.anchorDay || +s.slice(8, 10);
    if (rule.freq === 'monthly') {
      var mm = m0 + n;
      y += Math.floor(mm / 12);
      m0 = mm % 12;
    } else {
      y += n; // yearly
    }
    var day = Math.min(anchor, daysInMonth(y, m0));
    return y + '-' + pad(m0 + 1) + '-' + pad(day);
  }
  // occurrence dates d with after < d <= until (after may be null)
  function occurrencesBetween(rule, after, until) {
    var out = [];
    var limit = minD(until, rule.endDate);
    for (var n = 0; n < 100000; n++) {
      var d = occurrence(rule, n);
      if (d > limit) break;
      if (!after || d > after) out.push(d);
    }
    return out;
  }
  function nextOccurrence(rule, today) {
    for (var n = 0; n < 100000; n++) {
      var d = occurrence(rule, n);
      if (rule.endDate && d > rule.endDate) return null;
      if (d > today) return d;
    }
    return null;
  }

  // ---------- defaults ----------
  var DEFAULT_CATEGORIES = {
    expense: ['อาหาร', 'เดินทาง', 'ช้อปปิ้ง', 'ที่พัก/ค่าน้ำไฟ', 'Subscription', 'สุขภาพ', 'บันเทิง', 'เกม', 'อื่นๆ'],
    income: ['เงินเดือน', 'สอนพิเศษ', 'ดอกเบี้ยเงินฝาก/สลากออมสิน', 'อื่นๆ']
  };
  var DEFAULT_ICONS = {
    expense: { 'อาหาร': '🍜', 'เดินทาง': '🚌', 'ช้อปปิ้ง': '🛍️', 'ที่พัก/ค่าน้ำไฟ': '🏠', 'Subscription': '📺',
      'สุขภาพ': '💊', 'บันเทิง': '🎬', 'เกม': '🎮', 'อื่นๆ': '📦' },
    income: { 'เงินเดือน': '💼', 'สอนพิเศษ': '📚', 'ดอกเบี้ยเงินฝาก/สลากออมสิน': '🏦', 'อื่นๆ': '💰' }
  };
  function isIconImage(s) {
    return typeof s === 'string' && s.length < 200000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(s);
  }
  var TYPE_LABEL = { income: 'Income', expense: 'Expense', transfer: 'Transfer' };
  // Thai words still match in search, so either language finds entries
  var TYPE_LABEL_TH = { income: 'รายรับ', expense: 'รายจ่าย', transfer: 'โอน' };
  var KIND_LABEL = { cash: 'เงินสด', bank: 'บัญชีธนาคาร', card: 'บัตรเครดิต' };
  var FREQ_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
  var STORES = ['entries', 'categories', 'methods', 'recurring', 'meta'];

  // ---------- persistence ----------
  function MemoryBackend() {
    this.data = {};
  }
  MemoryBackend.prototype.loadAll = function () {
    var self = this;
    var out = {};
    STORES.forEach(function (s) {
      out[s] = Object.values(self.data[s] || {}).map(function (o) { return JSON.parse(JSON.stringify(o)); });
    });
    return Promise.resolve(out);
  };
  MemoryBackend.prototype.apply = function (ops) {
    var self = this;
    ops.forEach(function (op) {
      var s = (self.data[op[1]] = self.data[op[1]] || {});
      if (op[0] === 'put') s[op[2].id] = JSON.parse(JSON.stringify(op[2]));
      else if (op[0] === 'del') delete s[op[2]];
      else if (op[0] === 'clear') self.data[op[1]] = {};
    });
    return Promise.resolve();
  };

  function IDBBackend(idb, name) {
    this.idb = idb;
    this.name = name || 'expense-pwa';
    this.db = null;
  }
  IDBBackend.prototype.open = function () {
    var self = this;
    if (self.db) return Promise.resolve(self.db);
    return new Promise(function (resolve, reject) {
      var req = self.idb.open(self.name, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        STORES.forEach(function (s) {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        });
      };
      req.onsuccess = function () { self.db = req.result; resolve(self.db); };
      req.onerror = function () { reject(req.error); };
    });
  };
  IDBBackend.prototype.loadAll = function () {
    var self = this;
    return self.open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORES, 'readonly');
        var out = {};
        STORES.forEach(function (s) {
          var r = tx.objectStore(s).getAll();
          r.onsuccess = function () { out[s] = r.result; };
        });
        tx.oncomplete = function () { resolve(out); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  };
  IDBBackend.prototype.apply = function (ops) {
    var self = this;
    if (!ops.length) return Promise.resolve();
    return self.open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORES, 'readwrite');
        ops.forEach(function (op) {
          var st = tx.objectStore(op[1]);
          if (op[0] === 'put') st.put(op[2]);
          else if (op[0] === 'del') st.delete(op[2]);
          else if (op[0] === 'clear') st.clear();
        });
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('Transaction aborted')); };
      });
    });
  };

  // ---------- Store ----------
  function Store(backend, opts) {
    this.backend = backend;
    this.today = (opts && opts.today) || function () { return todayStr(); };
    // A series with an end date is created in full when it is set up (up to maxYears ahead).
    // A series with no end date is created up to Dec 31 of the current year (or of its start year, if later);
    // the next year's entries are added when the app is opened in that year.
    this.maxYears = (opts && opts.maxYears) || 10;
    this.openEndUntil = (opts && opts.openEndUntil) || function (rule, today) {
      return (today > rule.startDate ? today : rule.startDate).slice(0, 4) + '-12-31';
    };
    this.entries = [];
    this.categories = [];
    this.methods = [];
    this.recurring = [];
    this.meta = {};
    this._ops = [];
  }

  Store.prototype.load = function () {
    var self = this;
    return self.backend.loadAll().then(function (d) {
      self.entries = d.entries || [];
      self.categories = d.categories || [];
      self.methods = d.methods || [];
      self.recurring = d.recurring || [];
      self.meta = {};
      (d.meta || []).forEach(function (m) { self.meta[m.id] = m.value; });
      if (!self.meta.seeded) self._seed();
      self._migrate();
      self.generateRecurring();
      return self.commit();
    });
  };

  // give categories made before icons existed the default icon for their name (only once per category)
  Store.prototype._migrate = function () {
    var self = this;
    this.categories.forEach(function (c) {
      // a picture must be a small image stored inside the category; anything else is dropped
      if (c.image && !isIconImage(c.image)) { delete c.image; self._put('categories', c); }
      if (c.icon !== undefined) return;
      var map = DEFAULT_ICONS[c.type] || {};
      c.icon = map[c.name] || '';
      self._put('categories', c);
    });
  };

  Store.prototype._seed = function () {
    var self = this;
    ['expense', 'income'].forEach(function (type) {
      DEFAULT_CATEGORIES[type].forEach(function (name, i) {
        self._put('categories', { id: uid(), type: type, name: name, order: i, budget: null });
      });
    });
    self._put('methods', { id: uid(), name: 'เงินสด', kind: 'cash', opening: 0, order: 0 });
    self.setMeta('seeded', true);
  };

  // in-memory change + queued persistence
  Store.prototype._list = function (store) { return this[store]; };
  Store.prototype._put = function (store, obj) {
    var list = this._list(store);
    var i = list.findIndex(function (o) { return o.id === obj.id; });
    if (i >= 0) list[i] = obj; else list.push(obj);
    this._ops.push(['put', store, obj]);
    return obj;
  };
  Store.prototype._del = function (store, id) {
    var list = this._list(store);
    var i = list.findIndex(function (o) { return o.id === id; });
    if (i >= 0) list.splice(i, 1);
    this._ops.push(['del', store, id]);
  };
  Store.prototype.setMeta = function (key, value) {
    this.meta[key] = value;
    this._ops.push(['put', 'meta', { id: key, value: value }]);
  };
  Store.prototype.commit = function () {
    var ops = this._ops;
    this._ops = [];
    return this.backend.apply(ops);
  };

  // lookups
  Store.prototype.cat = function (id) { return this.categories.find(function (c) { return c.id === id; }); };
  Store.prototype.method = function (id) { return this.methods.find(function (m) { return m.id === id; }); };
  Store.prototype.rule = function (id) { return this.recurring.find(function (r) { return r.id === id; }); };
  Store.prototype.entry = function (id) { return this.entries.find(function (e) { return e.id === id; }); };
  Store.prototype.catsOf = function (type) {
    return this.categories.filter(function (c) { return c.type === type; })
      .sort(function (a, b) { return a.order - b.order; });
  };
  Store.prototype.methodsSorted = function () {
    return this.methods.slice().sort(function (a, b) { return a.order - b.order; });
  };

  // ---------- validation ----------
  function cleanValues(v) {
    var out = {
      type: v.type,
      amount: round2(v.amount),
      categoryId: v.type === 'transfer' ? null : (v.categoryId || null),
      methodId: v.methodId || null,
      toMethodId: v.type === 'transfer' ? (v.toMethodId || null) : null,
      date: v.date,
      note: (v.note || '').trim()
    };
    return out;
  }
  Store.prototype.validate = function (v) {
    if (['income', 'expense', 'transfer'].indexOf(v.type) < 0) return 'Choose a type.';
    if (!(Number(v.amount) > 0)) return 'Enter an amount greater than 0.';
    if (v.type !== 'transfer') {
      var c = this.cat(v.categoryId);
      if (!c || c.type !== v.type) return 'Choose a category.';
    }
    if (!this.method(v.methodId)) return v.type === 'transfer' ? 'Choose where the money comes from.' : 'Choose a payment method.';
    if (v.type === 'transfer') {
      if (!this.method(v.toMethodId)) return 'Choose where the money goes.';
      if (v.toMethodId === v.methodId) return 'From and To must be different.';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date || '')) return 'Choose a date.';
    if (v.freq && v.freq !== 'none' && v.endDate && v.endDate < v.date) return 'End date must be on or after the start date.';
    return null;
  };

  // ---------- entries ----------
  Store.prototype.addEntry = function (v) {
    var e = cleanValues(v);
    e.id = uid();
    e.recurringId = null;
    e.occDate = null;
    e.createdAt = Date.now();
    this._put('entries', e);
    return e;
  };

  Store.prototype.updateEntry = function (id, v) {
    var e = this.entry(id);
    var c = cleanValues(v);
    var next = Object.assign({}, e, c);
    if (e.recurringId) next.modified = true;
    this._put('entries', next);
    return next;
  };

  // ---------- recurring ----------
  function ruleFromValues(v) {
    var c = cleanValues(v);
    return {
      id: uid(),
      type: c.type, amount: c.amount, categoryId: c.categoryId, methodId: c.methodId,
      toMethodId: c.toMethodId, note: c.note,
      freq: v.freq,
      startDate: c.date,
      anchorDay: +c.date.slice(8, 10),
      endDate: v.endDate || null,
      generatedUntil: null,
      createdAt: Date.now()
    };
  }

  Store.prototype._makeOcc = function (rule, d) {
    return {
      id: uid(), type: rule.type, amount: rule.amount, categoryId: rule.categoryId,
      methodId: rule.methodId, toMethodId: rule.toMethodId, date: d, note: rule.note,
      recurringId: rule.id, occDate: d, createdAt: Date.now()
    };
  };

  // create entries for all occurrences up to the look-ahead date that aren't created yet
  Store.prototype._generateRule = function (rule) {
    var today = this.today();
    var cap = (+today.slice(0, 4) + this.maxYears) + today.slice(4);
    var until = rule.endDate ? minD(rule.endDate, cap) : this.openEndUntil(rule, today);
    var self = this;
    var dates = occurrencesBetween(rule, rule.generatedUntil, until);
    dates.forEach(function (d) { self._put('entries', self._makeOcc(rule, d)); });
    var gu = minD(until, rule.endDate);
    if (!rule.generatedUntil || gu > rule.generatedUntil) {
      rule.generatedUntil = gu;
    }
    this._put('recurring', rule);
    return dates.length;
  };

  Store.prototype.generateRecurring = function () {
    var self = this, n = 0;
    this.recurring.slice().forEach(function (r) { n += self._generateRule(r); });
    return n;
  };

  Store.prototype.addRecurring = function (v) {
    var r = ruleFromValues(v);
    this._generateRule(r);
    return r;
  };

  Store.prototype.seriesEntries = function (ruleId) {
    return this.entries.filter(function (e) { return e.recurringId === ruleId; });
  };

  // Save from the entry form. scope: 'one' | 'following' | 'all'
  // v includes freq + endDate for series scopes.
  Store.prototype.editRecurringEntry = function (entryId, v, scope) {
    var e = this.entry(entryId);
    var rule = this.rule(e.recurringId);
    if (!rule || scope === 'one') return this.updateEntry(entryId, v);
    var occ = e.occDate;
    if (scope === 'all') {
      // a moved date shifts the whole series by the same number of days
      var shift = daysBetween(occ, v.date);
      var newStart = shift ? addDays(rule.startDate, shift) : rule.startDate;
      return this.updateSeries(rule.id, Object.assign({}, v, { date: newStart }));
    }
    // 'following': split the series at this occurrence
    var c = cleanValues(v);
    var scheduleChanged = v.freq !== rule.freq || v.date !== occ;
    var self = this;
    var newRule = {
      id: uid(), type: c.type, amount: c.amount, categoryId: c.categoryId, methodId: c.methodId,
      toMethodId: c.toMethodId, note: c.note, freq: v.freq,
      startDate: v.date,
      anchorDay: scheduleChanged ? +v.date.slice(8, 10) : rule.anchorDay,
      endDate: v.endDate || null,
      generatedUntil: null,
      createdAt: Date.now()
    };
    var following = this.seriesEntries(rule.id).filter(function (x) { return x.occDate >= occ; });
    var oldGenerated = rule.generatedUntil;
    // shorten or remove the old rule
    if (occ <= rule.startDate) {
      this._del('recurring', rule.id);
    } else {
      rule.endDate = addDays(occ, -1);
      rule.generatedUntil = minD(rule.generatedUntil, rule.endDate);
      this._put('recurring', rule);
    }
    if (scheduleChanged) {
      following.forEach(function (x) { self._del('entries', x.id); });
      this._generateRule(newRule);
    } else {
      // keep past skips/one-off edits; move existing following entries to the new series
      following.forEach(function (x) {
        if (newRule.endDate && x.occDate > newRule.endDate) { self._del('entries', x.id); return; }
        var y = Object.assign({}, x, {
          type: c.type, amount: c.amount, categoryId: c.categoryId, methodId: c.methodId,
          toMethodId: c.toMethodId, note: c.note, recurringId: newRule.id
        });
        if (!x.modified) y.date = x.occDate;
        delete y.modified;
        self._put('entries', y);
      });
      newRule.generatedUntil = minD(oldGenerated, newRule.endDate);
      this._generateRule(newRule);
    }
    return newRule;
  };

  // Update a whole series. v.date is the series start date.
  Store.prototype.updateSeries = function (ruleId, v) {
    var rule = this.rule(ruleId);
    var c = cleanValues(v);
    var self = this;
    var scheduleChanged = v.freq !== rule.freq || v.date !== rule.startDate;
    var oldEnd = rule.endDate;
    Object.assign(rule, {
      type: c.type, amount: c.amount, categoryId: c.categoryId, methodId: c.methodId,
      toMethodId: c.toMethodId, note: c.note, freq: v.freq, endDate: v.endDate || null
    });
    var entries = this.seriesEntries(rule.id);
    if (scheduleChanged) {
      rule.startDate = v.date;
      rule.anchorDay = +v.date.slice(8, 10);
      rule.generatedUntil = null;
      entries.forEach(function (x) { self._del('entries', x.id); });
    } else {
      entries.forEach(function (x) {
        if (rule.endDate && x.occDate > rule.endDate) { self._del('entries', x.id); return; }
        var y = Object.assign({}, x, {
          type: c.type, amount: c.amount, categoryId: c.categoryId, methodId: c.methodId,
          toMethodId: c.toMethodId, note: c.note
        });
        if (!x.modified) y.date = x.occDate;
        delete y.modified;
        self._put('entries', y);
      });
      // end date moved later than before: allow generation to continue from the old end
      if (oldEnd && (!rule.endDate || rule.endDate > oldEnd)) {
        rule.generatedUntil = minD(rule.generatedUntil, oldEnd);
      } else {
        rule.generatedUntil = minD(rule.generatedUntil, rule.endDate);
      }
    }
    this._generateRule(rule);
    return rule;
  };

  // scope: 'one' | 'following' | 'all'
  Store.prototype.deleteEntry = function (entryId, scope) {
    var e = this.entry(entryId);
    if (!e) return;
    var rule = e.recurringId ? this.rule(e.recurringId) : null;
    if (!rule || !scope || scope === 'one') { this._del('entries', e.id); return; }
    this.deleteSeriesFrom(rule.id, scope === 'all' ? null : e.occDate);
  };

  // delete a series from a date (null = the whole series)
  Store.prototype.deleteSeriesFrom = function (ruleId, fromDate) {
    var rule = this.rule(ruleId);
    var self = this;
    this.seriesEntries(ruleId).forEach(function (x) {
      if (!fromDate || x.occDate >= fromDate) self._del('entries', x.id);
    });
    if (!fromDate || fromDate <= rule.startDate) {
      this._del('recurring', ruleId);
    } else {
      rule.endDate = addDays(fromDate, -1);
      rule.generatedUntil = minD(rule.generatedUntil, rule.endDate);
      this._put('recurring', rule);
    }
  };

  // Turn a plain entry into the first occurrence of a new series
  Store.prototype.convertToSeries = function (entryId, v) {
    this._del('entries', entryId);
    return this.addRecurring(v);
  };

  // ---------- categories ----------
  Store.prototype.saveCategory = function (c) {
    if (!c.id) {
      c.id = uid();
      var same = this.catsOf(c.type);
      c.order = same.length ? same[same.length - 1].order + 1 : 0;
      if (c.budget === undefined) c.budget = null;
    }
    c.name = (c.name || '').trim();
    return this._put('categories', c);
  };
  Store.prototype.categoryUsage = function (id) {
    return this.entries.filter(function (e) { return e.categoryId === id; }).length +
      this.recurring.filter(function (r) { return r.categoryId === id; }).length;
  };
  // returns error string or null. Moves usage to 'อื่นๆ' of the same type when possible.
  Store.prototype.deleteCategory = function (id) {
    var c = this.cat(id);
    var self = this;
    if (this.categoryUsage(id)) {
      var fallback = this.catsOf(c.type).find(function (x) { return x.name === 'อื่นๆ' && x.id !== id; });
      if (!fallback) return 'This category is in use. Add an "อื่นๆ" category first, or rename this one instead.';
      this.entries.filter(function (e) { return e.categoryId === id; }).forEach(function (e) {
        self._put('entries', Object.assign({}, e, { categoryId: fallback.id }));
      });
      this.recurring.filter(function (r) { return r.categoryId === id; }).forEach(function (r) {
        r.categoryId = fallback.id;
        self._put('recurring', r);
      });
    }
    this._del('categories', id);
    return null;
  };
  Store.prototype.moveCategory = function (id, dir) {
    var c = this.cat(id);
    var list = this.catsOf(c.type);
    var i = list.indexOf(c), j = i + dir;
    if (j < 0 || j >= list.length) return;
    var other = list[j];
    list.forEach(function (x, k) { x.order = k; });
    var t = c.order; c.order = other.order; other.order = t;
    var self = this;
    list.forEach(function (x) { self._put('categories', x); });
  };
  Store.prototype.setBudget = function (catId, amount) {
    var c = this.cat(catId);
    c.budget = amount > 0 ? round2(amount) : null;
    this._put('categories', c);
  };

  // ---------- payment methods ----------
  Store.prototype.saveMethod = function (m) {
    if (!m.id) {
      m.id = uid();
      var all = this.methodsSorted();
      m.order = all.length ? all[all.length - 1].order + 1 : 0;
    }
    m.name = (m.name || '').trim();
    m.opening = round2(m.opening || 0);
    return this._put('methods', m);
  };
  Store.prototype.methodUsage = function (id) {
    return this.entries.filter(function (e) { return e.methodId === id || e.toMethodId === id; }).length +
      this.recurring.filter(function (r) { return r.methodId === id || r.toMethodId === id; }).length;
  };
  Store.prototype.deleteMethod = function (id) {
    var n = this.methodUsage(id);
    if (n) return 'This payment method is used by ' + n + ' item(s), so it can\'t be deleted. You can rename it instead.';
    this._del('methods', id);
    return null;
  };

  // ---------- balances & summaries ----------
  // Raw signed balance (money you have). Cards are negative when you owe.
  Store.prototype.balances = function (asOf) {
    var day = asOf || this.today();
    var bal = {};
    this.methods.forEach(function (m) {
      bal[m.id] = m.kind === 'card' ? -round2(m.opening || 0) : round2(m.opening || 0);
    });
    this.entries.forEach(function (e) {
      if (e.date > day) return;
      if (e.type === 'income') bal[e.methodId] = (bal[e.methodId] || 0) + e.amount;
      else if (e.type === 'expense') bal[e.methodId] = (bal[e.methodId] || 0) - e.amount;
      else if (e.type === 'transfer') {
        bal[e.methodId] = (bal[e.methodId] || 0) - e.amount;
        bal[e.toMethodId] = (bal[e.toMethodId] || 0) + e.amount;
      }
    });
    Object.keys(bal).forEach(function (k) { bal[k] = round2(bal[k]); });
    return bal;
  };

  Store.prototype.monthSummary = function (key) {
    var income = 0, expense = 0, byCat = { income: {}, expense: {} }, byNote = { income: {}, expense: {} };
    this.entries.forEach(function (e) {
      if (monthKey(e.date) !== key || e.type === 'transfer') return;
      if (e.type === 'income') income += e.amount; else expense += e.amount;
      byCat[e.type][e.categoryId] = (byCat[e.type][e.categoryId] || 0) + e.amount;
      // entries in a category with exactly the same note (spaces at the ends ignored) add up together
      var notes = byNote[e.type][e.categoryId] = byNote[e.type][e.categoryId] || {};
      var n = (e.note || '').trim();
      var g = notes[n] = notes[n] || { amount: 0, count: 0 };
      g.amount = round2(g.amount + e.amount);
      g.count += 1;
    });
    return { income: round2(income), expense: round2(expense), net: round2(income - expense), byCat: byCat, byNote: byNote };
  };

  // budget status for a month: [{cat, spent, budget, pct, level}]
  Store.prototype.budgetStatus = function (key) {
    var s = this.monthSummary(key);
    return this.catsOf('expense').map(function (c) {
      var spent = round2(s.byCat.expense[c.id] || 0);
      var budget = c.budget || 0;
      var pct = budget ? spent / budget : 0;
      var level = !budget ? 'none' : pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : 'ok';
      return { cat: c, spent: spent, budget: budget, pct: pct, level: level };
    });
  };

  // ---------- search ----------
  Store.prototype.search = function (q, type) {
    var self = this;
    q = (q || '').trim().toLowerCase();
    return this.entries.filter(function (e) {
      if (type && type !== 'all' && e.type !== type) return false;
      if (!q) return true;
      var c = self.cat(e.categoryId), m = self.method(e.methodId), t = self.method(e.toMethodId);
      var hay = [e.note, c && c.name, m && m.name, t && t.name, TYPE_LABEL[e.type], TYPE_LABEL_TH[e.type], String(e.amount), e.date]
        .join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    }).sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0);
    });
  };

  Store.prototype.monthEntries = function (key, type) {
    return this.search('', type).filter(function (e) { return monthKey(e.date) === key; });
  };

  // ---------- export ----------
  Store.prototype.exportRows = function (from, to) {
    var self = this;
    return this.entries.filter(function (e) { return e.date >= from && e.date <= to; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0); })
      .map(function (e) {
        var c = self.cat(e.categoryId), m = self.method(e.methodId), t = self.method(e.toMethodId);
        var method = m ? m.name : '';
        if (e.type === 'transfer') method = (m ? m.name : '?') + ' → ' + (t ? t.name : '?');
        return { date: e.date, type: TYPE_LABEL[e.type], category: c ? c.name : '', method: method, amount: e.amount, note: e.note || '' };
      });
  };
  var EXPORT_HEADERS = ['Date', 'Type', 'Category', 'Payment method', 'Amount', 'Note'];

  function toCSV(rows) {
    function q(v) {
      v = v == null ? '' : String(v);
      return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }
    var lines = [EXPORT_HEADERS.join(',')];
    rows.forEach(function (r) {
      lines.push([r.date, r.type, r.category, r.method, r.amount.toFixed(2), r.note].map(q).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  // ---------- minimal XLSX writer (stored zip, no compression) ----------
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function utf8(s) { return new TextEncoder().encode(s); }

  function zipStore(files) {
    var parts = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = utf8(f.name), data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      var crc = crc32(data);
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    });
    var cdSize = central.reduce(function (s, p) { return s + p.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    var all = parts.concat(central, [new Uint8Array(end.buffer)]);
    var total = all.reduce(function (s, p) { return s + p.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  function xmlEsc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  }
  function colName(i) { return String.fromCharCode(65 + i); }
  function excelSerial(dateStr) { return parseD(dateStr).getTime() / 86400000 + 25569; }

  function toXLSX(rows) {
    function str(ref, v, style) {
      return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
    }
    function num(ref, v, style) { return '<c r="' + ref + '" s="' + style + '"><v>' + v + '</v></c>'; }
    var xml = [];
    xml.push('<row r="1">' + EXPORT_HEADERS.map(function (h, i) { return str(colName(i) + '1', h, 3); }).join('') + '</row>');
    rows.forEach(function (r, k) {
      var n = k + 2;
      xml.push('<row r="' + n + '">' + num('A' + n, excelSerial(r.date), 1) + str('B' + n, r.type) + str('C' + n, r.category) +
        str('D' + n, r.method) + num('E' + n, r.amount, 2) + str('F' + n, r.note) + '</row>');
    });
    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/>' +
      '<col min="3" max="3" width="24" customWidth="1"/><col min="4" max="4" width="24" customWidth="1"/>' +
      '<col min="5" max="5" width="14" customWidth="1"/><col min="6" max="6" width="36" customWidth="1"/></cols>' +
      '<sheetData>' + xml.join('') + '</sheetData></worksheet>';
    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    var files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Transactions" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>' },
      { name: 'xl/styles.xml', data: styles },
      { name: 'xl/worksheets/sheet1.xml', data: sheet }
    ];
    return zipStore(files);
  }

  // ---------- backup / restore ----------
  Store.prototype.backupObject = function () {
    var self = this;
    return {
      app: 'expense-pwa', version: 1, exportedAt: new Date().toISOString(),
      categories: self.categories, methods: self.methods, entries: self.entries, recurring: self.recurring
    };
  };
  function checkBackup(obj) {
    if (!obj || obj.app !== 'expense-pwa') return 'This file isn\'t a backup from this app.';
    var keys = ['categories', 'methods', 'entries', 'recurring'];
    for (var i = 0; i < keys.length; i++) if (!Array.isArray(obj[keys[i]])) return 'The backup file is incomplete.';
    var bad = obj.entries.some(function (e) { return !e || !e.id || !(e.amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || ''); });
    if (bad) return 'The backup file has damaged entries.';
    return null;
  }
  Store.prototype.restore = function (obj) {
    var err = checkBackup(obj);
    if (err) return Promise.resolve(err);
    var self = this;
    ['entries', 'categories', 'methods', 'recurring'].forEach(function (s) {
      self._ops.push(['clear', s]);
      self[s] = [];
      obj[s].forEach(function (o) { self._put(s, o); });
    });
    self.setMeta('seeded', true);
    self._migrate();
    self.generateRecurring();
    return self.commit().then(function () { return null; });
  };

  var Core = {
    uid: uid, round2: round2, todayStr: todayStr, addDays: addDays, parseD: parseD, fmtD: fmtD,
    monthKey: monthKey, addMonthsKey: addMonthsKey, daysBetween: daysBetween,
    occurrence: occurrence, occurrencesBetween: occurrencesBetween, nextOccurrence: nextOccurrence,
    Store: Store, MemoryBackend: MemoryBackend, IDBBackend: IDBBackend,
    toCSV: toCSV, toXLSX: toXLSX, crc32: crc32, checkBackup: checkBackup,
    TYPE_LABEL: TYPE_LABEL, KIND_LABEL: KIND_LABEL, FREQ_LABEL: FREQ_LABEL, EXPORT_HEADERS: EXPORT_HEADERS,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES, DEFAULT_ICONS: DEFAULT_ICONS, isIconImage: isIconImage
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.Core = Core;
})(typeof window !== 'undefined' ? window : this);
