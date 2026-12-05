/* لوحة الطلبات: إنشاء لينك دفع، متابعة الحالة من البلوكشين، تأكيد يدوي. */
(function () {
  'use strict';
  var CP = window.CP, CFG = CP.CFG;
  var OKEY = 'usdtpay.orders.v1', SKEY = 'usdtpay.settings.v1';

  var state = { orders: load(), settings: loadSettings() };
  var watchTimer = null, watching = false, busy = false;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function load() {
    try { var a = JSON.parse(localStorage.getItem(OKEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SKEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function save() { localStorage.setItem(OKEY, JSON.stringify(state.orders)); }
  function saveSettings() { localStorage.setItem(SKEY, JSON.stringify(state.settings)); }

  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    setTimeout(function () { t.classList.remove('show'); }, 1900);
  }
  function copy(text, msg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || 'تم النسخ'); }, fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(msg || 'تم النسخ'); } catch (e) { toast('انسخ يدويًا'); }
      document.body.removeChild(ta);
    }
  }
  function when(ts) {
    try { return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts)); }
    catch (e) { return new Date(ts).toLocaleString(); }
  }
  function storeName() { return state.settings.store || CFG.defaultStore; }

  /* ---------- إنشاء طلب ---------- */
  function create() {
    var amtEl = document.getElementById('amount');
    var micro = CP.toMicro(amtEl.value);
    if (!micro || micro < 1000000) { toast('اكتب مبلغ صحيح (1 USDT على الأقل)'); amtEl.focus(); return; }
    var win = parseInt(document.getElementById('window').value, 10);
    if (!win || win < 5) win = 60;
    function build() {
      return CP.newOrder({
        amountMicro: micro, windowMin: win,
        note: document.getElementById('note').value.trim(),
        store: storeName()
      });
    }
    var o = build(), tries = 0;
    // نضمن إن مفيش طلب مفتوح تاني بنفس المبلغ المميز
    while (tries++ < 40 && state.orders.some(function (x) {
      return x.uniq === o.uniq && x.status !== 'paid' && x.status !== 'manual';
    })) { o = build(); }
    o.status = 'pending'; o.txid = ''; o.paidAt = 0; o.by = '';
    state.orders.unshift(o);
    save(); render();
    amtEl.value = ''; document.getElementById('note').value = '';
    showNew(o);
  }

  function showNew(o) {
    var link = CP.payUrl(o);
    var msg = 'لينك دفع ' + CP.fmtMicro(o.uniq) + ' USDT:\n' + link;
    document.getElementById('newOrderResult').innerHTML =
      '<div class="card" style="border-color:#22c55e">' +
        '<div class="muted" style="font-size:12px">المبلغ اللي العميل يبعته بالظبط</div>' +
        '<div class="big" style="margin:6px 0 4px">' + esc(CP.fmtMicro(o.uniq)) + ' USDT</div>' +
        '<div class="center muted" style="font-size:12px">(الأساس ' + esc(CP.fmtMicro(o.base)) + ' + ' + esc(CP.fmtMicro(o.uniq - o.base)) + ' عشان نعرف طلبه لوحده)</div>' +
        '<a class="link-out" href="' + esc(link) + '" target="_blank" rel="noopener">' + esc(link) + '</a>' +
        '<div class="row" style="margin-top:10px">' +
          '<div><button class="btn-block" style="margin:0" onclick="window.__cpCopyLink(\'' + esc(o.id) + '\')">نسخ اللينك</button></div>' +
          '<div><a class="btn btn-block" style="margin:0" target="_blank" rel="noopener" href="' + esc(link) + '">فتح صفحة الدفع</a></div>' +
        '</div>' +
        '<a class="btn btn-block" style="background:#1f6f43;border-color:#22c55e" target="_blank" rel="noopener" ' +
          'href="https://wa.me/?text=' + encodeURIComponent(msg) + '">إرسال على واتساب</a>' +
        '<div class="muted center" style="font-size:11.5px;margin-top:8px">الطلب بيتحفظ في المتصفح ده. ابعت اللينك للعميل وهو اللي بيدفع.</div>' +
      '</div>';
  }

  window.__cpCopyLink = function (id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (o) copy(CP.payUrl(o), 'تم نسخ اللينك');
  };
  window.__cpConfirm = function (id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    var txid = prompt('تأكيد يدوي: لو عندك رقم التحويل (txid) الصقه هنا، أو سيبها فاضية.', o.txid || '');
    if (txid === null) return;
    o.status = 'manual'; o.txid = txid.trim(); o.paidAt = Date.now(); o.by = 'manual';
    save(); render(); toast('تم التأكيد اليدوي');
  };
  window.__cpDelete = function (id) {
    if (!confirm('تحذف الطلب من القائمة؟ (التحويل على الشبكة مش بيتأثر)')) return;
    state.orders = state.orders.filter(function (x) { return x.id !== id; });
    save(); render();
  };
  window.__cpOpen = function (id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (o) window.open(CP.payUrl(o), '_blank');
  };

  /* ---------- عرض ---------- */
  function statusPill(o) {
    if (o.status === 'paid') return '<span class="pill paid">مدفوع</span>';
    if (o.status === 'manual') return '<span class="pill manual">تأكيد يدوي</span>';
    if (o.status === 'expired' || CP.isExpired(o)) return '<span class="pill expired">منتهي</span>';
    return '<span class="pill pending">منتظر</span>';
  }

  function render() {
    document.getElementById('store').value = state.settings.store || '';
    var list = document.getElementById('list');
    if (!state.orders.length) {
      list.innerHTML = '<div class="empty">مفيش طلبات لسه. اعمل طلب من فوق وهيتحفظ هنا.</div>';
      return;
    }
    var rows = state.orders.map(function (o) {
      return '<tr>' +
        '<td>' + statusPill(o) + '</td>' +
        '<td class="mono" style="font-weight:700">' + esc(CP.fmtMicro(o.uniq)) + '</td>' +
        '<td>' + (o.note ? esc(o.note) : '<span class="muted">—</span>') + '</td>' +
        '<td style="font-size:11.5px;color:#94a3b8">' + esc(when(o.created)) + '</td>' +
        '<td style="font-size:11px" class="mono">' + (o.txid ? esc(o.txid.slice(0, 10)) + '…' : '') + '</td>' +
        '<td style="white-space:nowrap">' +
          '<button class="btn-sm" onclick="window.__cpOpen(\'' + esc(o.id) + '\')">فتح</button> ' +
          '<button class="btn-sm" onclick="window.__cpCopyLink(\'' + esc(o.id) + '\')">لينك</button> ' +
          '<button class="btn-sm" onclick="window.__cpConfirm(\'' + esc(o.id) + '\')">تأكيد</button> ' +
          '<button class="btn-sm" onclick="window.__cpDelete(\'' + esc(o.id) + '\')">حذف</button>' +
        '</td>' +
      '</tr>';
    }).join('');
    list.innerHTML =
      '<table><thead><tr>' +
      '<th>الحالة</th><th>المبلغ</th><th>العميل/الطلب</th><th>التاريخ</th><th>التحويل</th><th></th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  /* ---------- الفحص ---------- */
  function refresh(silent) {
    if (busy) return;
    var pend = state.orders.filter(function (o) {
      return (o.status === 'pending' || o.status === 'expired') && Date.now() - o.created < 30 * 86400000;
    });
    if (!pend.length) { if (!silent) toast('مفيش طلبات محتاجة فحص'); return; }
    busy = true;
    var since = Math.min.apply(null, pend.map(function (o) { return o.created; })) - CFG.earlyMs;
    if (!silent) toast('بنفحص الشبكة...');
    CP.fetchIncoming(since).then(function (txs) {
      busy = false;
      var used = new Set(state.orders.filter(function (o) { return o.txid; }).map(function (o) { return o.txid; }));
      var changed = 0;
      pend.forEach(function (o) {
        var hit = CP.matchOrder(o, txs, used);
        if (hit) {
          o.status = 'paid'; o.txid = hit.txid; o.paidAt = hit.ts; o.by = 'auto';
          used.add(hit.txid); changed++;
        } else if (o.status === 'pending' && CP.isExpired(o)) {
          o.status = 'expired'; changed++;
        }
      });
      save(); render();
      if (!silent) toast(changed ? ('اتحدث ' + changed + ' طلب') : 'مفيش جديد (' + txs.length + ' تحويل ظاهر)');
    }).catch(function (err) {
      busy = false;
      if (!silent) toast('تعذر الاتصال بالشبكة، جرب تاني');
      console.warn('refresh failed', err && err.detail ? err.detail : err);
    });
  }

  function toggleWatch() {
    watching = !watching;
    var b = document.getElementById('watch');
    var n = document.getElementById('watchNote');
    if (watching) {
      b.textContent = 'مراقبة تلقائية: شغالة';
      b.style.borderColor = '#22c55e';
      n.textContent = 'بنتحقق كل 30 ثانية والصفحة مفتوحة. سيبها مفتوحة على التاب.';
      watchTimer = setInterval(function () { refresh(true); }, 30000);
      refresh(true);
    } else {
      b.textContent = 'مراقبة تلقائية: مقفولة';
      b.style.borderColor = '';
      n.textContent = '';
      if (watchTimer) clearInterval(watchTimer);
      watchTimer = null;
    }
  }

  function addPasted() {
    var raw = document.getElementById('pasteLink').value.trim();
    if (!raw) return;
    var m = /o=([A-Za-z0-9_\-]+)/.exec(raw);
    var o = m ? CP.decodeOrder(m[1]) : null;
    if (!o) { toast('اللينك مش مفهوم'); return; }
    if (state.orders.some(function (x) { return x.id === o.id; })) { toast('الطلب موجود بالفعل'); }
    else {
      o.status = 'pending'; o.txid = ''; o.paidAt = 0; o.by = '';
      state.orders.unshift(o); save(); render(); toast('اتضاف');
    }
    document.getElementById('pasteLink').value = '';
    refresh(false);
  }

  /* ---------- تصدير / استيراد ---------- */
  function exportAll() {
    var data = { v: 1, exported: new Date().toISOString(), orders: state.orders, settings: state.settings };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'usdtpay-orders-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }

  function importAll(file) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        var arr = Array.isArray(d) ? d : d.orders;
        if (!Array.isArray(arr)) throw new Error('bad');
        var byId = {};
        state.orders.concat(arr).forEach(function (o) { if (o && o.id) byId[o.id] = o; });
        state.orders = Object.keys(byId).map(function (k) { return byId[k]; });
        save(); render(); toast('تم الاستيراد (' + state.orders.length + ' طلب)');
      } catch (e) { toast('الملف مش صحيح'); }
    };
    r.readAsText(file);
  }

  /* ---------- ربط ---------- */
  document.getElementById('create').onclick = create;
  document.getElementById('amount').addEventListener('keydown', function (e) { if (e.key === 'Enter') create(); });
  document.getElementById('checkAll').onclick = function () { refresh(false); };
  document.getElementById('watch').onclick = toggleWatch;
  document.getElementById('addPasted').onclick = addPasted;
  document.getElementById('saveStore').onclick = function () {
    state.settings.store = document.getElementById('store').value.trim().slice(0, 60);
    saveSettings(); toast('تم الحفظ');
  };
  document.getElementById('exportBtn').onclick = exportAll;
  document.getElementById('importBtn').onclick = function () { document.getElementById('importFile').click(); };
  document.getElementById('importFile').onchange = function (e) { if (e.target.files[0]) importAll(e.target.files[0]); };

  render();
})();
