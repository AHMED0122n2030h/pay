/* صفحة الدفع: تعرض المبلغ المميز والـ QR وتتأكد من البلوكشين وهي مفتوحة. */
(function () {
  'use strict';
  var CP = window.CP, CFG = CP.CFG;
  var view = document.getElementById('view');
  var storeEl = document.getElementById('storeName');
  var toastEl = document.getElementById('toast');

  var order = null;
  var tx = null;               // التحويل المطابق
  var timer = null;            // عداد الثواني
  var pollTimer = null;
  var polling = false;
  var lastCheck = 0;
  var failures = 0;
  var checking = false;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }

  function copy(text, msg) {
    function done() { toast(msg || 'تم النسخ'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else { fallback(); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('انسخ يدويًا'); }
      document.body.removeChild(ta);
    }
  }

  function hhmmss(ms) {
    if (ms < 0) ms = 0;
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return (h > 0 ? h + ':' + p(m) : p(m)) + ':' + p(sec);
  }

  function when(ts) {
    try {
      return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts));
    } catch (e) { return new Date(ts).toLocaleString(); }
  }

  /* ---------- شاشات ---------- */
  function renderInvalid() {
    view.innerHTML =
      '<div class="card center">' +
        '<div style="font-size:34px;margin-bottom:10px">🔗</div>' +
        '<div class="status-title">اللينك ناقص</div>' +
        '<div class="status-sub">لينك الدفع لازم يكون فيه رقم الطلب. اطلب من المتجر يبعتلك اللينك كامل.</div>' +
      '</div>' +
      '<div class="card center"><a class="btn" href="admin.html">لوحة الطلبات (للمتجر)</a></div>';
  }

  function renderPay() {
    var expired = CP.isExpired(order);
    view.innerHTML =
      '<div class="card amount-card">' +
        '<div class="lbl">المبلغ المطلوب بالظبط</div>' +
        '<div class="amount" id="amt">' + esc(CP.fmtMicro(order.uniq)) + ' <small>USDT</small></div>' +
        '<div class="warn-box">ابعت المبلغ ده <b>بالظبط</b> زي ما هو، بالأرقام اللي بعد العلامة. ' +
        'لو قرّبته (مثلاً ' + esc(CP.fmtMicro(order.base)) + ' بس) مش هنعرف نربطه بطلبك لوحده.</div>' +
        '<button class="btn-block" id="copyAmt">نسخ المبلغ</button>' +
      '</div>' +
      (order.note ? '<div class="card"><div class="lbl">الطلب</div><div style="font-size:14px">' + esc(order.note) + '</div></div>' : '') +
      '<div class="card">' +
        '<div class="lbl">حوّل على العنوان ده (شبكة Tron)</div>' +
        '<div class="qr-box" id="qr"></div>' +
        '<div class="addr">' + esc(CFG.address) + '</div>' +
        '<button class="btn-block" id="copyAddr">نسخ العنوان</button>' +
        '<div class="net-warn">شبكة <b>Tron (TRC20)</b> بس. متبعتش TRX ولا أي شبكة تانية، الفلوس مش بترجع.</div>' +
      '</div>' +
      '<div class="card status-card" id="statusCard">' +
        '<div class="dot live" id="dot"></div>' +
        '<div style="flex:1">' +
          '<div class="status-title" id="stTitle">' + (expired ? 'المهلة خلصت' : 'بنستنى الدفع...') + '</div>' +
          '<div class="status-sub" id="stSub">' +
            (expired
              ? 'المهلة خلصت، بس لسه بنفحص. لو كنت دفعت، سيب الصفحة مفتوحة شوية أو ابعت صورة التحويل للمتجر.'
              : 'بنفحص الشبكة كل شوية لوحدنا. سيب الصفحة مفتوحة لحد ما تظهر رسالة التأكيد.') +
          '</div>' +
          '<div class="status-sub" id="stMeta" style="margin-top:8px">' +
            'متبقي: <b id="left">' + hhmmss(order.expires - Date.now()) + '</b> · آخر فحص: <span id="last">—</span>' +
          '</div>' +
          '<button class="btn-block" id="checkNow">تحقق الآن</button>' +
        '</div>' +
      '</div>';

    document.getElementById('copyAmt').onclick = function () { copy(CP.fmtMicro(order.uniq), 'تم نسخ المبلغ'); };
    document.getElementById('copyAddr').onclick = function () { copy(CFG.address, 'تم نسخ العنوان'); };
    document.getElementById('checkNow').onclick = function () { check(true); };

    try {
      var qr = qrcode(0, 'M');
      qr.addData(CFG.address);
      qr.make();
      document.getElementById('qr').innerHTML = qr.createImgTag(6, 0);
    } catch (e) {
      document.getElementById('qr').innerHTML =
        '<div style="color:#334155;font-size:12px;text-align:center;padding:16px">تعذر توليد QR، انسخ العنوان</div>';
    }
  }

  function renderPaid() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    view.innerHTML =
      '<div class="card center">' +
        '<div style="font-size:44px;margin-bottom:6px">✅</div>' +
        '<div class="paid-big">تم استلام الدفع</div>' +
        '<div class="status-sub">وصل ' + esc(CP.fmtMicro(tx.micro)) + ' USDT على محفظة المتجر.</div>' +
        '<div style="margin-top:14px">' +
          '<div class="kv"><span>المبلغ</span><span style="direction:ltr">' + esc(CP.fmtMicro(tx.micro)) + ' USDT</span></div>' +
          '<div class="kv"><span>الوقت</span><span>' + esc(when(tx.ts)) + '</span></div>' +
          '<div class="kv"><span>الطلب</span><span style="font-family:monospace;direction:ltr">' + esc(order.id) + '</span></div>' +
        '</div>' +
        '<div class="txid">' + esc(tx.txid) + '</div>' +
        '<a class="btn btn-block" target="_blank" rel="noopener" href="https://tronscan.org/#/transaction/' + esc(tx.txid) + '">شوف التحويل على TronScan</a>' +
        '<div class="status-sub" style="margin-top:12px">تقدر تقفل الصفحة دلوقتي.</div>' +
      '</div>';
    if (navigator.vibrate) { try { navigator.vibrate(120); } catch (e) {} }
  }

  /* ---------- الفحص ---------- */
  function check(manual) {
    if (checking || !order) return;
    checking = true;
    if (manual) {
      var b = document.getElementById('checkNow');
      if (b) { b.textContent = 'بنفحص...'; b.disabled = true; }
    }
    CP.fetchIncoming(order.created - CFG.earlyMs).then(function (txs) {
      checking = false; failures = 0;
      lastCheck = Date.now();
      var meta = document.getElementById('last');
      if (meta) meta.textContent = new Date(lastCheck).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
      var hit = CP.matchOrder(order, txs, null);
      if (hit) { tx = hit; renderPaid(); return; }
      var b2 = document.getElementById('checkNow');
      if (b2) { b2.textContent = 'تحقق الآن'; b2.disabled = false; }
      if (CP.isExpired(order)) {
        var t1 = document.getElementById('stTitle'), d1 = document.getElementById('dot');
        if (t1) t1.textContent = 'المهلة خلصت ومفيش دفع مطابق';
        if (d1) { d1.className = 'dot bad'; }
        var s1 = document.getElementById('stSub');
        if (s1) s1.textContent = 'لو كنت حوّلت، اتأكد إن المبلغ بالظبط ' + CP.fmtMicro(order.uniq) + ' USDT على شبكة TRC20. أو ابعت صورة التحويل للمتجر.';
      }
      schedule(manual ? 20000 : (CP.isExpired(order) ? 60000 : 20000));
    }).catch(function (err) {
      checking = false;
      failures++;
      var b3 = document.getElementById('checkNow');
      if (b3) { b3.textContent = 'تحقق الآن'; b3.disabled = false; }
      var s2 = document.getElementById('stSub');
      if (s2 && failures >= 2) {
        s2.textContent = 'الشبكة مش بترد دلوقتي (' + (err && err.message ? err.message : 'خطأ') + '). بنعيد المحاولة لوحدنا. متقلقش، الدفع بيوصل المحفظة برضه.';
      }
      schedule(Math.min(90000, 15000 * failures));
    });
  }

  function schedule(ms) {
    if (pollTimer) clearTimeout(pollTimer);
    if (tx) return;
    if (document.hidden) return;              // نوقف ونكمل لما ترجع الصفحة
    pollTimer = setTimeout(function () { check(false); }, ms);
  }

  function tick() {
    var left = document.getElementById('left');
    if (left) left.textContent = hhmmss(order.expires - Date.now());
    if (!tx && order && CP.isExpired(order)) {
      var t = document.getElementById('stTitle');
      if (t && t.textContent === 'بنستنى الدفع...') t.textContent = 'المهلة خلصت، لسه بنفحص';
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !tx) { check(false); }
  });

  /* ---------- بداية ---------- */
  function reset() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (timer) { clearInterval(timer); timer = null; }
    tx = null; checking = false; failures = 0; lastCheck = 0; order = null;
  }

  function start() {
    reset();
    var hash = location.hash || '';
    var m = /(?:^#|&)o=([A-Za-z0-9_\-]+)/.exec(hash);
    order = m ? CP.decodeOrder(m[1]) : null;
    if (!order) { renderInvalid(); return; }
    storeEl.textContent = order.store || CFG.defaultStore;
    document.title = 'دفع ' + CP.fmtMicro(order.uniq) + ' USDT · ' + (order.store || CFG.defaultStore);
    renderPay();
    timer = setInterval(tick, 1000);
    check(true);
  }

  window.addEventListener('hashchange', function () { start(); });

  start();
})();
