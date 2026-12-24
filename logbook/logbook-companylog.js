/* 회사 Flight Log 출력물(사진) → 로그북 기록
 * OCR한 줄 글자를 해석하고, 검산(Duty time = R/I − R/O, T/S ≤ Duty time, 앞뒤 구간 이어짐)으로 오독을 바로잡습니다.
 * 칸: Date · A/C · HL · FLT NO · Route · IRR · Duty · R/O · R/I · Duty time · T/S · N/T · I/T · T/O · L/D
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logbook-core.js'));
  else root.LOGBOOK_COMPANY = factory(root.LOGBOOK);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';
  const MIN = 60000, DAY = 86400000;
  const pad2 = n => (n < 10 ? '0' : '') + n;
  const DIGIT = { O: '0', o: '0', D: '0', Q: '0', I: '1', l: '1', '|': '1', i: '1', Z: '2', S: '5', s: '5', B: '8', '&': '8', G: '6' };

  /* ---------- 숫자 덩어리 → 후보 ---------- */

  /** "0142" "01:42" "0&55"(→0855) "06:224"(한 자리 더 읽힘) → [{v: 분, cost}] */
  function clockCands(raw) {
    const d = [...String(raw || '')].map(c => (c >= '0' && c <= '9' ? c : DIGIT[c] || '')).join('');
    const out = new Map();
    const add = (s, c) => { if (s.length !== 4) return; const h = +s.slice(0, 2), m = +s.slice(2); if (h < 24 && m < 60) { const v = h * 60 + m; if (!out.has(v) || out.get(v) > c) out.set(v, c); } };
    if (d.length === 4) add(d, 0);
    if (d.length === 3) add('0' + d, 1);
    if (d.length === 5) for (let i = 0; i < 5; i++) add(d.slice(0, i) + d.slice(i + 1), 1); // 한 글자 더 읽힘
    return [...out].map(([v, cost]) => ({ v, cost }));
  }

  /** 시간 칸 4개(Duty time, T/S, N/T, I/T)가 붙어서 읽힌 숫자열 → 가능한 나눔 [{vals:[분×4], cost}] */
  function splitDurations(digits) {
    const res = [];
    const rec = (i, acc, cost) => {
      if (acc.length === 4) { if (i === digits.length) res.push({ vals: acc, cost }); else if (digits.length - i <= 1) res.push({ vals: acc, cost: cost + 1 }); return; }
      for (const len of [3, 4]) {
        const s = digits.slice(i, i + len);
        if (s.length < len) continue;
        const h = +s.slice(0, len - 2), m = +s.slice(len - 2);
        if (m >= 60 || h > 23) continue;
        rec(i + len, acc.concat(h * 60 + m), cost + (len === 4 && s[0] === '0' ? 0.2 : 0));
      }
    };
    rec(0, [], 0);
    return res;
  }

  /* ---------- 한 줄 해석 ---------- */

  const ROW_RE = /^\W*(20\d\d)\W?(\d\d)\W?(\d\d)\W+([AB]\W?\d{3}[A-Z]?)?\W*(\d{4})\W+(\d{1,4}[A-Z]?)\W+([A-Z0-9]{2,4})\W{0,2}([A-Z0-9]{2,4})\W+(?:([A-Z0-9]{1,4})\W+)??([CFIOT¢©])\b\W*(.*)$/i;

  /**
   * 회사 로그 한 줄 → 기록 후보.
   * stars: T/O·L/D 표시 { takeoff, landing } (글자 위치로 알아낸 것, 없으면 줄 끝 '*' 개수로 추정)
   */
  function parseRow(text, opts) {
    opts = opts || {};
    const db = opts.airports || L.airportDB();
    const clean = String(text).replace(/[[\]{}()|'"`,;]/g, ' ').replace(/\s+/g, ' ').trim();
    const m = ROW_RE.exec(clean);
    if (!m) return null;
    const issues = [];
    const [, Y, Mo, Dd, ac, hl, flt, o1, d1, irr, duty, rest0] = m;
    const logDate = `${Y}-${Mo}-${Dd}`;
    const fixApt = code => {
      const c = code.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I');
      if (c.length === 3 && db.get(c)) return c;
      // 한 글자 오독(CWU→CJU), 한 글자 빠짐(CM→CJU), 한 글자 더(KWJI→KWJ)
      let cands = db.all().map(a => a.iata).filter(x => x && x.length === 3 && editDistance(x, c) <= 1);
      // 두 글자만 읽힌 경우(CU·CJ → CJU): 그 두 글자를 차례대로 품은 공항 중 한국 공항을 먼저
      if (c.length === 2) {
        const sub = db.all().filter(a => a.iata && a.iata.length === 3 && new RegExp(c[0] + '.?' + c[1]).test(a.iata));
        const kr = db.all().filter(a => a.iata && /^RK/.test(a.icao) && a.iata[0] === c[0] && editDistance(a.iata, c) <= 2); // CM → CJU·CJJ
        cands = [...new Set((sub.length ? sub : kr).concat(kr).map(a => a.iata))];
      }
      return { unsure: c, cands };
    };
    let origin = fixApt(o1), destination = fixApt(d1);

    // 나머지: "10/31 23:02 11/01 01:42 2:40 2:07 0:00 2:05 * *"
    let rest = rest0;
    const starPart = (rest.match(/[*x+°•=]+[\s*x+°•=]*$/) || [''])[0];
    const nStars = (starPart.match(/[*x+°•]/g) || []).length;
    rest = rest.slice(0, rest.length - starPart.length);
    const toks = rest.replace(/[^0-9/:&OoDQIlSB]/g, ' ').trim();
    const slash = [...toks.matchAll(/(\d\d)\/(\d\d)/g)];
    let ro = null, ri = null, block = null, ts = null, nt = null, it = null;
    if (slash.length >= 2) {
      const roMonth = +slash[0][1], roDay = +slash[0][2], riMonth = +slash[1][1], riDay = +slash[1][2];
      const roTimeRaw = toks.slice(slash[0].index + 5, slash[1].index).replace(/\D/g, '');
      const after = toks.slice(slash[1].index + 5).replace(/[^0-9]/g, '');
      const year = +Y;
      const mk = (mon, day, mins) => {
        let y = year;
        if (mon === 12 && +Mo === 1) y--; else if (mon === 1 && +Mo === 12) y++;
        return Date.UTC(y, mon - 1, day) + mins * MIN;
      };
      // R/I 시각(앞 4~5자리) + 시간 4칸 — 검산으로 가장 그럴듯한 조합
      let best = null;
      for (const a of clockCands(roTimeRaw)) {
        for (const riLen of [4, 5, 3]) {
          for (const b of clockCands(after.slice(0, riLen))) {
            const out = mk(roMonth, roDay, a.v), inn = mk(riMonth, riDay, b.v);
            const blk = Math.round((inn - out) / MIN);
            if (blk <= 0 || blk > 20 * 60) continue;
            for (const sp of splitDurations(after.slice(riLen))) {
              const [dt, t, n, i2] = sp.vals;
              let cost = a.cost + b.cost + sp.cost + (riLen === 4 ? 0 : 1);
              if (dt !== blk) cost += 5;
              if (t > dt) cost += 5;
              if (n > dt) cost += 3;
              if (i2 > dt) cost += 3;
              if (t && i2 !== Math.max(0, t - 2) && i2 !== t) cost += 0.5;
              if (!best || cost < best.cost) best = { cost, out, inn, blk, dt, t, n, i2 };
            }
          }
        }
      }
      if (best) {
        ro = best.out; ri = best.inn; block = best.blk; ts = best.t; nt = best.n; it = best.i2;
        if (best.dt !== best.blk) issues.push(`Duty time ${L.hmm(best.dt)} ≠ R/I−R/O ${L.hmm(best.blk)}`);
        if (best.cost >= 3) issues.push('시간 칸 판독이 불확실합니다');
      } else issues.push('R/O·R/I·시간 칸을 읽지 못했습니다');
    } else issues.push('R/O·R/I를 읽지 못했습니다');

    const stars = opts.stars || (nStars >= 2 ? { takeoff: true, landing: true } : nStars === 1 ? { takeoff: true, landing: false, unsure: true } : { takeoff: false, landing: false });
    if (stars.unsure) issues.push('T/O·L/D 표시 위치가 불확실합니다');
    return {
      logDate, aircraftType: (ac || '').replace(/\W/g, '').toUpperCase(), registration: 'HL' + hl, flightNumber: flt.toUpperCase(),
      origin, destination, irregular: irr && !/^[CFIOT]$/i.test(irr) ? irr : '', duty: /[¢©]/.test(duty) ? 'C' : duty.toUpperCase(),
      out: ro, in: ri, block, flight: ts, night: nt, instrument: it, takeoff: !!stars.takeoff, landing: !!stars.landing, issues, text: clean
    };
  }

  function editDistance(a, b) {
    if (a === b) return 0;
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0]; dp[0] = i;
      for (let j = 1; j <= b.length; j++) { const t = dp[j]; dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
    }
    return dp[b.length];
  }

  /**
   * 못 읽은 공항 고르기: ① 후보가 하나면 그것 ② 앞뒤 구간(앞 도착 = 다음 출발)과 맞는 것
   * ③ 반대쪽 공항과의 거리로 계산한 예상 비행시간이 실제 Duty time과 가장 가까운 것
   */
  function fixRouteChain(rows, db, freq) {
    db = db || L.airportDB();
    freq = freq || new Map();
    const label = f => (f === 'origin' ? '출발' : '도착');
    const expected = (a, b) => { const A = db.get(a), B = db.get(b); return A && B ? L.distanceNm(A, B) / 420 * 60 + 25 : null; };
    for (let pass = 0; pass < 2; pass++) {
      rows.forEach((r, i) => {
        for (const f of ['origin', 'destination']) {
          const u = r[f];
          if (!u || typeof u !== 'object') continue;
          const nb = f === 'origin' ? (i > 0 ? rows[i - 1].destination : null) : (i + 1 < rows.length ? rows[i + 1].origin : null);
          const other = f === 'origin' ? r.destination : r.origin;
          let pick = null, why = '';
          if (typeof nb === 'string' && (u.cands.includes(nb) || editDistance(nb, u.unsure) <= 2) && (u.cands.length === 0 || u.cands.includes(nb))) { pick = nb; why = '앞뒤 구간'; }
          else if (u.cands.length === 1) { pick = u.cands[0]; why = '공항 목록'; }
          else if (u.cands.length > 1 && typeof other === 'string' && r.block) {
            const sc = u.cands.map(c => ({ c, d: Math.abs((f === 'origin' ? expected(c, other) : expected(other, c)) - r.block) })).filter(x => !isNaN(x.d)).sort((a, b) => a.d - b.d);
            if (sc.length && (sc.length === 1 || sc[1].d - sc[0].d > 30)) { pick = sc[0].c; why = '비행시간으로 판단'; }
          }
          if (!pick && u.cands.length > 1) { // 그래도 모르면 내가 자주 간 공항 (다음 후보보다 5배 넘게 많을 때)
            const fq = u.cands.map(c => ({ c, n: freq.get(c) || 0 })).sort((a, b) => b.n - a.n);
            if (fq[0].n >= 5 && fq[0].n > 5 * (fq[1].n || 0)) { pick = fq[0].c; why = '자주 간 공항'; }
          }
          if (pick) { r[f] = pick; if (pick !== u.unsure) r.issues.push(`${label(f)} ${u.unsure} → ${pick} (${why})`); }
          else if (pass === 1) { r[f] = u.unsure; r.issues.push(`${label(f)} ${u.unsure}를 확인하세요`); }
        }
      });
    }
    return rows;
  }

  /* ---------- 전체 ---------- */

  /**
   * OCR 줄들 → { rows, summary }.
   * lines: [{ text, words?: [{text, x0, x1}] }] (words가 있으면 T/O·L/D 칸 위치로 별표를 판단)
   */
  function parseCompanyLog(lines, opts) {
    opts = opts || {};
    const L2 = lines.map(l => (typeof l === 'string' ? { text: l } : l));
    const isRowText = t => /^\W*20\d\d\W?\d\d\W?\d\d/.test(t);
    const isStar = w => /^[*x+°•]+\W*$/.test(String(w.text).trim());
    const cx = w => (w.x0 + w.x1) / 2;
    // 기록 줄마다 마지막 숫자 칸 뒤의 별표 위치
    const starXs = L2.map(l => {
      if (!isRowText(l.text) || !l.words) return null;
      let lastNum = -1;
      l.words.forEach((w, i) => { if (/\d/.test(w.text)) lastNum = i; });
      return l.words.slice(lastNum + 1).filter(isStar).map(cx);
    });
    // T/O·L/D 칸 위치: 표 머리글(같은 줄에 Route·FLT)이 있으면 그것, 없으면 별표 위치를 둘로 나눔
    let toX = null, ldX = null;
    for (const l of L2) {
      if (!/ROUTE|FLT/i.test(l.text)) continue;
      for (const w of l.words || []) {
        const t = String(w.text).toUpperCase();
        if (/^T\W?[O0]$/.test(t)) toX = cx(w);
        if (/^L\W?D$/.test(t)) ldX = cx(w);
      }
    }
    let split = null;
    if (toX != null && ldX != null) split = (toX + ldX) / 2;
    else {
      const xs = starXs.flat().filter(x => x != null).sort((a, b) => a - b);
      let gap = 0, at = null;
      for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) { gap = xs[i] - xs[i - 1]; at = (xs[i] + xs[i - 1]) / 2; }
      if (xs.length >= 2 && gap > 0.015) split = at;
    }
    // L/D 칸이 사진 오른쪽 가장자리에 걸려 있으면 별표를 놓쳤을 수 있음
    const edge = starXs.flat().filter(x => x != null);
    const cutOff = split != null && toX == null && edge.length && Math.max(...edge) > 0.985;
    const rows = [];
    L2.forEach((l, i) => {
      let stars = null;
      if (starXs[i] && split != null) {
        stars = { takeoff: starXs[i].some(x => x < split), landing: starXs[i].some(x => x >= split) };
      }
      const r = parseRow(l.text, Object.assign({}, opts, { stars }));
      if (r) { if (cutOff) r.edge = true; rows.push(r); }
    });
    fixRouteChain(rows, opts.airports, opts.freq);
    rows.forEach(r => { r.ok = !r.issues.some(x => /읽지 못|불확실|확인하세요|≠/.test(x)); });

    const extra = parseExtras(L2);
    return Object.assign(extra, { rows, edgeWarning: !!cutOff });
  }

  /** Flight Summary · 90일 기록 · Check · 훈련 · AFLIS 기준일 (사진·PDF 공통) */
  function parseExtras(L2) {
    // Flight Summary: Total FLT · A320 flight · A320 CAP · CAP flight · Night · Instrument (· FLT in this month)
    const summary = {};
    const all = L2.map(l => l.text).join('\n');
    const fixDigits = t => t.replace(/(\d)([OoDQIlSsBZ&G])(?=\d)/g, (m0, a, c) => a + (DIGIT[c] || DIGIT[c.toUpperCase()] || c));
    const sumLine = L2.map(l => fixDigits(fixDigits(l.text))).find(t => (t.match(/\d{2,5}\s*[:.]\s*\d\d/g) || []).length >= 5 && !/20\d\d[/.-]\d\d[/.-]\d\d/.test(t));
    if (sumLine) {
      const nums = sumLine.match(/\d{1,5}\s*[:.]\s*\d\d/g).map(x => L.parseHMM(x.replace(/\s+/g, '').replace('.', ':')));
      [summary.total, summary.typeTotal, summary.typePic, summary.pic, summary.night, summary.instrument, summary.month] = nums;
      if (summary.month === undefined) delete summary.month;
    }
    // 최근 1년 Check 현황 (Date · Course · SIM/RTE · Note) 과 T/O & L/D 훈련 (Date · Course · Note)
    const checks = [], training = [];
    for (const l of L2) {
      const t = String(l.text).replace(/[[\]{}|]/g, ' ').replace(/\s+/g, ' ').trim();
      const m = /^\W*(20\d\d)[/.-](\d\d)[/.-](\d\d)\s+(.+)$/.exec(t);
      if (!m || ROW_RE.test(t)) continue;
      const date = `${m[1]}-${m[2]}-${m[3]}`;
      let rest = m[4].replace(/^[^A-Za-z0-9]+/, '');
      if (/[T7]\W?[O0]\s*&\s*L\W?D/i.test(rest)) {
        const note = /SIMULATOR\s*TRAIN\w*/i.test(rest) ? 'SIMULATOR TRAINING' : (rest.split(/[T7]\W?[O0]\s*&\s*L\W?D/i)[1] || '').trim();
        training.push({ date, course: 'T/O & L/D', note });
        continue;
      }
      if (/AFLIS/i.test(rest)) continue;
      const kind = ((/\b(SIM|RTE|FFS|LOE)\b/i.exec(rest) || [])[1] || '').toUpperCase();
      const note = (/\b(SBE|PASS|FAIL)\b/i.exec(rest) || [])[1] || '';
      const course = rest.replace(/\b(SIM|RTE)\b/gi, '').replace(/\b(SBE|PASS|FAIL)\b/i, '').replace(/[;:]+|\s(oo|o|=)\s/g, ' ')
        .replace(/CAT\W?[I1l|][\/I1l|]*/i, 'CAT-I/II/III').replace(/(^|\s)(\d(?:st|nd|rd|th)\s+half\))/i, '$1($2').replace(/\s+/g, ' ').trim();
      if (course.length >= 3) checks.push({ date, course, kind: kind || (/RTE/i.test(course) ? 'RTE' : 'SIM'), note: note.toUpperCase() });
    }
    const based = /AFLIS\D{0,120}(20\d\d)\W(\d\d)\W(\d\d)/i.exec(all);
    if (based) summary.asOf = `${based[1]}-${based[2]}-${based[3]}`;
    return { summary, checks, training };
  }

  /* ---------- PDF (글자가 들어 있는 회사 Flight Log) ---------- */

  const PDF_ROW = /^(20\d\d)\/(\d\d)\/(\d\d)\s+(\S+)\s+(?:(\d{3,5}[A-Z]?)\s+)?([A-Z0-9]{1,6})\s+([A-Z0-9]{3})-([A-Z0-9]{3})\s+(.*?)\s*(\d\d)\/(\d\d)\s+(\d\d):(\d\d)\s+(\d\d)\/(\d\d)\s+(\d\d):(\d\d)\s+(\d+:\d+)\s+(\d+:\d+)\s+(\d+:\d+)\s+(\d+:\d+)\s*(.*)$/;
  const hm0 = t => { const m = /^(\d+):(\d+)$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : 0; };

  /**
   * PDF 글자 줄 → { rows, summary, checks, training }. 글자가 정확하므로 오독 고치기 없이 그대로 씀.
   * lines: [{ text, words: [{ text, x0, x1 }] }] (x는 PDF 좌표)
   */
  function parsePdfLog(lines, opts) {
    opts = opts || {};
    const db = opts.airports || L.airportDB();
    const cx = w => (w.x0 + w.x1) / 2;
    let toX = null, ldX = null;
    for (const l of lines) {
      if (!/Route/i.test(l.text) || !/R\/O/.test(l.text)) continue;
      for (const w of l.words || []) { if (/^T\/O$/i.test(w.text)) toX = cx(w); if (/^L\/D$/i.test(w.text)) ldX = cx(w); }
      if (toX != null && ldX != null) break;
    }
    const rowLines = lines.filter(l => PDF_ROW.test(l.text));
    let split = toX != null && ldX != null ? (toX + ldX) / 2 : null;
    if (split == null) { // 머리글이 없으면 별표 위치를 둘로 나눔
      const xs = rowLines.flatMap(l => (l.words || []).filter(w => w.text === '*').map(cx)).sort((a, b) => a - b);
      let gap = 0;
      for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) { gap = xs[i] - xs[i - 1]; split = (xs[i] + xs[i - 1]) / 2; }
    }
    const rows = rowLines.map(l => {
      const m = PDF_ROW.exec(l.text);
      const [, Y, Mo, Dd, ac, hl, flt, o, d, mid, rm, rd, rh, rmi, im, id, ih, imi, dt, ts, nt, it] = m;
      const year = +Y, mk = (mon, day, h, mi) => {
        let y = year;
        if (+mon === 12 && +Mo === 1) y--; else if (+mon === 1 && +Mo === 12) y++;
        return Date.UTC(y, mon - 1, +day, +h, +mi);
      };
      const out = mk(rm, rd, rh, rmi), inn = mk(im, id, ih, imi);
      const block = Math.round((inn - out) / MIN), duty = hm0(dt);
      const midToks = mid.split(/\s+/).filter(Boolean);
      const dutyCode = (midToks.pop() || '').replace(/\*/g, '').toUpperCase();
      const stars = (l.words || []).filter(w => w.text === '*').map(cx);
      const issues = [];
      if (block !== duty) issues.push(`Duty time ${L.hmm(duty)} ≠ R/I−R/O ${L.hmm(block)}`);
      const unknown = [o, d].filter(c => !db.get(c));
      if (unknown.length) issues.push(`공항 목록에 없음: ${unknown.join(', ')} (야간 이착륙 계산 안 됨)`);
      return {
        logDate: `${Y}-${Mo}-${Dd}`, aircraftType: ac.toUpperCase(), registration: hl ? 'HL' + hl : '', flightNumber: flt,
        origin: o, destination: d, irregular: midToks.join(' '), duty: dutyCode,
        out, in: inn, block: duty || block, flight: hm0(ts), night: hm0(nt), instrument: hm0(it),
        takeoff: split != null && stars.some(x => x < split), landing: split != null && stars.some(x => x >= split),
        issues, ok: block === duty, exact: true, text: l.text
      };
    });
    const extra = parseExtras(lines.filter(l => !PDF_ROW.test(l.text)));
    // PDF의 Recent 90 days 줄 (T/O: Flight·SIM Day·SIM Night·TTL, L/D: 같은 순서)
    const rec = lines.map(l => l.text).find(t => /Recent\s*90\s*days/i.test(t));
    if (rec) {
      const n = (rec.match(/\d+/g) || []).slice(1).map(Number); // 앞의 90 빼기
      if (n.length >= 8) extra.summary.recent = { to: { flight: n[0], simDay: n[1], simNight: n[2], ttl: n[3] }, ld: { flight: n[4], simDay: n[5], simNight: n[6], ttl: n[7] } };
    }
    const nm = lines.map(l => l.text).find(t => /\(\s*[A-Z]+\s*\/\s*[A-Z]+\s*\)/.test(t) && /\d{5,}/.test(t));
    if (nm) {
      const mm = /^(.*?\))\s+(\d{5,})\s+(\S+)\s+(\S+)\s+(\S+)/.exec(nm.trim());
      if (mm) extra.header = { name: mm[1].replace(/\s+/g, ' '), empNo: mm[2], ac: mm[3], duty: mm[4], nationality: mm[5] };
    }
    return Object.assign(extra, { rows, edgeWarning: false, pdf: true });
  }

  /**
   * Duty 코드. 회사 로그(AFLIS)는 FOM 13.17 Flight Crew Duty Code를 씀:
   * 한 글자 코드 + 앞의 숫자(2 = 2 Sets, 3 = 3 Pilots, 예 2C·3D·3E).
   * 두 글자 코드(JC·GC·NF 등)는 FCRM 6.3 Flight and Maintenance Log 표 (2 Full Set: J·G, 3 Pilots: P·N·M).
   * [역할, 설명, 덧붙임] — 역할이 'ctx:A/B'이면 앞뒤 비행이 기장 시기면 A, 부기장 시기면 B
   */
  const DUTY_CODES = {};
  const defDuty = (codes, fn, label, extra) => codes.split(' ').forEach(c => { DUTY_CODES[c] = { fn, label, extra: extra || {} }; });
  // FOM 13.17
  defDuty('C', 'PIC', '기장 — 첫번째 PIC 임무');
  defDuty('D', 'OBS', '기장 — 두번째 PIC (2 Sets·3 Pilots Quick turn, 회사도 비행시간에 넣지 않음)');
  defDuty('F', 'SIC', '부기장 (훈련 보조 운항승무원 포함)');
  defDuty('L', 'PIC', '비행교관/교관정기심사', { instructing: true });
  defDuty('SL', 'OBS', '선임비행교관 — Jump Seat 임무');
  defDuty('R', 'PICUS', '수습 기장/수습 비행교관 (승격 훈련), 기장자격 재획득 훈련');
  defDuty('T', 'DUAL', '수습 부기장 (훈련비행), 부기장자격 재획득 훈련');
  defDuty('E', 'ctx:PIC/RELIEF', '항로기장 (Route Captain) — 부기장 시기는 교대로');
  defDuty('P', 'PIC', '기장 정기/수시 자격심사');
  defDuty('Q', 'SIC', '부기장 정기/수시 자격심사');
  defDuty('H', 'PIC', '검열운항승무원 (사내 심사관)', { examining: true });
  defDuty('K', 'OBS', '위촉심사관/운항자격심사관/운항감독 (후방석)');
  defDuty('M', 'PIC', '위촉심사관의 정기/수시 심사');
  defDuty('G', 'PICUS', '기장 승급·전환·재자격 심사, 외국인 기장 입사 심사, 교관/심사관 임용 심사');
  defDuty('J', 'SIC', '부기장 초기·전환·재자격 심사, 외국인 부기장 입사 심사');
  defDuty('A', 'OBS', 'Deadhead Transportation Crew (Extra)');
  defDuty('O', 'OBS', 'Observation');
  defDuty('V', 'OBS', '검열운항승무원 자격획득 후방석 관찰훈련');
  defDuty('Z', 'OBS', '품질감독관 (후방석)');
  defDuty('X Z1 2Q', 'OBS', 'Observer (조종사 확인)');
  // FCRM 6.3 (두 글자 코드와 새로 생긴 코드)
  defDuty('JC PC', 'PIC', 'PIC (기장)');
  defDuty('JH PH', 'PIC', 'DLCP as a PIC');
  defDuty('JL PL', 'PIC', 'Instructor as a PIC (교관 기장)', { instructing: true });
  defDuty('GC NC', 'RELIEF', 'Relief Captain (교대 기장)');
  defDuty('GD ND', 'SIC', 'Captain as non-PIC: Safety Crew·OE 오른쪽 좌석 F/O 근무');
  defDuty('GK NK', 'PIC', '(D)LCP as a Check Airman', { examining: true });
  defDuty('GA NA', 'RELIEF', 'DLCP 기장 승격 후보 평가 (Relief)');
  defDuty('GL NL', 'SIC', 'Instructor (not a PIC)', { instructing: true });
  defDuty('GH', 'SIC', 'Check Airman who is not a PIC', { examining: true });
  defDuty('MF', 'SIC', 'Route Captain');
  defDuty('MU', 'SIC', 'Route Captain (기장 승격 후보 평가)');
  defDuty('GF NF', 'SIC', 'First Officer (부기장)');
  defDuty('U GU NU', 'PICUS', 'F/O 기장 승격 후보 평가 (PICUS)');
  defDuty('GR NR', 'PICUS', 'Route Trainee (Captain)');
  defDuty('MR', 'SIC', 'Route Trainee (F/O)');
  defDuty('B', 'DUAL', 'Captain under Aircraft Recurrent Training (not PIC)');
  defDuty('JT', 'PIC', 'Instructor (Local Flight) as a PIC', { instructing: true });
  defDuty('GT', 'SIC', 'Instructor (Local Flight)', { instructing: true });
  defDuty('S GS', 'DUAL', 'Student (Local Flight)');
  defDuty('EX', 'OBS', 'Deadheading (편승)');
  defDuty('Y GY NY', 'OBS', 'Auditor');

  /** 코드 → 표의 항목 (2F·3C처럼 숫자가 앞에 붙으면 뒤 글자로) */
  function dutyInfo(code) {
    const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (DUTY_CODES[c]) return DUTY_CODES[c];
    const m = /^[23]([A-Z])$/.exec(c);
    return m && DUTY_CODES[m[1]] ? DUTY_CODES[m[1]] : null;
  }

  /** 코드의 기본 역할 (앞뒤 비행에 따라 정해지는 코드·모르는 코드는 null) */
  function dutyFn(code) {
    const d = dutyInfo(code);
    return d && !/^ctx:/.test(d.fn) ? d.fn : null;
  }

  /**
   * 줄마다 역할 정하기. map: { 코드: 'PIC'|'SIC'|… | 'auto' }.
   * 'auto'(또는 모르는 코드)는 날짜가 가장 가까운 기장·부기장 비행의 역할을 따름
   */
  function resolveDuty(rows, map) {
    map = map || {};
    const info = rows.map(r => dutyInfo(r.duty));
    const own = rows.map((r, i) => { const v = map[r.duty]; return v && v !== 'auto' ? v : info[i] && !/^ctx:/.test(info[i].fn) ? info[i].fn : null; });
    const known = [];
    rows.forEach((r, i) => { if (own[i] === 'PIC' || own[i] === 'SIC') known.push({ d: r.logDate, fn: own[i] }); });
    known.sort((a, b) => a.d.localeCompare(b.d));
    const near = d => {
      let lo = 0, hi = known.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid].d < d) lo = mid + 1; else hi = mid; }
      const a = known[lo], b = known[lo - 1];
      if (!a) return b ? b.fn : 'PIC';
      if (!b) return a.fn;
      return Math.abs(Date.parse(a.d) - Date.parse(d)) <= Math.abs(Date.parse(d) - Date.parse(b.d)) ? a.fn : b.fn;
    };
    rows.forEach((r, i) => {
      const x = info[i], overridden = map[r.duty] && map[r.duty] !== 'auto';
      if (own[i]) r.fn = own[i];
      else if (x && /^ctx:/.test(x.fn)) { const [capt, fo] = x.fn.slice(4).split('/'); r.fn = near(r.logDate) === 'PIC' ? capt : fo; }
      else r.fn = near(r.logDate);
      // 교관·평가관 표시는 기장/부기장 역할일 때만 (부기장 시기의 T는 훈련이므로 교관 아님)
      const ex = x && !overridden ? x.extra : {};
      r.instructing = !!ex.instructing && r.fn !== 'DUAL';
      r.examining = !!ex.examining;
    });
    return rows;
  }

  /** 해석한 줄 → 로그북 기록 */
  function rowToEntry(r, opts) {
    const db = (opts && opts.airports) || L.airportDB();
    const o = db.get(r.origin), d = db.get(r.destination);
    const fn = r.fn || dutyFn(r.duty) || 'PIC';
    const e = L.newEntry({
      logDate: r.logDate, aircraftType: r.aircraftType, registration: r.registration,
      flightNumber: /^\d/.test(r.flightNumber) ? ((opts && opts.airline) || '') + r.flightNumber : r.flightNumber,
      origin: o ? o.icao : r.origin, destination: d ? d.icao : r.destination, irregular: r.irregular,
      fn, instructing: r.instructing != null ? !!r.instructing : /I$/.test(r.duty || ''), examining: !!r.examining, duty: r.duty, dutyCode: r.duty ? String(r.duty).toUpperCase() : '', out: r.out, in: r.in,
      block: r.block || 0, flight: r.flight || 0, night: r.night || 0, instrument: r.instrument || 0,
      nightManual: true, instrumentManual: true, takeoffs: r.takeoff ? 1 : 0, landings: r.landing ? 1 : 0,
      approaches: 0, approachType: '', source: 'companylog'
    });
    // 야간 이착륙 구분은 회사 로그에 없으므로 태양 위치로 계산
    L.recalc(e, Object.assign({}, opts, { takeoff: r.takeoff, landing: r.landing }));
    e.block = r.block || e.block; e.flight = r.flight || 0; e.night = r.night || 0; e.instrument = r.instrument || 0;
    e.logDate = r.logDate; // 회사 로그 날짜(출발지 현지 날짜)를 그대로
    return e;
  }

  /**
   * Flight Summary 누계에서 이 표의 비행을 뺀 값 = 이 표 첫날 전날까지의 이월 누계
   */
  function carryFromSummary(summary, rows) {
    if (!summary || summary.total == null || !rows.length) return null;
    const first = rows.map(r => r.logDate).sort()[0];
    const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
    const isPic = r => (r.fn || dutyFn(r.duty)) === 'PIC';
    const picRows = rows.filter(isPic).reduce((a, r) => a + (r.block || 0), 0);
    const prev = new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7) - 1, +first.slice(8, 10)) - DAY).toISOString().slice(0, 10);
    const total = summary.total - sum('block');
    const famRows = rows.filter(r => L.typeFamily(r.aircraftType) === 'A320');
    const famPic = famRows.filter(isPic).reduce((a, r) => a + (r.block || 0), 0);
    return {
      total, multiPilot: total, pic: summary.pic != null ? summary.pic - picRows : 0,
      typeName: 'A320',
      typeTotal: summary.typeTotal != null ? summary.typeTotal - famRows.reduce((a, r) => a + (r.block || 0), 0) : 0,
      typePic: summary.typePic != null ? summary.typePic - famPic : 0,
      night: summary.night != null ? summary.night - sum('night') : 0,
      instrument: summary.instrument != null ? summary.instrument - sum('instrument') : 0,
      asOf: prev
    };
  }

  /* ---------- 대한항공 Flight Log Report (Flight Voyage Record Detail PDF) ---------- */

  const KE_ROW = /^(20\d\d)-(\d\d)-(\d\d)\s+(\S+)\s+(\S+)\s+([A-Z0-9]{2})(\d{1,4})([A-Z]?)\s+([A-Z]{3})\s+([A-Z]{3})\s+(\S+)\s+(\d\d):(\d\d)\s+(\d\d):(\d\d)\s+(\d+:\d\d)\s+(\d+:\d\d)\s+(\d+:\d\d)\s+(\d+:\d\d)\s+(\d+:\d\d)\s+([YN])\s+([YN])(?:\s+([YN]))?\s*$/;
  const isKeReport = lines => lines.some(l => /Flight Log Report/i.test(l.text)) && lines.some(l => KE_ROW.test(l.text));

  /** 그 시각(UTC)의 그 시간대 날짜 'YYYY-MM-DD' */
  const localDate = (ms, tz) => {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); }
    catch (e) { return new Date(ms + 9 * 3600000).toISOString().slice(0, 10); }
  };

  /**
   * 대한항공 Flight Log Report: Flight Date(SLT) · HL No · A/C(회사 기종 코드) · FLT No · DEP · ARR · Duty Code ·
   * RO(GMT) · RI(GMT) · BT · Company Time · Molit Time · Night · INST · T/O · L/D · A/L.
   * RO·RI는 시각만 있으므로 출발지 현지 날짜가 Flight Date가 되는 UTC 날짜를 고름. T/S 칸은 없음(INST + 2분으로 추정, 비교에는 안 씀)
   */
  function parseKeReport(lines, opts) {
    opts = opts || {};
    const db = opts.airports || L.airportDB();
    const hm = t => { const m = /^(\d+):(\d\d)$/.exec(t); return m ? +m[1] * 60 + +m[2] : 0; };
    const rows = [];
    for (const l of lines) {
      const m = KE_ROW.exec(l.text);
      if (!m) continue;
      const [, Y, Mo, Dd, hl, ac, pre, num, suf, dep, arr, duty, roH, roM, riH, riM, bt, ct, mt, night, inst, to, ld, al] = m;
      const logDate = `${Y}-${Mo}-${Dd}`, o = db.get(dep), d = db.get(arr), block = hm(bt);
      // RO의 UTC 날짜: 하루 앞·그날·하루 뒤 중 출발지 현지 날짜가 Flight Date인 것
      const base = Date.UTC(+Y, +Mo - 1, +Dd, +roH, +roM);
      let out = base;
      for (const k of [0, -1, 1]) { const ms = base + k * 86400000; if (localDate(ms, o && o.tz) === logDate) { out = ms; break; } }
      const issues = [];
      if (hm(ct) !== block || hm(mt) !== block) issues.push(`BT ${bt} · Company ${ct} · Molit ${mt}가 서로 다름`);
      if (!o || !d) issues.push(`공항 목록에 없음: ${[!o ? dep : '', !d ? arr : ''].filter(Boolean).join(', ')}`);
      const ins = hm(inst);
      rows.push({
        logDate, registration: hl, acCode: ac, aircraftType: (L.AIRCRAFT_ALIASES && L.AIRCRAFT_ALIASES[ac]) || ac,
        flightNumber: num + (suf && suf !== 'Z' ? suf : ''), keFlt: pre + num + suf, origin: dep, destination: arr, irregular: '',
        duty: duty.toUpperCase(), out, in: out + block * MIN, block, flight: ins ? Math.min(block, ins + 2) : null, noTS: true,
        night: hm(night), instrument: ins, takeoff: to === 'Y', landing: ld === 'Y', autoland: al === 'Y',
        issues, ok: issues.length === 0 || /공항/.test(issues[0]) && issues.length === 1, exact: true, text: l.text
      });
    }
    const hd = lines.map(l => /Flight Log Report\s+(.+?)\s*\|\s*(\d+)\s*\|\s*(\S+)\s*\|\s*(\S+)/i.exec(l.text)).find(Boolean);
    const header = hd ? { name: hd[1].trim(), empNo: hd[2], fleet: hd[3], duty: hd[4] } : null;
    return { rows, summary: {}, checks: [], training: [], header, edgeWarning: false, pdf: true, ke: true };
  }

  /**
   * pdf.js 글자 조각 → 줄. pages: [[{ str, x, y, w, h }]] (x·y는 PDF 좌표, y는 아래에서 위로)
   * 같은 높이의 조각을 한 줄로, 가까운 조각을 한 낱말로 묶음
   */
  function linesFromPdfItems(pages) {
    const out = [];
    for (const items of pages) {
      const rows = [];
      for (const it of items) {
        if (!it.str || !it.str.trim()) continue;
        let r = rows.find(z => Math.abs(z.y - it.y) <= Math.max(1.5, (it.h || 8) * 0.3));
        if (!r) { r = { y: it.y, parts: [] }; rows.push(r); }
        // 조각 안에 빈칸이 있으면 글자 폭 비율로 나눔
        const chars = [...it.str], cw = (it.w || 0) / Math.max(1, chars.length);
        let cur = null;
        chars.forEach((c, i) => {
          if (/\s/.test(c)) { cur = null; return; }
          const x = it.x + i * cw;
          if (cur) { cur.text += c; cur.x1 = x + cw; } else { cur = { text: c, x0: x, x1: x + cw, h: it.h || 8 }; r.parts.push(cur); }
        });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        const ps = r.parts.sort((a, b) => a.x0 - b.x0), words = [];
        for (const p of ps) {
          const w = words[words.length - 1];
          if (w && p.x0 - w.x1 < Math.max(1.5, p.h * 0.2)) { w.text += p.text; w.x1 = Math.max(w.x1, p.x1); }
          else words.push({ text: p.text, x0: p.x0, x1: p.x1 });
        }
        out.push({ text: words.map(w => w.text).join(' '), words });
      }
    }
    return out;
  }

  return { DUTY_CODES, clockCands, splitDurations, parseRow, parseCompanyLog, parsePdfLog, isKeReport, parseKeReport, linesFromPdfItems, dutyFn, dutyInfo, resolveDuty, rowToEntry, carryFromSummary };
});
