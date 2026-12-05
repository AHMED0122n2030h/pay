/* بوابة دفع USDT (TRC20) - المنطق المشترك.
   مفيش أي مفتاح سري هنا: العنوان المستخدم عنوان استقبال عام، والحقيقة كلها من البلوكشين. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CFG = {
    address: 'TFLt1hPiinTETF6oaB7DjfHxruBrJrdeeN',
    contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    decimals: 6,
    defaultStore: 'متجرنا',
    defaultWindowMin: 60,
    scanBase: 'https://apilist.tronscanapi.com',
    gridBase: 'https://api.trongrid.io',
    earlyMs: 120000,   // نسمح بتحويل قبل وقت الإنشاء بدقيقتين (فرق توقيت)
    graceMs: 600000    // ونقبل الدفع لحد 10 دقايق بعد انتهاء المهلة
  };

  /* ---------- أرقام ---------- */
  function toMicro(input) {
    var s = String(input === null || input === undefined ? '' : input).trim();
    s = s.replace(/[\u0660-\u0669]/g, function (d) { return String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)); })
         .replace(/[\u06F0-\u06F9]/g, function (d) { return String('\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9'.indexOf(d)); })
         .replace(/\u066B/g, '.')
         .replace(/\u066C/g, '')
         .replace(/\s/g, '');
    if (/^\d+,\d{1,6}$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    if (!/^\d{1,12}(\.\d{0,6})?$/.test(s)) return null;
    var p = s.split('.');
    var frac = ((p[1] || '') + '000000').slice(0, 6);
    var micro = Number(p[0]) * 1000000 + Number(frac);
    return Number.isFinite(micro) ? micro : null;
  }

  function fmtMicro(micro) {
    var n = Math.round(Number(micro) || 0);
    var neg = n < 0;
    n = Math.abs(n);
    var whole = Math.floor(n / 1000000);
    var frac = String(n % 1000000);
    while (frac.length < 6) frac = '0' + frac;
    frac = frac.replace(/0+$/, '');
    if (frac.length < 2) frac = (frac + '00').slice(0, 2);
    return (neg ? '-' : '') + whole + '.' + frac;
  }

  function usd(n) { return Math.round(Number(n) * 100) / 100; }

  /* ---------- تشفير الطلب في اللينك ---------- */
  function b64uEnc(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64uDec(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function randInt(max) {
    try {
      var a = new Uint32Array(1);
      (globalThis.crypto || {}).getRandomValues(a);
      if (a[0]) return a[0] % max;
    } catch (e) { /* fallback */ }
    return Math.floor(Math.random() * max);
  }

  function newOrder(opt) {
    opt = opt || {};
    var now = opt.now || Date.now();
    var base = Number(opt.amountMicro);
    var suffix = 1 + randInt(9999);           // 0.000001 .. 0.009999
    return {
      v: 1,
      id: 'o' + now.toString(36) + randInt(1296).toString(36) + randInt(1296).toString(36),
      base: base,
      uniq: base + suffix,
      created: now,
      expires: now + (Number(opt.windowMin) || CFG.defaultWindowMin) * 60000,
      note: String(opt.note || '').slice(0, 120),
      store: String(opt.store || CFG.defaultStore).slice(0, 60)
    };
  }

  function encodeOrder(o) {
    // اللينك بياخد بيانات الطلب الأساسية بس (مفيش حالة محلية ولا txid)
    return b64uEnc(JSON.stringify({
      v: 1, id: o.id, base: o.base, uniq: o.uniq,
      created: o.created, expires: o.expires,
      note: o.note || '', store: o.store || CFG.defaultStore
    }));
  }

  function decodeOrder(s) {
    try {
      var o = JSON.parse(b64uDec(s));
      if (!o || o.v !== 1) return null;
      if (!o.uniq || !o.created || !o.expires) return null;
      o.uniq = Number(o.uniq); o.base = Number(o.base || o.uniq);
      o.created = Number(o.created); o.expires = Number(o.expires);
      if (!(o.uniq > 0) || !(o.created > 0)) return null;
      return o;
    } catch (e) { return null; }
  }

  function baseDir() {
    if (typeof location === 'undefined') return '';
    return location.origin + location.pathname.replace(/(index|admin)\.html$/i, '');
  }

  function payUrl(o, base) {
    return (base || baseDir()) + '#o=' + encodeOrder(o);
  }

  /* ---------- قراءة التحويلات من الشبكة ---------- */
  function jget(url, ms) {
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, ms || 15000);
    return fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } })
      .then(function (r) {
        clearTimeout(t);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }, function (e) { clearTimeout(t); throw e; });
  }

  function fromTronScan(sinceMs) {
    var url = CFG.scanBase + '/api/token_trc20/transfers?limit=200&start=0&sort=-timestamp&count=true'
      + '&relatedAddress=' + CFG.address + '&contract_address=' + CFG.contract;
    return jget(url, 15000).then(function (d) {
      var list = (d && d.token_transfers) || [], out = [];
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (!t || !t.transaction_id) continue;
        if (t.to_address !== CFG.address) continue;
        if (t.contract_address && t.contract_address !== CFG.contract) continue;
        if (t.event_type && t.event_type !== 'Transfer') continue;
        if (t.confirmed === false) continue;
        var ts = Number(t.block_ts) || 0;
        if (sinceMs && ts && ts < sinceMs) continue;
        out.push({ txid: String(t.transaction_id), from: String(t.from_address || ''), to: String(t.to_address), micro: Number(t.quant), ts: ts, src: 'tronscan' });
      }
      if (!out.length && !list.length) throw new Error('empty');
      return out;
    });
  }

  function fromTronGrid(sinceMs) {
    var url = CFG.gridBase + '/v1/accounts/' + CFG.address + '/transactions/trc20'
      + '?only_to=true&contract_address=' + CFG.contract + '&limit=200'
      + (sinceMs ? '&min_timestamp=' + Math.max(0, Math.floor(sinceMs)) : '');
    return jget(url, 15000).then(function (d) {
      var list = (d && d.data) || [], out = [];
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        if (!t || !t.transaction_id || t.type !== 'Transfer') continue;
        if (String(t.to || '') !== CFG.address) continue;
        out.push({ txid: String(t.transaction_id), from: String(t.from || ''), to: String(t.to), micro: Number(t.value), ts: Number(t.block_timestamp) || 0, src: 'trongrid' });
      }
      return out;
    });
  }

  function fetchIncoming(sinceMs) {
    return fromTronScan(sinceMs).catch(function (e1) {
      return fromTronGrid(sinceMs).catch(function (e2) {
        var err = new Error('تعذر الوصول لشبكة Tron');
        err.detail = 'tronscan: ' + (e1 && e1.message) + ' | trongrid: ' + (e2 && e2.message);
        throw err;
      });
    });
  }

  /* ---------- المطابقة ---------- */
  function matchOrder(order, txs, usedTxids) {
    var used = usedTxids || new Set();
    for (var i = 0; i < (txs || []).length; i++) {
      var tx = txs[i];
      if (!tx || !tx.txid) continue;
      if (used.has(tx.txid)) continue;
      if (tx.to !== CFG.address) continue;
      if (Number(tx.micro) !== Number(order.uniq)) continue;
      if (tx.ts && tx.ts < order.created - CFG.earlyMs) continue;
      if (tx.ts && tx.ts > order.expires + CFG.graceMs) continue;
      return tx;
    }
    return null;
  }

  function isExpired(order, now) {
    return (now || Date.now()) > order.expires + CFG.graceMs;
  }

  return {
    CFG: CFG,
    toMicro: toMicro,
    fmtMicro: fmtMicro,
    usd: usd,
    b64uEnc: b64uEnc,
    b64uDec: b64uDec,
    newOrder: newOrder,
    encodeOrder: encodeOrder,
    decodeOrder: decodeOrder,
    payUrl: payUrl,
    baseDir: baseDir,
    fetchIncoming: fetchIncoming,
    matchOrder: matchOrder,
    isExpired: isExpired
  };
});
