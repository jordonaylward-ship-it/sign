/* Hub Sign seal, v2, 30 Nov 2026. v1 was 29 Nov.
   Puts the signatures, the stamps and the envelope ID onto the original PDFs, and makes the certificate of completion.
   From v2 the stamp and the certificate are laid out the way DocuSign's are: a bracket with Signed by and the signature
   ID, grey section bars, three columns. Our own name and colour, never theirs.
   The same file runs in the client signing page, in the Hub Sign tab and in node. Keep the copies identical.
   Browser: load pdf-lib first, it sets window.PDFLib. Node: require('./seal.js'). */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make((function () {
    try { return require('pdf-lib'); } catch (e) { return require(require('path').join(__dirname, '..', 'vendor', 'pdf-lib.min.js')); }
  })());
  else root.HubSeal = make(root.PDFLib);
})(typeof self !== 'undefined' ? self : this, function (PDFLib) {
  'use strict';
  var PDFDocument = PDFLib.PDFDocument, StandardFonts = PDFLib.StandardFonts, rgb = PDFLib.rgb, degrees = PDFLib.degrees;
  var ROUND = PDFLib.LineCapStyle ? PDFLib.LineCapStyle.Round : 1;
  var TZ = 'Australia/Brisbane', TZNAME = 'AEST';
  var INK = rgb(0.09, 0.27, 0.66), GREY = rgb(0.4, 0.43, 0.48), DARK = rgb(0.09, 0.1, 0.12);
  var RULE = rgb(0.86, 0.88, 0.91), SOFT = rgb(0.96, 0.97, 0.98), GOOD = rgb(0.07, 0.5, 0.29);
  var BRACKET = rgb(0.11, 0.35, 0.86), BAR = rgb(0.862, 0.862, 0.862), INKBLACK = rgb(0, 0, 0);
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var VERSION = 'Hub Sign 2';

  // ---------- times, all from the signing server's clock, shown in Brisbane time and UTC
  function tp(iso, tz) {
    var f = new Intl.DateTimeFormat('en-AU', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    var p = {};
    f.formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return { d: +p.day, m: +p.month, y: +p.year, h: +p.hour % 24, mi: p.minute, s: p.second };
  }
  function ampm(h) { return { h: (h % 12) || 12, a: h < 12 ? 'am' : 'pm' }; }
  function when(iso) {
    if (!iso) return '';
    var t = tp(iso, TZ), a = ampm(t.h);
    return t.d + ' ' + MON[t.m - 1] + ' ' + t.y + ', ' + a.h + ':' + t.mi + ':' + t.s + ' ' + a.a + ' ' + TZNAME;
  }
  function whenShort(iso) {
    var t = tp(iso, TZ), a = ampm(t.h);
    return t.d + ' ' + MON[t.m - 1] + ' ' + t.y + ' ' + a.h + ':' + t.mi + ' ' + a.a + ' ' + TZNAME;
  }
  function utc(iso) {
    var t = tp(iso, 'UTC');
    return (t.h < 10 ? '0' : '') + t.h + ':' + t.mi + ':' + t.s + ' UTC';
  }
  // the certificate's times: 25/11/2026 1:31:32 PM, Brisbane time, the zone is named once at the top
  function stamp(iso) {
    if (!iso) return '';
    var t = tp(iso, TZ), a = ampm(t.h);
    return (t.d < 10 ? '0' : '') + t.d + '/' + (t.m < 10 ? '0' : '') + t.m + '/' + t.y + ' ' + a.h + ':' + t.mi + ':' + t.s + ' ' + a.a.toUpperCase();
  }
  function mobile(ua) { return /iPhone|iPad|Android|Mobile/.test(ua || ''); }
  function dmy(iso) {
    var t = tp(iso, TZ);
    return (t.d < 10 ? '0' : '') + t.d + '/' + (t.m < 10 ? '0' : '') + t.m + '/' + t.y;
  }
  function device(ua) {
    if (!ua) return 'Not recorded';
    var os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' :
      /Windows/.test(ua) ? 'Windows' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : 'another system';
    var br = /EdgA?\/|EdgiOS/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' :
      /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
    return br + ' on ' + os;
  }
  var EVENT = {
    created: 'Envelope created', sent: 'Sent to signer', opened: 'Opened the link', code_ok: 'Access code entered',
    code_bad: 'Wrong access code entered', code_locked: 'Locked after wrong codes', code_new: 'New access code issued',
    consent: 'Agreed to sign electronically', viewed: 'Viewed the documents', signed: 'Signed', completed: 'Completed',
    voided: 'Voided by sender', stored: 'Signed copy stored'
  };

  // ---------- text the standard fonts can draw. Accents are dropped, anything else becomes a question mark
  function cleaner(font) {
    var ok = {};
    font.getCharacterSet().forEach(function (c) { ok[c] = 1; });
    return function (s) {
      s = String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
        .replace(/[–—−]/g, ' ').replace(/\s+/g, ' ').trim();
      var out = '';
      for (var i = 0; i < s.length; i++) {
        var ch = s[i];
        if (ok[ch.charCodeAt(0)]) { out += ch; continue; }
        var base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
        out += base && ok[base.charCodeAt(0)] ? base : '?';
      }
      return out;
    };
  }
  function fit(font, text, size, maxW, min) {
    while (size > (min || 4) && font.widthOfTextAtSize(text, size) > maxW) size -= 0.25;
    return size;
  }
  function clip(font, text, size, maxW) {
    if (font.widthOfTextAtSize(text, size) <= maxW) return text;
    while (text.length > 1 && font.widthOfTextAtSize(text + '...', size) > maxW) text = text.slice(0, -1);
    return text + '...';
  }

  // ---------- page geometry. Fields are kept as fractions of the page as it shows on screen, rotation included
  function geom(page) {
    var r = ((page.getRotation().angle % 360) + 360) % 360, b = page.getCropBox();
    var side = r === 90 || r === 270;
    var W = side ? b.height : b.width, H = side ? b.width : b.height;
    function map(u, v) {
      if (r === 90) return { x: b.x + v, y: b.y + u };
      if (r === 180) return { x: b.x + b.width - u, y: b.y + v };
      if (r === 270) return { x: b.x + b.width - v, y: b.y + b.height - u };
      return { x: b.x + u, y: b.y + b.height - v };
    }
    return {
      W: W, H: H,
      image: function (img, u, v, w, h) { var p = map(u, v + h); page.drawImage(img, { x: p.x, y: p.y, width: w, height: h, rotate: degrees(r) }); },
      text: function (t, u, vb, size, font, color) { var p = map(u, vb); page.drawText(t, { x: p.x, y: p.y, size: size, font: font, color: color, rotate: degrees(r) }); },
      line: function (u1, v1, u2, v2, t, color) {
        var a = map(u1, v1), b = map(u2, v2);
        page.drawLine({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y }, thickness: t, color: color, lineCap: ROUND });
      },
      rect: function (u, v, w, h, o) {
        var p = map(u, v + h);
        page.drawRectangle({ x: p.x, y: p.y, width: w, height: h, rotate: degrees(r), color: o.fill, borderColor: o.border,
          borderWidth: o.border ? (o.bw || 0.6) : 0, opacity: o.opacity == null ? 1 : o.opacity, borderOpacity: 1 });
      }
    };
  }

  function contain(img, w, h) {
    var s = Math.min(w / img.width, h / img.height);
    return { w: img.width * s, h: img.height * s };
  }
  // the certificate's pages have no turn, so geom draws on them as they are
  var flat = geom;

  /* the stamp, all inside the box: a rounded bracket down the left, Signed by on its top arm, the signature in the middle,
     the signature ID on its bottom arm. u and v are the box's top left, down the page, as the field sits on screen.
     label false leaves Signed by off, for initials */
  function bracket(g, img, u, v, w, h, id, hb, hv, label) {
    var ls = Math.max(3.4, Math.min(7.2, h * 0.2)), lw = Math.max(3.2, Math.min(6.6, h * 0.185));
    var bw = Math.max(0.7, Math.min(1.9, h * 0.05)), r = Math.min(h * 0.2, 6.5);
    var yt = v + ls * 0.62, yb = v + h - lw * 0.5, x0 = u + bw / 2;
    var arm = Math.max(r + 1.2, Math.min(w * 0.17, (yb - yt) * 0.55));
    var pts = [[x0 + arm, yt], [x0 + r, yt]], k, a;
    for (k = 1; k <= 6; k++) { a = Math.PI / 2 * k / 6; pts.push([x0 + r - r * Math.sin(a), yt + r - r * Math.cos(a)]); }
    pts.push([x0, yb - r]);
    for (k = 1; k <= 6; k++) { a = Math.PI / 2 * k / 6; pts.push([x0 + r - r * Math.cos(a), yb - r + r * Math.sin(a)]); }
    pts.push([x0 + arm, yb]);
    for (k = 1; k < pts.length; k++) g.line(pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1], bw, BRACKET);
    var tx = x0 + arm + bw + 0.8, room = Math.max(u + w - tx, 10);
    if (label !== false) { var lab = 'Signed by:', s1 = fit(hb, lab, ls, room, 3); g.text(lab, tx, yt + s1 * 0.36, s1, hb, INKBLACK); }
    if (id) { var s2 = fit(hv, id, lw, room, 3); g.text(clip(hv, id, s2, room), tx, yb + s2 * 0.36, s2, hv, INKBLACK); }
    var top = yt + (label === false ? bw : ls * 0.55), bot = yb - lw * 0.55, sw = w - bw - 3.5;
    var d = contain(img, sw, Math.max(bot - top, 4));
    g.image(img, x0 + bw + 2.2, top + (bot - top - d.h) / 2, d.w, d.h);
  }

  // ---------- who signed. A server 3 envelope lists them, one or two, older ones keep their one signer at the top.
  // o.sigs and o.inits hold each one's pictures by signer number, o.sig and o.init are signer 1's the way they came before
  function people(o) {
    var env = o.env || {}, sigs = o.sigs || {}, inits = o.inits || {};
    var list = env.signers && env.signers.length ? env.signers : [{ n: 1, name: (env.signer || {}).name, email: (env.signer || {}).email,
      mobile: (env.signer || {}).mobile, signatureId: env.signatureId, sigMethod: env.sigMethod, signedAt: env.signedAt }];
    return list.map(function (x) {
      var n = x.n || 1;
      return { n: n, name: x.name || '', email: x.email || '', mobile: x.mobile || '', sid: String(x.signatureId || '').toUpperCase(),
        method: x.sigMethod || '', at: x.signedAt || o.signedAt || env.signedAt, sig: sigs[n] || (n === 1 ? o.sig : null) || null,
        init: inits[n] || (n === 1 ? o.init : null) || null };
    });
  }

  // ---------- one signed document: stamps, field values and the envelope ID on every page
  async function signDoc(bytes, docIndex, o) {
    var pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    var hv = await pdf.embedFont(StandardFonts.Helvetica), hb = await pdf.embedFont(StandardFonts.HelveticaBold);
    var clean = cleaner(hv);
    var signedAt = o.signedAt, P = people(o), emb = {};
    for (var k = 0; k < P.length; k++) emb[P[k].n] = { p: P[k], sig: P[k].sig ? await pdf.embedPng(P[k].sig) : null, ini: P[k].init ? await pdf.embedPng(P[k].init) : null };
    var pages = pdf.getPages();
    pages.forEach(function (page, pi) {
      var g = geom(page);
      g.text('Hub Sign Envelope ID: ' + o.env.id, 14, 11, 6.5, hv, GREY);
      o.fields.filter(function (f) { return f.doc === docIndex && f.page === pi; }).forEach(function (f) {
        var u = f.fx * g.W, v = f.fy * g.H, w = f.fw * g.W, h = f.fh * g.H, val = o.values[f.id];
        var e = emb[f.who || 1] || emb[P[0].n], who = e.p, sig = e.sig, ini = e.ini, sid = who.sid;
        if (f.type === 'sign' && sig) {
          bracket(g, sig, u, v, Math.max(w, 40), Math.max(h, 18), sid, hb, hv, true);
        } else if (f.type === 'initial' && (ini || sig)) {
          bracket(g, ini || sig, u, v, Math.max(w, 24), Math.max(h, 14), sid.slice(0, 6), hb, hv, false);
        } else if (f.type === 'date' || f.type === 'name' || f.type === 'text' || f.type === 'email') {
          var txt = clean(f.type === 'date' ? dmy(who.at || signedAt) : f.type === 'name' ? who.name : f.type === 'email' ? (val || who.email || '') : (val || ''));
          if (!txt) return;
          var sz = fit(hv, txt, Math.min(10, h * 0.72), w - 2, 5);
          g.text(txt, u + 1, v + h / 2 + sz * 0.35, sz, hv, DARK);
        } else if (f.type === 'check' && val) {
          var s = Math.min(w, h) * 0.8, cx = u + w / 2, cy = v + h / 2;
          g.text('X', cx - hb.widthOfTextAtSize('X', s) / 2, cy + s * 0.36, s, hb, DARK);
        }
      });
    });
    pdf.setTitle((o.env.docs[docIndex] || {}).name || 'Signed document');
    pdf.setProducer(VERSION);
    pdf.setCreator(VERSION);
    pdf.setCreationDate(new Date(signedAt));
    pdf.setModificationDate(new Date(signedAt));
    pdf.setKeywords(['Envelope ID ' + o.env.id]);
    return pdf.save();
  }

  // ---------- the certificate of completion, A4, laid out the way DocuSign's is, as many pages as it takes
  async function certificate(o) {
    var pdf = await PDFDocument.create();
    var hv = await pdf.embedFont(StandardFonts.Helvetica), hb = await pdf.embedFont(StandardFonts.HelveticaBold);
    var mono = await pdf.embedFont(StandardFonts.Courier);
    var clean = cleaner(hv), env = o.env, ev = [];
    // the steps up to the moment it completed. Filing and emailing after that are in the server log, not here
    (o.events || []).some(function (e) { if (EVENT[e.what] && e.what !== 'stored') ev.push(e); return e.what === 'completed'; });
    var P = people(o), many = P.length > 1;
    for (var k = 0; k < P.length; k++) { P[k].sigImg = P[k].sig ? await pdf.embedPng(P[k].sig) : null; P[k].iniImg = P[k].init ? await pdf.embedPng(P[k].init) : null; }
    var W = 595.28, H = 841.89, L = 26, R = W - 26, C = [L + 1, 208, 392], FS = 8.6, LH = 12.6, BOT = 46;
    var page, y, n = 0;
    function newPage() {
      page = pdf.addPage([W, H]); n++;
      // the mark: the stamp's bracket, then the name
      var mw = hb.widthOfTextAtSize('Hub Sign', 15);
      page.drawSvgPath('M 9 0 L 4 0 Q 0 0 0 4 L 0 13 Q 0 17 4 17 L 9 17', { x: R - mw - 16, y: H - 29.5, borderColor: BRACKET, borderWidth: 2.6, borderLineCap: ROUND });
      page.drawText('Hub Sign', { x: R - mw, y: H - 43, size: 15, font: hb, color: DARK });
      if (n > 1) page.drawText('Envelope Id: ' + env.id + ', page ' + n, { x: L, y: H - 41, size: 7.5, font: hv, color: GREY });
      y = H - 56;
    }
    function need(h) { if (y - h < BOT) newPage(); }
    function put(t, x, font, size, color) { page.drawText(t, { x: x, y: y, size: size || FS, font: font || hv, color: color || DARK }); }
    function cell(t, i, font, size, color) {
      if (t == null || t === '') return;
      var f = font || hv, z = size || FS, room = (i < 2 ? C[i + 1] : R) - C[i] - 6;
      put(clip(f, clean(t), z, room), C[i], f, z, color);
    }
    function wrap(t, size, font, maxW) {
      var words = clean(t).split(' '), lines = [], cur = '';
      words.forEach(function (w) {
        var tryIt = cur ? cur + ' ' + w : w;
        if (font.widthOfTextAtSize(tryIt, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = tryIt;
      });
      if (cur) lines.push(cur);
      return lines;
    }
    function bar(titles, keep) {
      need(18 + (keep || 2) * LH); y -= 7;
      page.drawRectangle({ x: L, y: y - 16, width: R - L, height: 16, color: BAR });
      titles.forEach(function (t, i) { if (t) page.drawText(t, { x: C[i], y: y - 11.6, size: 10.2, font: hb, color: INKBLACK }); });
      y -= 16 + 11.2;
    }
    function row(cells, fonts) { need(LH); cells.forEach(function (t, i) { cell(t, i, fonts && fonts[i]); }); y -= LH; }
    function find(what) { for (var i = 0; i < ev.length; i++) if (ev[i].what === what) return ev[i]; return null; }
    function last(what) { for (var i = ev.length - 1; i >= 0; i--) if (ev[i].what === what) return ev[i]; return null; }
    // a step by one signer. Steps logged before server 3 carry no number and are signer 1's
    function firstBy(what, nn) { for (var i = 0; i < ev.length; i++) if (ev[i].what === what && (ev[i].who || 1) === nn) return ev[i]; return null; }
    function lastBy(what, nn) { for (var i = ev.length - 1; i >= 0; i--) if (ev[i].what === what && (ev[i].who || 1) === nn) return ev[i]; return null; }
    function nameOf(nn) { for (var i = 0; i < P.length; i++) if (P[i].n === nn) return P[i].name; return ''; }

    var done = last('completed') || last('signed'), sentE = find('sent'), cr = find('created'), cs = find('consent');
    var seen = find('viewed') || cs || find('code_ok'), signedE = last('signed') || done || {};
    var status = env.status === 'voided' ? 'Voided' : done ? 'Completed' : 'Not completed';
    var pagesAll = 0; (env.docs || []).forEach(function (d) { pagesAll += d.pages || 0; });
    var nSig = (o.fields || []).filter(function (f) { return f.type === 'sign'; }).length;
    var nIni = (o.fields || []).filter(function (f) { return f.type === 'initial'; }).length;
    var titles = (env.docs || []).map(function (d) { return String(d.name || '').replace(/\.pdf$/i, ''); }).join(', ');

    newPage();
    bar(['Certificate Of Completion']);
    row(['Envelope Id: ' + env.id, null, 'Status: ' + status]);
    wrap('Subject: Please sign: ' + titles, FS, hv, C[2] - C[0] - 10).forEach(function (l) { need(LH); put(l, C[0]); y -= LH; });
    row(['Document Pages: ' + pagesAll, 'Signatures: ' + nSig, 'Envelope Originator:']);
    var certAt = { page: page, y: y };
    row(['Certificate Pages:', 'Initials: ' + nIni, env.sender.name]);
    row(['AutoNav: Enabled', null, env.sender.title || '']);
    row(['Envelope Id Stamping: Enabled', null, env.sender.email || '']);
    row(['Time Zone: UTC+10:00 Brisbane', null, cr && cr.ip ? 'IP Address: ' + cr.ip : null]);

    bar(['Record Tracking']);
    row(['Status: Original', 'Holder: ' + env.sender.name, 'Location: Hub Sign']);
    need(LH); if (cr) put(stamp(cr.at), C[0] + 18); if (env.sender.email) put(clip(hv, clean(env.sender.email), FS, C[2] - C[1] - 26), C[1] + 18); y -= LH;

    bar(['Signer Events', 'Signature', 'Timestamp'], 6);
    P.forEach(function (p, k) {
      var seenP = firstBy('viewed', p.n) || firstBy('consent', p.n) || firstBy('code_ok', p.n);
      var signedP = lastBy('signed', p.n) || (many ? {} : done) || {};
      if (k) { need(108); y -= 6; page.drawRectangle({ x: C[0], y: y + 9, width: R - C[0], height: 0.5, color: RULE }); y -= 6; }
      var top = y, c1 = [p.name];
      if (p.email) c1.push(p.email);
      if (p.mobile) c1.push(p.mobile);
      c1 = c1.concat(wrap('Security Level: Link with a 6 digit access code', FS, hv, C[1] - C[0] - 10));
      c1.forEach(function (t, i) { page.drawText(clip(hv, clean(t), FS, C[1] - C[0] - 8), { x: C[0], y: top - i * LH, size: FS, font: hv, color: DARK }); });
      var c3 = [];
      if (sentE) c3.push('Sent: ' + stamp(sentE.at));
      if (seenP) c3.push('Viewed: ' + stamp(seenP.at));
      if (signedP.at) c3.push('Signed: ' + stamp(signedP.at));
      c3.forEach(function (t, i) { page.drawText(t, { x: C[2], y: top - i * LH, size: FS, font: hv, color: DARK }); });
      var sy = top + 8.5;                                   // the stamp's top, level with the top of the first line
      if (p.sigImg) {
        var g = flat(page);
        bracket(g, p.sigImg, C[1], H - sy, 118, 40, p.sid, hb, hv, true);
        if (p.iniImg) bracket(g, p.iniImg, C[1] + 124, H - sy, 46, 30, p.sid.slice(0, 6), hb, hv, false);
        sy -= 46;
      }
      var c2 = ['Signature Adoption: ' + (p.method === 'typed' ? 'Pre-selected Style' : 'Drawn on Device')];
      if (signedP.ip) c2.push('Using IP Address: ' + signedP.ip);
      if (signedP.ua) c2.push(mobile(signedP.ua) ? 'Signed using mobile' : 'Signed using ' + device(signedP.ua));
      c2.forEach(function (t, i) { page.drawText(clip(hv, clean(t), FS, C[2] - C[1] - 8), { x: C[1], y: sy - 8.5 - i * LH, size: FS, font: hv, color: DARK }); });
      y = Math.min(top - c1.length * LH, top - c3.length * LH, sy - 8.5 - c2.length * LH) - 4;
    });
    need(LH * 3);
    put('Electronic Record and Signature Disclosure:', C[0], hb, FS - 0.2, INKBLACK); y -= LH;
    P.forEach(function (p) {
      var c = firstBy('consent', p.n);
      put((many ? p.name + ', ' : '') + (c ? 'Accepted: ' + stamp(c.at) : 'Not accepted'), C[0] + 10); y -= LH;
    });
    wrap(env.consentText || '', 7.8, hv, C[2] - C[0] - 20).forEach(function (l) { need(11); put(l, C[0] + 10, hv, 7.8, GREY); y -= 10.6; });

    bar(['Envelope Summary Events', 'Status', 'Timestamps'], 4);
    if (sentE) row(['Envelope Sent', 'Fingerprinted', stamp(sentE.at)]);
    if (seen) row(['Certified Delivered', 'Code Checked', stamp(seen.at)]);
    if (signedE.at) row(['Signing Complete', 'Code Checked', stamp(signedE.at)]);
    if (done && status === 'Completed') row(['Completed', 'Code Checked', stamp(done.at)]);
    var vd = last('voided'); if (vd) row(['Voided', 'By sender', stamp(vd.at)]);

    bar(['Documents', 'Pages', 'Fingerprint SHA 256'], 2);
    (env.docs || []).forEach(function (dct) {
      need(LH * 2);
      cell(dct.name, 0); cell(String(dct.pages), 1);
      put((dct.sha256 || '').slice(0, 32), C[2], mono, 7.6); y -= LH - 2.6;
      put((dct.sha256 || '').slice(32), C[2], mono, 7.6); y -= LH + 1;
    });

    bar(['Envelope History', 'IP Address and Device', 'Timestamp'], 3);
    ev.forEach(function (e) {
      var what = many && e.what === 'sent' ? 'Sent to signers' : EVENT[e.what] || clean(e.what);
      if (many && e.who) what += ', ' + (nameOf(e.who).split(/\s+/)[0] || 'signer ' + e.who);
      row([what, e.ua ? (e.ip ? e.ip + ', ' : '') + device(e.ua) : (e.ip || clean(e.by || '')), stamp(e.at)]);
    });

    need(44); y -= 4;
    page.drawRectangle({ x: L, y: y, width: R - L, height: 0.6, color: BAR }); y -= 12;
    wrap('Made by ' + VERSION + ' for ' + env.sender.name + '. Each step was written to the signing server log the moment it happened, ' +
      'with the time from the server clock. The fingerprint of each document is the SHA 256 of the PDF before it was signed, so any copy ' +
      'can be checked against it. The signed copy carries the envelope ID on every page and a stamp on every signature.', 7.2, hv, R - L)
      .forEach(function (l) { put(l, L, hv, 7.2, GREY); y -= 9.6; });

    certAt.page.drawText(String(n), { x: C[0] + hv.widthOfTextAtSize('Certificate Pages: ', FS), y: certAt.y, size: FS, font: hv, color: DARK });
    pdf.setTitle('Certificate Of Completion ' + env.id);
    pdf.setProducer(VERSION); pdf.setCreator(VERSION);
    if (done) { pdf.setCreationDate(new Date(done.at)); pdf.setModificationDate(new Date(done.at)); }
    return pdf.save();
  }

  async function merge(list, title, at) {
    var out = await PDFDocument.create();
    for (var i = 0; i < list.length; i++) {
      var src = await PDFDocument.load(list[i], { updateMetadata: false });
      (await out.copyPages(src, src.getPageIndices())).forEach(function (p) { out.addPage(p); });
    }
    out.setTitle(title); out.setProducer(VERSION); out.setCreator(VERSION);
    if (at) { out.setCreationDate(new Date(at)); out.setModificationDate(new Date(at)); }
    return out.save();
  }

  /* o = { docs: [Uint8Array original PDF], fields: [{id, type, doc, page, fx, fy, fw, fh}], values: {fieldId: text or true},
           sig: png bytes, init: png bytes or null, signedAt: server time of the signing,
           env: {id, signatureId, sigMethod, status, sender:{name,email}, signer:{name,email,mobile}, consentText, docs:[{name,pages,sha256}]},
           events: [{at, what, ip, ua, by}] }
     gives { docs: [signed PDF per document], certificate, combined: all documents then the certificate } */
  async function seal(o) {
    var signed = [];
    for (var i = 0; i < o.docs.length; i++) signed.push(await signDoc(o.docs[i], i, o));
    var cert = await certificate(o);
    var combined = await merge(signed.concat([cert]), 'Signed ' + o.env.id, o.signedAt);
    return { docs: signed, certificate: cert, combined: combined };
  }

  async function sha256(bytes) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      var h = await crypto.subtle.digest('SHA-256', bytes);
      return Array.prototype.map.call(new Uint8Array(h), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
    }
    if (typeof require === 'function') return require('crypto').createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    throw new Error('This page needs https to check document fingerprints');
  }

  return { seal: seal, signDoc: signDoc, certificate: certificate, merge: merge, sha256: sha256,
    when: when, whenShort: whenShort, utc: utc, dmy: dmy, stamp: stamp, device: device, EVENT: EVENT, VERSION: VERSION };
});
