/* 조종사 전자 로그북 — 화면 */
(function () {
  'use strict';
  const L = window.LOGBOOK, OCR = window.LOGBOOK_OCR, DB = window.LOGBOOK_STORE, DRIVE = window.LOGBOOK_DRIVE, LS = window.LOGBOOK_SKD, ICLOUD = window.LOGBOOK_ICLOUD, CL = window.LOGBOOK_COMPANY, DF = window.LOGBOOK_DEFECT;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = n => (n < 10 ? '0' : '') + n;
  const DAY = L.DAY, MIN = L.MIN;
  window.LOGBOOK_VERSION = '1.23'; // sw.js의 VERSION과 같이 올리기 (1.0 → 1.1 …)

  const DEFAULT_SETTINGS = {
    tz: 'Asia/Seoul', schedTz: 'Asia/Seoul', night: 'civil', instrumentRule: 'flight2', ifrRule: 'block', defaultType: 'A321', defaultDuty: 'C',
    showFaa: false, actualNightFrom: '2026-12-01', airline: 'KE', prevAirline: 'OZ', airlineSince: '2026-12-17', regPrefix: 'HL',
    carry: { asOf: '' }, airports: [], aircraft: [], careers: [], profile: {}, print: {}, savedFilters: [], checks: [], toTraining: [], updatedAt: 0
  };
  // [키, 이름, 이륙, 착륙, 그때 정할 역할(fn)] — CRZ·Observer는 이착륙 없이 역할도 바뀜
  const ROLES = [['pf', 'PF (이륙·착륙)', true, true], ['pm', 'PM', false, false], ['to', '이륙만', true, false], ['ld', '착륙만', false, true],
    ['crz', 'CRZ (순항 교대)', false, false, 'RELIEF'], ['obs', '후방석 · 편승', false, false, 'OBS']];
  const APPROACH_TYPES = ['ILS', 'RNP', 'LOC', 'VOR', 'RNP AR', 'VISUAL'];

  const S = { entries: [], settings: Object.assign({}, DEFAULT_SETTINGS), view: 'log', search: '', sync: {}, syncing: false };
  let airports = L.airportDB();

  /* ===================== 공통 ===================== */

  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), ms || 3200);
  }
  function busy(on, text) {
    $('busy').classList.toggle('on', !!on);
    if (text) $('busyText').textContent = text;
  }
  const live = () => S.entries.filter(e => !e.deleted);
  const todayIn = tz => L.dateIn(Date.now(), tz);
  const utcDate = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
  const whenText = ms => { const d = new Date(ms); return `${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}Z`; };
  /** 그 날짜의 편명 앞자리: airlineSince 전이면 prevAirline(예 OZ), 그날부터 airline(예 KE) */
  const airlineFor = date => {
    const st = S.settings;
    return st.prevAirline && st.airlineSince && date && date < st.airlineSince ? st.prevAirline : (st.airline || '');
  };
  /** "731" → "KE731", "ke 731" → "KE731" (날짜에 맞는 항공사 코드) */
  const normFlight = (v, date) => {
    const t = String(v || '').toUpperCase().replace(/\s+/g, '');
    const pre = airlineFor(date || todayIn(S.settings.tz)), st = S.settings;
    if (/^\d{1,4}[A-Z]?$/.test(t)) return pre + t;
    // 날짜를 바꿨을 때 미리 채운 앞자리(OZ↔KE)도 그 날짜에 맞게
    const m = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(t);
    if (m && st.prevAirline && st.airlineSince && m[1] !== pre && (m[1] === st.prevAirline || m[1] === st.airline)) return pre + m[2];
    return t;
  };
  /** "8399" → "HL8399", "hl-8399" → "HL8399" */
  const normReg = v => {
    const t = String(v || '').toUpperCase().replace(/[\s-]+/g, '');
    const pre = (S.settings.regPrefix || '').toUpperCase();
    return /^\d{3,5}[A-Z]?$/.test(t) && pre ? pre + t : t === pre ? '' : t;
  };
  const calcOpts = extra => Object.assign({ airports, tz: S.settings.tz, night: S.settings.night, instrumentRule: S.settings.instrumentRule, ifrRule: S.settings.ifrRule }, extra || {});

  async function saveSettings(patch) {
    Object.assign(S.settings, patch, { updatedAt: Date.now() });
    airports = L.airportDB(S.settings.airports);
    await DB.set('settings', S.settings);
    markDirty();
  }

  /* ===================== 로그북 목록 ===================== */

  /* ---------- 목록 보기 상태 (탭·정렬·필터) — 이 기기에 기억 ---------- */
  const LV_KEY = 'logbook.view';
  const LV = (() => {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(LV_KEY) || 'null'); } catch (e) { /* 무시 */ }
    return Object.assign({ tab: null, sort: { up: 'asc', rec: 'desc', all: 'desc' }, filter: Object.assign({}, L.FILTER_DEFAULT), open: false, showStale: false }, v || {});
  })();
  const saveLV = () => { try { localStorage.setItem(LV_KEY, JSON.stringify(LV)); } catch (e) { /* 무시 */ } };
  const TABS = [['up', '오늘·예정'], ['rec', '기록'], ['all', '전체']];
  const PERIODS = [['', '전체 기간'], ['thisMonth', '이번 달'], ['lastMonth', '지난달'], ['90d', '최근 90일'], ['thisYear', '올해'], ['custom', '직접 지정']];
  const FN_FILTER = [['', '모든 역할'], ['PIC', '기장 (PIC)'], ['SIC', '부기장 (SIC)'], ['PICUS', 'PICUS'], ['RELIEF', '순항 교대'], ['DUAL', '교육 받음'], ['instr', '교관 비행 (IP)'], ['exam', '심사 비행 (평가관)']];
  const filterCount = f => Object.keys(L.FILTER_DEFAULT).filter(k => !['from', 'to'].includes(k) && f[k] && f[k] !== L.FILTER_DEFAULT[k]).length;

  function renderLog() {
    if (!LV.tab) LV.tab = S.entries.some(e => e.planned && !e.deleted) ? 'up' : 'rec';
    renderLogTools();
    renderBoard();
  }

  function renderLogTools() {
    const f = LV.filter, n = filterCount(f), sort = LV.sort[LV.tab] || 'desc';
    const types = [...new Set(S.entries.filter(e => !e.deleted && e.aircraftType).map(e => e.aircraftType.toUpperCase()))].sort();
    const saved = S.settings.savedFilters || [];
    const opt = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('logTools').innerHTML = `
      <div class="lv-bar">
        <div class="lv-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-pressed="${LV.tab === k}">${l}</button>`).join('')}</div>
        <button type="button" class="btn sm" id="sortBtn" title="정렬 바꾸기">${sort === 'asc' ? '↑ 오름차순' : '↓ 내림차순'}</button>
        <button type="button" class="btn sm${n ? ' pri' : ''}" id="filterBtn" aria-expanded="${LV.open}">필터${n ? ' ' + n : ''}</button>
        <button type="button" class="btn sm${SEL ? ' pri' : ''}" id="selBtn" aria-pressed="${!!SEL}">${SEL ? '선택 끝' : '선택'}</button>
      </div>
      ${SEL ? `<div class="banner sel-bar"><span><b id="selCount">${SEL.size}</b>건 선택</span>
        <span style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn sm" id="selAll">보이는 것 모두</button><button type="button" class="btn sm" id="selNone">선택 해제</button><button type="button" class="btn sm danger" id="selDel">선택한 기록 삭제</button></span></div>` : ''}
      ${saved.length ? `<div class="chips">${saved.map(x => `<span class="chip"><button type="button" class="chip-go" data-sf="${esc(x.id)}">${esc(x.name)}</button><button type="button" class="chip-x" data-sfdel="${esc(x.id)}" aria-label="${esc(x.name)} 지우기">×</button></span>`).join('')}</div>` : ''}
      <div class="sec" id="filterPanel"${LV.open ? '' : ' hidden'}>
        <div class="form">
          <div class="field"><label for="fPeriod">기간</label><select id="fPeriod">${opt(PERIODS, f.period)}</select></div>
          <div class="field" id="fCustom"${f.period === 'custom' ? '' : ' hidden'}><label>시작 ~ 종료</label><div style="display:flex;gap:6px"><input type="date" id="fFrom" value="${esc(f.from)}"><input type="date" id="fTo" value="${esc(f.to)}"></div></div>
          <div class="field"><label for="fKind">종류</label><select id="fKind">${opt([['', '비행 + 시뮬레이터'], ['flight', '비행만'], ['sim', '시뮬레이터만']], f.kind)}</select></div>
          <div class="field"><label for="fFn">역할</label><select id="fFn">${opt(FN_FILTER, f.fn)}</select></div>
          <div class="field"><label for="fType">기종</label><select id="fType">${opt([['', '모든 기종']].concat(types.map(t => [t, t])), f.type)}</select></div>
          <div class="field"><label for="fApt">공항 (출발 또는 도착)</label><input id="fApt" value="${esc(f.apt)}" placeholder="ICN / RKSI" autocapitalize="characters" autocomplete="off"></div>
          <div class="field"><label for="fReg">등록부호</label><input id="fReg" value="${esc(f.reg)}" placeholder="HL8399" autocapitalize="characters" autocomplete="off"></div>
          <div class="field"><label>그 밖에</label>
            <label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px"><input type="checkbox" id="fNight" ${f.night ? 'checked' : ''} style="width:auto;min-height:0"> 야간 비행만</label>
            <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="fPhoto" ${f.photo ? 'checked' : ''} style="width:auto;min-height:0"> 사진 있는 것만</label></div>
        </div>
        <div class="actions" style="margin:10px 0 0">
          <button type="button" class="btn" id="fReset">초기화</button>
          <button type="button" class="btn" id="fSave">이 필터 저장</button>
        </div>
        <p class="help">필터 저장: 지금 탭·정렬·필터를 이름 붙여 저장해 두고, 위의 버튼으로 다시 불러옵니다. 다른 기기와도 동기화됩니다.</p>
      </div>`;

    const T = $('logTools');
    $('selBtn').addEventListener('click', () => { SEL = SEL ? null : new Set(); renderLog(); });
    if (SEL) {
      $('selAll').addEventListener('click', () => { document.querySelectorAll('#board .row[data-id]').forEach(r => SEL.add(r.dataset.id)); renderBoard(); updateSel(); });
      $('selNone').addEventListener('click', () => { SEL.clear(); renderBoard(); updateSel(); });
      $('selDel').addEventListener('click', deleteSelected);
    }
    T.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { LV.tab = b.dataset.tab; saveLV(); renderLog(); }));
    $('sortBtn').addEventListener('click', () => { LV.sort[LV.tab] = (LV.sort[LV.tab] || 'desc') === 'asc' ? 'desc' : 'asc'; saveLV(); renderLog(); });
    $('filterBtn').addEventListener('click', () => { LV.open = !LV.open; saveLV(); $('filterPanel').hidden = !LV.open; $('filterBtn').setAttribute('aria-expanded', LV.open); });
    const set = (k, v) => {
      LV.filter[k] = v; saveLV(); renderBoard();
      const c = filterCount(LV.filter), fb = $('filterBtn');
      fb.textContent = '필터' + (c ? ' ' + c : ''); fb.classList.toggle('pri', c > 0);
    };
    $('fPeriod').addEventListener('change', ev => { $('fCustom').hidden = ev.target.value !== 'custom'; set('period', ev.target.value); });
    $('fFrom').addEventListener('change', ev => set('from', ev.target.value));
    $('fTo').addEventListener('change', ev => set('to', ev.target.value));
    $('fKind').addEventListener('change', ev => set('kind', ev.target.value));
    $('fFn').addEventListener('change', ev => set('fn', ev.target.value));
    $('fType').addEventListener('change', ev => set('type', ev.target.value));
    $('fApt').addEventListener('input', ev => set('apt', ev.target.value.trim()));
    $('fReg').addEventListener('input', ev => set('reg', ev.target.value.trim()));
    $('fNight').addEventListener('change', ev => set('night', ev.target.checked));
    $('fPhoto').addEventListener('change', ev => set('photo', ev.target.checked));
    $('fReset').addEventListener('click', resetFilter);
    $('fSave').addEventListener('click', async () => {
      const name = (prompt('저장할 이름 (예: 올해 기장 비행)', '') || '').trim();
      if (!name) return;
      const list = (S.settings.savedFilters || []).filter(x => x.name !== name);
      list.push({ id: 'f' + Date.now().toString(36), name, tab: LV.tab, sort: LV.sort[LV.tab], filter: Object.assign({}, LV.filter) });
      await saveSettings({ savedFilters: list });
      toast(`"${name}" 필터를 저장했습니다.`);
      renderLogTools();
    });
    T.querySelectorAll('[data-sf]').forEach(b => b.addEventListener('click', () => {
      const x = (S.settings.savedFilters || []).find(y => y.id === b.dataset.sf);
      if (!x) return;
      LV.tab = x.tab || 'rec'; LV.sort[LV.tab] = x.sort || LV.sort[LV.tab];
      LV.filter = Object.assign({}, L.FILTER_DEFAULT, x.filter);
      saveLV(); renderLog();
      toast(`"${x.name}" 필터를 불러왔습니다.`);
    }));
    T.querySelectorAll('[data-sfdel]').forEach(b => b.addEventListener('click', async () => {
      const x = (S.settings.savedFilters || []).find(y => y.id === b.dataset.sfdel);
      if (!x || !confirm(`저장한 필터 "${x.name}"를 지울까요?`)) return;
      await saveSettings({ savedFilters: (S.settings.savedFilters || []).filter(y => y.id !== x.id) });
      renderLogTools();
    }));
  }

  /** 선택 모드: 고른 기록 id 모음 (null이면 선택 모드 아님) */
  let SEL = null;
  function updateSel() { const c = $('selCount'); if (c) c.textContent = SEL ? SEL.size : 0; }
  async function deleteSelected() {
    const list = S.entries.filter(e => SEL.has(e.id) && !e.deleted);
    if (!list.length) return toast('지울 기록을 먼저 체크하세요.');
    const done = list.filter(e => !e.planned).length;
    if (!confirm(`선택한 ${list.length}건${done ? `(기록 ${done}건${list.length - done ? ` · 예정 ${list.length - done}건` : ''})` : ''}을 삭제할까요?\n다른 기기에서도 지워집니다.`)) return;
    const now = Date.now(), gone = list.map(e => Object.assign({}, e, { deleted: true, updatedAt: now }));
    await DB.putEntries(gone);
    for (const g of gone) {
      await DB.deletePhoto(g.id).catch(() => {});
      const i = S.entries.findIndex(x => x.id === g.id); if (i >= 0) S.entries[i] = g;
    }
    SEL = null;
    render(true); markDirty();
    toast(`${gone.length}건을 삭제했습니다.`);
  }

  function resetFilter() {
    LV.filter = Object.assign({}, L.FILTER_DEFAULT);
    S.search = ''; $('search').value = '';
    saveLV(); renderLog();
  }

  /** 한 줄 */
  function rowHtml(e, today) {
    const title = e.isSimulator ? `SIM · ${esc(e.aircraftType)} ${esc(e.flightNumber)}`
      : `${esc(e.flightNumber || '편명 없음')} <span style="font-weight:600">${esc(airports.display(e.origin))}→${esc(airports.display(e.destination))}</span>`;
    const sub = [e.aircraftType && !e.isSimulator ? e.aircraftType : '', e.registration, e.isSimulator ? e.fstdType : '',
      e.isSimulator ? '' : L.crewNamesOf(e).slice(0, 2).join(', ')].filter(Boolean).map(esc).join(' · ');
    // Duty는 날짜 아래, T/O·L/D·야간은 시간 아래 — 편명·구간이 잘리지 않게 (가운데 표시는 예정·사진 같은 드문 것만)
    const dc = e.isSimulator ? '' : keDuty(e), dh = !e.isSimulator && (e.deadhead || /^\d?(A|EX)$/.test(dc));
    const duty = e.isSimulator ? 'SIM' : dh ? '편승' : L.fnOf(e) === 'OBS' ? 'OBS' + (dc && dc !== 'O' ? ' ' + dc : '') : ({ PIC: 'CAP', SIC: 'F/O', PICUS: 'PICUS', RELIEF: 'CRZ', DUAL: 'Dual' }[L.fnOf(e)] || '') +
      (L.instructingOf(e) ? ' IP' : '') + (e.examining ? ' 평가' : '') + (/^([23]|S[CDF]$)/.test(dc) ? ' ' + dc : '');
    const badges = e.planned ? [
      '<span class="badge plan">예정</span>', dh ? '<span class="badge" title="편승 (Deadhead) — 비행시간에 넣지 않음">DH</span>' : '',
      e.roleSure === false ? '<span class="badge warn">역할 확인</span>' : ''
    ].join('') : (e.mlog && e.mlog.defects ? '<span class="badge warn" title="정비기록부 결함 기록">결함</span>' : '') + (e.hasPhoto ? '<span class="badge" title="스캔 사진 있음"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-label="사진 있음" role="img"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></span>' : '');
    const cnt = n => (n > 1 ? '×' + n : '');
    const marks = e.planned ? '' : [e.takeoffs > 0 ? 'T/O' + (e.nightTakeoffs ? '☾' : '') + cnt(e.takeoffs) : '', e.landings > 0 ? 'L/D' + (e.nightLandings ? '☾' : '') + cnt(e.landings) : '',
      e.night ? '☾' + L.hmm(e.night) : ''].filter(Boolean).join(' ');
    const blk = e.planned
      ? `<span class="blk"><span class="t">${e.schedOut != null && !e.schedNoTime ? L.zulu(e.schedOut) + 'Z' : '—'}</span><small>STD</small></span>`
      : `<span class="blk"><span class="t">${L.hmm(e.block)}</span>${marks ? `<small>${esc(marks)}</small>` : ''}</span>`;
    const isToday = e.logDate === today, picked = SEL && SEL.has(e.id);
    return `<li class="row${e.planned ? ' plan' : ''}${isToday ? ' today' : ''}${SEL ? ' selmode' : ''}${picked ? ' picked' : ''}" data-id="${esc(e.id)}" tabindex="0" role="${SEL ? 'checkbox' : 'button'}"${SEL ? ` aria-checked="${!!picked}"` : ''} aria-label="${esc(e.logDate)} ${esc(e.flightNumber)} ${SEL ? '선택' : e.planned ? '예정 비행 기록하기' : '열기'}">
      ${SEL ? `<input type="checkbox" class="selbox" tabindex="-1" aria-hidden="true" ${picked ? 'checked' : ''}>` : ''}<span class="d">${isToday ? '오늘' : esc(e.logDate.slice(5).replace('-', '/'))}${duty ? `<small>${esc(duty)}</small>` : ''}</span>
      <span><span class="ttl">${title}</span><br><span class="sub">${sub}</span></span>
      <span class="badges">${badges}</span>
      ${blk}</li>`;
  }

  function renderBoard() {
    const board = $('board');
    const today = todayIn(S.settings.tz);
    const v = L.logView(S.entries, { tab: LV.tab, sort: LV.sort[LV.tab] || 'desc', filter: LV.filter, query: S.search, today, display: c => airports.display(c) });
    const q = S.search.trim();
    const filtering = L.filterActive(LV.filter) || q;

    // 검색어로 찾은 함께 탄 사람
    const people = q.length >= 2 ? L.crewIndex(S.entries, q).slice(0, 5) : [];
    const ymd = d => d.replace(/-/g, '/');
    const peopleHtml = people.length ? `<div class="banner" style="display:block"><b>함께 탄 사람</b><ul class="list-plain" style="margin:6px 0 0">${people.map(p =>
      `<li><span><b>${esc(p.name)}</b> — 함께 ${p.count}회</span><span class="help mono">${p.count > 1 ? ymd(p.first) + ' ~ ' : ''}${ymd(p.last)}</span></li>`).join('')}</ul></div>` : '';

    // 필터 결과 요약
    const t = v.totals;
    const sumHtml = filtering ? `<div class="banner"><span><b>필터 적용 중</b> · 비행 ${t.flights}편 ${L.hmm(t.block)}${t.sims ? ` · 시뮬레이터 ${t.sims}` : ''}${t.planned ? ` · 예정 ${t.planned}편` : ''}</span><button class="btn sm" id="clearFilter">초기화</button></div>` : '';

    // 오늘·예정 탭: 기록 안 한 지난 비행
    let staleHtml = '';
    if (LV.tab === 'up' && v.stale.length) {
      staleHtml = `<div class="banner" style="display:block">
        <button type="button" class="btn sm" id="toggleStale" aria-expanded="${LV.showStale}">${LV.showStale ? '▾' : '▸'} 아직 기록 안 한 지난 비행 ${v.stale.length}건</button>
        <span class="help"> 비행했으면 눌러서 시각을 넣고, 취소된 비행이면 정리하세요.</span>
        ${LV.showStale ? `<ul class="board" style="margin-top:8px">${v.stale.map(e => rowHtml(e, today)).join('')}</ul><div class="actions" style="margin:8px 0 0"><button class="btn sm" id="clearStale">지난 예정 정리</button></div>` : ''}
      </div>`;
    }

    if (!v.items.length) {
      const empty = filtering ? '조건에 맞는 기록이 없습니다.'
        : LV.tab === 'up' ? '오늘과 앞으로 예정된 비행이 없습니다.<br><b>+ › 스케줄 가져오기</b>로 비행을 미리 넣어 두거나, 비행 후 <b>OOOI 화면 찍기</b>를 하세요.'
          : LV.tab === 'rec' ? '저장한 기록이 없습니다.<br>비행 후 MCDU의 <b>AOC › OOOI STATUS</b> 또는 <b>AOC FLIGHT LOG</b> 화면을 <b>OOOI 화면 찍기</b>로 찍으세요.'
            : '아직 기록이 없습니다.';
      board.innerHTML = stashHtml() + peopleHtml + sumHtml + staleHtml + `<p class="empty">${empty}</p>`;
    } else {
      // 달별로 묶어 그대로 순서 유지. 전체 탭은 '오늘' 위치에 구분선
      const months = [];
      v.items.forEach((e, i) => {
        const k = e.logDate.slice(0, 7) || '날짜 없음';
        let g = months[months.length - 1];
        if (!g || g.k !== k) { g = { k, parts: [[]] }; months.push(g); }
        if (i === v.todayIndex && g.parts[g.parts.length - 1].length) g.parts.push([]);
        if (i === v.todayIndex) g.todayAt = g.parts.length - 1;
        g.parts[g.parts.length - 1].push(e);
      });
      let html = '';
      for (const g of months) {
        const items = g.parts.flat();
        const done = items.filter(e => !e.isSimulator && !e.planned), plan = items.filter(e => e.planned);
        const planMin = plan.reduce((a, e) => a + (e.schedOut != null && e.schedIn != null ? Math.round((e.schedIn - e.schedOut) / MIN) : 0), 0);
        const right = [done.length ? L.hmm(done.reduce((a, e) => a + e.block, 0)) : '', plan.length ? `예정 ${plan.length}편 · ${L.hmm(planMin)}` : ''].filter(Boolean).join(' · ') || L.hmm(0);
        html += `<div class="month" data-y="${esc(g.k.slice(0, 4))}"><span>${esc(g.k.replace('-', '년 '))}월</span><span class="mono">${right}</span></div>`;
        g.parts.forEach((part, pi) => {
          if (pi === g.todayAt) html += `<div class="today-line"><span>오늘 ${esc(today.slice(5).replace('-', '/'))}</span></div>`;
          if (part.length) html += `<ul class="board">${part.map(e => rowHtml(e, today)).join('')}</ul>`;
        });
      }
      board.innerHTML = stashHtml() + peopleHtml + sumHtml + staleHtml + html;
    }

    // 연도 바로가기: 목록에 있는 해만, 누르면 그 해 첫 달 제목으로
    const years = [...new Set([...board.querySelectorAll('.month[data-y]')].map(m => m.dataset.y))];
    const yb = $('yearBar');
    if (yb) {
      yb.hidden = years.length < 2;
      yb.innerHTML = years.map(y => `<button type="button" data-year="${esc(y)}" aria-label="${esc(y)}년으로 이동">${esc(y)}</button>`).join('');
      yb.querySelectorAll('[data-year]').forEach(b => b.addEventListener('click', () => {
        const m = board.querySelector(`.month[data-y="${CSS.escape(b.dataset.year)}"]`);
        if (m) $('scroller').scrollTo({ top: m.getBoundingClientRect().top - $('scroller').getBoundingClientRect().top + $('scroller').scrollTop - 4 });
      }));
    }
    if ($('clearFilter')) $('clearFilter').addEventListener('click', resetFilter);
    if ($('toggleStale')) $('toggleStale').addEventListener('click', () => { LV.showStale = !LV.showStale; saveLV(); renderBoard(); });
    const cs = $('clearStale');
    if (cs) cs.addEventListener('click', async () => {
      const stale = v.stale;
      if (!confirm(`지난 예정 비행 ${stale.length}건을 지울까요?\n(실제로 비행한 것은 먼저 눌러서 기록해 두세요)`)) return;
      const now = Date.now(), gone = stale.map(e => Object.assign({}, e, { deleted: true, updatedAt: now }));
      await DB.putEntries(gone);
      gone.forEach(g => { const i = S.entries.findIndex(x => x.id === g.id); if (i >= 0) S.entries[i] = g; });
      render(true); markDirty();
    });
  }

  function toggleRow(row) {
    const id = row.dataset.id, on = !SEL.has(id);
    if (on) SEL.add(id); else SEL.delete(id);
    document.querySelectorAll(`#board .row[data-id="${CSS.escape(id)}"]`).forEach(r => {
      r.classList.toggle('picked', on); r.setAttribute('aria-checked', on);
      const b = r.querySelector('.selbox'); if (b) b.checked = on;
    });
    updateSel();
  }
  // 길게 누르기(0.5초): 선택 모드로 들어가며 그 줄을 체크
  let lp = null, lpFired = false;
  const lpCancel = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
  $('board').addEventListener('pointerdown', ev => {
    const row = ev.target.closest('.row');
    if (!row || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    lpCancel(); lpFired = false;
    lp = { x: ev.clientX, y: ev.clientY, t: setTimeout(() => {
      lp = null; lpFired = true;
      if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { /* 무시 */ } }
      const id = row.dataset.id;
      if (!SEL) { SEL = new Set([id]); renderLog(); } else if (!SEL.has(id)) toggleRow(row);
    }, 500) };
  });
  $('board').addEventListener('pointermove', ev => { if (lp && Math.hypot(ev.clientX - lp.x, ev.clientY - lp.y) > 10) lpCancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => $('board').addEventListener(t, lpCancel));
  $('scroller').addEventListener('scroll', lpCancel, { passive: true });
  $('board').addEventListener('contextmenu', ev => { if (ev.target.closest('.row')) ev.preventDefault(); });

  $('board').addEventListener('click', ev => {
    const row = ev.target.closest('.row');
    if (!row) return;
    if (lpFired) { lpFired = false; ev.preventDefault(); return; } // 길게 누른 뒤 손 뗄 때의 클릭은 무시
    if (SEL) { ev.preventDefault(); toggleRow(row); } else openEntry(row.dataset.id);
  });
  $('board').addEventListener('keydown', ev => {
    const row = ev.target.closest('.row');
    if (row && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); if (SEL) toggleRow(row); else openEntry(row.dataset.id); }
  });
  $('search').addEventListener('input', ev => { S.search = ev.target.value; renderBoard(); });

  /* ===================== 요약 ===================== */

  const ctx = () => ({ airports, aircraft: S.settings.aircraft });
  const fmtDate = ms => new Date(ms).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });

  /** CWP 머리말 월 합계(FLY·TVL) 보관 — 요약 탭에서 앱 기록과 대조 */
  async function saveRosterTotals(month, t) {
    const all = Object.assign({}, S.settings.rosterTotals || {});
    all[month] = Object.assign({}, t, { at: Date.now() });
    const keep = Object.keys(all).sort().slice(-6).reduce((o, k) => ((o[k] = all[k]), o), {});
    await saveSettings({ rosterTotals: keep });
  }
  /** 회사 스케줄 월 합계 ↔ 앱: 기록한 비행 블록 + 아직 예정인 비행 STD~STA, 편승은 따로 */
  function rosterCompare(month) {
    const t = (S.settings.rosterTotals || {})[month];
    if (!t) return null;
    const ym = month.slice(0, 4) + '-' + month.slice(4);
    let logged = 0, planned = 0, dh = 0, nLog = 0, nPlan = 0;
    for (const e of S.entries) {
      if (e.deleted || e.isSimulator || !(e.logDate || '').startsWith(ym)) continue;
      const isDh = e.deadhead || /^\d?(A|EX)$/.test(keDuty(e) || '');
      const m = e.planned ? (e.schedOut != null && e.schedIn != null ? Math.round((e.schedIn - e.schedOut) / 60000) : 0) : (e.block || 0);
      if (isDh) dh += m;
      else if (L.fnOf(e) === 'OBS') continue;
      else if (e.planned) { planned += m; nPlan++; } else { logged += m; nLog++; }
    }
    return { month, t, logged, planned, dh, nLog, nPlan, diff: logged + planned - t.fly };
  }
  function rosterCard() {
    const months = Object.keys(S.settings.rosterTotals || {}).sort().slice(-2).reverse();
    if (!months.length) return '';
    const h = L.hmm, sg = v => (v === 0 ? '<span class="state ok">✓ 같음</span>' : `<span class="state warn">${v > 0 ? '+' : '−'}${h(Math.abs(v))}</span>`);
    return `<div class="rec roster-cmp"><b>회사 스케줄 대조</b><br><span class="help">CWP Crew Roster 머리말 합계 ↔ 앱 (기록 + 남은 예정)</span>
      <table class="kv"><tbody>${months.map(m => { const c = rosterCompare(m); return `
        <tr><td colspan="2"><b>${+m.slice(0, 4)}년 ${+m.slice(4)}월</b></td></tr>
        <tr><td>회사 FLY</td><td>${h(c.t.fly)}</td></tr>
        <tr><td>앱 기록 ${c.nLog}편 + 예정 ${c.nPlan}편</td><td>${h(c.logged)} + ${h(c.planned)}</td></tr>
        <tr><td>차이</td><td>${sg(c.diff)}</td></tr>
        <tr><td>회사 TVL / 앱 편승</td><td>${h(c.t.tvl || 0)} / ${h(c.dh)}</td></tr>`; }).join('')}</tbody></table>
      <p class="help">기록한 비행은 실제 블록, 예정은 스케줄 STD~STA로 셉니다. 차이가 나면 빠진 비행·겹친 기록이 있는지 보세요.</p></div>`;
  }

  function renderSummary() {
    const st = S.settings, c = st.carry || {};
    const tot = L.totalsFull(S.entries, c, null, ctx());
    const month = todayIn(st.tz).slice(0, 7);
    const mon = L.totalsFull(S.entries, null, { from: month + '-01', through: month + '-31' }, ctx());
    const rec = L.recency(S.entries, Date.now());
    const faa = L.faaCurrency(S.entries, Date.now(), ctx());
    const career = L.careerAt(st.careers, todayIn(st.tz));
    const crewTop = L.crewIndex(S.entries).slice(0, 10);
    const card = (label, v) => `<div class="card"><label>${label}</label><span class="t">${v}</span></div>`;
    const state = (ok, okText, badText) => `<span class="state ${ok ? 'ok' : 'warn'}">${ok ? '✓ ' + okText : '⚠ ' + badText}</span>`;
    const timeCards = L.TOTAL_FIELDS.filter(([k, , kind]) => kind === 'time' && (tot[k] || ['total', 'pic', 'sic', 'night', 'ifr'].includes(k)))
      .map(([k, label]) => card(label, L.hmm(tot[k]))).join('');
    const countCards = L.TOTAL_FIELDS.filter(([, , kind]) => kind === 'count').map(([k, label]) => card(label, tot[k])).join('');

    $('view-sum').innerHTML = `
      ${st.profile && st.profile.name ? `<p class="help" style="margin-top:0"><b>${esc(st.profile.name)}</b>${career ? ` · 현재 ${esc(career.title || L.FUNCTIONS[career.fn].label)}${career.aircraftType ? ' · ' + esc(career.aircraftType) : ''}` : ''}</p>` : ''}
      <div class="today-card">
        <div class="rec">
          <b>ICAO · 회사 — 90일 이착륙</b><br>${state(rec.isCurrent, '충족', `미달 (각 ${rec.required}회)`)}
          <table><thead><tr><th></th><th>비행</th><th>SIM</th><th>합계</th></tr></thead><tbody>
            <tr><td>이륙</td><td>${rec.flightTakeoffs}</td><td>${rec.simTakeoffs}</td><td><b>${rec.totalTakeoffs}</b></td></tr>
            <tr><td>착륙</td><td>${rec.flightLandings}</td><td>${rec.simLandings}</td><td><b>${rec.totalLandings}</b></td></tr>
          </tbody></table>
          ${rec.validUntil ? `<p class="help">추가 이착륙이 없으면 <b>${fmtDate(rec.validUntil)}</b>까지</p>` : ''}
        </div>
        ${(() => {
          const d = companyData(), s2 = d.sum, h = L.hmm, last = d.allChecks[0];
          return `<div class="rec">
          <b>Flight Summary</b><br><span class="help">${s2.snapAsOf ? `회사 AFLIS ${esc(coDate(s2.snapAsOf))} + 그 뒤 비행` : '기록과 이월 누계로 계산'}</span>
          <table class="kv"><tbody>
            <tr><td>Total</td><td>${h(s2.total)}</td></tr><tr><td>CAP</td><td>${h(s2.pic)}</td></tr>
            <tr><td>${esc(s2.family)} Flight</td><td>${h(s2.typeTotal)}</td></tr><tr><td>Night</td><td>${h(s2.night)}</td></tr><tr><td>Instrument</td><td>${h(s2.instrument)}</td></tr>
          </tbody></table>
          ${last ? `<p class="help">최근 Check: <b>${esc(coDate(last.date))}</b> ${esc(last.course)}${last.kind ? ' · ' + esc(last.kind) : ''}</p>` : ''}
        </div>`;
        })()}
        ${rosterCard()}
        ${st.showFaa ? `<div class="rec">
          <b>FAA — 야간 90일</b><br>${state(faa.night.isCurrent, '충족', '미달 (이륙·완전 정지 착륙 각 3회)')}
          <p class="help">일몰 1시간 후 ~ 일출 1시간 전 기준<br>이륙 ${faa.night.takeoffs} · 착륙 ${faa.night.landings}</p>
          ${faa.night.validUntil ? `<p class="help"><b>${fmtDate(faa.night.validUntil)}</b>까지</p>` : ''}
        </div>
        <div class="rec">
          <b>FAA — 계기 6개월</b><br>${state(faa.instrument.isCurrent, '충족', '미달 (접근 6회·체공)')}
          <p class="help">최근 6개월(${esc(new Date(faa.instrument.from).toISOString().slice(0, 7).replace('-', '/'))}부터): 계기 접근 <b>${faa.instrument.approaches}</b>/6회 ${faa.instrument.approaches >= 6 ? '✓' : ''} · 체공 <b>${faa.instrument.holding}</b>/1회 ${faa.instrument.holding ? '✓' : '— 입력 화면의 체공(Holding)을 체크해야 셉니다'}</p>
          <p class="help">회사 로그에는 접근·체공 기록이 없어 앱에서 넣은 비행만 셉니다. 항공사 운항 조종사는 회사 정기 심사로 계기 자격을 유지하므로 참고용입니다.</p>
          ${faa.instrument.validUntil ? `<p class="help"><b>${fmtDate(faa.instrument.validUntil)}</b>까지</p>` : ''}
        </div>` : ''}
      </div>
      ${companyBlock()}
      ${fold('total', `누계 전체 <span class="help">총 ${L.hmm(tot.total)}</span>`, `
      <div class="cards">${timeCards}</div>
      <div class="cards" style="margin-top:10px">${countCards}</div>
      <p class="help">${c.asOf ? `이월 누계(${esc(c.asOf)}까지) + 그 뒤 앱 기록. ` : ''}설정 › 이월 누계에서 바꿀 수 있습니다. 계기 접근은 회사 로그에 없어서 앱에서 넣은 접근만 셉니다.</p>`)}
      ${fold('month', `이번 달 (${esc(month.replace('-', '년 '))}월) <span class="help">${L.hmm(mon.total)} · ${mon.flights}편</span>`, `
      <div class="cards">${card('비행시간', L.hmm(mon.total))}${card('편수', mon.flights)}${card('기장', L.hmm(mon.pic))}${card('야간', L.hmm(mon.night))}${card('이착륙', mon.takeoffs + ' / ' + mon.landings)}</div>`)}
      ${crewTop.length ? fold('crew', '자주 함께 탄 조종사', `
      <ul class="list-plain">${crewTop.map(p => `<li><button class="btn sm" data-crew="${esc(p.name)}">${esc(p.name)}</button><span class="help mono">${p.count}회 · 마지막 ${esc(p.last.replace(/-/g, '/'))}</span></li>`).join('')}</ul>
      <p class="help">이름을 누르면 함께 탄 비행만 보여 줍니다. 로그북 탭 검색창에 이름을 넣어도 됩니다.</p>`) : ''}`;
    bindCompanyForms();
    $('view-sum').querySelectorAll('details.fold').forEach(d => d.addEventListener('toggle', () => {
      try { localStorage.setItem('logbook.fold.' + d.dataset.fold, d.open ? '1' : ''); } catch (e) { /* 무시 */ }
    }));
  }

  /* ---------- 회사 로그 형식 (Flight Summary · 90일 · Check · T/O & L/D 훈련) ---------- */

  const coDate = d => String(d || '').replace(/-/g, '/');
  const sortByDate = list => (list || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  /** 회사 로그 머리말·Flight Summary·90일 기록 값 */
  function companyData(through) {
    const st = S.settings, pf = st.profile || {}, c = st.carry || {};
    const end = through || todayIn(st.tz);
    const career = L.careerAt(st.careers, end);
    const famOf = career && career.aircraftType ? L.typeFamily(career.aircraftType) : (c.typeName || L.typeFamily(st.defaultType || 'A321'));
    const upto = S.entries.filter(e => !e.deleted && (!through || e.logDate <= through));
    const snap = st.companySnap && (!through || st.companySnap.asOf <= through) ? st.companySnap : null;
    const sum = L.companySummary(upto, c, famOf, end.slice(0, 7) + '-01', end.slice(0, 7) + '-31', snap);
    const hd = (st.companySnap && st.companySnap.header) || {};
    const asOf = through ? Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10), 23, 59) : Date.now();
    const rec = L.companyRecency(upto, asOf, 90);
    const lastFlight = live().filter(e => !e.planned && !e.isSimulator && e.logDate <= end).map(e => e.logDate).sort().pop() || '';
    const yearAgo = `${+end.slice(0, 4) - 1}${end.slice(4)}`;
    return {
      name: hd.name || pf.nameEn || pf.name || '', empNo: pf.empNo || hd.empNo || '', nationality: pf.nationality || hd.nationality || '',
      ac: famOf, duty: career ? ({ PIC: 'CAP', SIC: 'F/O', PICUS: 'F/O', RELIEF: 'CRZ', DUAL: 'TRN', OBS: 'OBS' }[career.fn] || career.fn) : (st.defaultDuty === 'F' ? 'F/O' : 'CAP'),
      sum, rec, lastFlight, end,
      checks: sortByDate(st.checks).filter(x => x.date > yearAgo && x.date <= end),
      allChecks: sortByDate(st.checks), training: sortByDate(st.toTraining)
    };
  }

  /** 회사 로그 모양 표들 (요약 화면과 출력에서 같이 씀). forPrint면 입력 버튼 없이 */
  function companySheetHtml(d, forPrint) {
    const h = L.hmm, s = d.sum, r = d.rec;
    const del = (kind, x) => forPrint ? '' : `<td class="no-print"><button type="button" class="btn sm danger" data-codel="${kind}" data-id="${esc(x.id)}" aria-label="${esc(x.date)} 지우기">×</button></td>`;
    const empty = (n, t) => `<tr><td colspan="${n}" class="co-empty">${t}</td></tr>`;
    return `
      <table class="co"><tbody><tr><th>Name</th><td>${esc(d.name) || '—'}</td><th>Empno</th><td>${esc(d.empNo) || '—'}</td><th>A/C</th><td>${esc(d.ac)}</td><th>Duty</th><td>${esc(d.duty)}</td><th>Nationality</th><td>${esc(d.nationality) || '—'}</td></tr></tbody></table>
      <div class="co-grid">
        <div><h3 class="co-h">Flight Summary</h3>
          <table class="co num"><tbody>
            <tr><th>Total</th><td>${h(s.total)}</td></tr>
            <tr><th>${esc(s.family)} Flight</th><td>${h(s.typeTotal)}</td></tr>
            <tr><th>${esc(s.family)} CAP</th><td>${h(s.typePic)}</td></tr>
            <tr><th>CAP</th><td>${h(s.pic)}</td></tr>
            <tr><th>Night</th><td>${h(s.night)}</td></tr>
            <tr><th>Instrument</th><td>${h(s.instrument)}</td></tr>
            <tr><th>FLT this month</th><td>${h(s.month)}</td></tr>
          </tbody></table></div>
        <div><h3 class="co-h">Record — Recent 90 days</h3>
          <table class="co num"><thead><tr><th></th><th>Flight</th><th>SIM Day</th><th>SIM Night</th><th>TTL</th></tr></thead><tbody>
            <tr><th>T/O</th><td>${r.to.flight}</td><td>${r.to.simDay}</td><td>${r.to.simNight}</td><td><b>${r.to.ttl}</b></td></tr>
            <tr><th>L/D</th><td>${r.ld.flight}</td><td>${r.ld.simDay}</td><td>${r.ld.simNight}</td><td><b>${r.ld.ttl}</b></td></tr>
          </tbody></table>
          <p class="co-note">Based on last flight log data: <b>${esc(coDate(d.lastFlight)) || '—'}</b></p>
          ${!forPrint && d.sum.snapAsOf ? `<p class="co-note no-print">Flight Summary = 회사 누계(AFLIS ${esc(coDate(d.sum.snapAsOf))}) + 그 뒤 비행</p>` : ''}</div>
      </div>
      <div class="co-grid">
        <div><h3 class="co-h">Recent Checks within one year</h3>
          <table class="co"><thead><tr><th>Date</th><th>Course</th><th>SIM/RTE</th><th>Note</th>${forPrint ? '' : '<th class="no-print"></th>'}</tr></thead><tbody>
            ${(forPrint ? d.checks : d.allChecks).map(x => `<tr${!forPrint && !d.checks.includes(x) ? ' class="old"' : ''}><td class="mono">${esc(coDate(x.date))}</td><td>${esc(x.course)}</td><td>${esc(x.kind)}</td><td>${esc(x.note)}</td>${del('check', x)}</tr>`).join('') || empty(forPrint ? 4 : 5, '기록 없음')}
          </tbody></table></div>
        <div><h3 class="co-h">Take off and Landing Training</h3>
          <table class="co"><thead><tr><th>Date</th><th>Course</th><th>Note</th>${forPrint ? '' : '<th class="no-print"></th>'}</tr></thead><tbody>
            ${d.training.map(x => `<tr><td class="mono">${esc(coDate(x.date))}</td><td>${esc(x.course)}</td><td>${esc(x.note)}</td>${del('train', x)}</tr>`).join('') || empty(forPrint ? 3 : 4, '기록 없음')}
          </tbody></table></div>
      </div>`;
  }

  function companyBlock() {
    const d = companyData();
    return fold('company', '회사 로그 형식 <span class="help">Check · 훈련 입력</span>', `
      <div class="sec co-wrap">${companySheetHtml(d, false)}
        ${d.allChecks.length > d.checks.length ? '<p class="help">흐린 줄은 1년이 지난 Check — 회사 형식 출력에는 빠집니다.</p>' : ''}
        <div class="co-grid" style="margin-top:12px">
          <form class="co-form" id="coCheckForm"><b>Check 추가</b>
            <div class="form">
              <div class="field"><label for="ckDate">Date</label><input type="date" id="ckDate" required></div>
              <div class="field"><label for="ckCourse">Course</label><input id="ckCourse" list="ckCourses" placeholder="Recurrent (2nd half)" required autocomplete="off"></div>
              <div class="field"><label for="ckKind">SIM/RTE</label>${selectHtml('ckKind', [['SIM', 'SIM'], ['RTE', 'RTE'], ['LOE', 'LOE'], ['', '—']], 'SIM')}</div>
              <div class="field"><label for="ckNote">Note</label><input id="ckNote" list="ckNotes" placeholder="SBE" autocomplete="off" autocapitalize="characters"></div>
              <div class="field"><label for="ckSims">SIM 이륙·착륙 횟수 (각각)</label><input id="ckSims" type="number" min="0" max="30" inputmode="numeric" placeholder="3"></div>
            </div>
            <datalist id="ckCourses"><option value="Recurrent (1st half)"><option value="Recurrent (2nd half)"><option value="Recurrent"><option value="CAT-I/II/III Recurrent"><option value="Proficiency Check"><option value="Line Check"><option value="EBT"></datalist>
            <datalist id="ckNotes"><option value="SBE"><option value="PASS"></datalist>
            <div class="actions" style="margin:8px 0 0"><button class="btn pri" type="submit">Check 추가</button></div>
          </form>
          <form class="co-form" id="coTrainForm"><b>T/O & L/D 훈련 추가</b>
            <div class="form">
              <div class="field"><label for="trDate">Date</label><input type="date" id="trDate" required></div>
              <div class="field"><label for="trCourse">Course</label><input id="trCourse" value="T/O & L/D" autocomplete="off"></div>
              <div class="field"><label for="trNote">Note</label><input id="trNote" list="trNotes" value="SIMULATOR TRAINING" autocomplete="off"></div>
              <div class="field"><label for="trSims">SIM 이륙·착륙 횟수 (각각)</label><input id="trSims" type="number" min="0" max="30" inputmode="numeric" placeholder="3"></div>
            </div>
            <datalist id="trNotes"><option value="SIMULATOR TRAINING"><option value="AIRCRAFT"></datalist>
            <div class="actions" style="margin:8px 0 0"><button class="btn pri" type="submit">훈련 추가</button></div>
          </form>
        </div>
        <div class="actions"><button class="btn" type="button" id="coPrint">회사 형식으로 출력</button></div>
        <p class="help">Flight Summary·90일 기록은 기록에서 자동 계산합니다(이월 누계 포함). Check와 훈련은 직접 넣거나 <b>+ › 회사 로그 가져오기</b>로 PDF·사진에서 읽어 옵니다. 다른 기기와 동기화됩니다.</p>
      </div>`);
  }

  /** 펼치기 묶음 (열림 상태는 이 기기에 기억) */
  function fold(key, title, body) {
    let open = false;
    try { open = localStorage.getItem('logbook.fold.' + key) === '1'; } catch (e) { /* 무시 */ }
    return `<details class="fold" data-fold="${esc(key)}"${open ? ' open' : ''}><summary><h2>${title}</h2></summary>${body}</details>`;
  }

  function bindCompanyForms() {
    const f1 = $('coCheckForm'), f2 = $('coTrainForm');
    if (!f1) return;
    const id = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    f1.addEventListener('submit', async ev => {
      ev.preventDefault();
      const x = { id: id(), date: $('ckDate').value, course: $('ckCourse').value.trim(), kind: $('ckKind').value, note: $('ckNote').value.trim().toUpperCase() };
      if (!x.date || !x.course) return toast('Date와 Course를 넣어 주세요.');
      if (x.kind === 'SIM' && $('ckSims').value !== '') x.sims = Math.max(0, +$('ckSims').value || 0);
      await saveSettings({ checks: (S.settings.checks || []).concat(x) });
      const made = await ensureSims();
      renderSummary(); toast(made.length ? `Check를 추가하고 시뮬레이터 기록(이착륙 ${x.sims || 0}회)도 넣었습니다.` : 'Check를 추가했습니다.');
    });
    f2.addEventListener('submit', async ev => {
      ev.preventDefault();
      const x = { id: id(), date: $('trDate').value, course: $('trCourse').value.trim() || 'T/O & L/D', note: $('trNote').value.trim() };
      if (!x.date) return toast('Date를 넣어 주세요.');
      if ($('trSims').value !== '') x.sims = Math.max(0, +$('trSims').value || 0);
      await saveSettings({ toTraining: (S.settings.toTraining || []).concat(x) });
      const made = await ensureSims();
      renderSummary(); toast(made.length ? `훈련 기록과 시뮬레이터 기록(이착륙 ${x.sims || 0}회)을 넣었습니다.` : '훈련 기록을 추가했습니다.');
    });
    $('coPrint').addEventListener('click', async () => {
      await saveSettings({ print: Object.assign({}, S.settings.print, { format: 'company' }) });
      show('print');
    });
  }

  $('view-sum').addEventListener('click', async ev => {
    const x = ev.target.closest('[data-codel]');
    if (x) {
      const key = x.dataset.codel === 'check' ? 'checks' : 'toTraining';
      const item = (S.settings[key] || []).find(y => y.id === x.dataset.id);
      if (!item || !confirm(`${coDate(item.date)} ${item.course}을(를) 지울까요?`)) return;
      await saveSettings({ [key]: S.settings[key].filter(y => y.id !== item.id) });
      return renderSummary();
    }
    const b = ev.target.closest('[data-crew]');
    if (!b) return;
    S.search = b.dataset.crew;
    $('search').value = S.search;
    LV.tab = 'rec'; saveLV();
    show('log');
  });

  /* ===================== 설정 ===================== */

  const FN_OPTIONS = () => Object.entries(L.FUNCTIONS).map(([k, v]) => [k, v.label]);
  const selectHtml = (id, opts, v, attrs) => `<select id="${id}" ${attrs || ''}>${opts.map(([val, label]) => `<option value="${esc(val)}"${val === v ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;

  function renderSettings() {
    const st = S.settings, c = st.carry || {}, pf = st.profile || {};
    const lastSync = S.sync.lastSync ? new Date(S.sync.lastSync).toLocaleString('ko-KR') : '아직 안 함';
    const careers = (st.careers || []).slice().sort((a, b) => (a.from < b.from ? 1 : -1));
    const field = (id, label, value, extra) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" value="${esc(value || '')}" ${extra || ''}></div>`;

    $('view-set').innerHTML = `
      <nav class="toc" aria-label="설정 목차">${[['set-prof', '조종사 정보'], ['set-career', '경력'], ['set-carry', '이월 누계'], ['syncSec', '동기화 · 백업'], ['set-rules', '계산 규칙'], ['set-types', '기종'], ['set-apts', '공항']]
        .map(([id, t]) => `<button type="button" data-goto="${id}">${t}</button>`).join('')}</nav>
      <h2 id="set-prof">조종사 정보</h2>
      <div class="sec">
        <div class="form">
          ${field('pName', '이름', pf.name, 'autocomplete="name"')}
          ${field('pNameEn', '영문 이름 (출력용)', pf.nameEn, 'autocapitalize="characters" placeholder="LEE JAESUNG"')}
          ${field('pLicense', '자격증명 종류·번호', pf.license, 'placeholder="ATPL(A) 12-3456"')}
          ${field('pEmployer', '소속', pf.employer)}
          ${field('pEmpNo', '사번', pf.empNo)}
          ${field('pNation', '국적', pf.nationality, 'placeholder="KOR"')}
          ${field('pEmpNoKe', '사번 (대한항공)', pf.empNoKe, 'inputmode="numeric" placeholder="1009725"')}
          ${field('sAirline', '호출부호 (항공사 코드)', st.airline, 'autocapitalize="characters" maxlength="3" placeholder="KE"')}
          ${field('sPrevAirline', '이전 호출부호 (아래 날짜 전 비행)', st.prevAirline || '', 'autocapitalize="characters" maxlength="3" placeholder="OZ"')}
          <div class="field"><label for="sAirlineSince">호출부호를 바꾼 날</label><input type="date" id="sAirlineSince" value="${esc(st.airlineSince || '')}"></div>
        </div>
        <p class="help">출력물 머리말에 들어갑니다. 호출부호는 비행 입력의 FLIGHT ID 앞자리 기본값입니다 (바꾼 날 전 비행은 이전 호출부호). 이 기기와 동기화한 곳에만 저장됩니다.</p>
      </div>

      <h2 id="set-career">경력 단계</h2>
      <div class="sec">
        <p class="help" style="margin-top:0">부기장으로 시작한 날, 기장이 된 날, 교관·평가관이 된 날처럼 <b>바뀐 날짜마다 한 줄</b>씩 넣으세요. 새 비행을 입력하면 그 날짜에 맞는 역할이 자동으로 정해집니다.</p>
        <ul class="list-plain">${careers.map(p => `<li><span><b class="mono">${esc(p.from)}</b>부터 · ${esc(p.title || L.FUNCTIONS[p.fn].label)} · ${esc(L.FUNCTIONS[p.fn].label)}${p.aircraftType ? ' · ' + esc(p.aircraftType) : ''}${p.employer ? ' · ' + esc(p.employer) : ''}${p.instructor ? ' · 교관' : ''}${p.examiner ? ' · 평가관' : ''}</span>
          <button class="btn sm danger" data-del-career="${esc(p.from)}">삭제</button></li>`).join('') || '<li><span class="help">아직 없습니다. 예) 2014-03-01 부기장 A320 / 2020-07-01 기장 A321</span></li>'}</ul>
        <div class="form">
          ${field('cFrom', '시작일', '', 'type="date"')}
          ${field('cTitle', '직책 이름', '', 'placeholder="부기장 / 기장 / 교관 기장"')}
          <div class="field"><label for="cFn">기본 역할</label>${selectHtml('cFn', FN_OPTIONS(), 'SIC')}</div>
          ${field('cType', '기종', '', 'autocapitalize="characters" placeholder="A321"')}
          ${field('cEmployer', '소속', pf.employer)}
          <div class="field"><label>자격</label>
            <label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px"><input type="checkbox" id="cInstr" style="width:auto;min-height:0"> 교관(IP)</label>
            <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="cExam" style="width:auto;min-height:0"> 평가관</label></div>
        </div>
        <div class="actions"><button class="btn" id="addCareer">경력 단계 추가</button></div>
      </div>

      <h2 id="set-carry">이월 누계 (앱 쓰기 전까지의 기록)</h2>
      <div class="sec">
        <p class="help" style="margin-top:0">회사 로그북이나 이전 로그북의 누계를 넣으세요. 시간은 <span class="mono">시:분</span> (예 <span class="mono">8584:14</span>). 모르는 항목은 0으로 두면 됩니다.</p>
        <div class="form">
          ${L.TOTAL_FIELDS.map(([k, label, kind]) => `<div class="field"><label for="carry-${k}">${label}</label><input id="carry-${k}" data-carry="${k}" data-kind="${kind}" class="mono" inputmode="numeric" value="${kind === 'time' ? L.hmm(c[k] || 0) : (c[k] || 0)}"></div>`).join('')}
          <div class="field"><label for="cAsOf">기준일 (이날까지 포함된 숫자)</label><input id="cAsOf" type="date" value="${esc(c.asOf || '')}"></div>
        </div>
        <p class="help">기준일 다음 날부터의 앱 기록이 더해집니다. 출력할 때 첫 페이지의 "이전 페이지까지"에 들어갑니다.</p>
        ${st.companySnap ? `<div class="actions"><button class="btn" id="cCompany">회사 누계(AFLIS ${esc(coDate(st.companySnap.asOf))})로 맞추기</button></div>
        <p class="help">${c.basis === 'company' ? '지금 회사 누계 기준입니다. ' : ''}회사 Flight Log의 Flight Summary를 이월 누계로 쓰고 그 뒤 비행만 더합니다. 기장·부기장 등 나눔은 그 날까지의 기록으로 채웁니다.</p>` : ''}
      </div>

      <h2 id="syncSec">동기화 · 백업</h2>
      <div class="sec">
        <p class="help" style="margin-top:0">기록은 항상 <b>이 기기에 먼저</b> 저장되고, 인터넷이 되면 <b>연결된 곳 모두</b>와 자동으로 합쳐집니다. 기기마다 원하는 곳만 연결하세요 (예: 개인 폰은 구글+iCloud, 회사 iPad는 iCloud만). 마지막 동기화: <span id="lastSyncText">${esc(lastSync)}</span></p>
        <h3 style="font-size:15px;margin:12px 0 6px">구글 드라이브 (개인 계정) — <span id="gStatus" class="help"></span></h3>
        <p class="help" style="margin:0 0 6px">내 드라이브의 <span class="mono">${esc(DRIVE.FILE_NAME)}</span> 파일 하나만 읽고 씁니다. 회사(워크스페이스) 계정 대신 개인 계정으로 로그인하세요.</p>
        <p class="help" style="margin:0 0 6px">계정: <b id="gAccount">${esc(S.sync.googleEmail || '—')}</b></p>
        <div class="actions" style="margin:6px 0 14px">
          <button class="btn pri" id="setSync">${DRIVE.signedIn() ? '지금 동기화' : '구글 드라이브 연결'}</button>
          <button class="btn" id="gSwitch"${S.sync.fileId || DRIVE.signedIn() ? '' : ' hidden'}>다른 계정으로 바꾸기</button>
          <button class="btn danger" id="gOff"${S.sync.fileId || DRIVE.signedIn() ? '' : ' hidden'}>연결 끊기</button>
        </div>
        <h3 style="font-size:15px;margin:12px 0 6px">iCloud Drive 파일 (무료) — <span id="idStatus" class="help"></span></h3>
        <p class="help" style="margin:0 0 6px">회사 iPad처럼 구글을 쓰지 않는 기기용. 파일 앱의 iCloud Drive에 <span class="mono">${esc(IDRIVE_FILE)}</span> 하나를 두고 맞춥니다.
          <b>①</b>로 그 파일을 골라 합치고, <b>②</b>로 공유 → "파일에 저장" → 같은 위치를 골라 <b>대치(덮어쓰기)</b>하세요. 처음에는 ②만 하면 됩니다.</p>
        <div class="actions" style="margin:6px 0 14px">
          <button class="btn" id="idLoad">① iCloud Drive에서 불러와 합치기</button>
          <button class="btn pri" id="idSave">② iCloud Drive에 저장</button>
        </div>
        <input type="file" id="idFile" accept="application/json,.json" hidden>
        <details style="margin:10px 0"${ICLOUD.configured() ? ' open' : ''}><summary class="help" style="cursor:pointer">고급: iCloud 자동 동기화 (Apple 개발자 계정 필요) — <span id="ckStatus"></span></summary>
        ${ICLOUD.configured() ? `
          <p class="help" style="margin:0 0 6px">내 iCloud의 비공개 영역에만 저장됩니다. 한 번 로그인하면 유지됩니다.</p>
          <div id="ck-sign-in" style="min-height:44px;margin:6px 0"></div><div id="ck-sign-out" style="margin:6px 0"></div>
          ${ICLOUD.config().source === 'device' ? '<button class="btn sm" id="ckReset">이 기기의 iCloud 설정 지우기</button>' : ''}` : `
          <p class="help" style="margin:0 0 6px">자동 동기화를 켜려면 Apple 개발자 계정(연 $99)으로 만든 <b>CloudKit 컨테이너 ID</b>와 <b>API 토큰</b>이 필요합니다 (저장소 docs/icloud-setup.md). 받은 값을 넣으세요.</p>
          <div class="form">
            ${field('ckContainer', '컨테이너 ID', '', 'placeholder="iCloud.com.example.pilotlogbook" autocapitalize="off" spellcheck="false"')}
            ${field('ckToken', 'API 토큰', '', 'autocapitalize="off" spellcheck="false" autocomplete="off"')}
            <div class="field"><label for="ckEnv">환경</label>${selectHtml('ckEnv', [['production', 'production (실사용)'], ['development', 'development (시험)']], 'production')}</div>
          </div>
          <div class="actions" style="margin:6px 0"><button class="btn" id="ckSave">iCloud 설정 저장</button></div>`}
        </details>
        <h3 style="font-size:15px;margin:16px 0 6px">파일 백업</h3>
        <div class="actions">
          <button class="btn" id="exportJson">JSON 백업 받기</button>
          <button class="btn" id="importJson">백업에서 불러오기</button>
        </div>
        <p class="help" id="persistInfo"></p>
      </div>

      <h2 id="set-rules">계산 규칙 · 기본값</h2>
      <div class="sec"><div class="form">
        ${field('sType', '기본 기종 (경력 단계에 없을 때)', st.defaultType, 'autocapitalize="characters"')}
        <div class="field"><label for="sTz">회사 양식 날짜 기준</label>${selectHtml('sTz', [['Asia/Seoul', '한국 시간'], ['UTC', 'UTC']], st.tz)}</div>
        <div class="field"><label for="sSched">MONTHLY SKD의 STD·STA 시각 기준 (Crew Roster는 자동으로 현지 시각)</label>${selectHtml('sSched', [['Asia/Seoul', '한국 시간'], ['UTC', 'UTC']], st.schedTz || 'Asia/Seoul')}</div>
        <div class="field"><label for="sNight">야간 시간 기준</label>${selectHtml('sNight', [['civil', '시민박명 (ICAO·FAA 기록 기준)'], ['sunset', '일몰 ~ 일출']], st.night)}</div>
        <div class="field"><label for="sRealNight">이 날부터는 회사 N/T 대신 실제 야간 계산</label><input type="date" id="sRealNight" value="${esc(st.actualNightFrom || '')}"></div>
        <div class="field"><label for="sIfr">IFR 시간 (ICAO 10번 칸)</label>${selectHtml('sIfr', [['block', '블록시간과 같게'], ['flight', '비행시간(OFF→ON)과 같게'], ['manual', '직접 입력']], st.ifrRule)}</div>
        <div class="field"><label for="sInst">실계기 (회사 I/T·FAA Actual)</label>${selectHtml('sInst', [['flight2', '비행시간 − 2분 (회사 로그북과 같음)'], ['flight', '비행시간(OFF→ON)과 같게'], ['block', '블록시간과 같게'], ['manual', '직접 입력']], st.instrumentRule)}</div>
        <div class="field"><label for="sShowFaa">요약의 FAA 최근 비행 요건 (야간 90일 · 계기 6개월)</label>${selectHtml('sShowFaa', [['0', '숨기기'], ['1', '보이기']], st.showFaa ? '1' : '0')}</div>
        ${field('sRegPre', '등록부호 기본 앞자리', st.regPrefix, 'autocapitalize="characters" maxlength="3" placeholder="HL"')}
      </div></div>

      <h2 id="set-types">기종</h2>
      <div class="sec">
        <p class="help" style="margin-top:0">에어버스·보잉 등 주요 기종 ${L.AIRCRAFT_TYPES.length}개는 다인 조종·다발·터빈(AMEL)으로 들어 있습니다. 다른 기종은 여기서 추가하세요.</p>
        <ul class="list-plain">${(st.aircraft || []).map((t, i) => `<li><span class="mono">${esc(t.code)} · ${esc(t.name)} · ${t.mp ? '다인' : '1인'} · ${t.me ? '다발' : '단발'} · ${esc(t.cls)}${t.turbine ? ' · 터빈' : ''}</span><button class="btn sm danger" data-del-ac="${i}">삭제</button></li>`).join('')}</ul>
        <div class="form">
          ${field('tCode', '기종 코드 (회사 코드도 가능: 32A, 3QR…)', '', 'autocapitalize="characters" placeholder="C172 / 32A"')}
          ${field('tName', '제작사·모델 (출력용)', '', 'placeholder="Cessna 172S"')}
          <div class="field"><label for="tCls">종류·등급</label>${selectHtml('tCls', [['AMEL', 'AMEL (육상 다발)'], ['ASEL', 'ASEL (육상 단발)'], ['AMES', 'AMES'], ['ASES', 'ASES'], ['RH', '헬리콥터']], 'AMEL')}</div>
          <div class="field"><label>특성</label>
            <label style="display:inline-flex;gap:6px;align-items:center;margin-right:12px"><input type="checkbox" id="tMp" checked style="width:auto;min-height:0"> 다인 조종</label>
            <label style="display:inline-flex;gap:6px;align-items:center;margin-right:12px"><input type="checkbox" id="tMe" checked style="width:auto;min-height:0"> 다발</label>
            <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="tTurb" checked style="width:auto;min-height:0"> 터빈</label></div>
        </div>
        <div class="actions"><button class="btn" id="addAc">기종 추가</button></div>
      </div>

      <h2 id="set-apts">공항</h2>
      <div class="sec">
        <p class="help" style="margin-top:0">한국·일본·중국·동남아 주요 공항 ${L.AIRPORTS.length}곳이 들어 있습니다. 없는 공항은 좌표와 시간대를 넣으면 야간 시간이 계산됩니다.</p>
        <ul class="list-plain">${(st.airports || []).map((a, i) => `<li><span class="mono">${esc(a.icao)} / ${esc(a.iata)} · ${esc(a.lat)}, ${esc(a.lon)} · ${esc(a.tz)}</span><button class="btn sm danger" data-del-apt="${i}">삭제</button></li>`).join('')}</ul>
        <div class="form">
          ${field('aIcao', 'ICAO', '', 'maxlength="4" autocapitalize="characters" placeholder="RKSI"')}
          ${field('aIata', 'IATA', '', 'maxlength="3" autocapitalize="characters" placeholder="ICN"')}
          ${field('aLat', '위도', '', 'inputmode="decimal" placeholder="37.4602"')}
          ${field('aLon', '경도', '', 'inputmode="decimal" placeholder="126.4407"')}
          ${field('aTz', '시간대', '', 'placeholder="Asia/Seoul" list="tzList"')}
        </div>
        <datalist id="tzList">${(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []).map(z => `<option value="${esc(z)}">`).join('')}</datalist>
        <div class="actions"><button class="btn" id="addApt">공항 추가</button></div>
      </div>
      <p class="help">기록 ${live().length}건 · 앱 버전 v${esc(window.LOGBOOK_VERSION || '')} · 오른쪽 위 <b>↻</b>를 누르면 최신 버전으로 새로 고칩니다 (기록은 그대로).</p>`;

    $('view-set').querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => { const el = $(b.dataset.goto); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
    DB.persist().then(ok => {
      const el = $('persistInfo');
      if (el) el.textContent = ok ? '이 기기의 저장 공간은 보호 상태입니다 (브라우저가 임의로 지우지 않음).'
        : '저장 공간 보호가 꺼져 있습니다. 홈 화면에 추가해서 쓰고, 가끔 백업해 두세요.';
    });

    // 조종사 정보
    for (const [id, key] of [['pName', 'name'], ['pNameEn', 'nameEn'], ['pLicense', 'license'], ['pEmployer', 'employer'], ['pEmpNo', 'empNo'], ['pNation', 'nationality'], ['pEmpNoKe', 'empNoKe']]) {
      $(id).addEventListener('change', ev => saveSettings({ profile: Object.assign({}, S.settings.profile, { [key]: ev.target.value.trim() }) }));
    }
    // 경력 단계
    $('addCareer').addEventListener('click', async () => {
      const from = $('cFrom').value;
      if (!from) return toast('시작일을 넣어 주세요.');
      const p = { from, title: $('cTitle').value.trim(), fn: $('cFn').value, aircraftType: $('cType').value.trim().toUpperCase(),
        employer: $('cEmployer').value.trim(), instructor: $('cInstr').checked, examiner: $('cExam').checked };
      await saveSettings({ careers: (S.settings.careers || []).filter(x => x.from !== from).concat(p) });
      toast('경력 단계를 추가했습니다. 이 날짜 이후 새 기록에 적용됩니다.');
      renderSettings();
    });
    $('view-set').querySelectorAll('[data-del-career]').forEach(b => b.addEventListener('click', async () => {
      await saveSettings({ careers: (S.settings.careers || []).filter(x => x.from !== b.dataset.delCareer) });
      renderSettings();
    }));
    // 이월 누계
    $('view-set').querySelectorAll('[data-carry]').forEach(el => el.addEventListener('change', () => {
      const k = el.dataset.carry, isTime = el.dataset.kind === 'time';
      const v = isTime ? L.parseHMM(el.value) : (/^\d+$/.test(el.value.trim()) ? +el.value.trim() : null);
      if (v == null) { el.value = isTime ? L.hmm(S.settings.carry[k] || 0) : (S.settings.carry[k] || 0); return toast(isTime ? '시:분 형식으로 넣어 주세요 (예 8584:14)' : '숫자로 넣어 주세요'); }
      el.value = isTime ? L.hmm(v) : v;
      saveSettings({ carry: Object.assign({}, S.settings.carry, { [k]: v }) });
    }));
    $('cAsOf').addEventListener('change', ev => saveSettings({ carry: Object.assign({}, S.settings.carry, { asOf: ev.target.value }) }));
    if ($('cCompany')) $('cCompany').addEventListener('click', async () => {
      const snap = S.settings.companySnap;
      if (!confirm(`이월 누계를 회사 누계로 바꿀까요?\n${coDate(snap.asOf)}까지: Total ${L.hmm(snap.total)} · CAP ${L.hmm(snap.pic)}\n그 날까지의 기록은 목록에 남지만 누계·출력에는 이 숫자로 들어갑니다.`)) return;
      await saveSettings({ carry: companyCarry(snap) });
      renderSettings(); toast('누계를 회사 기준으로 맞췄습니다.');
    });
    // 규칙
    $('sType').addEventListener('change', ev => saveSettings({ defaultType: ev.target.value.trim().toUpperCase() }));
    $('sTz').addEventListener('change', ev => saveSettings({ tz: ev.target.value }));
    $('sNight').addEventListener('change', ev => saveSettings({ night: ev.target.value }));
    $('sRealNight').addEventListener('change', async ev => { await saveSettings({ actualNightFrom: ev.target.value }); if (await recomputeRealNight()) toast('기준일 뒤 회사 로그 기록의 야간 시간을 실제 값으로 다시 계산했습니다.'); });
    $('sSched').addEventListener('change', ev => saveSettings({ schedTz: ev.target.value }));
    $('sIfr').addEventListener('change', ev => saveSettings({ ifrRule: ev.target.value }));
    $('sInst').addEventListener('change', ev => saveSettings({ instrumentRule: ev.target.value }));
    $('sAirline').addEventListener('change', ev => saveSettings({ airline: ev.target.value.trim().toUpperCase() }));
    $('sPrevAirline').addEventListener('change', ev => saveSettings({ prevAirline: ev.target.value.trim().toUpperCase() }));
    $('sAirlineSince').addEventListener('change', ev => saveSettings({ airlineSince: ev.target.value }));
    $('sShowFaa').addEventListener('change', ev => saveSettings({ showFaa: ev.target.value === '1' }));
    $('sRegPre').addEventListener('change', ev => saveSettings({ regPrefix: ev.target.value.trim().toUpperCase() }));
    // 기종
    $('addAc').addEventListener('click', async () => {
      const code = $('tCode').value.trim().toUpperCase().replace(/\s+/g, '');
      if (!code) return toast('기종 코드를 넣어 주세요.');
      const t = { code, name: $('tName').value.trim() || code, cls: $('tCls').value, mp: $('tMp').checked, me: $('tMe').checked, turbine: $('tTurb').checked };
      await saveSettings({ aircraft: (S.settings.aircraft || []).filter(x => x.code !== code).concat(t) });
      renderSettings();
    });
    $('view-set').querySelectorAll('[data-del-ac]').forEach(b => b.addEventListener('click', async () => {
      const list = (S.settings.aircraft || []).slice(); list.splice(+b.dataset.delAc, 1);
      await saveSettings({ aircraft: list }); renderSettings();
    }));
    // 공항
    $('addApt').addEventListener('click', addAirport);
    $('view-set').querySelectorAll('[data-del-apt]').forEach(b => b.addEventListener('click', async () => {
      const list = (S.settings.airports || []).slice();
      list.splice(+b.dataset.delApt, 1);
      await saveSettings({ airports: list });
      renderSettings();
    }));
    // 백업
    $('setSync').addEventListener('click', () => sync(true, true));
    $('gSwitch').addEventListener('click', switchGoogle);
    $('gOff').addEventListener('click', disconnectGoogle);
    refreshSyncStatus();
    if (ICLOUD.configured()) startICloud(); // 로그인 안 돼 있으면 #ck-sign-in 에 Apple 로그인 버튼이 그려짐
    if ($('ckSave')) $('ckSave').addEventListener('click', () => {
      const c = { containerIdentifier: $('ckContainer').value.trim(), apiToken: $('ckToken').value.trim(), environment: $('ckEnv').value };
      if (!/^iCloud\./.test(c.containerIdentifier) || !c.apiToken) return toast('컨테이너 ID(iCloud.로 시작)와 API 토큰을 넣어 주세요.');
      ICLOUD.saveDeviceConfig(c);
      toast('iCloud 설정을 저장했습니다. Apple 버튼으로 로그인하세요.');
      renderSettings();
    });
    if ($('ckReset')) $('ckReset').addEventListener('click', () => { if (confirm('이 기기의 iCloud 설정을 지울까요? (iCloud에 저장된 기록은 그대로)')) { ICLOUD.saveDeviceConfig(null); renderSettings(); } });
    $('exportJson').addEventListener('click', () => downloadFile(backupText(), `logbook-backup-${todayIn(S.settings.tz)}.json`, 'application/json'));
    $('idLoad').addEventListener('click', () => $('idFile').click());
    $('idSave').addEventListener('click', saveToIcloudDrive);
    $('idFile').addEventListener('change', loadFromIcloudDrive);
    $('importJson').addEventListener('click', () => $('importFile').click());
  }

  async function addAirport() {
    const icao = $('aIcao').value.trim().toUpperCase(), iata = $('aIata').value.trim().toUpperCase();
    const lat = parseFloat($('aLat').value), lon = parseFloat($('aLon').value), tz = $('aTz').value.trim();
    if (!/^[A-Z]{4}$/.test(icao)) return toast('ICAO는 영문 4자입니다.');
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return toast('위도·경도를 확인해 주세요.');
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch (e) { return toast('시간대 이름을 확인해 주세요 (예 Asia/Seoul).'); }
    const list = (S.settings.airports || []).filter(a => a.icao !== icao);
    list.push({ icao, iata, lat, lon, tz });
    await saveSettings({ airports: list });
    toast(`${icao} 추가됨`);
    renderSettings();
  }

  /* ===================== 출력 (ICAO · FAA · 회사 양식) ===================== */

  function renderPrint() {
    const st = S.settings, po = Object.assign({ format: 'icao', rowsPerPage: 15, from: '', through: '' }, st.print || {});
    const fmtOpts = Object.entries(L.FORMATS).map(([k, f]) => [k, k === 'company' ? '회사 Flight Log Report (대한항공)' : f.name]).concat([['company_oz', '회사 Flight Log (아시아나 AFLIS, 예전 양식)']]);
    $('view-print').innerHTML = `
      <div class="sec no-print">
        <div class="form">
          <div class="field"><label for="prFmt">양식</label>${selectHtml('prFmt', fmtOpts, po.format)}</div>
          <div class="field"><label for="prPeriod">기간</label>${selectHtml('prPeriod', [['month', '월별'], ['year', '연도별'], ['all', '전체'], ['custom', '직접 지정']], PV.period)}</div>
          <div class="field"${PV.period === 'month' ? '' : ' hidden'}><label for="prMonth">월 (최근 순)</label>${selectHtml('prMonth', printMonths(), PV.month)}</div>
          <div class="field"${PV.period === 'year' ? '' : ' hidden'}><label for="prYear">연도 (최근 순)</label>${selectHtml('prYear', printYears(), PV.year)}</div>
          <div class="field"${PV.period === 'custom' ? '' : ' hidden'}><label for="prFrom">시작일 (비우면 처음부터)</label><input type="date" id="prFrom" value="${esc(po.from)}"></div>
          <div class="field"${PV.period === 'custom' ? '' : ' hidden'}><label for="prTo">종료일 (비우면 오늘까지)</label><input type="date" id="prTo" value="${esc(po.through)}"></div>
          ${po.format === 'company' ? `<div class="field"><label for="prKeSize">PDF 용지</label>${selectHtml('prKeSize', [['a4', 'A4 가로 · 여백 10mm 안에 맞춤 (인쇄용)'], ['orig', '회사 PDF 원본 크기 1200×750pt']], po.keSize || 'a4')}</div>` : ''}
          <div class="field"${/^company/.test(po.format) ? ' hidden' : ''}><label for="prRows">페이지당 줄 수</label>${selectHtml('prRows', [['10', '10'], ['12', '12'], ['15', '15'], ['18', '18'], ['20', '20']], String(po.rowsPerPage))}</div>
          ${st.carry && st.carry.basis === 'company' ? `<div class="field"><label for="prBasis">${esc(coDate(st.carry.asOf))}까지의 비행</label>${selectHtml('prBasis', [['records', '한 줄씩 모두 출력 (합계 = 기록 합계)'], ['company', '회사 누계 한 줄로 (합계 = 회사 누계)']], po.basis || 'records')}</div>` : ''}
        </div>
        <p class="help" id="prInfo"></p>
        <div class="actions">
          ${po.format === 'company' ? `<button class="btn pri" id="prKePdf">PDF 열기 · 인쇄</button>
          <button class="btn" id="prKeShare">공유 · 파일 저장</button>` : '<button class="btn pri" id="prPrint">인쇄 / PDF로 저장</button>'}
          <button class="btn" id="prCsv">CSV (엑셀)</button>
        </div>
        ${po.format === 'company' ? '<p class="help">회사 양식은 앱이 <b>회사 PDF와 같은 PDF 파일</b>(1200×750pt 가로, 같은 글꼴·칸·줄)을 직접 만듭니다. Safari 공유 메뉴의 프린트(웹페이지 인쇄)도 이제 잘리지 않게 A4 세로에 90° 돌려 들어가지만, 위아래에 주소·날짜가 찍히고 조금 작아집니다. 회사와 똑같이 뽑으려면 아래 버튼을 쓰세요. 기본은 <b>A4 가로</b>에 사방 10mm 여백을 두고 회사 쪽 전체를 같은 비율로 줄여 넣어 프린터가 가장자리를 자르지 않습니다. 열린 PDF에서 공유(⬆︎) → <b>프린트</b>를 누르세요(용지 A4, 크기 100%).</p>' : `<p class="help">PDF로 저장: 인쇄 화면에서 프린터를 <b>PDF로 저장</b>으로 고르세요. 용지는 A4 가로로 맞춰집니다. 시작일 이전 기록과 이월 누계는 첫 페이지의 "이전 페이지까지"에 들어갑니다.</p>`}
      </div>
      <div id="prPages" class="print-area"></div>`;
    const save = patch => saveSettings({ print: Object.assign({}, S.settings.print, patch) }).then(drawPrint);
    $('prFmt').addEventListener('change', ev => saveSettings({ print: Object.assign({}, S.settings.print, { format: ev.target.value }) }).then(renderPrint));
    $('prPeriod').addEventListener('change', ev => { PV.period = ev.target.value; renderPrint(); });
    $('prMonth').addEventListener('change', ev => { PV.month = ev.target.value; drawPrint(); });
    $('prYear').addEventListener('change', ev => { PV.year = ev.target.value; drawPrint(); });
    $('prFrom').addEventListener('change', ev => save({ from: ev.target.value }));
    $('prTo').addEventListener('change', ev => save({ through: ev.target.value }));
    $('prRows').addEventListener('change', ev => save({ rowsPerPage: +ev.target.value }));
    if ($('prKeSize')) $('prKeSize').addEventListener('change', ev => save({ keSize: ev.target.value }));
    if ($('prBasis')) $('prBasis').addEventListener('change', ev => save({ basis: ev.target.value }));
    if ($('prPrint')) $('prPrint').addEventListener('click', () => { drawPrint(); window.print(); });
    if ($('prKePdf')) $('prKePdf').addEventListener('click', () => openKePdf('open'));
    if ($('prKeShare')) $('prKeShare').addEventListener('click', () => openKePdf(navigator.canShare ? 'share' : 'download'));
    $('prCsv').addEventListener('click', () => {
      const p = currentPrintOpts();
      if (p.format === 'company_oz') p.format = 'company';
      const tag = PV.period === 'month' ? PV.month : PV.period === 'year' ? PV.year : PV.period === 'all' ? 'all' : todayIn(st.tz);
      downloadFile(L.formatCSV(S.entries, p), `logbook-${p.format}-${tag}.csv`, 'text/csv');
    });
    drawPrint();
  }

  /** 출력 기간 (이 화면에서만 기억: 처음 열면 이번 달) */
  const PV = { period: 'month', month: '', year: '' };
  const printed = () => S.entries.filter(e => !e.deleted && !e.planned);
  /** 기록이 있는 달 + 이번 달, 최근 순 [['2026-12', '2026년 12월 · 12편'] …] */
  function printMonths() {
    const cnt = new Map();
    for (const e of printed()) { const k = (e.logDate || '').slice(0, 7); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    const now = todayIn(S.settings.tz).slice(0, 7);
    if (!cnt.has(now)) cnt.set(now, 0);
    if (!PV.month || !cnt.has(PV.month)) PV.month = now;
    return [...cnt].sort((a, b) => b[0].localeCompare(a[0])).map(([k, n]) => [k, `${k.slice(0, 4)}년 ${+k.slice(5)}월 · ${n}편`]);
  }
  function printYears() {
    const cnt = new Map();
    for (const e of printed()) { const k = (e.logDate || '').slice(0, 4); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    const now = todayIn(S.settings.tz).slice(0, 4);
    if (!cnt.has(now)) cnt.set(now, 0);
    if (!PV.year || !cnt.has(PV.year)) PV.year = now;
    return [...cnt].sort((a, b) => b[0].localeCompare(a[0])).map(([k, n]) => [k, `${k}년 · ${n}편`]);
  }
  /** 고른 기간 → [시작일, 종료일] */
  function printRange(po) {
    if (PV.period === 'month') {
      const m = PV.month || todayIn(S.settings.tz).slice(0, 7), last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
      return [m + '-01', `${m}-${pad2(last)}`];
    }
    if (PV.period === 'year') { const y = PV.year || todayIn(S.settings.tz).slice(0, 4); return [y + '-01-01', y + '-12-31']; }
    if (PV.period === 'all') return [null, null];
    return [po.from || null, po.through || null];
  }

  function currentPrintOpts() {
    const po = Object.assign({ format: 'icao', rowsPerPage: 15, from: '', through: '' }, S.settings.print || {});
    // 회사 누계 기준이어도 출력은 기본으로 모든 비행을 한 줄씩 (그 경우 합계는 기록 합계)
    const c = S.settings.carry || {};
    const carry = c.basis === 'company' && (po.basis || 'records') === 'records' ? null : c;
    const [from, through] = printRange(po);
    return { format: po.format, rowsPerPage: po.rowsPerPage, from, through,
      carry, airports, aircraft: S.settings.aircraft, basis: c.basis === 'company' ? po.basis || 'records' : null };
  }

  /** 인쇄 용지 방향: 회사 형식은 A4 세로(회사 AFLIS 출력과 같게), 나머지는 A4 가로 */
  function setPageSize(portrait) {
    let st = document.getElementById('pageStyle');
    if (!st) { st = document.createElement('style'); st.id = 'pageStyle'; document.head.appendChild(st); }
    // 회사 양식은 쪽 크기를 문서가 그대로 채우므로 여백 0 (portrait: 'oz' 세로, 'ke' 가로)
    st.textContent = portrait === 'oz' || portrait === true ? '@page{size:A4 portrait;margin:0}' : portrait === 'ke' ? '@page{size:A4 portrait;margin:0}' : '@page{size:A4 landscape;margin:8mm}';
  }

  /**
   * 회사 Flight Log — 회사(AFLIS) 출력물과 같은 모양: A4 세로, 첫 장에 머리말 · Flight Summary · 90일 기록,
   * 이어서 Flight Log 줄(쪽이 넘어가면 머리말을 다시 찍고 표 머리를 반복), 끝에 Check · 훈련 · AFLIS 기준일.
   * 줄 높이·글자 크기를 mm로 고정해 두고 그 높이로 쪽을 나눔
   */
  function drawCompanyDoc(opts) {
    const st = S.settings, today = todayIn(st.tz);
    const end = opts.through && opts.through < today ? opts.through : today;
    const d = companyData(end === today ? null : end), sm = d.sum, rc = d.rec;
    const h = L.hmm, hr = v => (v ? h(v) : '0:0') + ' hr';
    const iata = c => { const a = airports.get(c); return a && a.iata ? a.iata : (c || ''); };
    const stamp = ms => { if (ms == null) return ''; const t = new Date(ms); return `${pad2(t.getUTCMonth() + 1)}/${pad2(t.getUTCDate())} ${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`; };
    const dutyOf = e => {
      if (e.duty) return e.duty;
      const f = L.fnOf(e);
      return f === 'PIC' ? (L.instructingOf(e) ? 'L' : 'C') : f === 'SIC' ? 'F' : f === 'PICUS' ? 'R' : f === 'RELIEF' ? 'D' : f === 'DUAL' ? 'T' : f === 'OBS' ? 'O' : '';
    };
    const rows = S.entries.filter(e => !e.deleted && !e.planned && !e.isSimulator && (!opts.from || e.logDate >= opts.from) && (!opts.through || e.logDate <= opts.through))
      .sort((a, b) => a.logDate.localeCompare(b.logDate) || (a.out || 0) - (b.out || 0))
      .map(e => [coDate(e.logDate), e.aircraftType || '', String(e.registration || '').replace(/^HL/i, ''), String(e.flightNumber || '').replace(/^[A-Z]{2,3}(?=\d)|^[A-Z]\d(?=\d)|^\d[A-Z](?=\d)/, ''),
        `${iata(e.origin)}-${iata(e.destination)}`, e.irregular || '', dutyOf(e), stamp(e.out), stamp(e.in), h(e.block || 0), h(e.flight || 0), h(e.night || 0), h(e.instrument || 0),
        e.takeoffs > 0 ? '*' : '', e.landings > 0 ? '*' : '']);
    const month = end.slice(0, 7);
    const deadhead = S.entries.filter(e => !e.deleted && !e.planned && (e.logDate || '').startsWith(month) && (e.deadhead || /^\d?(A|EX)$/i.test(keDuty(e) || ''))).reduce((a, e) => a + (e.block || 0), 0);
    // 회사 출력은 '1년 이내'라도 한 주기 전 정기 Check까지 보여 줌(예: AFLIS 2026/12/02에 2025/10/26 포함) → 14개월
    const since = (() => { const t = new Date(Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1 - 14, +end.slice(8, 10))); return t.toISOString().slice(0, 10); })();
    const checks = (st.checks || []).filter(x => x.date > since && x.date <= end).sort((a, b) => a.date.localeCompare(b.date));
    const airline = { OZ: 'ASIANA AIRLINES', KE: 'KOREAN AIR' }[airlineFor(end)] || String((st.profile || {}).employer || '').toUpperCase();

    // 높이(mm) — CSS와 같은 값
    const PAGE = 297 - 9 - 10, ROW = 4.65, HEAD = 23, SUMMARY = 19.5, RECORD = 22, LOGHEAD = 12.5, LBL = 5, GAP = 4;
    const tblHeight = n => GAP + LBL + ROW + n * ROW;
    // 쪽 나누기
    const pages = [];
    let cur = null, left = 0;
    const newPage = () => { cur = []; pages.push(cur); left = PAGE - HEAD; };
    newPage();
    cur.push({ t: 'summary' }); cur.push({ t: 'record' }); left -= SUMMARY + RECORD;
    let i = 0, logStarted = false;
    while (i < rows.length) {
      const need = (logStarted ? LOGHEAD - LBL : LOGHEAD) + ROW;
      if (left < need) { newPage(); }
      const fit = Math.max(1, Math.floor((left - (logStarted ? LOGHEAD - LBL : LOGHEAD)) / ROW));
      cur.push({ t: 'log', rows: rows.slice(i, i + fit), label: !logStarted });
      left -= (logStarted ? LOGHEAD - LBL : LOGHEAD) + Math.min(fit, rows.length - i) * ROW;
      i += fit; logStarted = true;
      if (i < rows.length) newPage();
    }
    if (!rows.length) { cur.push({ t: 'log', rows: [], label: true }); left -= LOGHEAD; }
    for (const [t, n] of [['checks', checks.length], ['training', d.training.length]]) {
      const need = tblHeight(Math.max(n, 1));
      if (left < need) newPage();
      cur.push({ t }); left -= need;
    }
    if (left < 6 + 6) newPage();
    cur.push({ t: 'aflis' });

    const N = pages.length;
    const head = n => `
      <div class="cd-top"><span class="cd-air">${esc(airline)}</span><span class="cd-title">Flight Log</span><span class="cd-pg">${n}/${N}</span></div>
      <table class="cd-info"><colgroup><col style="width:31%"><col style="width:17%"><col style="width:17%"><col style="width:17%"><col style="width:18%"></colgroup>
        <tr><th>Name</th><th>Empno</th><th>A/C</th><th>Duty</th><th>Nationality</th></tr>
        <tr><td>${esc(d.name)}</td><td>${esc(d.empNo)}</td><td>${esc(d.ac)}</td><td>${esc(d.duty)}</td><td>${esc(d.nationality)}</td></tr></table>`;
    const LOGCOLS = [['Date', 10.5], ['A/C', 6], ['HL', 5.5], ['FLT NO', 6], ['Route', 10], ['IRR', 4.5], ['Duty', 4.8], ['R/O', 12.25], ['R/I', 12.25], ['Duty<br>time', 5], ['T/S', 4.6], ['N/T', 4.6], ['I/T', 4.6], ['T/O', 4.2], ['L/D', 4.2]];
    const block = b => {
      if (b.t === 'summary') return `
      <p class="cd-lbl">Flight Summary</p>
      <table class="cd-sum"><tr><th>Total FLT<br>time</th><th>${esc(sm.family)} flight<br>time</th><th>${esc(sm.family)} CAP<br>flight time</th><th>CAP flight<br>time</th><th>Night FLT<br>Time</th><th>Instrument<br>FLT Time</th><th>FLT Time<br>in this month</th><th>Deadhead Time<br>in this month</th></tr>
        <tr><td>${h(sm.total)}</td><td>${h(sm.typeTotal)}</td><td>${h(sm.typePic)}</td><td>${h(sm.pic)}</td><td>${h(sm.night)}</td><td>${h(sm.instrument)}</td><td>${hr(sm.month)}</td><td>${hr(deadhead)}</td></tr></table>`;
      if (b.t === 'record') return `
      <table class="cd-rec"><colgroup><col style="width:17%"><col><col><col><col><col><col><col><col></colgroup>
        <tr><th rowspan="3">Record</th><th colspan="4">Take-off</th><th colspan="4">Landing</th></tr>
        <tr><th rowspan="2">Flight</th><th colspan="2">SIM</th><th rowspan="2">TTL</th><th rowspan="2">Flight</th><th colspan="2">SIM</th><th rowspan="2">TTL</th></tr>
        <tr><th>Day</th><th>Night</th><th>Day</th><th>Night</th></tr>
        <tr><td>Recent 90 days</td><td>${rc.to.flight}</td><td>${rc.to.simDay}</td><td>${rc.to.simNight}</td><td>${rc.to.ttl}</td><td>${rc.ld.flight}</td><td>${rc.ld.simDay}</td><td>${rc.ld.simNight}</td><td>${rc.ld.ttl}</td></tr></table>`;
      if (b.t === 'log') return `
      ${b.label ? '<p class="cd-lbl">Flight Log</p>' : '<div class="cd-sp"></div>'}
      <table class="cd-log"><colgroup>${LOGCOLS.map(c => `<col style="width:${c[1]}%">`).join('')}</colgroup>
        <tr class="cd-lh">${LOGCOLS.map(c => `<th>${c[0]}</th>`).join('')}</tr>
        ${b.rows.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</table>`;
      if (b.t === 'checks') return `
      <p class="cd-lbl cd-gap">Recent Checks within one year</p>
      <table class="cd-ck"><colgroup><col style="width:20%"><col style="width:37%"><col style="width:20%"><col style="width:23%"></colgroup>
        <tr><th>Date</th><th>Course</th><th>SIM / RTE</th><th>Note</th></tr>
        ${checks.map(x => `<tr><td>${esc(coDate(x.date))}</td><td>${esc(x.course)}</td><td>${esc(x.kind)}</td><td>${esc(x.note)}</td></tr>`).join('') || '<tr><td></td><td></td><td></td><td></td></tr>'}</table>`;
      if (b.t === 'training') return `
      <p class="cd-lbl cd-gap">Take off and Landing Training</p>
      <table class="cd-ck"><colgroup><col style="width:20%"><col style="width:57%"><col style="width:23%"></colgroup>
        <tr><th>Date</th><th>Course</th><th>Note</th></tr>
        ${d.training.map(x => `<tr><td>${esc(coDate(x.date))}</td><td>${esc(x.course)}</td><td>${esc(x.note)}</td></tr>`).join('') || '<tr><td></td><td></td><td></td></tr>'}</table>`;
      return `<table class="cd-aflis cd-gapt"><colgroup><col style="width:43%"><col style="width:57%"></colgroup><tr><th>Based on last flight log data from AFLIS</th><td>${esc(coDate(d.lastFlight))}</td></tr></table>`;
    };
    $('prPages').innerHTML = pages.map((pg, n) => `<section class="cdoc">${head(n + 1)}${pg.map(block).join('')}</section>`).join('');
    $('prInfo').textContent = `회사 Flight Log · ${rows.length}편 · ${N}쪽 · A4 세로, 회사 AFLIS 출력과 같은 모양 · R/O·R/I는 UTC · 페이지당 줄 수는 쓰지 않음(쪽에 맞춰 자동)`;
  }

  /**
   * 회사 Duty Code (FCRM 6.3 비행기록 DUTY 칸 · Flight Log Report Duty Code).
   * 저장은 e.dutyCode (e.duty는 앱 내부 역할 글자라 다시 계산될 때 덮어써짐). 예전 회사 로그 기록은 e.duty에 회사 코드가 있음
   */
  function keDuty(e) {
    if (e.dutyCode) return e.dutyCode;
    if (e.source === 'companylog' && e.duty) return e.duty;
    return autoDutyCode(e, e.dutyPattern || '');
  }
  /** 근무 패턴 (FCRM 6.3 Note): '' 2 Pilots, '2' 2 Sets(앞에 2), '3' 3 Pilots(앞에 3), 'S' 시험비행(SC·SD·SF) */
  const DUTY_PATTERNS = [['', '2 Pilots (기본)'], ['2', '2 Sets'], ['3', '3 Pilots'], ['S', '시험비행']];
  /** 조종석 근무 코드 (FOM 13.17 · FCRM 6.3) */
  const COCKPIT_BASES = ['C', 'D', 'E', 'F', 'L', 'H', 'R', 'T', 'P', 'Q', 'M', 'G', 'J', 'U'];
  /** 조종실 밖(후방석 · 객실) 근무 형태: [코드, 이름, 설명, 자리 이름] — 근무 패턴 앞자리(2·3)를 붙이지 않음 */
  const REAR_TYPES = [
    ['K', '평가 · 심사', '위촉심사관 · 운항자격심사관 · 운항감독 (후방석)', '평가관'],
    ['Z', 'Line Audit · 품질감독', '품질감독관 (후방석)', 'Line Audit'],
    ['O', '옵저버', 'Observation', '옵저버'],
    ['SL', '선임교관 Jump Seat', '선임비행교관 Jump Seat 임무', '선임교관'],
    ['V', '관찰훈련', '검열운항승무원 자격획득 후방석 관찰훈련', '관찰훈련'],
    ['X', 'Observer (조종사 확인)', 'Observer', 'Observer'],
    ['A', '편승 (Deadhead)', 'Deadhead Transportation Crew (Extra)', '편승']
  ];
  const REAR_BASES = REAR_TYPES.map(x => x[0]);
  const DUTY_BASES = COCKPIT_BASES.concat(REAR_BASES);
  const rearInfo = c => REAR_TYPES.find(x => x[0] === c) || null;
  /** 역할 → 기본 코드: 기장 C(교관 L · 조종석 심사 H), 부기장 F, 감독받는 기장 R, 교육 T, 순항 교대는 기장이면 D(Relief Captain) 부기장이면 F, 조종실 밖은 고른 근무 형태(기본 옵저버 O · 편승 A) */
  function baseDutyCode(e) {
    const f = L.fnOf(e);
    if (f === 'PIC') return L.instructingOf(e) ? 'L' : e.examining ? 'H' : 'C';
    if (f === 'SIC') return 'F';
    if (f === 'PICUS') return 'R';
    if (f === 'DUAL') return 'T';
    if (f === 'OBS') return e.rearDuty || (e.deadhead ? 'A' : 'O');
    if (f === 'RELIEF') { const c = L.careerAt(S.settings.careers, e.logDate || todayIn(S.settings.tz)); return c && c.fn !== 'PIC' ? 'F' : 'D'; }
    return '';
  }
  function withPattern(base, pat) {
    if (!base) return '';
    if (REAR_BASES.includes(base)) return base;
    if (pat === 'S') return ['C', 'D', 'F'].includes(base) ? 'S' + base : base;
    return (pat || '') + base;
  }
  const autoDutyCode = (e, pat) => withPattern(baseDutyCode(e), pat);
  /** "3C" → ['3', 'C'], "SD" → ['S', 'D'], "SL" → ['', 'SL'] */
  function splitDutyCode(code) {
    const c = String(code || '').toUpperCase();
    if (/^S[CDF]$/.test(c)) return ['S', c[1]];
    const m = /^([23])(.+)$/.exec(c);
    return m ? [m[1], m[2]] : ['', c];
  }

  /** 대한항공 Flight Log Report에 들어갈 줄과 머리말 (화면 미리보기와 PDF가 같이 씀) */
  function keReportData(opts) {
    const st = S.settings, pf = st.profile || {}, kh = st.keHeader || {}, today = todayIn(st.tz);
    const end = opts.through && opts.through < today ? opts.through : today;
    const career = L.careerAt(st.careers, end);
    const h2 = v => { v = Math.max(0, Math.round(v || 0)); return `${pad2(Math.floor(v / 60))}:${pad2(v % 60)}`; };
    const hhmm = ms => { if (ms == null) return ''; const t = new Date(ms); return `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`; };
    const iata = c => { const a = airports.get(c); return a && a.iata ? a.iata : (c || ''); };
    const flt = e => {
      if (e.keFlt) return e.keFlt;
      const f = String(e.flightNumber || '').toUpperCase(), m = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(f);
      return m ? (m[1] === 'OZ' ? `KE${m[2]}Z` : f) : f; // 아시아나 편은 회사 표기대로 KE…Z
    };
    const dutyOf = keDuty;
    const acOf = e => e.acCode || (st.acCodes || {})[e.registration] || e.aircraftType || '';
    const yn = b => (b ? 'Y' : 'N');
    const rows = S.entries.filter(e => !e.deleted && !e.planned && !e.isSimulator && (!opts.from || e.logDate >= opts.from) && (!opts.through || e.logDate <= opts.through))
      .sort((a, b) => a.logDate.localeCompare(b.logDate) || (a.out || 0) - (b.out || 0))
      .map(e => [e.logDate, e.registration || '', acOf(e), flt(e), iata(e.origin), iata(e.destination), dutyOf(e), hhmm(e.out), hhmm(e.in),
        h2(e.block), h2(e.block), h2(e.block), h2(e.night), h2(e.instrument), yn(e.takeoffs > 0), yn(e.landings > 0), e.landings > 0 ? yn(e.autoland) : '']);
    const fam = L.typeFamily(career && career.aircraftType || st.defaultType || 'A321');
    const fleet = kh.fleet || ({ A320: '32S', B737: '73S', A330: '33S', B777: '77S', B787: '78S', A350: '35S', B747: '74S' }[fam] || fam);
    const duty = career ? ({ PIC: 'CAP', SIC: 'F/O', PICUS: 'F/O', RELIEF: 'CAP', DUAL: 'F/O', OBS: 'CAP' }[career.fn] || kh.duty || 'CAP') : (kh.duty || (st.defaultDuty === 'F' ? 'F/O' : 'CAP'));
    // 회사 PDF 표기 그대로: "LEE JAESUNG  | 1009725  | 32S  | CAP"
    const info = [kh.name || pf.nameEn || pf.name || '', pf.empNoKe || kh.empNo || pf.empNo || '', fleet, duty].join('  | ');
    const pages = [];
    for (let i = 0, n = 0; i < rows.length || !pages.length; n++) { const cap = n === 0 ? KE.first : KE.next; pages.push(rows.slice(i, i + cap)); i += cap; if (!rows.length) break; }
    return { rows, info, pages };
  }

  /** 회사 PDF(1200×750pt, JasperReports)에서 그대로 읽은 칸 경계·높이 (pt, 왼쪽 위 기준) */
  const KE = {
    W: 1200, H: 750, first: 26, next: 28,
    X: [20, 90, 145, 190, 265, 348, 420, 489, 572, 655, 718, 792, 860, 923, 987, 1036, 1085, 1134],
    HEAD: [['Flight Date', '(SLT)'], ['HL No'], ['A/C'], ['FLT No'], ['DEP'], ['ARR'], ['Duty Code'], ['RO(GMT)'], ['RI(GMT)'],
      ['BT'], ['Company', 'Time'], ['Molit Time'], ['Night'], ['INST'], ['T/O'], ['L/D'], ['A/L']],
    // 머리줄 글자 x (회사 PDF 그대로; 두 줄짜리는 [윗줄, 아랫줄])
    HX: [[35.82, 47.5], [108.33], [164.16], [215.83], [301.22], [378.45], [435.88], [513.56], [599.06], [685.11], [738.6, 748.89], [807.95], [884.83], [948.61], [1008.16], [1057.72], [1106.99]],
  };

  /**
   * 대한항공 Flight Log Report 화면 미리보기 — 회사 PDF(Flight Voyage Record Detail)와 같은 모양.
   * 인쇄는 브라우저(특히 iPad Safari)가 쪽 크기를 무시하므로 makeKePdf()로 회사와 같은 PDF를 직접 만들어 씀
   */
  function drawKeReport(opts) {
    const d = keReportData(opts);
    const table = (pr, first) => `
      <table class="kr">
        <colgroup>${KE.HEAD.map((c, i) => `<col style="width:${KE.X[i + 1] - KE.X[i]}pt">`).join('')}</colgroup>
        ${first ? `<tr class="kr-title"><th colspan="9" class="kr-t">Flight Log Report</th><th colspan="8" class="kr-who">${esc(d.info)}</th></tr>` : ''}
        <tr class="kr-head">${KE.HEAD.map(c => `<th>${c.map(esc).join('<br>')}</th>`).join('')}</tr>
        ${pr.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}
      </table>`;
    $('prPages').innerHTML = d.pages.map((pr, n) => `<div class="kpage"><section class="kdoc${n ? ' kdoc-next' : ''}">${table(pr, n === 0)}</section></div>`).join('');
    $('prInfo').textContent = `회사 Flight Log Report · ${d.rows.length}편 · ${d.pages.length}쪽 · 회사 PDF와 같은 PDF를 만들어 엽니다(1200×750pt 가로, 첫 쪽 26줄 · 다음 쪽 28줄) · RO·RI는 GMT(UTC)`;
    ensureJsPdf().catch(() => {});
  }

  let jsPdfLoading = null;
  const ensureJsPdf = () => window.jspdf ? Promise.resolve() : (jsPdfLoading = jsPdfLoading || loadScript('vendor/jspdf/jspdf.umd.min.js').catch(e => { jsPdfLoading = null; throw e; }));

  /** 회사 PDF와 같은 좌표·글꼴(Helvetica)·선(1pt, 회색 0.8)으로 PDF를 만듦 → Blob */
  function makeKePdf(opts) {
    const d = keReportData(opts), X = KE.X;
    // 용지: 'a4' = A4 가로에 사방 10mm 여백을 두고 회사 쪽 전체를 같은 비율로 줄여 넣음(프린터가 가장자리를 자르지 않게),
    //       'orig' = 회사 PDF와 같은 1200×750pt
    const a4 = (S.settings.print || {}).keSize !== 'orig';
    const PW = a4 ? 841.89 : KE.W, PH = a4 ? 595.28 : KE.H, M = 28.35;
    const CW = X[X.length - 1] - X[0], CH = 61 + 29 + KE.first * 24 - 30; // 표 너비 1114, 첫 쪽 내용 높이(제목~마지막 줄)
    const k = a4 ? Math.min((PW - 2 * M) / CW, (PH - 2 * M) / Math.max(CH, 20 + 29 + KE.next * 24 - 20)) : 1;
    const ox = a4 ? (PW - CW * k) / 2 - X[0] * k : 0, oy = a4 ? M - 20 * k : 0;
    const px = x => ox + x * k, py = y => oy + y * k;
    const doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'pt', format: [PH, PW], compress: true });
    doc.setProperties({ title: 'Flight Log Report', creator: 'Pilot Logbook' });
    doc.setLineCap('butt'); doc.setLineWidth(k); doc.setDrawColor(204, 204, 204); doc.setTextColor(0, 0, 0);
    const rect = (x, y, w, h) => { doc.setFillColor(204, 204, 204); doc.rect(px(x), py(y), w * k, h * k, 'F'); };
    const text = (t, x, y) => doc.text(t, px(x), py(y));
    const line = (x1, y1, x2, y2) => doc.line(px(x1), py(y1), px(x2), py(y2));
    const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size * k); };
    d.pages.forEach((pr, n) => {
      if (n) doc.addPage([PH, PW], 'landscape');
      let top = 20; // 둘째 쪽부터 머리줄 위치 (회사: 750-730)
      if (n === 0) {
        rect(20, 30, 630, 29); rect(650, 30, 483, 29);
        font('bold', 15); text('Flight Log Report', 275, 49.69);
        font('bold', 10); text(d.info, 655, 47.96);
        top = 61;
      }
      // 머리줄: 회색 칸 (높이 29), 글자 위치는 회사 PDF 그대로
      font('normal', 10);
      KE.HEAD.forEach((lab, i) => {
        rect(X[i], top, X[i + 1] - X[i], 29);
        const ys = lab.length === 2 ? [top + 12.14, top + 23.78] : [top + 17.96];
        lab.forEach((t, j) => text(t, KE.HX[i][j], ys[j]));
      });
      // 기록 줄: 높이 24, 글자 왼쪽+8 · 줄 위에서 15.46, 칸마다 양옆 세로선과 아래 가로선
      let y = top + 29;
      pr.forEach(r => {
        r.forEach((v, i) => {
          if (v) text(String(v), X[i] + 8, y + 15.46);
          line(X[i], y, X[i], y + 24.5); line(X[i] - 0.5, y + 24, X[i + 1] + 0.5, y + 24); line(X[i + 1], y, X[i + 1], y + 24.5);
        });
        y += 24;
      });
    });
    const tag = PV.period === 'month' ? PV.month : PV.period === 'year' ? PV.year : [d.rows[0] && d.rows[0][0], d.rows.length && d.rows[d.rows.length - 1][0]].filter(Boolean).join('~');
    const name = `Flight Log Report${tag ? ' ' + tag : ''}.pdf`;
    return { blob: doc.output('blob'), name, pages: d.pages.length };
  }

  /** 회사 형식 출력: PDF를 만들어 새 탭에서 열기(iPad: 공유 → 프린트), 막히면 내려받기 */
  async function openKePdf(mode) {
    const opts = currentPrintOpts();
    const w = mode === 'open' ? window.open('', '_blank') : null; // 팝업 차단을 피하려고 클릭 순간에 창부터 엶
    try {
      await ensureJsPdf();
      const { blob, name } = makeKePdf(opts);
      if (mode === 'share' && navigator.canShare) {
        const file = new File([blob], name, { type: 'application/pdf' });
        if (navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
        }
      }
      const url = URL.createObjectURL(blob);
      if (w) { w.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 600000); return; }
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (w) w.close();
      toast('PDF를 만들지 못했습니다: ' + (e && e.message || e), 6000);
    }
  }

  function drawPrint() {
    const opts = currentPrintOpts();
    setPageSize(opts.format === 'company_oz' ? 'oz' : opts.format === 'company' ? 'ke' : false);
    if (opts.format === 'company_oz') return drawCompanyDoc(opts);
    if (opts.format === 'company') return drawKeReport(opts);
    const log = L.buildLog(S.entries, opts);
    const fmt = log.format, cols = log.cols, pf = S.settings.profile || {};
    $('prInfo').textContent = `${fmt.name} · ${log.rowCount}건 · ${log.pages.length}페이지 · ${fmt.note}` +
      (opts.basis === 'records' ? ' · 모든 비행을 한 줄씩 출력합니다. 합계는 기록 합계라 회사 누계와 다를 수 있습니다(회사 누계는 회사 형식 첫 페이지 Flight Summary).' : opts.basis === 'company' ? ` · ${coDate(S.settings.carry.asOf)}까지는 "이전 페이지까지"에 회사 누계로 들어갑니다.` : '');
    // 머리글 두 줄: group이 같은 칸끼리 묶음
    const groups = [];
    cols.forEach(c => { const g = c.group || ''; const last = groups[groups.length - 1]; if (last && last.g === g && g) last.n++; else groups.push({ g, n: 1, c }); });
    const head1 = groups.map(g => g.g && (g.n > 1 || !/^\d+$/.test(g.g)) ? `<th colspan="${g.n}">${esc(g.g)}</th>` : `<th rowspan="2">${esc(g.g ? g.g + ' ' : '')}${esc(g.c.label)}</th>`).join('');
    const head2 = groups.filter(g => g.g && (g.n > 1 || !/^\d+$/.test(g.g))).map(g => cols.filter(c => (c.group || '') === g.g).map(c => `<th>${esc(c.label)}</th>`).join('')).join('');
    const firstSum = cols.findIndex(c => c.sum || c.kind === 'mark');
    const totalRow = (label, vals) => `<tr class="sum"><td colspan="${firstSum}">${label}</td>${cols.slice(firstSum).map(c => `<td>${c.sum ? esc(L.cellText(c, vals[c.key], fmt, false)) : ''}</td>`).join('')}</tr>`;
    const who = [pf.nameEn || pf.name, pf.license, pf.employer].filter(Boolean).map(esc).join(' · ');
    $('prPages').innerHTML = log.pages.map((p, i) => `
      <section class="lb-page">
        <header><b>PILOT LOGBOOK</b><span>${who}</span><span>${esc(fmt.name)} · Page ${i + 1} / ${log.pages.length}</span></header>
        <table class="lb fmt-${esc(opts.format)}">
          <thead><tr>${head1}</tr>${head2 ? `<tr>${head2}</tr>` : ''}</thead>
          <tbody>${p.rows.map(r => `<tr>${cols.map((c, j) => `<td class="${c.kind}">${esc(L.cellText(c, r.cells[j], fmt))}</td>`).join('')}</tr>`).join('')}
            ${Array.from({ length: Math.max(0, opts.rowsPerPage - p.rows.length) }, () => `<tr class="blank">${cols.map(() => '<td></td>').join('')}</tr>`).join('')}</tbody>
          <tfoot>${totalRow('TOTAL THIS PAGE / 이 페이지 합계', p.pageTotal)}${totalRow('TOTAL FROM PREVIOUS PAGES / 이전 페이지까지', p.broughtForward)}${totalRow('TOTAL TIME / 누계', p.total)}</tfoot>
        </table>
        <footer><span>I certify that the entries in this log are true. / 위 기록이 사실임을 확인합니다.</span><span>Signature / 서명 ____________________</span></footer>
      </section>`).join('');
  }

  /* ===================== 화면 전환 ===================== */

  function show(view) {
    S.view = view;
    for (const v of ['log', 'sum', 'print', 'set']) $('view-' + v).hidden = v !== view;
    document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
    $('title').textContent = { log: '로그북', sum: '요약', print: '출력', set: '설정' }[view];
    render(true);
    $('scroller').scrollTop = 0;
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
  document.addEventListener('focusout', () => setTimeout(() => {
    if (S.renderPending && !typingIn(document.activeElement)) render();
  }, 400));

  const typingIn = el => !!el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && el.type !== 'checkbox' && el.type !== 'file';

  /** 현재 화면 다시 그리기. 그 화면에서 입력 중이면 입력이 끊기지 않게 미뤘다가 입력을 마치면 그림 */
  function render(force) {
    const view = $('view-' + S.view), a = document.activeElement;
    if (!force && view && view.contains(a) && typingIn(a)) { S.renderPending = true; renderSync(); return; }
    S.renderPending = false;
    if (S.view === 'log') renderLog();
    else if (S.view === 'sum') renderSummary();
    else if (S.view === 'print') renderPrint();
    else renderSettings();
    renderSync();
  }

  /* ===================== 편집 ===================== */

  // 편집 중인 값. times는 OUT 날짜 + 네 시각(HHMM) — 날짜는 OUT부터 앞으로 자동
  let D = null;

  function draftFrom(entry, extra) {
    const e = Object.assign({}, entry);
    if (!e.isSimulator) {
      if (!e.registration) e.registration = S.settings.regPrefix || '';
      if (!e.flightNumber) e.flightNumber = airlineFor(e.logDate);
      // 기본 접근 1회(ILS)는 아직 기록 안 한 비행에만. 이미 저장한 기록·회사 로그에서 온 기록은 그대로
      if (!e.approachType && !e.approaches && e.source !== 'companylog' && (e.planned || e.out == null)) { e.approaches = 1; e.approachType = 'ILS'; }
    }
    const hh = ms => (ms == null ? '' : L.zulu(ms));
    const f = L.fnOf(e);
    const role = f === 'RELIEF' ? ROLES[4] : f === 'OBS' ? ROLES[5] : ROLES.find(r => !r[4] && r[2] === e.takeoffs > 0 && r[3] === e.landings > 0);
    return Object.assign({
      e, isNew: false, notes: [], photo: null, photoUrl: null, screen: null, diag: null,
      sched: { date: e.schedOut != null ? utcDate(e.schedOut) : '', std: e.schedOut != null ? L.zulu(e.schedOut) : '', sta: e.schedIn != null ? L.zulu(e.schedIn) : '' },
      outDate: e.out != null ? utcDate(e.out) : utcDate(Date.now()),
      hhmm: { out: hh(e.out), off: hh(e.off), on: hh(e.on), in: hh(e.in) },
      role: role ? role[0] : null
    }, dutyInit(e), extra || {});
  }
  /** 편집 시작 때 근무 패턴·Duty Code 상태 */
  function dutyInit(e) {
    if (e.isSimulator) return {};
    const code = e.dutyCode || (e.source === 'companylog' ? e.duty : '') || '';
    const pat = e.dutyPattern != null && e.dutyPattern !== '' ? e.dutyPattern : splitDutyCode(code)[0];
    if (!Array.isArray(e.pilots) || !e.pilots.length) {
      e.pilots = buildPilots(e, pat);
      const rk = p => (p.me ? rankOf({ duty: autoDutyCode(e, pat) }) : p.name ? rankOf(p) : 100); // 기장 먼저, 빈 줄은 끝
      e.pilots.sort((a, b) => rk(a) - rk(b));
      mutatePilots(e);
      if (e.crewTO == null && e.crewLD == null) { const t = defaultTOLD(e); e.crewTO = t.to; e.crewLD = t.ld; }
    } else e.pilots = e.pilots.map(p => Object.assign({}, p));
    return { dutyPat: pat, dutyManual: !!e.dutyCode && e.dutyCode !== autoDutyCode(e, pat), patTouched: !!e.dutyPattern || e.pilots.length > 2 };
  }

  /** 그 날짜의 경력 단계로 역할·기종 기본값 채우기 (사용자가 직접 고친 뒤에는 안 바꿈) */
  function applyCareer(date) {
    if (!D || D.fnTouched) return;
    const c = L.careerAt(S.settings.careers, date);
    const e = D.e;
    e.fn = c ? c.fn : (S.settings.defaultDuty === 'F' ? 'SIC' : 'PIC');
    // 기종: 직접 고치지 않았으면 그 날짜 경력 단계의 기종. 등록부호는 기종이 같을 때만 지난 기록 것을 씀
    if (c && c.aircraftType && !D.typeTouched && e.aircraftType !== c.aircraftType) {
      e.aircraftType = c.aircraftType;
      if (D.lastReg && D.lastReg.type !== c.aircraftType) e.registration = S.settings.regPrefix || '';
    }
    D.career = c;
  }

  function newFlightDraft() {
    const last = live().filter(e => !e.isSimulator && !e.planned).sort((a, b) => b.createdAt - a.createdAt)[0];
    const e = L.newEntry({ aircraftType: (last && last.aircraftType) || '', registration: (last && last.registration) || S.settings.regPrefix || '',
      flightNumber: airlineFor(todayIn(S.settings.tz)), logDate: todayIn(S.settings.tz), approaches: 1, approachType: 'ILS' });
    D = draftFrom(e, { isNew: true, role: null, hhmm: { out: '', off: '', on: '', in: '' }, lastReg: last ? { type: last.aircraftType, reg: last.registration } : null });
    if (!D.e.aircraftType) D.e.aircraftType = S.settings.defaultType;
    applyCareer(D.e.logDate);
    return D;
  }

  async function openEntry(id) {
    const e = S.entries.find(x => x.id === id);
    if (!e) return;
    D = e.planned ? planDraft(e) : draftFrom(e);
    if (e.hasPhoto) {
      const blob = await DB.getPhoto(e.id).catch(() => null);
      if (blob) D.photoUrl = URL.createObjectURL(blob);
    }
    openEditor();
  }

  /** 예정 비행 → 기록할 초안 (역할·기장 이름은 스케줄 것을 유지) */
  function planDraft(e) {
    if (!e.approachType && !e.approaches) e = Object.assign({}, e, { approaches: 1, approachType: 'ILS' });
    return draftFrom(e, { fromPlan: true, fnTouched: true, outDate: e.schedOut != null ? utcDate(e.schedOut) : utcDate(Date.now()), role: L.fnOf(e) === 'OBS' ? 'obs' : null }); // 편승·후방석 예정은 역할이 정해져 있음
  }

  /** OUT 날짜와 HHMM 네 개 → UTC 시각들 (OFF·ON·IN은 바로 앞 시각 이후 가장 가까운 시점) */
  function resolveDraftTimes() {
    const out = {}, m = k => L.clock.fromDigits((D.hhmm[k] || '').replace(/\D/g, '').padStart(4, '0').slice(-4));
    const valid = k => /^\d{3,4}$/.test((D.hhmm[k] || '').replace(/\D/g, '')) && m(k) != null;
    let prev = null;
    const base = /^\d{4}-\d{2}-\d{2}$/.test(D.outDate) ? Date.UTC(+D.outDate.slice(0, 4), +D.outDate.slice(5, 7) - 1, +D.outDate.slice(8, 10)) : null;
    for (const k of ['out', 'off', 'on', 'in']) {
      if (!valid(k)) { out[k] = null; continue; }
      if (prev == null) {
        if (base == null) { out[k] = null; continue; }
        out[k] = base + m(k) * MIN;
        if (k !== 'out') { /* OUT이 비면 첫 시각을 OUT 날짜에 둠 */ }
      } else {
        let t = Math.floor(prev / DAY) * DAY + m(k) * MIN;
        if (t < prev) t += DAY;
        out[k] = t;
      }
      prev = out[k];
    }
    return out;
  }

  function recalcDraft() {
    const e = D.e;
    if (e.isSimulator) return;
    const t = resolveDraftTimes();
    e.out = t.out; e.off = t.off; e.on = t.on; e.in = t.in;
    if (D.isNew && e.out != null) applyCareer(L.dateIn(e.out, S.settings.tz));
    const r = ROLES.find(x => x[0] === D.role);
    L.recalc(e, calcOpts(r ? { takeoff: r[2], landing: r[3] } : {}));
  }

  function missingFields() {
    const e = D.e, m = [];
    if (e.isSimulator) { if (!e.logDate) m.push('날짜'); return m; }
    if (!/\d/.test(e.flightNumber)) m.push('편명');
    if (!e.origin || !e.destination) m.push('출발·도착');
    if (e.out == null || e.in == null) m.push('OUT·IN 시각');
    if (!D.role) m.push('T/O·L/D');
    return m;
  }

  const flagged = f => D.notes.some(n => n.field === f && n.kind !== 'derived');

  /** 저장 전에 시각이 상식적인지 (오독으로 하루가 밀리는 경우 등) */
  function timeProblems() {
    const e = D.e, p = [];
    if (e.isSimulator) return p;
    const mins = (a, b) => (a != null && b != null ? Math.round((b - a) / MIN) : null);
    const blk = mins(e.out, e.in), tout = mins(e.out, e.off), tin = mins(e.on, e.in);
    const flt = e.off != null && e.on != null ? mins(e.off, e.on) : (e.flight || null); // OFF·ON이 없으면 직접 넣은 T/S
    if (blk != null && blk > 20 * 60) p.push(`Block이 ${L.hmm(blk)}입니다 (20시간 초과)`);
    if (tout != null && tout > 150) p.push(`OUT→OFF 지상 이동이 ${L.hmm(tout)}입니다`);
    if (tin != null && tin > 150) p.push(`ON→IN 지상 이동이 ${L.hmm(tin)}입니다`);
    if (blk != null && flt != null && flt > blk) p.push('Flight가 Block보다 깁니다');
    if (D.screen && D.screen.block != null && blk != null && blk !== D.screen.block) p.push(`화면의 BLOCK ${L.hmm(D.screen.block)}와 다릅니다 (지금 ${L.hmm(blk)})`);
    if (D.screen && D.screen.flight != null && flt != null && flt !== D.screen.flight) p.push(`화면의 FLIGHT ${L.hmm(D.screen.flight)}와 다릅니다 (지금 ${L.hmm(flt)})`);
    return p;
  }

  /* ===================== 임시저장 =====================
   * 편집 중인 내용을 이 기기(localStorage)에 계속 보관: 실수로 닫거나 앱이 꺼져도 로그북 탭에서 이어서 쓸 수 있음.
   * 사진(원본 이미지)은 크기 때문에 보관하지 않음 */
  const STASH_KEY = 'logbook-edit-draft';
  const STASH_FIELDS = ['e', 'isNew', 'fromPlan', 'notes', 'screen', 'sched', 'outDate', 'hhmm', 'role', 'codeTouched', 'typeTouched', 'fnTouched', 'apTouched', 'dutyPat', 'dutyTouched', 'dutyManual', 'patTouched', 'toldTouched', 'lastReg', 'career'];
  function readStash() { try { const v = JSON.parse(localStorage.getItem(STASH_KEY) || 'null'); return v && v.d && v.d.e ? v : null; } catch (err) { return null; } }
  function writeStash() {
    if (!D || !D.dirty) return;
    const d = {}; STASH_FIELDS.forEach(k => { if (D[k] !== undefined) d[k] = D[k]; });
    try { localStorage.setItem(STASH_KEY, JSON.stringify({ at: Date.now(), d })); } catch (err) { /* 저장 공간 없음 */ }
  }
  function clearStash() { try { localStorage.removeItem(STASH_KEY); } catch (err) { /* 무시 */ } }
  let stashTimer = null;
  const stashSoon = () => { if (!D) return; D.dirty = true; clearTimeout(stashTimer); stashTimer = setTimeout(writeStash, 400); };
  ['input', 'change'].forEach(t => $('edBody').addEventListener(t, stashSoon));
  $('edBody').addEventListener('click', ev => { if (ev.target.closest('[data-role]')) stashSoon(); });
  const flushStash = () => { if ($('ed').open) { clearTimeout(stashTimer); writeStash(); } };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushStash(); });
  window.addEventListener('pagehide', flushStash);
  function stashLabel(st) {
    const e = st.d.e, t = new Date(st.at);
    const what = e.isSimulator ? '시뮬레이터' : [e.flightNumber && /\d/.test(e.flightNumber) ? e.flightNumber : '', e.origin || e.destination ? `${iataOf(e.origin) || '?'}→${iataOf(e.destination) || '?'}` : ''].filter(Boolean).join(' ') || '새 비행';
    return `${what}${st.d.outDate ? ' · ' + st.d.outDate.slice(5).replace('-', '/') : ''} (${pad2(t.getMonth() + 1)}/${pad2(t.getDate())} ${pad2(t.getHours())}:${pad2(t.getMinutes())} 임시저장)`;
  }
  const iataOf = c => { const a = c && airports.get(c); return a && a.iata ? a.iata : (c || ''); };
  function stashHtml() {
    const st = readStash();
    if (!st || ($('ed').open)) return '';
    return `<div class="banner stash-bar"><span><b>임시저장된 비행</b> ${esc(stashLabel(st))}</span><span class="stash-act"><button class="btn sm pri" id="stashResume">이어서 쓰기</button><button class="btn sm" id="stashDrop">버리기</button></span></div>`;
  }
  function resumeStash() {
    const st = readStash();
    if (!st) return;
    D = Object.assign({ notes: [], photo: null, photoUrl: null, screen: null, diag: null }, st.d, { dirty: true });
    openEditor();
    toast('임시저장한 내용을 불러왔습니다. (사진은 보관되지 않음)', 4000);
  }
  document.addEventListener('click', ev => {
    if (ev.target.closest('#stashResume')) resumeStash();
    else if (ev.target.closest('#stashDrop')) { if (confirm('임시저장한 내용을 버릴까요?')) { clearStash(); render(); } }
  });

  function openEditor() {
    const e = D.e;
    $('edTitle').textContent = e.isSimulator ? '시뮬레이터' : D.fromPlan ? '예정 비행 기록하기' : D.isNew ? (D.notes.length || D.photoUrl ? '스캔 결과 확인' : '새 비행') : (e.flightNumber || '비행');
    const body = $('edBody');
    if (e.isSimulator) body.innerHTML = simForm();
    else body.innerHTML = flightForm();
    bindEditor();
    refreshComputed();
    const dlg = $('ed');
    if (!dlg.open) dlg.showModal();
    body.scrollTop = 0;
  }

  function scanSection() {
    if (!D.notes.length && !D.photoUrl) return '';
    const problems = D.notes.filter(n => ['missing', 'mismatch', 'unknownAirport'].includes(n.kind));
    return `<div class="sec"><h3>스캔 결과</h3><div class="scan-top">
      ${D.photoUrl ? `<img src="${D.photoUrl}" alt="스캔한 OOOI 화면" id="edPhoto">` : ''}
      <div>
        ${D.notes.length ? `<p style="margin:0 0 6px;font-weight:700;color:var(${problems.length ? '--warn' : '--ok'})">${problems.length ? '⚠ 확인이 필요한 값이 있습니다' : '✓ BLOCK·FLIGHT 검산 통과'}</p>` : ''}
        <ul class="notes">${D.notes.map(n => `<li class="${esc(n.kind)}">${esc(n.message)}</li>`).join('')}</ul>
        ${!D.notes.length && D.e.scanRaw ? `<p class="help">스캔으로 입력한 기록입니다.</p>` : ''}
        ${D.isNew ? '<p class="help">사진과 아래 값을 한 번 비교한 뒤 저장하세요.</p>' : ''}
        <div class="actions" style="margin:8px 0 0">
          ${D.e.hasPhoto && !D.photo ? '<button type="button" class="btn sm" id="rescan">사진으로 다시 읽기</button>' : ''}
          ${D.diag ? '<button type="button" class="btn sm" id="copyDiag">인식 결과 복사 (문제 신고용)</button>' : ''}
        </div>
      </div></div></div>`;
  }

  async function savePlanned() {
    const e = D.e;
    // 예정 시각: 스케줄에서 온 STD, 없으면 입력한 OUT, 그것도 없으면 OUT 날짜
    const od = /^\d{4}-\d{2}-\d{2}$/.test(D.outDate) ? Date.UTC(+D.outDate.slice(0, 4), +D.outDate.slice(5, 7) - 1, +D.outDate.slice(8, 10)) : null;
    const t0 = resolveDraftTimes();
    const r = { schedOut: e.schedOut != null ? e.schedOut : t0.out != null ? t0.out : od, schedIn: e.schedIn != null ? e.schedIn : t0.in };
    const miss = [];
    e.flightNumber = D.codeTouched ? e.flightNumber : normFlight(e.flightNumber, e.logDate); e.registration = normReg(e.registration);
    if (!/\d/.test(e.flightNumber)) miss.push('편명');
    if (!e.origin || !e.destination) miss.push('출발·도착');
    if (r.schedOut == null) miss.push('날짜');
    if (miss.length) return toast('예정으로 저장하려면: ' + miss.join(', '), 4000);
    const t = Object.assign({}, e, {
      planned: true, schedOut: r.schedOut, schedIn: r.schedIn, out: null, off: null, on: null, in: null,
      schedNoTime: e.schedOut == null && t0.out == null, // 날짜만 넣은 예정 비행
      flightNumber: e.flightNumber, logDate: L.dateIn(r.schedOut, S.settings.tz),
      // 앱에서 고친 스케줄 예정 비행은 다음 스케줄 가져오기 때 "취소"로 잘못 지우지 않도록 표시
      source: e.source === 'schedule' ? 'schedule-edited' : (e.source === 'scan' ? 'manual' : e.source || 'manual'),
      updatedAt: Date.now()
    });
    if (D.isNew) t.createdAt = Date.now();
    await DB.putEntry(t);
    const i = S.entries.findIndex(x => x.id === t.id);
    if (i >= 0) S.entries[i] = t; else S.entries.push(t);
    clearStash(); clearTimeout(stashTimer);
    closeEditor();
    render(true);
    toast('예정 비행으로 저장했습니다.');
    markDirty();
  }

  function flightForm() {
    const e = D.e;
    const box = (cls, label, inner, right) => `<div class="m-cell${right ? ' r' : ''}${cls ? ' ' + cls : ''}"><span class="m-lab">${label}</span>${inner}</div>`;
    const txt = (f, ph, w) => `<input class="m-in" data-f="${f}" value="${esc(e[f])}" placeholder="${esc(ph)}" autocapitalize="characters" autocomplete="off" spellcheck="false"${w ? ` style="width:${w}"` : ''}>`;
    const apt = f => `<input class="m-in m-apt${flagged(f) ? ' flag' : ''}" data-apt="${f}" value="${esc(e[f] ? airports.display(e[f]) : '')}" placeholder="${f === 'origin' ? 'ICN' : 'SGN'}" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="${f === 'origin' ? '출발' : '도착'}">`;
    const tm = (k, right) => box('m-t' + (flagged(k) ? ' flag' : ''), k.toUpperCase() + (k === 'out' ? ' (R/O)' : k === 'in' ? ' (R/I)' : ''),
      `<input class="m-in m-time" data-t="${k}" value="${esc(D.hhmm[k])}" inputmode="numeric" maxlength="4" placeholder="----" aria-label="${k.toUpperCase()} (UTC 4자리)"><span class="m-z">Z</span><span class="when" data-when="${k}"></span>`, right);
    const nOpt = [0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${(e.approaches || 0) === n ? ' selected' : ''}>${n}</option>`).join('');
    const tOpt = APPROACH_TYPES.map(t => `<option${(e.approachType || 'ILS').toUpperCase() === t ? ' selected' : ''}>${t}</option>`).join('');
    return `${scanSection()}
      <div class="mcdu" role="group" aria-label="OOOI 입력">
        <div class="m-title">AOC OOOI STATUS <span>UTC</span></div>
        <div class="m-grid">
          ${box(flagged('flightID') ? 'flag' : '', 'FLIGHT ID', flightIdInputs(e))}
          ${box('', 'ORIG/DEST', `<span class="m-od">${apt('origin')}<b>/</b>${apt('destination')}</span><span class="m-sub"><span data-apt-name="origin"></span><span data-apt-name="destination"></span></span>`, true)}
          ${box('', 'A/C', txt('aircraftType', 'A321'))}
          ${box('', 'REG', txt('registration', (S.settings.regPrefix || '') + '8399'), true)}
          ${box('', 'DATE (OUT)', `<input class="m-in m-date" type="date" id="outDate" value="${esc(D.outDate)}">`)}
          ${box('', 'LOG DATE', `<span class="m-val" id="logDateShow"></span>`, true)}
          ${tm('out')}${tm('off', true)}
          ${tm('in')}${tm('on', true)}
          ${box('', 'BLOCK', `<span class="m-val" id="cBlock"></span>`)}
          ${box('', 'FLIGHT', `<span class="m-val" id="cFlight"></span><input class="m-in m-time" id="flightIn" inputmode="numeric" placeholder="-:--" aria-label="비행시간 (T/S, 시:분)" hidden><span class="m-sub" id="flightNote"></span>`, true)}
        </div>
        <div class="m-foot">
          <label class="m-key" for="scanInto"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-4px"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg> 화면 찍어 채우기</label>
          <span class="m-hint">시각은 4자리 UTC. 날짜는 OUT부터 자동</span>
        </div>
      </div>
      ${(() => {
        // 회사 로그에서 온 기록은 MCDU 칸과 한 줄 요약만 보이고 나머지는 접어 둠
        const fold = e.source === 'companylog' && !D.isNew && !D.fromPlan;
        const f = L.fnOf(e), sumLine = [({ PIC: 'CAP', SIC: 'F/O', PICUS: 'PICUS', RELIEF: 'CRZ', DUAL: 'Dual', OBS: 'OBS' }[f] || f) + (e.duty ? ` (${e.duty})` : ''),
          e.takeoffs ? 'T/O' : '', e.landings ? 'L/D' : '', e.autoland ? 'A/L' : '', e.night ? '야간 ' + L.hmm(e.night) : '', e.instrument ? '계기 ' + L.hmm(e.instrument) : ''].filter(Boolean).join(' · ');
        return `<details class="edmore"${fold ? '' : ' open'}><summary><span><b>이착륙 · Duty · 접근 · 시간 · 비고</b><small>${esc(sumLine)}</small></span></summary>`;
      })()}
      <div class="sec"><h3>T/O · L/D — 내가 한 이착륙</h3>
        <div class="role${D.role ? '' : ' need'}" id="role">${ROLES.map(r => `<button type="button" data-role="${r[0]}" aria-pressed="${D.role === r[0]}">${r[1]}</button>`).join('')}</div>
        ${D.role ? '' : '<p class="why">90일 이착륙 횟수에 들어가므로 꼭 골라 주세요.</p>'}
        <label class="al-chk" id="alBox"${e.landings > 0 ? '' : ' hidden'}><input type="checkbox" data-chk="autoland" ${e.autoland ? 'checked' : ''}> 오토랜딩 (A/L) — 회사 Flight Log Report의 A/L 칸</label>
        <p class="help" style="margin-bottom:0">CRZ: 순항 교대 조종사 — ICAO 양식은 Co-pilot, FAA 양식은 SIC 칸에 들어갑니다. 후방석 · 편승: 평가 · Line Audit · 옵저버 · 편승 등 조종실 밖 근무 — 아래 조종사 구성에서 근무 형태를 고르고, 비행시간·누계에는 들어가지 않습니다.</p>
      </div>
      <div class="sec"><h3>Duty ${D.career ? `<span class="help">— 경력 단계 "${esc(D.career.title || L.FUNCTIONS[D.career.fn].label)}" 기준</span>` : ''}</h3><div class="grid">
        <div class="field"><label>Duty (이 비행에서 나의 역할)</label><select id="fnSel">${Object.entries(L.FUNCTIONS).map(([k, v]) => `<option value="${k}"${L.fnOf(e) === k ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="dpSel">근무 패턴</label><select id="dpSel">${DUTY_PATTERNS.map(([v, t]) => `<option value="${v}"${(D.dutyPat || '') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="field"><label for="dcSel">Duty Code (정비기록부 · 회사 Log)</label><select id="dcSel"></select></div>
        <p class="help dc-help">FCRM 6.3: 2 Sets는 코드 앞에 2 (2C · 2D · 2F), 3 Pilots는 앞에 3 (3C · 3D · 3F), 같은 편에 기장 2명이면 PIC C · Relief Captain D. "자동"은 위 역할·교관·심사 체크와 근무 패턴으로 정해집니다.</p>
        <div class="crew-box" id="crewBox"></div>
        <datalist id="crewNames">${L.crewIndex(S.entries).slice(0, 200).map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>
        <div class="field"><label>추가 역할</label>
          <label style="display:inline-flex;gap:6px;align-items:center;margin-right:14px"><input type="checkbox" data-chk="instructing" ${L.instructingOf(e) ? 'checked' : ''} style="width:auto;min-height:0"> 교관 비행 (IP)</label>
          <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" data-chk="examining" ${e.examining ? 'checked' : ''} style="width:auto;min-height:0"> 심사 비행 (조종석에서 심사 · H)</label></div>
      </div></div>
      <div class="sec"><h3>계기 접근</h3><div class="grid">
        <div class="field"><label for="apCount">접근 횟수</label><select id="apCount">${nOpt}</select></div>
        <div class="field"><label for="apType">접근 종류</label><select id="apType">${tOpt}</select></div>
        <div class="field"><label>체공</label><label style="display:inline-flex;gap:6px;align-items:center;min-height:42px"><input type="checkbox" data-chk="holding" ${e.holding ? 'checked' : ''} style="width:auto;min-height:0"> 체공(Holding) 함</label></div>
      </div><p class="help" style="margin-bottom:0">VISUAL은 계기 접근이 아니라서 FAA 계기 6개월 요건과 계기 접근 누계에 세지 않습니다.</p></div>
      <div class="sec"><h3>시간</h3><div class="calc">
        <div class="field"><label>야간 (N/T) <button type="button" class="btn sm" id="nightAuto" hidden>자동</button></label><input id="nightIn" class="mono" inputmode="numeric"><small class="night-note" id="nightNote"></small></div>
        <div class="field"><label>실계기 (I/T) <button type="button" class="btn sm" id="instAuto" hidden>자동</button></label><input id="instIn" class="mono" inputmode="numeric"></div>
        <div class="field"><label>IFR <button type="button" class="btn sm" id="ifrAuto" hidden>자동</button></label><input id="ifrIn" class="mono" inputmode="numeric"></div>
      </div><p class="help" id="calcHelp"></p></div>
      <div class="sec"><h3>IRR · 비고</h3><div class="grid">
        <div class="field"><label>IRR</label><input data-f="irregular" value="${esc(e.irregular)}" autocapitalize="characters" autocomplete="off"></div>
      </div><textarea data-f="remarks" rows="2" style="margin-top:8px" placeholder="비고">${esc(e.remarks)}</textarea></div>
      </details>
      ${mlogSection(e)}
      <div class="actions">
        <button type="button" class="btn" id="saveTemp">임시저장 (나중에 이어서)</button>
        ${D.fromPlan || D.isNew ? '<button type="button" class="btn" id="savePlan">예정으로 저장 (비행 전)</button>' : ''}
        ${D.isNew ? '' : `<button class="btn danger" id="edDelete">${e.planned ? '이 예정 비행 삭제' : '이 기록 삭제'}</button>`}
      </div>`;
  }

  function simForm() {
    const e = D.e;
    const num = (f, label) => `<div class="field"><label>${label}</label><input data-n="${f}" type="number" min="0" max="50" value="${e[f]}" inputmode="numeric"></div>`;
    return `<div class="sec"><h3>시뮬레이터</h3><div class="grid">
        <div class="field"><label>날짜</label><input type="date" data-f="logDate" value="${esc(e.logDate)}"></div>
        <div class="field"><label>기종</label><input data-f="aircraftType" value="${esc(e.aircraftType)}" autocapitalize="characters"></div>
        <div class="field"><label>장치 종류</label><select data-f="fstdType">${['FFS', 'FTD', 'FNPT', 'ATD', '기타'].map(v => `<option${(e.fstdType || 'FFS') === v ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>과목</label><input data-f="flightNumber" value="${esc(e.flightNumber)}" placeholder="Recurrent 등"></div>
        <div class="field"><label>시간</label><input id="simTime" class="mono" inputmode="numeric" value="${L.hmm(e.block)}"></div>
      </div></div>
      <div class="sec"><h3>이착륙 · 접근</h3><div class="grid">${num('takeoffs', '이륙')}${num('landings', '착륙')}${num('nightTakeoffs', '그중 야간 이륙')}${num('nightLandings', '그중 야간 착륙')}${num('approaches', '계기 접근')}
        <div class="field"><label>체공</label><label style="display:inline-flex;gap:6px;align-items:center;min-height:42px"><input type="checkbox" data-chk="holding" ${e.holding ? 'checked' : ''} style="width:auto;min-height:0"> 체공 함</label></div></div></div>
      <div class="sec"><h3>비고</h3><textarea data-f="remarks" rows="2">${esc(e.remarks)}</textarea></div>
      ${D.isNew ? '' : '<div class="actions"><button class="btn danger" id="edDelete">이 기록 삭제</button></div>'}`;
  }

  /* ===================== 조종사 구성 (2P~5P, 각자 Duty Code) ===================== */

  const myName = () => { const pf = S.settings.profile || {}, kh = S.settings.keHeader || {}; return (pf.nameEn || kh.name || pf.name || '').toUpperCase(); };
  const myEmp = () => { const pf = S.settings.profile || {}, kh = S.settings.keHeader || {}; return pf.empNoKe || kh.empNo || pf.empNo || ''; };
  const PIC_BASES = ['C', 'L', 'H', 'P', 'G', 'M'];
  const CAPT_SEAT = ['C', 'L', 'H', 'P', 'G', 'M', 'E', 'D', 'R', 'U', 'B'], FO_SEAT = ['F', 'Q', 'J', 'T'];
  const RANK_ORDER = ['C', 'L', 'H', 'P', 'G', 'M', 'E', 'D', 'U', 'R', 'F', 'Q', 'J', 'T'].concat(REAR_BASES);
  const PAT_BY_COUNT = { 2: '', 3: '3', 4: '2', 5: '2' };
  const baseOf = c => splitDutyCode(c)[1];
  const codeOfPilot = (e, p) => (p.me ? keDuty(e) : p.duty);

  /** 빈 Duty 조종석 줄 채우기: 기장·부기장을 번갈아 (첫 기장 C, 두 번째 기장부터 Relief Captain D, 부기장 F) */
  function fillBlank(e, list, pat) {
    const ck = list.filter(p => !p.rear);
    const have = ck.map(p => baseOf(p.me ? autoDutyCode(e, pat) : p.duty));
    for (const p of ck) {
      if (p.me || p.duty) continue;
      const nC = have.filter(x => CAPT_SEAT.includes(x)).length, nF = have.filter(x => FO_SEAT.includes(x)).length;
      const b = nC <= nF ? (have.some(x => PIC_BASES.includes(x)) ? 'D' : 'C') : 'F';
      p.duty = withPattern(b, pat); have.push(b);
    }
  }

  /**
   * 저장된 조종사 표가 없으면 만듦: 회사 스케줄(사번·P1/F1 자리·FLY/TVL) → 기장·함께 탄 조종사 칸 순.
   * 나는 설정의 영문 이름·사번. 조종실 밖(후방석·편승)은 rear 줄로 뒤에
   */
  function buildPilots(e, pat) {
    const meFn = L.fnOf(e), known = new Set();
    const key = n => String(n || '').toUpperCase().replace(/\s+/g, '');
    const me = { me: true, name: myName(), empNo: myEmp(), duty: '', rear: meFn === 'OBS' };
    if (me.name) known.add(key(me.name));
    if (me.empNo) known.add('#' + me.empNo);
    const others = [];
    const guess = (name, code, rank) => {
      const c = String(code || '').toUpperCase();
      if (c === 'P1') return 'C';
      if (/^P\d$/.test(c)) return 'D'; // 두 번째 기장 (Relief Captain)
      if (/^F\d$/.test(c)) return 'F';
      if (c && CL.DUTY_CODES && CL.DUTY_CODES[baseOf(c)]) return baseOf(c);
      if (/CAP|CAPT|기장/i.test(rank || '')) return 'C';
      if (/F\/?O|부기장/i.test(rank || '')) return 'F';
      if (key(name) === key(e.picName)) return 'C';
      return '';
    };
    const add = (name, code, rank, emp, duty) => {
      const k = key(name);
      if (!k || k === 'SELF' || known.has(k) || (emp && known.has('#' + emp))) return;
      known.add(k); if (emp) known.add('#' + emp);
      const d = String(duty || '').toUpperCase(), rear = !!d && d !== 'FLY';
      const b = rear ? (/^(TVL|DH|DHD)$/.test(d) ? 'A' : 'O') : guess(name, code, rank);
      others.push({ name: String(name).trim().toUpperCase(), empNo: emp || '', duty: rear ? b : withPattern(b, pat), rear });
    };
    (e.crewList || []).forEach(c => add(c.name, c.code, c.rank, c.emp, c.duty));
    add(e.picName, 'C');
    String(e.copilotName || '').split(/[,/·]/).forEach(n => add(n));
    const cockpit = [me].concat(others).filter(p => !p.rear).slice(0, 5);
    const rear = [me].concat(others).filter(p => p.rear).slice(0, 3);
    while (cockpit.length < 2) cockpit.push({ name: '', empNo: '', duty: '' });
    fillBlank(e, cockpit, pat);
    return cockpit.concat(rear);
  }
  const rankOf = p => { const i = RANK_ORDER.indexOf(baseOf(p.duty)); return i < 0 ? 99 : i; };

  /** 줄을 바꿀 때 T/O·L/D가 가리키는 사람을 지키면서 조종석 → 조종실 밖 순서로 */
  function mutatePilots(e, fn) {
    const ps = e.pilots || [], to = ps[e.crewTO - 1], ld = ps[e.crewLD - 1];
    if (fn) fn(ps);
    const s2 = ps.filter(p => !p.rear).concat(ps.filter(p => p.rear));
    e.pilots = s2;
    const ix = p => { const i = p && !p.rear ? s2.indexOf(p) : -1; return i < 0 ? null : i + 1; };
    e.crewTO = ix(to); e.crewLD = ix(ld);
  }

  /** 이름이 없을 때 쓰는 자리 이름: 기장 1 · 부기장 1 · 기장 2 · 부기장 2 … · 평가관 1 · Line Audit 1 · 편승 1 */
  function slotLabels(e) {
    let c = 0, f = 0, x = 0;
    const rc = {};
    return (e.pilots || []).map(p => {
      const b = baseOf(codeOfPilot(e, p));
      if (p.rear) { const t = (rearInfo(b) || [, , , '후방석'])[3]; rc[t] = (rc[t] || 0) + 1; return `${t} ${rc[t]}`; }
      if (FO_SEAT.includes(b)) return `부기장 ${++f}`;
      if (CAPT_SEAT.includes(b)) return `기장 ${++c}`;
      return `조종사 ${++x}`;
    });
  }

  /** T/O·L/D 한 조종사 줄 번호 기본값: 내가 했으면 나, 아니면 짝 (내가 기장이면 부기장, 부기장이면 기장) */
  function defaultTOLD(e) {
    const ps = e.pilots || [], mi = ps.findIndex(p => p.me);
    const myBase = baseOf(keDuty(e));
    const pairIdx = ps.findIndex(p => !p.me && !p.rear && (PIC_BASES.includes(myBase) ? FO_SEAT.includes(baseOf(p.duty)) : PIC_BASES.includes(baseOf(p.duty))));
    const other = pairIdx >= 0 ? pairIdx + 1 : null;
    const onDuty = !['RELIEF', 'OBS'].includes(L.fnOf(e));
    return { to: e.takeoffs > 0 ? mi + 1 : onDuty ? other : null, ld: e.landings > 0 ? mi + 1 : onDuty ? other : null };
  }

  /** 기존 칸과 맞춤: 기장 이름(ICAO 8번 칸)·함께 탄 조종사 (조종석 근무자만, 검색·출력에 씀) */
  function syncCrewNames(e) {
    const others = (e.pilots || []).filter(p => !p.me && !p.rear && p.name.trim());
    if (L.fnOf(e) === 'PIC') { e.picName = ''; e.copilotName = others.map(p => p.name).join(', '); return; }
    const pic = others.find(p => PIC_BASES.includes(baseOf(p.duty))) || null;
    e.picName = pic ? pic.name : '';
    e.copilotName = others.filter(p => p !== pic).map(p => p.name).join(', ');
  }

  function renderCrew() {
    const box = $('crewBox'), e = D.e;
    if (!box || e.isSimulator) return;
    const ps = e.pilots, pat = D.dutyPat || '', labels = slotLabels(e);
    const nCk = ps.filter(p => !p.rear).length, nRear = ps.length - nCk;
    const codes = pat === 'S' ? ['SC', 'SD', 'SF'] : COCKPIT_BASES.map(b => withPattern(b, pat));
    const lab = c => { const info = CL.DUTY_CODES && CL.DUTY_CODES[baseOf(c)]; return info ? info.label.split(' — ')[0].replace(/\s*\(.*$/, '') : ''; };
    const opt = cur => `<option value="">Duty 선택</option>` + (cur && !codes.includes(cur) ? `<option selected>${esc(cur)}</option>` : '') +
      codes.map(c => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(c)} ${esc(lab(c))}</option>`).join('');
    const rearOpt = cur => (cur && !REAR_BASES.includes(cur) ? `<option selected>${esc(cur)}</option>` : '') +
      REAR_TYPES.map(([c, t]) => `<option value="${c}"${c === cur ? ' selected' : ''}>${c} ${esc(t)}</option>`).join('');
    const row = (p, i) => {
      const name = p.me ? `<span class="crew-name">${esc(p.name || labels[i])}<small>나</small></span>`
        : `<input class="crew-name" data-cf="name" value="${esc(p.name)}" placeholder="${esc(labels[i])}" autocapitalize="characters" autocomplete="off" list="crewNames" aria-label="${i + 1}번 이름">`;
      const duty = p.me ? (p.rear ? `<select class="crew-duty" data-my="rear" aria-label="나의 근무 형태">${rearOpt(baseOf(keDuty(e)))}</select>` : `<span class="crew-duty mono" title="위 Duty Code">${esc(keDuty(e) || '—')}</span>`)
        : p.rear ? `<select class="crew-duty" data-cf="duty" aria-label="${i + 1}번 근무 형태">${rearOpt(p.duty)}</select>`
        : `<select class="crew-duty" data-cf="duty" aria-label="${i + 1}번 Duty">${opt(p.duty)}</select>`;
      const emp = p.me ? `<span class="crew-emp mono">${esc(p.empNo || '사번 —')}</span>` : `<input class="crew-emp mono" data-cf="empNo" value="${esc(p.empNo)}" placeholder="EMP NO." inputmode="numeric" autocomplete="off" aria-label="${i + 1}번 사번">`;
      const tail = p.rear ? (p.me ? '<span class="crew-tl"><small class="help" style="margin:0">조종실 밖 — 시간 미산입</small></span>' : `<span class="crew-tl"><button type="button" class="btn sm" data-delrear="${i}" aria-label="${i + 1}번 줄 빼기">빼기</button></span>`)
        : `<span class="crew-tl"><label><input type="radio" name="crewTO" value="${i + 1}" ${e.crewTO === i + 1 ? 'checked' : ''}> T/O</label><label><input type="radio" name="crewLD" value="${i + 1}" ${e.crewLD === i + 1 ? 'checked' : ''}> L/D</label></span>`;
      return `<li class="crew-row${p.me ? ' me' : ''}${p.rear ? ' rear' : ''}" data-ci="${i}"><span class="crew-no">${i + 1}</span>${name}${duty}${emp}${tail}</li>`;
    };
    box.innerHTML = `
      <div class="crew-head"><b>조종석</b><span class="seg" role="group" aria-label="조종석 근무 조종사 수">${[2, 3, 4, 5].map(n => `<button type="button" data-crewn="${n}" aria-pressed="${nCk === n}">${n}P</button>`).join('')}</span></div>
      <ol class="crew-list">${ps.map((p, i) => (p.rear ? '' : row(p, i))).join('')}</ol>
      <div class="crew-head crew-rear-head"><b>후방석 · 편승 <small class="help" style="margin:0">평가 · Line Audit · 옵저버 등</small></b>${nRear < 3 ? '<button type="button" class="btn sm" data-addrear>+ 추가</button>' : ''}</div>
      ${nRear ? `<ol class="crew-list">${ps.map((p, i) => (p.rear ? row(p, i) : '')).join('')}</ol>` : ''}
      <p class="help" style="margin:4px 0 0">줄 번호가 정비기록부 ③ 비행기록 순서이고, T/O · L/D는 ⑦ CREW 칸(이륙·착륙한 조종사 번호)입니다. 이름이 없으면 기장 1 · 부기장 1처럼 자리 이름으로 보입니다. 3P면 3 Pilots, 4P·5P면 2 Sets로 근무 패턴이 맞춰집니다(바꿀 수 있음). 내가 후방석·편승이면 위 T/O · L/D에서 "후방석 · 편승"을 누르세요.</p>`;
  }

  function bindCrew() {
    const box = $('crewBox'), e = D.e;
    if (!box) return;
    const done = () => { syncCrewNames(e); refreshComputed(); renderCrew(); stashSoon(); };
    box.addEventListener('click', ev => {
      const b = ev.target.closest('[data-crewn],[data-addrear],[data-delrear]');
      if (!b) return;
      const pat = D.dutyPat || '';
      if (b.dataset.crewn) {
        const n = +b.dataset.crewn;
        mutatePilots(e, ps => {
          while (ps.filter(p => !p.rear).length < n) ps.splice(ps.filter(p => !p.rear).length, 0, { name: '', empNo: '', duty: '' });
          while (ps.filter(p => !p.rear).length > n) { const i = ps.map((p, k) => (!p.me && !p.rear ? k : -1)).filter(k => k >= 0).pop(); ps.splice(i, 1); }
          fillBlank(e, ps, pat);
        });
        if (!D.patTouched) setPattern(PAT_BY_COUNT[n]);
      } else if (b.hasAttribute('data-addrear')) {
        mutatePilots(e, ps => ps.push({ name: '', empNo: '', duty: 'O', rear: true }));
      } else {
        const p = e.pilots[+b.dataset.delrear];
        mutatePilots(e, ps => ps.splice(ps.indexOf(p), 1));
      }
      done();
    });
    box.addEventListener('input', ev => {
      const el = ev.target, row = el.closest('[data-ci]');
      if (!row) return;
      const p = e.pilots[+row.dataset.ci];
      if (el.dataset.my === 'rear') { e.rearDuty = el.value; D.dutyManual = false; D.dutyTouched = true; done(); return; }
      if (!el.dataset.cf) return;
      p[el.dataset.cf] = el.dataset.cf === 'name' ? el.value.toUpperCase() : el.value.trim();
      if (el.dataset.cf === 'name' && !p.duty && !p.rear) { fillBlank(e, e.pilots, D.dutyPat || ''); const sel = row.querySelector('[data-cf=duty]'); if (sel && p.duty) sel.value = p.duty; }
      if (el.dataset.cf === 'duty') {
        if (!D.toldTouched) { const t = defaultTOLD(e); e.crewTO = t.to; e.crewLD = t.ld; }
        renderCrew(); // 자리 이름(기장 n · 부기장 n)이 바뀔 수 있음
      }
      syncCrewNames(e); refreshMlog();
    });
    box.addEventListener('change', ev => {
      const el = ev.target;
      if (el.name === 'crewTO' || el.name === 'crewLD') { e[el.name] = +el.value; D.toldTouched = true; refreshMlog(); }
      if (el.dataset.cf === 'name') { el.value = el.value.toUpperCase(); }
    });
  }

  /**
   * 내 역할이 후방석·편승(OBS)인지에 따라 내 줄을 조종석 ↔ 조종실 밖으로 옮김.
   * 조종석을 비우면 그 자리에 빈 줄(같은 코드)을 남기고, 돌아오면 이름 없는 같은 자리 줄을 내가 다시 차지 (조종사 수 유지)
   */
  function syncMyRow(e) {
    const me = (e.pilots || []).find(p => p.me), rear = L.fnOf(e) === 'OBS', pat = D.dutyPat || '';
    if (!me || !!me.rear === rear) return false;
    if (rear) {
      const was = baseOf(e.dutyCode || 'C'), seat = COCKPIT_BASES.includes(was) ? was : 'C';
      mutatePilots(e, ps => { ps.splice(ps.indexOf(me), 0, { name: '', empNo: '', duty: withPattern(seat, pat) }); me.rear = true; });
      if (e.dutyCode && !REAR_BASES.includes(baseOf(e.dutyCode))) { e.dutyCode = ''; D.dutyManual = false; }
    } else {
      const want = baseOf(autoDutyCode(e, pat)), fam = b => (FO_SEAT.includes(b) ? 'F' : CAPT_SEAT.includes(b) ? 'C' : '');
      const ck = e.pilots.filter(p => !p.rear && !p.name);
      const seat = ck.find(p => baseOf(p.duty) === want) || ck.find(p => fam(baseOf(p.duty)) === fam(want)) || (e.pilots.filter(p => !p.rear).length >= 5 ? ck[ck.length - 1] : null);
      mutatePilots(e, ps => { const i = ps.indexOf(me); ps.splice(i, 1); me.rear = false; if (seat) ps.splice(ps.indexOf(seat), 1, me); else ps.splice(ps.filter(p => !p.rear).length, 0, me); });
      if (e.dutyCode && REAR_BASES.includes(baseOf(e.dutyCode))) { e.dutyCode = ''; D.dutyManual = false; }
    }
    if (!D.toldTouched) { const t = defaultTOLD(e); e.crewTO = t.to; e.crewLD = t.ld; }
    return true;
  }

  /** 근무 패턴을 바꾸면 다른 조종사들 코드의 앞자리(2·3·S)도 같이 바꿈 */
  function setPattern(pat) {
    D.dutyPat = pat; D.e.dutyPattern = pat;
    if ($('dpSel')) $('dpSel').value = pat;
    if (D.dutyManual) { const [, b] = splitDutyCode(D.e.dutyCode); D.e.dutyCode = withPattern(b, pat); }
    (D.e.pilots || []).forEach(p => { if (!p.me && p.duty && !p.rear) p.duty = withPattern(splitDutyCode(p.duty)[1], pat); });
  }

  /* ===================== 정비기록부 (Flight and Maintenance Log, FCRM 6.3) ===================== */

  const MON3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  /** FCRM 6.3: 운항 일자 UTC, 일월년 "24DEC26" */
  const ddmmmyy = ms => { const t = new Date(ms); return `${pad2(t.getUTCDate())}${MON3[t.getUTCMonth()]}${String(t.getUTCFullYear()).slice(2)}`; };
  const ML_TYPES = [['S', '정기 (Scheduled)'], ['N', '부정기 (Non-scheduled)'], ['P', '자가용 (Private)'], ['AW', '항공기사용사업 (Aerial work)']];
  const ML_EVENTS = [['B', 'ABORT TAKEOFF'], ['C', 'AIR TURN BACK'], ['D', 'DIVERT'], ['R', 'Return to Ramp']];
  const CREW_DEFER = 'CONTINUE TO OPERATE AFTER COMPLETION OF CREW DEFER PROCEDURE ACCORDING TO MEL XX-XX-XX';
  const mlTypeText = m => [m.type || 'S'].concat(ML_EVENTS.map(x => x[0]).filter(c => (m.events || []).includes(c))).join(', ');

  /** 정비기록부에 옮겨 적을 값 (앱 기록에서 자동) */
  function mlogRows(e) {
    const st = S.settings, pf = st.profile || {}, kh = st.keHeader || {}, m = e.mlog || {};
    const iata = c => airports.display(c) || '—';
    const z = ms => (ms == null ? '—' : L.zulu(ms) + 'Z');
    return [
      ['A/C NO.', e.registration || '—'],
      ['DATE (UTC)', e.out != null ? ddmmmyy(e.out) : '—'],
      ...(() => {
        const ps = e.pilots && e.pilots.length ? e.pilots : [{ me: true }], lb = slotLabels(Object.assign({}, e, { pilots: ps }));
        return ps.map((p, i) => [`CREW ${i + 1}${p.me ? ' (나)' : ''}`,
          [((p.me ? (pf.nameEn || kh.name || pf.name || '') : p.name || '').toUpperCase()) || lb[i], (p.me ? (pf.empNoKe || kh.empNo || pf.empNo) : p.empNo) || '—', codeOfPilot(e, p) || '—'].join(' · ')]);
      })(),
      ['DUTY', keDuty(e) || '—'],
      ['CREW (T/O · L/D)', `${e.crewTO || '—'} · ${e.crewLD || '—'}`],
      ['FLT NO.', e.flightNumber || '—'],
      ['ROUTE', `${iata(e.origin)} – ${iata(e.destination)}`],
      ['TYPE', mlTypeText(m)],
      ['BLOCK TIME', e.out != null && e.in != null ? `${z(e.out)} – ${z(e.in)} · ${L.hmm(e.block)}` : '—'],
      ['NIGHT TIME', L.hmm(e.night || 0)],
      ['INST TIME', L.hmm(e.instrument || 0)],
      ['AUTOLAND', e.autoland ? `${m.alRwy || 'RWY ?'} · ${m.alSU || 'S'}` : '—']
    ];
  }

  function mlogSection(e) {
    if (e.isSimulator) return '';
    const m = e.mlog || {};
    const open = !!(m.defects || m.fuelTank || m.payload);
    const state = [m.written ? '기입 완료' : '', m.defects ? '결함 있음' : '', m.events && m.events.length ? mlTypeText(m) : ''].filter(Boolean).join(' · ');
    const num = (k, label) => `<div class="field"><label>${label}</label><input data-ml="${k}" class="mono" inputmode="numeric" value="${esc(m[k] != null ? m[k] : '')}" placeholder="LBS"></div>`;
    return `<details class="edmore mlog"${open ? ' open' : ''}><summary><span><b>정비기록부 (Flight &amp; Maintenance Log)</b><small>${esc(state || 'FCRM 6.3 운항승무원 기록 사항')}</small></span></summary>
      <div class="sec"><h3>옮겨 적을 값 <button type="button" class="btn sm" id="mlRef">작성 요령 (FCRM 6.3)</button></h3>
        <table class="ml-sum" id="mlSum"></table>
        <p class="help" style="margin-bottom:0">CREW는 위 조종사 구성 순서 그대로 — 회사 스케줄을 가져왔으면 이름·사번이, 없으면 기장 1 · 부기장 1처럼 자리 이름이 나옵니다(나는 설정 › 조종사 정보의 영문 이름·사번). 국내선은 한 장에 4 Leg까지, UTC 날짜가 바뀌면 새 장 · 국제선은 1 Leg 1장.</p>
      </div>
      <div class="sec"><h3>운항 형태 · 연료 · 탑재량</h3><div class="grid">
        <div class="field"><label>TYPE</label><select data-ml="type">${ML_TYPES.map(([c, t]) => `<option value="${c}"${(m.type || 'S') === c ? ' selected' : ''}>${c} — ${t}</option>`).join('')}</select></div>
        <div class="field"><label>이상 운항 (있으면)</label><div class="ml-ev">${ML_EVENTS.map(([c, t]) => `<label><input type="checkbox" data-mlev="${c}" ${(m.events || []).includes(c) ? 'checked' : ''}> ${c} ${t}</label>`).join('')}</div></div>
        ${num('fuelTank', 'FUEL TTL IN TANK (시동 직전)')}
        ${num('fuelRemain', 'FUEL REMAIN (Ramp In 후 FOB)')}
        ${num('payload', 'ACTUAL PAY-LOAD')}
      </div>
      <div class="grid" id="mlAl"${e.autoland ? '' : ' hidden'}>
        <div class="field"><label>AUTOLAND RWY</label><input data-ml="alRwy" value="${esc(m.alRwy || '')}" placeholder="15L" autocapitalize="characters" autocomplete="off" maxlength="4"></div>
        <div class="field"><label>AUTOLAND S/U</label><select data-ml="alSU"><option value="S"${m.alSU !== 'U' ? ' selected' : ''}>S — Satisfactory</option><option value="U"${m.alSU === 'U' ? ' selected' : ''}>U — Unsatisfactory (결함 칸에 기록)</option></select></div>
      </div></div>
      <div class="sec"><h3>DEFECT and WORK ORDER</h3>
        <textarea data-ml="defects" rows="3" class="ml-def" placeholder="결함·의심 사항을 영문 대문자로 구체적으로 (객실 결함은 객실일지)">${esc(m.defects || '')}</textarea>
        <div class="ml-ko">
          <label for="mlKo">한글로 쓰고 영어로 바꾸기</label>
          <textarea id="mlKo" rows="2" placeholder="예) 상승 중 2번 팩 고장 경고등 들어옴">${esc(m.defectsKo || '')}</textarea>
          <div class="actions" style="margin:6px 0 0"><button type="button" class="btn sm pri" id="mlTr">영어로 바꾸기</button><button type="button" class="btn sm" id="mlGoogle">Google 번역에서 열기</button></div>
          <div class="ml-cands" id="mlCands" hidden></div>
          <p class="help" id="mlTrNote" style="margin:4px 0 0">정비 용어집(ENG · INOP · LH/RH · NO.1 …)과 기기 안 번역 모델, 두 결과를 보여 줍니다. 맞는 것을 골라 넣으세요. 번역 모델은 처음 한 번 약 24MB를 내려받고, 그 뒤로는 인터넷 없이 됩니다.</p>
        </div>
        <div class="actions" style="margin:8px 0 0"><button type="button" class="btn sm" id="mlDefer">Crew defer 문구 넣기</button></div>
        <p class="help" id="mlDefHelp" style="margin-bottom:0">항목마다 한 줄 (ITEM 1, 2…). ATA CODE는 정비사가 적고, PIC가 직접 적으면 ENTERED BY는 비웁니다. Autoland가 U면 시설 등급(CAT I/II/III)을 함께 적습니다.</p>
        <label class="al-chk"><input type="checkbox" data-mlchk="written" ${m.written ? 'checked' : ''}> 정비기록부에 기입 완료</label>
      </div>
    </details>`;
  }

  function refreshMlog() {
    const t = $('mlSum');
    if (!t) return;
    t.innerHTML = mlogRows(D.e).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    if ($('mlAl')) $('mlAl').hidden = !D.e.autoland;
  }

  function bindMlog() {
    const body = $('edBody'), e = D.e;
    const ml = () => (e.mlog = e.mlog || {});
    body.querySelectorAll('[data-ml]').forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
      const k = el.dataset.ml;
      if (['fuelTank', 'fuelRemain', 'payload'].includes(k)) { el.value = el.value.replace(/[^\d,]/g, ''); const n = parseInt(el.value.replace(/,/g, ''), 10); ml()[k] = isNaN(n) ? null : n; }
      else if (k === 'alRwy') { el.value = el.value.toUpperCase().replace(/\s/g, ''); ml()[k] = el.value; }
      else ml()[k] = el.value;
      refreshMlog();
    }));
    const def = body.querySelector('[data-ml="defects"]');
    if (def) def.addEventListener('blur', () => { def.value = def.value.toUpperCase(); ml().defects = def.value; });
    body.querySelectorAll('[data-mlev]').forEach(el => el.addEventListener('change', () => {
      const s = new Set(ml().events || []); el.checked ? s.add(el.dataset.mlev) : s.delete(el.dataset.mlev);
      ml().events = ML_EVENTS.map(x => x[0]).filter(c => s.has(c)); refreshMlog();
    }));
    body.querySelectorAll('[data-mlchk]').forEach(el => el.addEventListener('change', () => { ml()[el.dataset.mlchk] = el.checked; }));
    if ($('mlDefer')) $('mlDefer').addEventListener('click', () => {
      def.value = (def.value.trim() ? def.value.trim() + '\n' : '') + CREW_DEFER; ml().defects = def.value;
      def.focus(); const i = def.value.lastIndexOf('XX-XX-XX'); def.setSelectionRange(i, i + 8);
      def.dispatchEvent(new Event('change', { bubbles: true }));
      toast('MEL 번호(XX-XX-XX)를 고쳐 넣으세요. 정비지원이 없는 공항으로 Divert했고 MEL Crew defer 항목일 때만 씁니다.', 6000);
    });
    if ($('mlRef')) $('mlRef').addEventListener('click', openMlogRef);
    const ko = $('mlKo');
    if (ko) ko.addEventListener('input', () => { ml().defectsKo = ko.value; });
    if ($('mlGoogle')) $('mlGoogle').addEventListener('click', () => {
      const t = (ko.value || '').trim();
      if (!t) { toast('한글 결함 내용을 먼저 쓰세요.'); ko.focus(); return; }
      // 사용자가 누를 때만 Google로 보냄. 번역 결과를 복사해 결함 칸에 붙여 넣기
      window.open('https://translate.google.com/?sl=ko&tl=en&op=translate&text=' + encodeURIComponent(t), '_blank', 'noopener');
    });
    const cands = $('mlCands');
    const putLine = text => {
      def.value = (def.value.trim() ? def.value.trim() + '\n' : '') + text;
      ml().defects = def.value;
      def.dispatchEvent(new Event('input', { bubbles: true }));
      refreshMlog(); stashSoon();
      toast('결함 칸에 넣었습니다. 읽어 보고 고치세요.');
    };
    const card = (k, title, body, ok, extra) => `<div class="ml-cand" data-k="${k}"><b>${title}</b><p class="mono ml-cand-t">${body}</p>${extra || ''}${ok ? `<button type="button" class="btn sm pri" data-put="${k}">이 문장 넣기</button>` : ''}</div>`;
    if (cands) cands.addEventListener('click', ev => {
      const b = ev.target.closest('[data-put]');
      if (b) { putLine(cands.querySelector(`[data-k="${b.dataset.put}"] .ml-cand-t`).textContent.trim()); return; }
      if (ev.target.closest('[data-mtget]')) { localStorage.setItem(MT_OK, '1'); $('mlTr').click(); }
    });
    if ($('mlTr')) $('mlTr').addEventListener('click', async () => {
      const t = (ko.value || '').trim(), note = $('mlTrNote');
      if (!t) { toast('한글 결함 내용을 먼저 쓰세요.'); ko.focus(); return; }
      ml().defectsKo = t;
      const r = DF.translate(t);
      const gl = card(0, '정비 용어집', esc(r.text), true, r.complete ? '' : `<p class="help warn-text" style="margin:0 0 6px">바꾸지 못한 말: ${esc(r.rest.join(', '))} — 넣은 뒤 고치세요</p>`);
      const show = mt => { cands.innerHTML = gl + mt; cands.hidden = false; };
      show(card(1, '번역 모델 (기기 안 · 인터넷 없이)', '…', false));
      note.textContent = '두 결과 중 맞는 것을 골라 넣고, 결함 칸에서 고치세요. 번역 모델은 낱말을 빼먹거나 항공 용어를 틀릴 수 있습니다.';
      // 번역 모델: 처음 한 번 약 24MB 내려받기 (허락받은 뒤에만)
      if (!(await mtCached()) && localStorage.getItem(MT_OK) !== '1') {
        show(card(1, '번역 모델 (기기 안 · 인터넷 없이)', '처음 한 번 번역 모델(약 24MB)을 내려받아야 합니다. Wi-Fi에서 권장합니다.<br><button type="button" class="btn sm" data-mtget>내려받고 번역하기</button>', false));
        return;
      }
      show(card(1, '번역 모델 (기기 안 · 인터넷 없이)', (await mtCached()) ? '번역 중…' : '번역 모델 내려받는 중… (약 24MB, 처음 한 번만)', false));
      const seq = (mtSeq = (mtSeq || 0) + 1);
      try {
        const tr = await mtTranslator();
        const res = await tr.translate({ from: 'ko', to: 'en', text: t, html: false, qualityScores: false });
        const out = String(res.target.text || '').toUpperCase().replace(/\.\s*$/, '').trim();
        if (seq === mtSeq) show(card(1, '번역 모델 (기기 안 · 인터넷 없이)', esc(out || '—'), !!out));
      } catch (err) {
        if (seq === mtSeq) show(card(1, '번역 모델', `이 기기에서 번역 모델을 쓰지 못했습니다 (${esc(err.message || err)}). "Google 번역에서 열기"를 쓰세요.`, false));
      }
    });
  }

  /* ===================== 기기 안 번역 모델 (Mozilla Firefox Translations ko→en, bergamot WASM) ===================== */
  const MT_OK = 'logbook-mt-ok', MT_CACHE = 'mt-ko-en-v1';
  const MT_FILES = { model: 'vendor/mt/ko-en/model.koen.intgemm.alphas.bin.gz', lex: 'vendor/mt/ko-en/lex.50.50.koen.s2t.bin.gz', vocab: 'vendor/mt/ko-en/vocab.koen.spm.gz' };
  const absUrl = p => new URL(p, location.href).href;
  let MT = null, mtSeq = 0;
  /** 모델을 이미 이 기기에 내려받았는지 (서비스 워커가 따로 보관) */
  async function mtCached() {
    try { return !!(window.caches && await (await caches.open(MT_CACHE)).match(absUrl(MT_FILES.model))); } catch (e) { return false; }
  }
  /** 번역기 (처음 부를 때만 엔진·모델을 불러옴). 모델 파일은 gzip — 브라우저에서 풂 */
  function mtTranslator() {
    if (MT) return MT;
    MT = (async () => {
      const mod = await import(absUrl('vendor/bergamot/translator.js'));
      class Backing extends mod.TranslatorBacking {
        async loadModelRegistry() {
          return [{ from: 'ko', to: 'en', files: { model: { name: absUrl(MT_FILES.model) }, lex: { name: absUrl(MT_FILES.lex) }, vocab: { name: absUrl(MT_FILES.vocab) } } }];
        }
        async fetch(url) {
          const r = await fetch(url);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          let buf = new Uint8Array(await r.arrayBuffer());
          if (buf[0] === 0x1f && buf[1] === 0x8b) { // 서버가 풀어서 보냈으면 그대로
            if (!window.DecompressionStream) throw new Error('이 브라우저는 압축 풀기를 지원하지 않음');
            buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
          }
          return buf.buffer;
        }
      }
      const opts = { downloadTimeout: 0 };
      return new mod.BatchTranslator(opts, new Backing(opts));
    })();
    MT.catch(() => { MT = null; });
    return MT;
  }

  /** 작성 요령 (FCRM 6.3 요약 — 원문이 우선) */
  function openMlogRef() {
    const codes = Object.entries(CL.DUTY_CODES || {}).filter(([c]) => /^[A-Z]{1,2}$/.test(c)).map(([c, v]) => `<tr><th>${esc(c)}</th><td>${esc(v.label)}</td></tr>`).join('');
    $('mlBody').innerHTML = `
      <p class="help">FCRM 제6장 6.3 Flight and Maintenance Log의 <b>운항승무원 기록 사항</b>을 앱에서 보기 쉽게 요약했습니다. 회사 매뉴얼 원문이 항상 우선합니다. (요약 기준: REV.02 2026.02.25)</p>
      <div class="sec"><h3>① A/C NO. · ② DATE</h3><ul class="list-plain ml-ref">
        <li>A/C NO.: 항공기 등록번호.</li>
        <li>DATE: 운항 일자 <b>UTC</b>, 일·월·년 순 — 일·년은 숫자, 월은 영문 3글자 (예: <span class="mono">01APR05</span>).</li>
        <li>①②는 그 장을 처음 쓰는 운항승무원 또는 정비사가 적습니다.</li>
        <li>국내선은 한 장에 4 Leg까지. 그보다 많거나 UTC 날짜가 바뀌면 다음 장에 ①②부터 다시. 국제선은 1 Leg에 1장. DEFECT 칸이 넘칠 때도 다음 장.</li></ul></div>
      <div class="sec"><h3>③ 비행기록</h3><ul class="list-plain ml-ref">
        <li>CREW NAME: 영문 대문자 정자. EMP NO.: 사번. DUTY: 비행 Leg 칸에 비행근무 Code.</li>
        <li>2 Sets 임무는 앞에 2 (2C, 2D, 2F…), 3 Pilots 임무는 앞에 3 (3C, 3D, 3E…).</li>
        <li>같은 편에 기장 2명: PIC는 C, Relief Captain은 D. 시험비행: 좌측석 기장 SC, 우측석 기장 SD, 부기장 SF. Safety Flight Crew는 C 또는 F.</li></ul>
        <details class="fold-in"><summary>Duty Code 목록</summary><table class="ml-sum">${codes}</table></details></div>
      <div class="sec"><h3>④ 운항기록</h3><ul class="list-plain ml-ref">
        <li>FLT NO.: 편명. ROUTE: FROM·TO를 IATA 3 letter로.</li>
        <li>TYPE: P 자가용 · AW 항공기사용사업 · S 정기 · N 부정기 · B Abort Takeoff · C Air Turn Back · D Divert · R Return to Ramp. 조합해서 적음 (정기편이 Divert하면 <span class="mono">S, D</span>).</li>
        <li>BLOCK TIME: 이륙하려고 처음 움직인 시각부터 비행 후 정지한 시각까지, UTC. ACARS 장착기는 ACARS가 자동 보고한 시각 기준.</li>
        <li>NIGHT TIME: 저녁 시민박명이 끝난 때부터 아침 시민박명이 시작될 때까지.</li>
        <li>INST TIME: 외부 참조점 없이 계기만 보고 비행한 시간 (Autopilot engage 상태 포함).</li></ul></div>
      <div class="sec"><h3>⑤ 연료 · ⑥ 탑재량 · ⑦ CREW</h3><ul class="list-plain ml-ref">
        <li>TTL IN TANK: 출발 시동 직전 전체 탱크 총 연료량 (LBS).</li>
        <li>REMAIN: Ramp In 후 ACARS FLIGHT LOG report에 넣은 FOB. 값이 없거나 오류면 계기 잔류량을 FOB로 report하고 그 값을 적음.</li>
        <li>ACTUAL PAY-LOAD: 그 편 유상 탑재량 (LBS).</li>
        <li>CREW: T/O·L/D를 한 조종사 이름이 적힌 줄 번호 (1~9).</li></ul></div>
      <div class="sec"><h3>⑧ AUTOLAND · ⑨ TRAIN</h3><ul class="list-plain ml-ref">
        <li>Autoland를 했을 때 RWY(예: 15L)와 S(만족)/U(불만족).</li>
        <li>U이면 결함을 DEFECT 칸에 적고 시설 등급(CAT I/II/III)도 함께.</li>
        <li>만족 기준: FCOM의 Autoland touchdown 범위 안, Center line에서 27 ft 이내, Rollout 기능이 있으면 Rollout도 만족.</li>
        <li>TRAIN — DT: T/O·L/D를 한 피훈련 조종사의 줄 번호. T/L: Touch down 횟수 (Touch &amp; Go 포함).</li></ul></div>
      <div class="sec"><h3>⑩ DEFECT and WORK ORDER</h3><ul class="list-plain ml-ref">
        <li>기체의 비정상 작동·결함·의심 사항. 객실 결함은 객실승무원이 객실일지에.</li>
        <li>ITEM: 숫자 순. LEG: 발견된 편. ATA CODE: 정비사가 적음. DEFECT: 영문 대문자로 구체적으로. ENTERED BY: PIC가 직접 적으면 비움.</li>
        <li>정비지원이 없는 공항으로 Divert했고 결함이 MEL상 Crew defer 가능하면: 결함 내역과 <span class="mono">${esc(CREW_DEFER)}</span>을 적고 비행 → 목적지에서 정비사가 수정 또는 Defer. Crew defer 항목이 아니면 PIC가 조치할 수 없음.</li></ul></div>
      <div class="sec"><h3>⑪ PILOT IN COMMAND</h3><ul class="list-plain ml-ref">
        <li>항공기 인수 서명: 감항성·연료·Servicing 이상 없음을 확인하고 이름을 정자로 (한글 또는 영문).</li>
        <li>출발 PIC는 비행 전 항공기 상태와 정비일지를 검토한 뒤 <b>이전 Leg 페이지</b>의 PILOT IN COMMAND 칸에 서명. Green Copy는 정비사(없으면 지점)가 절취해 1개월 보관.</li></ul></div>
      <div class="sec"><h3>Log 절취·제출 (6.3.1.3)</h3><ul class="list-plain ml-ref">
        <li>모기지 도착 후 다 쓴 Log의 <b>White Copy</b>를 절취해 운항본부에 제출 (3년 보관). White Copy의 PIC 서명은 꼭 필요하지 않음.</li></ul></div>
      <div class="sec"><h3>정비사 기록 칸 (6.3.1.2) — 인수 때 볼 곳</h3><ul class="list-plain ml-ref">
        <li>AIRWORTHINESS RELEASED: CHECK(PR/PO 또는 TR), EDTO(EDTO / Non-EDTO / N/A), AUTOLAND(NORMAL / DOWN-GRADE), RVSM(YES / NO), 점검 일시(UTC)·Station·정비사 서명·License No.</li>
        <li>FUEL SERVICE의 TTL TANK는 보통 PIC가 인수할 때의 총 연료량과 같아야 함.</li>
        <li>ACTION TAKEN: 결함 조치 내용, Defer No.·CAT, 작업 Station·일자(UTC)·서명.</li></ul></div>`;
    $('mlDlg').showModal();
  }

  /** "OZ731" → ['OZ', '731'], "731" → ['', '731'] */
  const splitFlightId = f => {
    const t = String(f || '').toUpperCase().replace(/\s+/g, '');
    const m = /^([A-Z]{3}|[A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(t) || /^([A-Z]{2,3})(\d{0,4}[A-Z]?)$/.exec(t);
    return m && !/^\d+$/.test(m[1]) ? [m[1], m[2]] : ['', t];
  };
  function flightIdInputs(e) {
    const [code, num] = splitFlightId(e.flightNumber);
    return `<span class="m-fid"><input class="m-in m-code" id="fnCode" value="${esc(code || airlineFor(e.logDate || todayIn(S.settings.tz)))}" maxlength="3" placeholder="KE" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="호출부호 (항공사 코드)">`
      + `<input class="m-in m-num" id="fnNum" value="${esc(num)}" maxlength="6" placeholder="731" inputmode="numeric" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="편명 숫자"></span>`;
  }

  /**
   * 야간 칸 아래 설명: "야간 08:22Z부터 (한국 17:22) · 도착까지" 처럼 그 비행에서 야간이 시작·끝난 시각.
   * 비행기 위치의 태양 고도로 판정하므로 출발·도착 공항의 해 지는 시각과 다를 수 있음
   */
  function nightNote(e) {
    const o = airports.get(e.origin), d = airports.get(e.destination);
    if (e.out == null || e.in == null || !o || !d) return '';
    const r = L.nightTime(e, o, d, S.settings.night || 'civil');
    const z = ms => L.zulu(ms).replace(/(\d\d)(\d\d)/, '$1:$2') + 'Z';
    const k = ms => { const t = new Date(ms + 9 * 3600000); return `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`; };
    const rule = S.settings.night === 'sunset' ? '일몰~일출' : '해 −6° 시민박명';
    const manual = e.nightManual ? ` · 지금 칸은 직접 넣은 값 (계산 ${L.hmm(r.minutes)})` : '';
    if (!r.spans.length) return `야간 없음 (${rule} 기준)${manual}`;
    if (r.minutes >= Math.round((e.in - e.out) / MIN)) return `전 구간 야간 (${rule} 기준)${manual}`;
    const parts = r.spans.map(x => {
      const a = x.from <= e.out ? '출발부터' : `${z(x.from)}(한국 ${k(x.from)})부터`;
      const b = x.to >= e.in ? '도착까지' : `${z(x.to)}(한국 ${k(x.to)})까지`;
      return `${a} ${b}`;
    });
    return `야간 ${parts.join(', ')} · ${rule} 기준, 비행기 위치에서 판정${manual}`;
  }

  function bindEditor() {
    const body = $('edBody'), e = D.e;
    const fc = $('fnCode'), fnum = $('fnNum');
    const setFlightId = () => { e.flightNumber = (fc.value.trim() + fnum.value.trim()).toUpperCase().replace(/\s+/g, ''); refreshComputed(); };
    if (fc && fnum) {
      fc.addEventListener('input', () => { D.codeTouched = true; setFlightId(); });
      fnum.addEventListener('input', () => {
        // 편명 칸에 "OZ731"처럼 통째로 넣으면 호출부호 칸으로 나눔
        const [c, n] = splitFlightId(fnum.value);
        if (c) { fc.value = c; fnum.value = n; D.codeTouched = true; }
        setFlightId();
      });
    }
    body.querySelectorAll('[data-f]').forEach(el => el.addEventListener('input', () => {
      const f = el.dataset.f;
      e[f] = ['flightNumber', 'aircraftType', 'registration', 'irregular'].includes(f) && !e.isSimulator ? el.value.toUpperCase().trim() : el.value;
      if (f === 'aircraftType') D.typeTouched = true;
      if (f === 'flightNumber' || f === 'logDate') refreshComputed();
    }));
    body.querySelectorAll('[data-n]').forEach(el => el.addEventListener('input', () => { e[el.dataset.n] = Math.max(0, parseInt(el.value, 10) || 0); }));
    body.querySelectorAll('[data-apt]').forEach(el => el.addEventListener('change', () => {
      const code = el.value.trim().toUpperCase(), a = airports.get(code);
      e[el.dataset.apt] = a ? a.icao : code;
      el.value = a ? (a.iata || a.icao) : code;
      recalcDraft(); refreshComputed();
    }));
    body.querySelectorAll('[data-t]').forEach(el => el.addEventListener('input', () => {
      el.value = el.value.replace(/\D/g, '').slice(0, 4);
      D.hhmm[el.dataset.t] = el.value;
      recalcDraft(); refreshComputed();
      if (el.value.length === 4) { // 다음 칸으로
        const order = ['out', 'off', 'on', 'in'], i = order.indexOf(el.dataset.t);
        if (i < 3) body.querySelector(`[data-t="${order[i + 1]}"]`).focus();
      }
    }));
    if ($('apCount')) $('apCount').addEventListener('change', ev => { e.approaches = +ev.target.value; D.apTouched = true; });
    if ($('apType')) $('apType').addEventListener('change', ev => { e.approachType = ev.target.value; D.apTouched = true; });
    if ($('saveTemp')) $('saveTemp').addEventListener('click', stashTemp);
    bindMlog();
    bindCrew(); renderCrew();
    if ($('savePlan')) $('savePlan').addEventListener('click', () => savePlanned().catch(err => toast('저장 실패: ' + err.message, 6000)));
    const fnSel = $('fnSel');
    if (fnSel) fnSel.addEventListener('change', () => {
      e.fn = fnSel.value; D.fnTouched = true;
      const auto = e.fn === 'RELIEF' ? 'crz' : e.fn === 'OBS' ? 'obs' : (['crz', 'obs'].includes(D.role) ? null : D.role);
      if (auto !== D.role) { D.role = auto; body.querySelectorAll('[data-role]').forEach(x => x.setAttribute('aria-pressed', x.dataset.role === auto)); }
      recalcDraft(); refreshComputed();
    });
    body.querySelectorAll('[data-chk]').forEach(el => el.addEventListener('change', () => { e[el.dataset.chk] = el.checked; recalcDraft(); refreshComputed(); }));
    if ($('dpSel')) $('dpSel').addEventListener('change', ev => {
      D.dutyTouched = true; D.patTouched = true;
      setPattern(ev.target.value); // 직접 고른 코드·다른 조종사 코드도 앞자리만 바꿔 줌
      syncCrewNames(e); renderCrew(); refreshComputed();
    });
    if ($('dcSel')) $('dcSel').addEventListener('change', ev => {
      D.dutyTouched = true; D.dutyManual = !!ev.target.value;
      e.dutyCode = ev.target.value || autoDutyCode(e, D.dutyPat);
      if (L.fnOf(e) === 'OBS' && REAR_BASES.includes(e.dutyCode)) { e.rearDuty = e.dutyCode; D.dutyManual = false; }
      refreshComputed(); renderCrew();
    });
    const od = $('outDate');
    if (od) od.addEventListener('change', () => {
      D.outDate = od.value; recalcDraft();
      // 호출부호를 직접 고치지 않았으면 날짜에 맞게 (예 12/17 전 OZ, 그날부터 KE)
      if (fc && !D.codeTouched) { const c = airlineFor(e.logDate || od.value); if (fc.value !== c) { fc.value = c; e.flightNumber = (c + fnum.value.trim()).toUpperCase(); } }
      refreshComputed();
    });
    body.querySelectorAll('[data-role]').forEach(b => b.addEventListener('click', () => {
      D.role = b.dataset.role;
      const r = ROLES.find(x => x[0] === D.role);
      if (r[4]) e.fn = r[4]; // CRZ → 순항 교대, Observer → 옵저버
      else if (['RELIEF', 'OBS'].includes(L.fnOf(e))) { const c = L.careerAt(S.settings.careers, e.logDate || todayIn(S.settings.tz)); e.fn = c ? c.fn : 'PIC'; }
      D.fnTouched = true;
      if ($('fnSel')) $('fnSel').value = L.fnOf(e);
      // 계기 접근: 직접 고치지 않았으면 착륙한 조종사(PF·착륙만)만 1회, PM·이륙만·CRZ·Observer는 0
      if (!D.apTouched && (D.isNew || D.fromPlan)) {
        e.approaches = r[3] ? 1 : 0;
        if (r[3] && !e.approachType) e.approachType = 'ILS';
        if ($('apCount')) $('apCount').value = String(e.approaches);
      }
      body.querySelectorAll('[data-role]').forEach(x => x.setAttribute('aria-pressed', x === b));
      $('role').classList.remove('need');
      const why = body.querySelector('.why'); if (why) why.remove();
      recalcDraft();
      if (!D.toldTouched) { const t = defaultTOLD(e); e.crewTO = t.to; e.crewLD = t.ld; }
      refreshComputed(); renderCrew();
    }));
    const durField = (id, key, manualKey, autoBtn) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => {
        const v = L.parseHMM(el.value);
        if (v == null) { el.value = L.hmm(e[key]); return; }
        e[key] = v; e[manualKey] = true; refreshComputed();
      });
      $(autoBtn).addEventListener('click', () => { e[manualKey] = false; recalcDraft(); refreshComputed(); });
    };
    durField('nightIn', 'night', 'nightManual', 'nightAuto');
    durField('instIn', 'instrument', 'instrumentManual', 'instAuto');
    durField('ifrIn', 'ifr', 'ifrManual', 'ifrAuto');
    $('flightIn').addEventListener('change', ev => {
      const v = L.parseHMM(ev.target.value);
      if (v == null && ev.target.value.trim()) { ev.target.value = e.flight ? L.hmm(e.flight) : ''; return; }
      e.flight = v || 0;
      recalcDraft(); refreshComputed();
    });
    const simTime = $('simTime');
    if (simTime) simTime.addEventListener('change', () => { const v = L.parseHMM(simTime.value); if (v != null) e.block = v; simTime.value = L.hmm(e.block); });
    const del = $('edDelete');
    if (del) del.addEventListener('click', deleteDraft);
    if ($('rescan')) $('rescan').addEventListener('click', rescanSaved);
    if ($('copyDiag')) $('copyDiag').addEventListener('click', copyDiag);
    const ph = $('edPhoto');
    if (ph) ph.addEventListener('click', () => { $('photoBig').src = D.photoUrl; $('photoDlg').showModal(); });
  }

  /** Duty Code 칸: 자동이면 역할·패턴이 바뀔 때마다 다시 정함 (회사 로그에서 온 기록은 손대기 전까지 회사 코드 그대로) */
  function refreshDuty() {
    const e = D.e, sel = $('dcSel');
    if (!sel || e.isSimulator) return;
    const auto = autoDutyCode(e, D.dutyPat);
    const keep = e.source === 'companylog' && !D.dutyTouched && !D.fnTouched;
    if (!keep && !D.dutyManual) e.dutyCode = auto;
    const cur = keDuty(e);
    const opts = L.fnOf(e) === 'OBS' ? REAR_BASES.slice() : D.dutyPat === 'S' ? ['SC', 'SD', 'SF'] : COCKPIT_BASES.map(b => withPattern(b, D.dutyPat));
    if (cur && !opts.includes(cur)) opts.unshift(cur);
    const manual = D.dutyManual || keep;
    sel.innerHTML = `<option value=""${manual ? '' : ' selected'}>자동 · ${esc(auto || '—')}</option>` +
      opts.map(c => { const info = CL.DUTY_CODES && CL.DUTY_CODES[splitDutyCode(c)[1]]; return `<option value="${esc(c)}"${manual && c === cur ? ' selected' : ''}>${esc(c)}${info ? ' — ' + esc(info.label.split(' — ')[0]) : ''}</option>`; }).join('');
  }

  function refreshComputed() {
    const moved = D.e.pilots && !D.e.isSimulator && syncMyRow(D.e);
    refreshDuty();
    if (moved) renderCrew();
    const md = document.querySelector('.crew-row.me span.crew-duty'); if (md) md.textContent = keDuty(D.e) || '—';
    if (D.e.pilots && !D.e.isSimulator) syncCrewNames(D.e);
    refreshMlog();
    if ($('alBox')) { const ld = D.e.landings > 0; $('alBox').hidden = !ld; if (!ld && D.e.autoland) { D.e.autoland = false; $('alBox').querySelector('input').checked = false; } }
    const e = D.e;
    if (!e.isSimulator) {
      for (const k of ['out', 'off', 'on', 'in']) {
        const w = document.querySelector(`[data-when="${k}"]`);
        if (w) w.textContent = e[k] != null ? whenText(e[k]) : '';
      }
      $('logDateShow').textContent = e.logDate ? e.logDate.replace(/-/g, '/') : '—';
      $('cBlock').textContent = e.out != null && e.in != null ? L.hmm(e.block) : '—';
      // OFF·ON이 있으면 그 차이, 없으면 비행시간(T/S)을 직접 넣거나 회사 로그 값을 그대로 씀
      const hasOffOn = e.off != null && e.on != null, flIn = $('flightIn');
      $('cFlight').hidden = !hasOffOn;
      flIn.hidden = hasOffOn;
      $('cFlight').textContent = hasOffOn ? L.hmm(e.flight) : '';
      if (!hasOffOn && document.activeElement !== flIn) flIn.value = e.flight ? L.hmm(e.flight) : '';
      $('flightNote').textContent = hasOffOn ? '' : 'T/S (OFF·ON 없이 직접)';
      const ni = $('nightIn'), ii = $('instIn'), fi = $('ifrIn');
      if (document.activeElement !== ni) ni.value = L.hmm(e.night);
      $('nightNote').textContent = nightNote(e);
      if (document.activeElement !== ii) ii.value = L.hmm(e.instrument);
      if (document.activeElement !== fi) fi.value = L.hmm(e.ifr != null ? e.ifr : e.block);
      $('ifrAuto').hidden = !e.ifrManual;
      if ($('picNameBox')) $('picNameBox').hidden = L.fnOf(e) === 'PIC' || L.fnOf(e) === 'OBS';
      for (const f of ['aircraftType', 'registration']) {
        const el = document.querySelector(`[data-f="${f}"]`);
        if (el && document.activeElement !== el && el.value !== (e[f] || '')) el.value = e[f] || '';
      }
      if ($('fnSel').value !== L.fnOf(e)) $('fnSel').value = L.fnOf(e);
      $('nightAuto').hidden = !e.nightManual;
      $('instAuto').hidden = !e.instrumentManual;
      for (const f of ['origin', 'destination']) {
        const n = document.querySelector(`[data-apt-name="${f}"]`), a = airports.get(e[f]);
        if (n) n.textContent = a ? (f === 'origin' ? a.icao + '/' : a.icao) : (e[f] ? '목록에 없음' : '');
      }
      const miss = missingFields(), probs = timeProblems();
      const o = airports.get(e.origin), d = airports.get(e.destination);
      document.querySelectorAll('.mcdu .m-t').forEach(x => x.classList.toggle('bad', probs.length > 0));
      $('calcHelp').textContent = miss.length ? '저장하려면: ' + miss.join(', ')
        : probs.length ? '⚠ 시각을 확인하세요: ' + probs.join(' · ')
        : (!o || !d) ? '공항 좌표가 없어 야간 시간을 계산하지 못했습니다. 설정 › 공항에서 추가하거나 직접 입력하세요.'
          : `야간은 ${S.settings.night === 'sunset' ? '일몰~일출' : '시민박명(−6°)'} 기준으로 항로를 따라 1분 단위로 계산합니다. 직접 고치면 그 값이 유지됩니다.`;
      $('calcHelp').style.color = probs.length ? 'var(--bad)' : miss.length ? 'var(--warn)' : '';
    }
    const missing = missingFields();
    $('edSave').disabled = missing.length > 0;
    if (missing.includes('T/O·L/D')) { const m = document.querySelector('details.edmore'); if (m) m.open = true; } // 접혀 있으면 펼쳐서 보이게
  }

  async function saveDraft() {
    recalcDraft();
    if (missingFields().length) return;
    const e = D.e, now = Date.now();
    const probs = timeProblems();
    if (probs.length && !confirm('시각이 이상합니다:\n\n• ' + probs.join('\n• ') + '\n\n그래도 저장할까요?')) return;
    if (!e.isSimulator) { e.flightNumber = D.codeTouched ? e.flightNumber.toUpperCase() : normFlight(e.flightNumber, e.logDate); e.registration = normReg(e.registration); } // 직접 고른 호출부호는 그대로
    let target = e;
    if (D.isNew && !e.isSimulator) {
      const dup = live().find(x => x.id !== e.id && !x.isSimulator && x.logDate === e.logDate && x.flightNumber === e.flightNumber);
      if (dup && confirm(`${e.logDate} ${e.flightNumber} 기록이 이미 있습니다.\n\n[확인] 기존 기록을 이 내용으로 업데이트\n[취소] 새 기록으로 따로 추가`)) {
        target = Object.assign({}, e, { id: dup.id, createdAt: dup.createdAt, registration: e.registration || dup.registration, hasPhoto: dup.hasPhoto });
      }
    }
    target.updatedAt = now;
    target.planned = false;
    if (D.photo) {
      await DB.putPhoto(target.id, D.photo).catch(() => {});
      target.hasPhoto = true;
    }
    await DB.putEntry(target);
    const i = S.entries.findIndex(x => x.id === target.id);
    if (i >= 0) S.entries[i] = target; else S.entries.push(target);
    clearStash(); clearTimeout(stashTimer);
    closeEditor();
    render();
    toast(D && (D.isNew || D.fromPlan) ? '저장했습니다.' : '고쳤습니다.');
    markDirty();
  }

  async function deleteDraft() {
    if (!confirm('이 기록을 삭제할까요?')) return;
    const e = Object.assign({}, D.e, { deleted: true, updatedAt: Date.now() }); // 다른 기기에도 삭제가 전달되도록 표시만 남김
    clearStash(); clearTimeout(stashTimer);
    await DB.putEntry(e);
    await DB.deletePhoto(e.id).catch(() => {});
    const i = S.entries.findIndex(x => x.id === e.id);
    if (i >= 0) S.entries[i] = e;
    closeEditor();
    render();
    toast('삭제했습니다.');
    markDirty();
  }

  function closeEditor() {
    const dlg = $('ed');
    if (dlg.open) dlg.close();
  }
  $('ed').addEventListener('close', () => { if (D && D.photoUrl) URL.revokeObjectURL(D.photoUrl); });
  $('edCancel').addEventListener('click', () => {
    if (D && D.dirty) {
      // 고친 내용이 있으면: [확인] 임시저장하고 닫기 · [취소] 버리고 닫기
      if (confirm('저장하지 않은 내용이 있습니다.\n\n[확인] 임시저장하고 닫기 (로그북 탭에서 이어서 쓰기)\n[취소] 버리고 닫기')) { stashTemp(); return; }
      clearStash();
    } else if (D && D.isNew && D.notes.length && !confirm('스캔한 내용을 저장하지 않고 닫을까요?')) return;
    else if (D && D.isNew && D.notes.length) clearStash();
    closeEditor();
    render();
  });
  /** 임시저장 버튼: 지금 내용을 이 기기에 보관하고 닫음 */
  function stashTemp() {
    if (!D) return;
    D.dirty = true; clearTimeout(stashTimer); writeStash();
    closeEditor(); render();
    toast('임시저장했습니다. 로그북 탭 맨 위 "이어서 쓰기"로 계속할 수 있습니다.', 4000);
  }
  $('edSave').addEventListener('click', () => saveDraft().catch(err => toast('저장 실패: ' + err.message, 6000)));
  $('photoClose').addEventListener('click', () => $('photoDlg').close());
  $('mlClose').addEventListener('click', () => $('mlDlg').close());
  // + 메뉴: 하나 고르면 닫고, 바깥을 누르면 닫음
  const addMenu = $('addMenu');
  addMenu.querySelectorAll('.mi').forEach(el => el.addEventListener('click', () => setTimeout(() => { addMenu.open = false; }, 0)));
  document.addEventListener('click', ev => { if (addMenu.open && !addMenu.contains(ev.target)) addMenu.open = false; });
  $('addManual').addEventListener('click', () => { D = newFlightDraft(); openEditor(); });
  $('addSim').addEventListener('click', () => {
    const c = L.careerAt(S.settings.careers, todayIn(S.settings.tz));
    D = draftFrom(L.newEntry({ isSimulator: true, aircraftType: (c && c.aircraftType) || S.settings.defaultType, logDate: todayIn(S.settings.tz), fstdType: 'FFS', fn: c ? c.fn : 'PIC' }), { isNew: true, role: 'pm' });
    openEditor();
  });

  /* ===================== 스캔 ===================== */

  async function shrinkPhoto(file) {
    try {
      const url = URL.createObjectURL(file);
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      URL.revokeObjectURL(url);
      const s = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.72));
    } catch (e) { return null; }
  }

  /** 사진 → 화면 값 → 편집 초안에 반영. captured: 촬영 시각(ms) 또는 null */
  async function runScan(blob, captured, reliable) {
    const res = await OCR.scan(blob, { airports, onStep: t => busy(true, t) });
    const r = res.reading;
    if (!r.isOOOIPage && r.out == null) return null;
    const ref = L.referenceTime(r, captured || Date.now(), !!reliable);
    const t = L.resolveTimes(r, ref);
    if (D.fromPlan) {
      // 스케줄에서 온 편명·구간을 믿고, 화면과 다르면 알려 줌
      const diff = [];
      if (r.flightID && r.flightID !== D.e.flightNumber) diff.push(`편명 ${r.flightID}`);
      if (r.origin && r.origin !== D.e.origin) diff.push(`출발 ${r.origin}`);
      if (r.destination && r.destination !== D.e.destination) diff.push(`도착 ${r.destination}`);
      Object.assign(D.e, { out: t.out, off: t.off, on: t.on, in: t.in, source: 'schedule+scan', scanRaw: r.raw });
      if (diff.length) r.notes.push({ field: 'flightID', kind: 'mismatch', message: `화면 값(${diff.join(', ')})이 스케줄과 다릅니다. 스케줄 값을 유지했습니다.` });
    } else {
      Object.assign(D.e, { flightNumber: r.flightID || D.e.flightNumber || '', origin: r.origin || D.e.origin || '', destination: r.destination || D.e.destination || '',
        out: t.out, off: t.off, on: t.on, in: t.in, source: 'scan', scanRaw: r.raw });
    }
    D.outDate = t.out != null ? utcDate(t.out) : D.outDate;
    D.hhmm = { out: t.out != null ? L.zulu(t.out) : '', off: t.off != null ? L.zulu(t.off) : '', on: t.on != null ? L.zulu(t.on) : '', in: t.in != null ? L.zulu(t.in) : '' };
    D.notes = r.notes;
    D.screen = { block: r.block, flight: r.flight };
    D.diag = { app: window.LOGBOOK_VERSION, ua: navigator.userAgent, passes: res.passes, confident: r.confident, raw: r.raw, notes: r.notes.map(n => n.kind + ': ' + n.message), sets: res.sets };
    recalcDraft();
    return r;
  }

  $('scanFile').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    busy(true, '사진 준비 중…');
    try {
      const exif = await OCR.captureTime(file);
      const fresh = Math.abs(Date.now() - (file.lastModified || 0)) < 10 * 60000;
      const captured = exif || (fresh ? file.lastModified : null);
      D = newFlightDraft();
      const r = await runScan(file, captured, !!captured);
      if (!r) {
        busy(false);
        toast('OOOI 화면(AOC OOOI STATUS 또는 FLIGHT LOG)을 찾지 못했습니다. 화면이 잘 보이게 다시 찍어 주세요.', 6000);
        return;
      }
      // 스케줄에서 가져온 예정 비행이 있으면 거기에 시각을 채움 (역할·기장 이름·승무원 유지)
      const plan = LS.matchPlanned(S.entries, D.e.flightNumber, D.e.out);
      if (plan) {
        const scanned = D;
        D = planDraft(plan);
        Object.assign(D, { notes: scanned.notes, screen: scanned.screen, diag: scanned.diag, outDate: scanned.outDate, hhmm: scanned.hhmm });
        Object.assign(D.e, { source: 'schedule+scan', scanRaw: scanned.e.scanRaw });
        if (scanned.e.flightNumber && scanned.e.flightNumber !== plan.flightNumber) D.notes.push({ field: 'flightID', kind: 'mismatch', message: `화면 편명 ${scanned.e.flightNumber} → 스케줄의 ${plan.flightNumber} 예정 비행에 넣었습니다. 맞는지 확인하세요.` });
        recalcDraft();
        toast(`${plan.logDate.slice(5).replace('-', '/')} ${plan.flightNumber} 예정 비행에 연결했습니다.`, 4000);
      }
      D.photo = await shrinkPhoto(file);
      if (D.photo) D.photoUrl = URL.createObjectURL(D.photo);
      busy(false);
      openEditor();
    } catch (err) {
      busy(false);
      toast('글자 인식 실패: ' + (err && err.message || err), 7000);
    }
  });

  $('scanInto').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file || !D) return;
    busy(true, '사진 준비 중…');
    try {
      const exif = await OCR.captureTime(file);
      const fresh = Math.abs(Date.now() - (file.lastModified || 0)) < 10 * 60000;
      const captured = exif || (fresh ? file.lastModified : null) || (D.e.schedIn != null ? D.e.schedIn + 3600e3 : null);
      const r = await runScan(file, captured, true);
      if (!r) { busy(false); return toast('OOOI 화면을 찾지 못했습니다. 다시 찍어 주세요.', 5000); }
      D.photo = await shrinkPhoto(file);
      if (D.photo) D.photoUrl = URL.createObjectURL(D.photo);
      busy(false);
      openEditor();
    } catch (err) {
      busy(false);
      toast('글자 인식 실패: ' + (err && err.message || err), 7000);
    }
  });

  /** 저장된 사진으로 다시 읽기 (기존 기록 고칠 때) */
  async function rescanSaved() {
    try {
      const blob = await DB.getPhoto(D.e.id);
      if (!blob) return toast('이 기록에는 사진이 없습니다.');
      busy(true, '다시 읽는 중…');
      const anchor = D.e.in != null ? D.e.in + 3 * 3600e3 : Date.now();
      const r = await runScan(blob, anchor, true);
      busy(false);
      if (!r) return toast('OOOI 화면을 찾지 못했습니다.');
      openEditor();
      toast('다시 읽었습니다. 값을 확인하고 저장하세요.');
    } catch (err) {
      busy(false);
      toast('다시 읽기 실패: ' + err.message, 6000);
    }
  }

  async function copyDiag() {
    const text = JSON.stringify(D.diag);
    try { await navigator.clipboard.writeText(text); toast('인식 결과를 복사했습니다. 대화창에 붙여 넣어 보내 주세요.', 5000); }
    catch (e) { downloadFile(text, 'ocr-result.json', 'application/json'); toast('인식 결과 파일을 내려받았습니다.'); }
  }

  /* ===================== 회사 Flight Log 사진 가져오기 ===================== */

  let CLS = null; // { rows, summary, carry, edgeWarning }

  $('clFile').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name || '');
    busy(true, isPdf ? 'PDF 여는 중…' : '사진 준비 중…');
    try {
      let r;
      if (isPdf) {
        const lines = await readPdfLines(file);
        r = CL.isKeReport(lines) ? CL.parseKeReport(lines, { airports }) : CL.parsePdfLog(lines, { airports });
        busy(false);
        if (!r.rows.length) return toast(lines.length < 5 ? '글자가 들어 있지 않은(스캔한) PDF입니다. 화면을 사진으로 찍어 가져오세요.' : '이 PDF에서 회사 Flight Log 표를 찾지 못했습니다.', 7000);
      } else {
        const { lines } = await OCR.scanPaper(file, { onStep: t => busy(true, t) });
        // 사진 오독 공항을 고를 때 쓰는 '자주 간 공항' (IATA → 횟수)
        const freq = new Map();
        for (const e of S.entries) if (!e.deleted && !e.isSimulator) for (const c of [e.origin, e.destination]) { const a = airports.get(c); if (a && a.iata) freq.set(a.iata, (freq.get(a.iata) || 0) + 1); }
        r = CL.parseCompanyLog(lines, { airports, freq });
        busy(false);
        if (!r.rows.length) return toast('회사 Flight Log 표를 찾지 못했습니다. 표 전체가 반듯하게 나오도록 다시 찍어 주세요.', 7000);
      }
      CL.resolveDuty(r.rows, S.settings.dutyMap);
      CLS = Object.assign(r, { carry: CL.carryFromSummary(r.summary, r.rows) });
      openCompanyReview();
    } catch (err) {
      busy(false);
      toast('읽기 실패: ' + (err && err.message || err), 7000);
    }
  });

  /**
   * 회사 누계(AFLIS)를 이월 누계로: 회사가 주는 칸(총·기장·야간·계기·기종)은 회사 숫자,
   * 나머지 나눔(PICUS·교대·Dual·착륙 등)은 그 날까지의 기록으로 채우고 부기장 = 총 − 나머지
   */
  function companyCarry(snap) {
    const rec = L.totalsFull(S.entries, null, { through: snap.asOf }, ctx());
    const c = {};
    L.TOTAL_FIELDS.forEach(([k]) => { c[k] = rec[k] || 0; });
    Object.assign(c, { total: snap.total, multiPilot: snap.total, ifr: snap.total, pic: snap.pic || 0, night: snap.night || 0, instrument: snap.instrument || 0,
      typeName: snap.typeName || 'A320', typeTotal: snap.typeTotal || 0, typePic: snap.typePic || 0, asOf: snap.asOf });
    c.sic = Math.max(0, c.total - c.pic - c.picus - c.relief - c.dual);
    c.xc = Math.min(c.xc, c.total); c.instructor = Math.min(c.instructor, c.pic); c.examiner = Math.min(c.examiner, c.total);
    // 회사 양식의 T/S 칸(이전 페이지까지)용: 그 날까지 기록의 T/S 합
    c.airborne = S.entries.filter(e => !e.deleted && !e.planned && !e.isSimulator && L.fnOf(e) !== 'OBS' && e.logDate <= snap.asOf).reduce((a, e) => a + (e.flight || 0), 0);
    c.basis = 'company';
    return c;
  }

  /**
   * Check(SIM)·T/O & L/D 훈련(SIMULATOR) → 시뮬레이터 기록. 날짜마다 하나, id는 'sim-날짜'라 기기끼리 겹치지 않음.
   * 회사 누계(AFLIS)의 최근 90일 SIM 이착륙 수를 그 기간 SIM 날짜에 나눠 넣음. 지운 것은 다시 만들지 않음
   */
  async function ensureSims() {
    const st = S.settings, ids = new Set(S.entries.map(e => e.id));
    const simDates = new Set(S.entries.filter(e => !e.deleted && e.isSimulator).map(e => e.logDate));
    const src = new Map();
    for (const x of st.checks || []) if (x.kind === 'SIM' && /^\d{4}-\d\d-\d\d$/.test(x.date)) src.set(x.date, { date: x.date, title: x.course, note: x.note, sims: x.sims });
    for (const x of st.toTraining || []) if (/SIM/i.test(x.note || '') && /^\d{4}-\d\d-\d\d$/.test(x.date) && !src.has(x.date)) src.set(x.date, { date: x.date, title: x.course || 'T/O & L/D', note: x.note, sims: x.sims });
    const all = [...src.values()].sort((a, b) => a.date.localeCompare(b.date));
    const snap = st.companySnap, rc = snap && snap.recent;
    const since = snap && snap.asOf ? new Date(Date.parse(snap.asOf) - 89 * 86400000).toISOString().slice(0, 10) : null;
    const recent = all.filter(x => since && x.date >= since && x.date <= snap.asOf && x.sims == null);
    const share = (n, i) => Math.floor(n / recent.length) + (i >= recent.length - (n % recent.length) ? 1 : 0); // 나머지는 최근 것에
    const out = [];
    for (const x of all) {
      if (ids.has('sim-' + x.date) || simDates.has(x.date)) continue;
      const i = recent.indexOf(x);
      const n = x.sims != null ? { to: +x.sims, ld: +x.sims, nto: 0, nld: 0 }
        : rc && i >= 0 ? { to: share(rc.to.simDay + rc.to.simNight, i), ld: share(rc.ld.simDay + rc.ld.simNight, i), nto: share(rc.to.simNight, i), nld: share(rc.ld.simNight, i) }
          : { to: 0, ld: 0, nto: 0, nld: 0 };
      out.push(Object.assign(L.newEntry({ isSimulator: true, logDate: x.date, aircraftType: st.defaultType || 'A321', fstdType: 'FFS', flightNumber: x.title,
        takeoffs: n.to, landings: n.ld, nightTakeoffs: n.nto, nightLandings: n.nld, block: 0, remarks: [x.title, x.note].filter(Boolean).join(' · '), source: 'companylog' }),
        { id: 'sim-' + x.date, updatedAt: Date.now() }));
    }
    if (out.length) { await DB.putEntries(out); S.entries.push(...out); markDirty(); }
    return out;
  }

  /** 두 기기에서 같은 스케줄을 가져와 겹친 예정 비행 정리 (지운 표시라 다른 기기에도 전달됨) */
  async function dropDuplicatePlans() {
    const drop = L.duplicatePlanned(S.entries);
    if (!drop.length) return 0;
    const now = Date.now(), gone = drop.map(e => Object.assign({}, e, { deleted: true, updatedAt: now }));
    await DB.putEntries(gone);
    const byId = new Map(gone.map(g => [g.id, g]));
    S.entries = S.entries.map(e => byId.get(e.id) || e);
    markDirty();
    return gone.length;
  }

  /** 이 날부터의 비행은 회사 N/T를 쓰지 않고 실제 야간(항로·태양 고도)으로 — 설정 › 계산 규칙 */
  const realNight = date => !!S.settings.actualNightFrom && !!date && date >= S.settings.actualNightFrom;

  /** 기준일 뒤인데 회사 N/T가 그대로 들어간 기록 → 실제 야간으로 (직접 고친 값은 건드리지 않음) */
  async function recomputeRealNight() {
    const fix = [];
    for (const e of S.entries) {
      if (e.deleted || e.planned || e.isSimulator || e.source !== 'companylog' || !e.nightManual || !realNight(e.logDate) || e.realNight) continue;
      const o = airports.get(e.origin), d = airports.get(e.destination);
      if (!o || !d || e.out == null || e.in == null) continue;
      fix.push(Object.assign({}, e, { night: L.nightTime(e, o, d, S.settings.night || 'civil').minutes, nightManual: false, realNight: true, updatedAt: Date.now() }));
    }
    if (!fix.length) return 0;
    await DB.putEntries(fix);
    const byId = new Map(fix.map(x => [x.id, x]));
    S.entries = S.entries.map(e => byId.get(e.id) || e);
    markDirty();
    return fix.length;
  }

  /** PDF 글자 → 줄 (pdf.js는 처음 쓸 때만 불러옴) */
  async function readPdfLines(file) { return CL.linesFromPdfItems(await readPdfItems(file)); }
  /** PDF 쪽마다 글자 [{str, x, y, w, h}] — 보이는 방향 좌표 */
  async function readPdfItems(file) {
    if (!window.pdfjsLib) await loadScript('vendor/pdfjs/pdf.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      busy(true, `PDF 읽는 중… ${p} / ${doc.numPages}쪽`);
      const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
      // 가로로 돌려 놓은 PDF(대한항공 Flight Log Report)도 읽도록 보이는 방향의 좌표로 바꿈 (y는 위가 큰 값)
      pages.push(tc.items.map(it => { const t = pdfjsLib.Util.transform(vp.transform, it.transform); return { str: it.str, x: t[4], y: vp.height - t[5], w: it.width, h: Math.hypot(t[2], t[3]) || it.height }; }));
    }
    doc.destroy();
    return pages;
  }

  const hm = v => (v == null ? '' : L.hmm(v));
  const FN_SHORT = [['auto', '자동 (앞뒤 비행 따라)'], ['PIC', '기장 PIC'], ['SIC', '부기장 SIC'], ['RELIEF', '순항 교대 CRZ'], ['PICUS', 'PICUS'], ['DUAL', '훈련 Dual'], ['OBS', 'Observer']];
  const md = ms => (ms == null ? '' : `${pad2(new Date(ms).getUTCMonth() + 1)}/${pad2(new Date(ms).getUTCDate())} ${L.zulu(ms).slice(0, 2)}:${L.zulu(ms).slice(2)}`);

  function openCompanyReview() {
    const { rows, summary, carry } = CLS;
    const nWarn = rows.filter(r => !r.ok).length;
    const byDate = new Map();
    for (const e of S.entries) if (!e.deleted && !e.isSimulator) { if (!byDate.has(e.logDate)) byDate.set(e.logDate, []); byDate.get(e.logDate).push(e); }
    const icao = c => { const a = airports.get(c); return a ? a.icao : c; };
    const digits = f => String(f || '').replace(/\D/g, '').replace(/^0+/, '');
    const used = new Set();
    rows.forEach(r => {
      // 같은 날짜(앞뒤 하루까지)에서 편명+구간 → 편명 → 구간 순으로 짝짓기. 기존 기록 하나는 한 줄과만
      const near = [0, -1, 1].flatMap(k => byDate.get(new Date(Date.parse(r.logDate) + k * 86400000).toISOString().slice(0, 10)) || []).filter(e => !used.has(e.id));
      const fl = e => digits(e.flightNumber) && digits(e.flightNumber) === digits(r.flightNumber);
      const rt = e => e.origin === icao(r.origin) && e.destination === icao(r.destination);
      const sameDay = e => e.logDate === r.logDate;
      const timeOk = e => r.out == null || e.out == null || Math.abs(e.out - r.out) < 6 * 3600000;
      const pick = list => list.find(e => fl(e) && rt(e) && timeOk(e)) || list.find(e => fl(e) && sameDay(e)) || list.find(e => rt(e) && sameDay(e) && timeOk(e));
      const ex = pick(near.filter(e => !e.planned)) || null;
      if (ex) used.add(ex.id);
      r.dup = ex; r.plan = ex ? null : pick(near.filter(e => e.planned)) || null;
      if (r.plan) used.add(r.plan.id);
      r.same = ex ? Math.abs((ex.block || 0) - (r.block || 0)) <= 1 && (r.noTS || Math.abs((ex.flight || 0) - (r.flight || 0)) <= 1)
        && (realNight(r.logDate) || Math.abs((ex.night || 0) - (r.night || 0)) <= 1) && Math.abs((ex.instrument || 0) - (r.instrument || 0)) <= 1
        && (ex.takeoffs > 0) === !!r.takeoff && (ex.landings > 0) === !!r.landing && (ex.registration || '') === normReg(r.registration)
        && (!r.fn || L.fnOf(ex) === r.fn) && ex.flightNumber === normFlight(r.flightNumber, r.logDate) : false;
      r.diff = ex && !r.same ? [
        Math.abs((ex.block || 0) - (r.block || 0)) > 1 ? `Block ${hm(ex.block)}→${hm(r.block)}` : '',
        !r.noTS && Math.abs((ex.flight || 0) - (r.flight || 0)) > 1 ? `T/S ${hm(ex.flight)}→${hm(r.flight)}` : '',
        !realNight(r.logDate) && Math.abs((ex.night || 0) - (r.night || 0)) > 1 ? `N/T ${hm(ex.night)}→${hm(r.night)}` : '',
        Math.abs((ex.instrument || 0) - (r.instrument || 0)) > 1 ? `I/T ${hm(ex.instrument)}→${hm(r.instrument)}` : '',
        (ex.takeoffs > 0) !== !!r.takeoff || (ex.landings > 0) !== !!r.landing ? 'T/O·L/D' : '',
        (ex.registration || '') !== normReg(r.registration) ? `HL ${ex.registration || '—'}→${normReg(r.registration)}` : '',
        r.fn && L.fnOf(ex) !== r.fn ? `역할 ${L.fnOf(ex)}→${r.fn}` : '',
        ex.flightNumber !== normFlight(r.flightNumber, r.logDate) ? `편명 ${ex.flightNumber}→${normFlight(r.flightNumber, r.logDate)}` : ''
      ].filter(Boolean).join(', ') : '';
    });
    const photo = !CLS.pdf;
    if (photo) rows.forEach(r => {
      const ex = r.dup;
      if (!ex) return;
      const mins = (a, b) => (a == null || b == null ? 0 : Math.abs(a - b) / 60000);
      r.timeDiff = Math.abs((ex.block || 0) - (r.block || 0)) > 1 || Math.abs((ex.flight || 0) - (r.flight || 0)) > 1 || mins(ex.out, r.out) > 1 || mins(ex.in, r.in) > 1;
      // 사진에서는 시각만 고침: 검산(Duty time = R/I − R/O)을 통과한 줄의 시각이 다를 때만 '고치기'
      r.same = !(r.timeDiff && r.ok);
      if (r.diff) r.diff += r.timeDiff ? (r.ok ? '' : ' (사진 판독이 불확실해 건너뜀)') : ' — 별표·N/T·I/T는 사진 판독이 불확실해 고치지 않음';
    });
    const nDup = rows.filter(r => r.dup).length, nDiff = rows.filter(r => r.dup && !r.same).length;
    // 사진 표 날짜 범위 안의 내 기록 중 사진에서 찾지 못한 것 (지우지 않고 그대로 둠, 알려만 줌)
    const span = rows.map(r => r.logDate).sort();
    const missed = rows.length ? S.entries.filter(e => !e.deleted && !e.planned && !e.isSimulator && e.logDate >= span[0] && e.logDate <= span[span.length - 1] && !used.has(e.id))
      .sort((a, b) => a.logDate.localeCompare(b.logDate)) : [];
    // 사진의 Check·훈련 중 아직 없는 것
    const ckKey = x => x.date + '|' + String(x.kind || '').toUpperCase(), trKey = x => x.date;
    const haveCk = new Set((S.settings.checks || []).map(ckKey)), haveTr = new Set((S.settings.toTraining || []).map(trKey));
    (CLS.checks || []).forEach(x => { x.have = haveCk.has(ckKey(x)); });
    (CLS.training || []).forEach(x => { x.have = haveTr.has(trKey(x)); });
    const actSel = (i, r) => r.dup
      ? `<select data-cl="${i}" data-k="act" aria-label="이미 있는 기록 처리"><option value="update"${r.same ? '' : ' selected'}>고치기</option><option value="skip"${r.same ? ' selected' : ''}>건너뛰기</option><option value="add">따로 추가</option></select>`
      : `<select data-cl="${i}" data-k="act" aria-label="넣기"><option value="add" selected>${r.plan ? '예정→기록' : '넣기'}</option><option value="skip">빼기</option></select>`;
    const extra = (CLS.checks || []).length || (CLS.training || []).length;
    const cell = (i, f, v, w) => `<input type="text" data-cl="${i}" data-k="${f}" value="${esc(v)}" style="width:${w}" autocomplete="off" autocapitalize="characters">`;
    const sane = summary && summary.total != null && !(summary.pic > summary.total) && !(summary.typeTotal > summary.total) && !(summary.night > summary.total);
    const hasCarry = carry && carry.total > 0 && sane && !(!CLS.pdf && S.settings.carry && S.settings.carry.basis === 'company');
    // 줄이 많으면(PDF 전체 경력) 확인이 필요한 줄만 표로 보여 주고 나머지는 기본 처리
    const compact = rows.length > 60;
    const shown = rows.map((r, i) => i).filter(i => !compact || !rows[i].ok || (rows[i].dup && !rows[i].same) || rows[i].plan).slice(0, 300);
    const nSame = rows.filter(r => r.dup && r.same).length, nNew = rows.filter(r => !r.dup).length;
    const sumBlock = rows.reduce((a, r) => a + (r.block || 0), 0);
    const first = rows.map(r => r.logDate).sort()[0], last = rows.map(r => r.logDate).sort().pop();
    // Duty 코드 → 역할
    const codes = new Map();
    rows.forEach(r => { const c = codes.get(r.duty) || { n: 0, from: r.logDate, to: r.logDate }; c.n++; if (r.logDate < c.from) c.from = r.logDate; if (r.logDate > c.to) c.to = r.logDate; codes.set(r.duty, c); });
    const showCodes = [...codes.keys()].some(c => !/^[CF]$/.test(c));
    const dm = S.settings.dutyMap || {};
    const snap = summary && summary.total != null && summary.asOf;
    const zeroCarry = CLS.pdf && carry && carry.total <= 0;
    if (zeroCarry) CLS.carry = { asOf: carry.asOf };
    const hdr = CLS.header, pf = S.settings.profile || {};
    const fillProfile = hdr && !CLS.ke && (!pf.name || !pf.empNo || !pf.nationality);
    $('clBody').innerHTML = `
      <div class="sec"><h3>읽은 결과</h3>
        <p style="margin:0">${CLS.pdf ? `PDF에서 <b>${esc(coDate(first))} ~ ${esc(coDate(last))}</b> 비행 <b>${rows.length}줄</b>(블록 합계 ${hm(sumBlock)})을 읽었습니다. 새 기록 ${nNew}줄${nSame ? ` · 이미 같은 기록 ${nSame}줄(건너뜀)` : ''}.` : `표에서 <b>${rows.length}줄</b>을 읽었습니다.`}${nWarn ? ` <b style="color:var(--warn)">${nWarn}줄은 확인이 필요합니다</b>(노란 줄).` : ' 모두 검산(Duty time = R/I − R/O)을 통과했습니다.'}
          ${nDup ? ` 같은 날짜에 이미 있는 비행 <b>${nDup}줄</b>: ${nDiff ? `값이 다른 ${nDiff}줄은 <b>고치기</b>, ` : ''}같은 줄은 <b>건너뛰기</b>로 골라 두었습니다. 맨 앞 칸에서 고치기 · 건너뛰기 · 따로 추가를 바꿀 수 있습니다.` : ''}</p>
        ${missed.length ? `<p class="why">${esc(coDate(span[0]).slice(5))} ~ ${esc(coDate(span[span.length - 1]).slice(5))} 사이 내 기록 중 <b>${missed.length}편</b>은 ${photo ? '사진에서 읽지 못했습니다' : '회사 로그에 없습니다'}. 지우지 않고 그대로 둡니다: ${missed.slice(0, 12).map(e => esc(coDate(e.logDate).slice(5) + ' ' + e.flightNumber)).join(', ')}${missed.length > 12 ? ' …' : ''}${photo ? '. 사진이 비스듬하면 줄을 놓칩니다 — 회사 PDF가 가장 정확합니다.' : ''}</p>` : ''}
        ${photo && nDup ? '<p class="help" style="margin:4px 0 0">사진으로는 <b>시각(R/O·R/I·Block·T/S)</b>만 고칩니다. 별표(T/O·L/D)·N/T·I/T는 사진 판독이 불확실해 이미 있는 기록 값을 그대로 둡니다.</p>' : ''}
        ${CLS.edgeWarning ? '<p class="why">L/D 칸이 사진 가장자리에 걸려 있어 별표(*)를 놓쳤을 수 있습니다. T/O·L/D 체크를 확인해 주세요. 다음에는 표 전체가 들어오게 찍어 주세요.</p>' : ''}
        <p class="help" style="margin-bottom:6px">${compact ? (shown.length ? `아래 표에는 확인이 필요하거나 이미 있는 기록과 다른 줄 ${shown.length}줄만 나옵니다. 나머지는 그대로 넣습니다.` : '모든 줄을 그대로 넣습니다.') : '칸을 눌러 고칠 수 있습니다.'} 시각은 UTC(R/O·R/I = 회사 로그 그대로), 시간은 시:분.</p>
        <p class="help" style="margin:0">편명 앞자리: ${S.settings.prevAirline && S.settings.airlineSince ? `${esc(coDate(S.settings.airlineSince))} 전 <b>${esc(S.settings.prevAirline)}</b>, 그날부터 <b>${esc(S.settings.airline)}</b>` : `<b>${esc(S.settings.airline)}</b>`} (설정 › 계산 규칙에서 바꿈)</p>
      </div>
      ${showCodes ? `<div class="sec"><h3>Duty 코드 → 역할</h3>
        <p class="help" style="margin:0 0 6px">회사 로그의 Duty 칸 코드를 로그북 역할로 바꿉니다. 뜻은 FOM 13.17 Duty Code(두 글자 코드는 FCRM 6.3)를 따릅니다. 2F·3C처럼 앞의 숫자는 편성(2 Sets·3 Pilots)입니다. <b>자동</b>은 날짜가 가장 가까운 기장·부기장 비행을 따릅니다. 고른 값은 다음에도 씁니다.</p>
        <table class="cl-table" style="min-width:0"><thead><tr><th>코드</th><th>줄 수</th><th>기간</th><th>뜻</th><th>역할</th></tr></thead><tbody>
        ${[...codes].sort((a, b) => b[1].n - a[1].n).map(([c, x]) => `<tr><td class="mono"><b>${esc(c)}</b></td><td class="mono">${x.n}</td><td class="mono">${esc(x.from.slice(0, 4))}${x.to.slice(0, 4) !== x.from.slice(0, 4) ? '~' + esc(x.to.slice(0, 4)) : ''}</td>
          <td style="font-size:12px;max-width:26ch">${CL.dutyInfo(c) ? esc(CL.dutyInfo(c).label) : '<span style="color:var(--warn)">표에 없는 코드 (예전 코드?)</span>'}</td>
          <td><select data-duty="${esc(c)}">${FN_SHORT.map(([k, l]) => `<option value="${k}"${(dm[c] || CL.dutyFn(c) || 'auto') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`).join('')}
        </tbody></table></div>` : ''}
      ${snap ? `<div class="sec"><h3>회사 누계 (AFLIS ${esc(coDate(summary.asOf))})</h3>
        <p style="margin:0 0 6px">Total <b class="mono">${hm(summary.total)}</b> · ${esc('A320')} <b class="mono">${hm(summary.typeTotal)}</b> · CAP <b class="mono">${hm(summary.pic)}</b> · Night <b class="mono">${hm(summary.night)}</b> · Instrument <b class="mono">${hm(summary.instrument)}</b></p>
        <p class="help" style="margin:0">요약 › 회사 로그 형식의 Flight Summary는 이 값에 ${esc(coDate(summary.asOf))} 뒤의 비행을 더해 보여 줍니다.${CLS.pdf && Math.abs(sumBlock - summary.total) > 60 ? ` 회사는 교대·편승 등을 다르게 세므로 표의 블록 합계(${hm(sumBlock)})와 다릅니다. 로그북 누계(ICAO·FAA)는 기록 합계를 씁니다.` : ''}</p>
        ${fillProfile ? `<label style="display:inline-flex;gap:8px;align-items:center;margin-top:6px"><input type="checkbox" id="clProfile" checked style="width:20px;height:20px;min-height:0"> 비어 있는 조종사 정보 채우기 (${esc(hdr.name)} · ${esc(hdr.empNo)} · ${esc(hdr.nationality)})</label>` : ''}
      </div>` : ''}
      ${snap ? `<div class="sec"><h3>로그북 누계 기준</h3>
        <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="clBasis" checked style="width:20px;height:20px;min-height:0;flex:none;margin-top:2px">
          <span><b>회사 누계에 맞추기</b> — ${esc(coDate(summary.asOf))}까지는 회사 숫자(Total ${hm(summary.total)} · CAP ${hm(summary.pic)} · Night ${hm(summary.night)} · Instrument ${hm(summary.instrument)})를 이월 누계로 쓰고, 그 뒤 비행만 기록으로 더합니다.
          그 날까지의 기록은 목록·검색에 남지만 누계와 출력에는 이월 누계로 들어갑니다.</span></label>
      </div>` : ''}
      ${zeroCarry ? `<div class="sec" id="clZeroSec"${snap ? ' hidden' : ''}><h3>이월 누계</h3>
        <p style="margin:0 0 6px">PDF에 첫 비행(${esc(coDate(first))})부터 모두 들어 있으므로 이월 누계는 <b>0</b>(${esc(coDate(carry.asOf))}까지)이면 됩니다.</p>
        <label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="clCarry" checked style="width:20px;height:20px;min-height:0"> 이월 누계를 0으로 맞추기${S.settings.carry && S.settings.carry.total ? ` (지금: ${hm(S.settings.carry.total)}, ${esc(S.settings.carry.asOf || '')}까지)` : ''}</label>
      </div>` : ''}
      ${hasCarry ? `<div class="sec"><h3>이월 누계 (Flight Summary 기준)</h3>
        <p style="margin:0 0 6px">${esc(carry.asOf.replace(/-/g, '/'))}까지: 총 <b class="mono">${hm(carry.total)}</b> · CAP <b class="mono">${hm(carry.pic)}</b> · 야간 <b class="mono">${hm(carry.night)}</b> · 계기 <b class="mono">${hm(carry.instrument)}</b></p>
        <p class="help" style="margin:0 0 6px">표의 누계(총 ${hm(summary.total)})에서 이 표의 비행을 뺀 값입니다. 이 표의 비행은 아래에서 기록으로 들어갑니다.</p>
        <label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="clCarry" ${S.settings.carry && S.settings.carry.total ? '' : 'checked'} style="width:20px;height:20px;min-height:0"> 이월 누계를 이 값으로 바꾸기${S.settings.carry && S.settings.carry.total ? ` (지금: ${hm(S.settings.carry.total)}, ${esc(S.settings.carry.asOf || '')}까지)` : ''}</label>
      </div>` : ''}
      ${shown.length ? `<div style="overflow-x:auto"><table class="cl-table">
        <thead><tr><th>처리</th><th>Date</th><th>FLT</th><th>Route</th><th>HL</th><th>Duty</th><th>R/O (UTC)</th><th>R/I (UTC)</th><th>Block</th><th>T/S</th><th>N/T</th><th>I/T</th><th>T/O</th><th>L/D</th></tr></thead>
        <tbody>${shown.map(i => [rows[i], i]).map(([r, i]) => `
          <tr class="${r.ok ? '' : 'warn'}${r.dup && r.same ? ' dup' : ''}">
            <td>${actSel(i, r)}</td>
            <td class="mono">${esc((compact ? r.logDate.slice(2) : r.logDate.slice(5)).replace(/-/g, '/'))}</td>
            <td>${cell(i, 'flightNumber', r.flightNumber, '7ch')}</td>
            <td>${cell(i, 'route', r.origin + '-' + r.destination, '8ch')}</td>
            <td>${cell(i, 'registration', r.registration, '7ch')}</td>
            <td>${cell(i, 'duty', r.duty, '3ch')}</td>
            <td>${cell(i, 'ro', md(r.out), '12ch')}</td>
            <td>${cell(i, 'ri', md(r.in), '12ch')}</td>
            <td>${cell(i, 'block', hm(r.block), '6ch')}</td>
            <td>${cell(i, 'flight', hm(r.flight), '6ch')}</td>
            <td>${cell(i, 'night', hm(r.night), '6ch')}</td>
            <td>${cell(i, 'instrument', hm(r.instrument), '6ch')}</td>
            <td><input type="checkbox" data-cl="${i}" data-k="takeoff" ${r.takeoff ? 'checked' : ''}></td>
            <td><input type="checkbox" data-cl="${i}" data-k="landing" ${r.landing ? 'checked' : ''}></td>
          </tr>
          ${r.issues.length || r.dup || r.plan ? `<tr class="${r.ok ? '' : 'warn'}"><td></td><td colspan="13" class="iss">${[r.dup ? (r.same ? '이미 같은 기록이 있음' : `이미 있는 기록과 다름: ${r.diff}`) : '', r.plan ? '예정 비행을 이 기록으로 바꿉니다' : ''].concat(r.issues).filter(Boolean).map(esc).join(' · ')}</td></tr>` : ''}`).join('')}
        </tbody></table></div>` : ''}
      ${extra ? `<div class="sec" style="margin-top:12px"><h3>Check 현황 · T/O & L/D 훈련</h3>
        <p class="help" style="margin:0 0 6px">${CLS.pdf ? 'PDF' : '사진'}에서 읽은 줄입니다. 이미 있는 것은 빼 두었습니다. 칸을 눌러 고칠 수 있습니다.</p>
        ${(CLS.checks || []).some(x => x.kind === 'SIM') ? `<p class="help" style="margin:0 0 8px"><span>SIM Check와 SIM 훈련은 <b>시뮬레이터 기록</b>으로도 들어가 90일 이착륙에 셉니다.${summary && summary.recent ? ` 회사 기록의 최근 90일 SIM 이착륙(이륙 ${summary.recent.to.simDay + summary.recent.to.simNight} · 착륙 ${summary.recent.ld.simDay + summary.recent.ld.simNight})을 그 기간의 SIM 날짜에 나눠 넣습니다.` : ''} 시뮬레이터 시간은 모르므로 0:00입니다.</span></p>` : ''}
        <table class="cl-table" style="min-width:0"><thead><tr><th>넣기</th><th>구분</th><th>Date</th><th>Course</th><th>SIM/RTE</th><th>Note</th></tr></thead><tbody>
        ${(CLS.checks || []).map((x, i) => `<tr class="${x.have ? 'dup' : ''}"><td><input type="checkbox" data-ck="${i}" data-k="use" ${x.have ? '' : 'checked'}></td><td>Check</td>
          <td><input type="text" data-ck="${i}" data-k="date" value="${esc(x.date)}" style="width:11ch"></td><td><input type="text" data-ck="${i}" data-k="course" value="${esc(x.course)}" style="width:24ch"></td>
          <td><input type="text" data-ck="${i}" data-k="kind" value="${esc(x.kind)}" style="width:5ch"></td><td><input type="text" data-ck="${i}" data-k="note" value="${esc(x.note)}" style="width:8ch"></td></tr>`).join('')}
        ${(CLS.training || []).map((x, i) => `<tr class="${x.have ? 'dup' : ''}"><td><input type="checkbox" data-tr="${i}" data-k="use" ${x.have ? '' : 'checked'}></td><td>훈련</td>
          <td><input type="text" data-tr="${i}" data-k="date" value="${esc(x.date)}" style="width:11ch"></td><td><input type="text" data-tr="${i}" data-k="course" value="${esc(x.course)}" style="width:24ch"></td>
          <td></td><td><input type="text" data-tr="${i}" data-k="note" value="${esc(x.note)}" style="width:20ch"></td></tr>`).join('')}
        </tbody></table></div>` : ''}`;
    $('clDlg').showModal();
  }

  /** 검토 표에서 고친 값 반영 */
  function readCompanyRow(i) {
    const r = Object.assign({}, CLS.rows[i]);
    const pre = airlineFor(r.logDate);
    if (!document.querySelector(`[data-cl="${i}"][data-k="act"]`)) {
      r.act = r.dup ? (r.same && L.fnOf(r.dup) === r.fn ? 'skip' : 'update') : 'add';
      if (r.act === 'skip') return null;
      r.flightNumber = /^\d/.test(r.flightNumber) ? pre + r.flightNumber : r.flightNumber;
      r.registration = normReg(r.registration);
      return r;
    }
    const v = k => { const el = document.querySelector(`[data-cl="${i}"][data-k="${k}"]`); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : null; };
    r.act = v('act') || 'add';
    if (r.act === 'skip') return null;
    const f = (v('flightNumber') || '').toUpperCase().replace(/\s+/g, '');
    r.flightNumber = /^\d/.test(f) ? pre + f : f;
    const [o, d] = v('route').toUpperCase().split(/\W+/);
    r.origin = o || r.origin; r.destination = d || r.destination;
    r.registration = normReg(v('registration'));
    r.duty = (v('duty') || 'C').toUpperCase();
    const year = +r.logDate.slice(0, 4), mon = +r.logDate.slice(5, 7);
    const toMs = t => {
      const m = /^(\d\d)\/(\d\d)\s+(\d\d):?(\d\d)$/.exec(t || '');
      if (!m) return null;
      let y = year;
      if (+m[1] === 12 && mon === 1) y--; else if (+m[1] === 1 && mon === 12) y++;
      return Date.UTC(y, +m[1] - 1, +m[2], +m[3], +m[4]);
    };
    r.out = toMs(v('ro')); r.in = toMs(v('ri'));
    for (const k of ['block', 'flight', 'night', 'instrument']) r[k] = L.parseHMM(v(k));
    if (r.block == null && r.out != null && r.in != null) r.block = Math.round((r.in - r.out) / MIN);
    r.takeoff = v('takeoff'); r.landing = v('landing');
    return r;
  }

  $('clCancel').addEventListener('click', () => { if (confirm('가져오지 않고 닫을까요?')) $('clDlg').close(); });
  $('clImport').addEventListener('click', async () => {
    const dutyMap = Object.assign({}, S.settings.dutyMap);
    document.querySelectorAll('[data-duty]').forEach(el => { dutyMap[el.dataset.duty] = el.value; });
    CL.resolveDuty(CLS.rows, dutyMap); // 고른 역할로 다시 (전체 줄 기준으로 앞뒤 비행 판단)
    const picked = CLS.rows.map((_, i) => readCompanyRow(i)).filter(Boolean);
    // 건너뛴 같은 기록에도 회사 표기(A/L 오토랜드 · 회사 기종 코드 · 회사 편명)는 채움 — 시각·시간은 그대로
    const touched = [];
    CLS.rows.forEach(r => {
      const ex = r.dup;
      if (!ex || picked.some(p => p.dup === ex)) return;
      const add = {};
      if (r.acCode && ex.acCode !== r.acCode) add.acCode = r.acCode;
      if (r.keFlt && ex.keFlt !== r.keFlt) add.keFlt = r.keFlt;
      if (r.autoland != null && !!ex.autoland !== r.autoland) add.autoland = r.autoland;
      if (Object.keys(add).length) touched.push(Object.assign({}, ex, add, { updatedAt: Date.now() }));
    });
    const bad = picked.filter(r => r.out == null || r.in == null || !r.block);
    if (bad.length) return toast(`R/O·R/I·Block을 확인해 주세요: ${bad.map(r => r.logDate.slice(5) + ' ' + r.flightNumber).join(', ')}`, 7000);
    const opts = calcOpts({ airline: S.settings.airline });
    let nUpd = 0;
    const list = picked.map(r => {
      const e = CL.rowToEntry(r, Object.assign({}, opts, { airline: airlineFor(r.logDate) }));
      if (r.acCode) e.acCode = r.acCode;
      if (r.keFlt) e.keFlt = r.keFlt;
      if (r.autoland != null) e.autoland = r.autoland;
      if (realNight(e.logDate)) { // 회사 N/T는 쓰지 않고 실제 야간 시간으로
        const o = airports.get(e.origin), d = airports.get(e.destination);
        const keep = r.act === 'update' && r.dup && r.dup.nightManual && r.dup.source !== 'companylog'; // 내가 직접 고친 값은 그대로
        if (keep) Object.assign(e, { night: r.dup.night, nightManual: true });
        else if (o && d && e.out != null && e.in != null) { e.night = L.nightTime(e, o, d, S.settings.night || 'civil').minutes; e.nightManual = false; }
      }
      const base = r.act === 'update' ? r.dup : r.act === 'add' && !r.dup ? r.plan : null;
      if (base) {
        // 이 기기에만 있는 정보(함께 탄 사람, 접근, 메모, 사진, 편명 표기)는 그대로 두고 시각·시간만 회사 로그 값으로
        Object.assign(e, { id: base.id, createdAt: base.createdAt, copilotName: base.copilotName, picName: base.picName, crew: base.crew, crewList: base.crewList,
          remarks: base.remarks, hasPhoto: base.hasPhoto, pilots: base.pilots, crewTO: base.crewTO, crewLD: base.crewLD, dutyPattern: base.dutyPattern, mlog: base.mlog });
        if (!base.planned) {
          Object.assign(e, { approaches: base.approaches, approachType: base.approachType, holding: base.holding, examining: base.examining,
            flightNumber: base.source === 'companylog' ? e.flightNumber : base.flightNumber || e.flightNumber, aircraftType: base.aircraftType || e.aircraftType, off: base.off, on: base.on });
          if (base.source !== 'companylog' && base.fn && base.fn !== 'PIC' && base.fn !== 'SIC') e.fn = base.fn; // 직접 고른 CRZ·PICUS 같은 역할 유지
          if (r.noTS && base.flight) e.flight = base.flight; // T/S 칸이 없는 양식이면 기존 T/S 유지
          if (!CLS.pdf) Object.assign(e, { takeoffs: base.takeoffs, landings: base.landings, nightTakeoffs: base.nightTakeoffs, nightLandings: base.nightLandings,
            night: base.night, instrument: base.instrument, nightManual: base.nightManual, instrumentManual: base.instrumentManual, fn: base.fn, duty: base.duty || e.duty, instructing: base.instructing, examining: base.examining }); // 사진은 시각만
          nUpd++;
        }
      }
      e.updatedAt = Date.now();
      return e;
    });
    const readX = (attr, i) => { const g = k => { const el = document.querySelector(`[${attr}="${i}"][data-k="${k}"]`); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : ''; }; return g('use') ? { date: g('date'), course: g('course'), kind: g('kind').toUpperCase(), note: g('note') } : null; };
    const nid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const newCk = (CLS.checks || []).map((_, i) => readX('data-ck', i)).filter(x => x && /^\d{4}-\d\d-\d\d$/.test(x.date) && x.course).map(x => Object.assign(x, { id: nid() }));
    const newTr = (CLS.training || []).map((_, i) => readX('data-tr', i)).filter(x => x && /^\d{4}-\d\d-\d\d$/.test(x.date)).map(x => ({ id: nid(), date: x.date, course: x.course || 'T/O & L/D', note: x.note }));
    list.push(...touched);
    await DB.putEntries(list);
    for (const e of list) { const i = S.entries.findIndex(x => x.id === e.id); if (i >= 0) S.entries[i] = e; else S.entries.push(e); }
    const basisOn = $('clBasis') && $('clBasis').checked;
    const carryOn = !basisOn && $('clCarry') && $('clCarry').checked && CLS.carry && !($('clZeroSec') && $('clZeroSec').hidden);
    const patch = {};
    if (carryOn) patch.carry = CLS.pdf && !(CLS.carry.total > 0) ? { asOf: CLS.carry.asOf } : Object.assign({}, S.settings.carry, CLS.carry);
    if (document.querySelector('[data-duty]')) patch.dutyMap = dutyMap;
    const codes = Object.assign({}, S.settings.acCodes);
    CLS.rows.forEach(r => { if (r.acCode && r.registration) codes[r.registration] = r.acCode; });
    if (CLS.rows.some(r => r.acCode)) patch.acCodes = codes;
    if (CLS.ke && CLS.header) {
      patch.keHeader = CLS.header;
      if (!(S.settings.profile || {}).empNoKe) patch.profile = Object.assign({}, S.settings.profile, { empNoKe: CLS.header.empNo });
    }
    const sm = CLS.summary || {};
    const oldSnap = S.settings.companySnap;
    if (sm.total != null && sm.asOf && (!oldSnap || !oldSnap.asOf || sm.asOf >= oldSnap.asOf)) {
      patch.companySnap = { asOf: sm.asOf, typeName: 'A320', total: sm.total, typeTotal: sm.typeTotal, typePic: sm.typePic, pic: sm.pic,
        night: sm.night, instrument: sm.instrument, recent: sm.recent || null, header: CLS.header || (oldSnap && oldSnap.header) || null };
    }
    if ($('clProfile') && $('clProfile').checked && CLS.header) {
      const h = CLS.header, pf = Object.assign({}, S.settings.profile);
      const ko = (/^([^(]+)\(/.exec(h.name) || [])[1], en = (/\(([^)]+)\)/.exec(h.name) || [])[1];
      if (!pf.name && ko) pf.name = ko.trim();
      if (!pf.nameEn && en) pf.nameEn = en.split('/').map(x => x.trim()).filter(Boolean).reverse().join(' ');
      if (!pf.empNo) pf.empNo = h.empNo;
      if (!pf.nationality) pf.nationality = h.nationality;
      patch.profile = pf;
    }
    if (newCk.length) patch.checks = (S.settings.checks || []).concat(newCk);
    if (newTr.length) patch.toTraining = (S.settings.toTraining || []).concat(newTr);
    if (basisOn && patch.companySnap) patch.carry = companyCarry(patch.companySnap);
    else if (basisOn && S.settings.companySnap) patch.carry = companyCarry(S.settings.companySnap);
    if (Object.keys(patch).length) await saveSettings(patch);
    const sims = await ensureSims();
    $('clDlg').close();
    LV.tab = 'rec'; saveLV();
    render(true);
    const nAdd = list.length - nUpd - touched.length;
    toast(['회사 로그에서', nAdd ? `${nAdd}건 추가` : '', nUpd ? `${nUpd}건 고침` : '', !list.length ? '바뀐 기록 없음' : '',
      newCk.length + newTr.length ? `Check·훈련 ${newCk.length + newTr.length}건` : '', touched.length ? `회사 표기(A/L·기종 코드) ${touched.length}건 보충` : '', sims.length ? `시뮬레이터 ${sims.length}건` : '', basisOn ? '누계를 회사 기준으로 맞춤' : carryOn ? '이월 누계 맞춤' : ''].filter(Boolean).join(' · '), 6000);
    markDirty();
  });

  /* ===================== 월간 스케줄 가져오기 ===================== */

  function loadScript(src) {
    return new Promise((res, rej) => {
      const el = document.createElement('script');
      el.src = src; el.onload = res; el.onerror = () => rej(new Error(src + '를 불러오지 못했습니다.'));
      document.head.appendChild(el);
    });
  }

  $('skdFile').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    busy(true, '스케줄 읽는 중…');
    try {
      let rows;
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') rows = LS.rowsFromPdfItems(await readPdfItems(file)); // CWP Crew Roster Report PDF
      else {
        if (!window.XLSX) await loadScript('vendor/xlsx/xlsx.full.min.js');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      }
      const r = LS.importRoster(rows, { airports, existing: S.entries, careers: S.settings.careers, tz: S.settings.tz,
        schedTz: S.settings.schedTz, defaultType: S.settings.defaultType, aircraft: S.settings.aircraft, airlineFor });
      const D0 = { emp: r.emp, me: r.me, month: r.month || '' };
      busy(false);
      const pf = S.settings.profile || {};
      if (pf.empNo && D0.emp && pf.empNo !== D0.emp && !confirm(`스케줄의 사번(${D0.emp})이 조종사 정보의 사번(${pf.empNo})과 다릅니다. 그래도 가져올까요?`)) return;
      const unsure = r.add.filter(e => !e.roleSure).length;
      const ym = D0.month ? `${D0.month.slice(0, 4)}년 ${+D0.month.slice(4)}월` : '';
      const fmtName = r.format === 'cwp' ? 'Crew Roster' : 'MONTHLY SKD';
      if (r.totals && D0.month) await saveRosterTotals(D0.month, r.totals);
      if (!r.add.length && !r.updated.length) {
        if (r.cancelled.length) { await askCancelled(r.cancelled); return; }
        return toast(`${ym} ${fmtName}: 새로 넣을 비행이 없습니다 (이미 있음 ${r.skipped}건).`, 5000);
      }
      const codes = [...new Set(r.add.map(e => e.acCode).filter(c => c && !L.AIRCRAFT_ALIASES[c] && !(S.settings.aircraft || []).some(t => t.code === c)))];
      const msg = `${ym} 스케줄 · ${fmtName} (${D0.me || D0.emp})\n\n• 새 예정 비행 ${r.add.length}건\n• 시각이 바뀌었거나 승무원 사번을 보완한 비행 ${r.updated.length}건\n• 이미 있음 ${r.skipped}건` +
        (r.other && r.other.length ? `\n• 비행이 아닌 일정 ${r.other.length}건은 건너뜀 (${r.other.slice(0, 4).join(', ')}${r.other.length > 4 ? ' …' : ''})` : '') +
        (r.deadheads ? `\n• 그중 편승(DH) ${r.deadheads}건은 편승 기록으로 (비행시간 미산입 · 회사 양식 Deadhead Time)` : '') +
        (r.format === 'cwp' ? '\n\nSTD·STA는 각 공항 현지 시각으로 읽었습니다. 함께 탄 조종사의 사번·자리(P1·F1…)는 조종사 구성 표에 들어갑니다.' : '') +
        (unsure ? `\n\n역할을 확실히 못 읽어 추정한 비행 ${unsure}건은 "역할 확인"으로 표시됩니다.` : '') +
        (codes.length ? `\n\n회사 기종 코드 ${codes.join(', ')}는 경력 단계의 기종으로 넣습니다. 코드별로 기종을 정하려면 설정 › 기종에 그 코드를 추가하세요.` : '') + '\n\n넣을까요?';
      if (!confirm(msg)) return;
      const list = r.add.concat(r.updated);
      await DB.putEntries(list);
      for (const e of list) { const i = S.entries.findIndex(x => x.id === e.id); if (i >= 0) S.entries[i] = e; else S.entries.push(e); }
      if (!pf.empNo && D0.emp) await saveSettings({ profile: Object.assign({}, pf, { empNo: D0.emp, name: pf.name || D0.me }) });
      LV.tab = 'up'; saveLV(); // 가져온 예정 비행이 바로 보이게
      render(true);
      toast(`예정 비행 ${r.add.length}건을 넣었습니다. 비행 후 눌러서 시각만 넣으면 됩니다.`, 5000);
      markDirty();
      if (r.cancelled.length) await askCancelled(r.cancelled);
    } catch (err) {
      busy(false);
      toast('스케줄을 읽지 못했습니다: ' + err.message, 7000);
    }
  });

  /** 새 스케줄에 없는 예정 비행 → 취소로 보고 지울지 묻기 */
  async function askCancelled(list) {
    const lines = list.slice(0, 10).map(e => `• ${e.logDate.slice(5).replace('-', '/')} ${e.flightNumber} ${airports.display(e.origin)}→${airports.display(e.destination)}`).join('\n');
    if (!confirm(`새 스케줄에 없는 예정 비행이 ${list.length}건 있습니다 (취소되거나 바뀐 것으로 보입니다).\n\n${lines}${list.length > 10 ? '\n…' : ''}\n\n지울까요?\n(앱에서 직접 고치거나 추가한 예정 비행은 그대로 둡니다)`)) return;
    const now = Date.now(), gone = list.map(e => Object.assign({}, e, { deleted: true, updatedAt: now }));
    await DB.putEntries(gone);
    gone.forEach(g => { const i = S.entries.findIndex(x => x.id === g.id); if (i >= 0) S.entries[i] = g; });
    render(true);
    toast(`취소된 예정 비행 ${gone.length}건을 지웠습니다.`);
    markDirty();
  }

  /* ===================== 백업·불러오기 ===================== */

  function backupText() {
    const b = L.makeBackup(S.entries, S.settings.carry);
    b.settings = S.settings;
    return JSON.stringify(b, null, 1);
  }

  function downloadFile(text, name, type) {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- iCloud Drive 파일 (무료, 수동) ---------- */

  const IDRIVE_FILE = 'pilot-logbook.json';
  const idriveChanges = () => (S.sync.idriveSavedAt ? S.entries.filter(e => (e.updatedAt || 0) > S.sync.idriveSavedAt).length +
    ((S.settings.updatedAt || 0) > S.sync.idriveSavedAt ? 1 : 0) : null);

  /** ① iCloud Drive의 로그북 파일을 골라 이 기기 기록과 합침 */
  async function loadFromIcloudDrive(ev) {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      const m = await applyRemote(L.readBackup(await f.text()));
      S.sync = Object.assign({}, S.sync, { idriveLoadedAt: Date.now() });
      await DB.set('sync', S.sync);
      render(true);
      toast(`iCloud Drive 파일과 합쳤습니다 (추가 ${m.added}건, 갱신 ${m.updated}건). 이제 ② iCloud Drive에 저장을 눌러 파일을 덮어쓰세요.`, 7000);
      const b = $('idSave'); if (b) { b.scrollIntoView({ block: 'center' }); b.focus(); }
    } catch (err) {
      toast('불러오기 실패: ' + err.message, 6000);
    }
  }

  /** ② 합친 결과를 같은 이름의 파일로 공유 → "파일에 저장" → iCloud Drive에서 대치 */
  async function saveToIcloudDrive() {
    const text = backupText();
    const file = new File([text], IDRIVE_FILE, { type: 'application/json' });
    let shared = false;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '조종사 로그북' }); shared = true; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    if (!shared) downloadFile(text, IDRIVE_FILE, 'application/json');
    S.sync = Object.assign({}, S.sync, { idriveSavedAt: Date.now() });
    await DB.set('sync', S.sync);
    renderSync();
    if (S.view === 'set') refreshSyncStatus();
    toast(shared ? '"파일에 저장" → iCloud Drive에서 같은 파일을 대치하면 끝입니다.' : '파일을 내려받았습니다. 파일 앱에서 iCloud Drive의 같은 파일에 덮어쓰세요.', 6000);
  }

  async function shareBackup() {
    const name = `logbook-backup-${todayIn(S.settings.tz)}.json`;
    const file = new File([backupText()], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '로그북 백업' }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    downloadFile(backupText(), name, 'application/json');
    toast('백업 파일을 내려받았습니다. 파일 앱에서 iCloud Drive로 옮겨 두세요.');
  }

  async function applyRemote(backup, label) {
    const m = L.mergeEntries(S.entries, backup.entries || []);
    const before = new Map(S.entries.map(e => [e.id, e.updatedAt]));
    const changed = m.merged.filter(e => before.get(e.id) !== e.updatedAt);
    // 사진 표시는 기기마다 다르므로 이 기기 값 유지
    const photos = new Set((await DB.photoKeys().catch(() => [])) || []);
    changed.forEach(e => { e.hasPhoto = photos.has(e.id); });
    if (changed.length) await DB.putEntries(changed);
    S.entries = m.merged;
    S.entries.forEach(e => { if (photos.has(e.id)) e.hasPhoto = true; });
    const rs = backup.settings;
    m.changed = changed.length;
    if (rs && (rs.updatedAt || 0) > (S.settings.updatedAt || 0)) {
      m.changed++;
      S.settings = Object.assign({}, DEFAULT_SETTINGS, rs);
      airports = L.airportDB(S.settings.airports);
      await DB.set('settings', S.settings);
      if ((await ensureSims()).length) m.changed++;
    } else if (!rs && backup.carryForward && !(S.settings.carry && S.settings.carry.total)) {
      S.settings.carry = Object.assign({}, DEFAULT_SETTINGS.carry, backup.carryForward);
      await DB.set('settings', S.settings);
    }
    if (await dropDuplicatePlans()) m.changed++;
    if (label) toast(`${label}: 추가 ${m.added}건, 갱신 ${m.updated}건`, 5000);
    return m;
  }

  $('importFile').addEventListener('change', async ev => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      await applyRemote(L.readBackup(await f.text()), '불러오기');
      render();
      markDirty();
    } catch (err) {
      toast('불러오기 실패: ' + err.message, 6000);
    }
  });

  /* ===================== 구글 드라이브 동기화 ===================== */

  const linked = () => [DRIVE.signedIn() && 'google', ICLOUD.signedIn() && 'icloud'].filter(Boolean);
  const anyLinked = () => linked().length > 0;
  const TARGET_NAME = { google: '구글', icloud: 'iCloud' };
  /** "구글과" / "iCloud와" / "구글·iCloud와" — 마지막 이름에 맞는 조사 */
  const withJosa = on => on.map(t => TARGET_NAME[t]).join('·') + (on[on.length - 1] === 'google' ? '과' : '와');

  /** 머리줄 동기화 표시: 버튼 안에 색 점 + 한 단어, 긴 설명은 넓은 화면에서만 옆에 (휴대폰에서 한 줄로) */
  function renderSync() {
    const dot = $('syncDot'), text = $('syncText'), btn = $('syncBtn'), short = $('syncShort');
    const pending = !S.sync.lastSync || S.entries.some(e => (e.updatedAt || 0) > S.sync.lastSync) || (S.settings.updatedAt || 0) > S.sync.lastSync;
    const on = linked(), names = on.map(t => TARGET_NAME[t]).join('·');
    let cls = '', long = '', word = '', act = '';
    if (S.syncing) { long = '동기화 중…'; word = '동기화 중'; }
    else if (!navigator.onLine) { cls = 'warn'; long = pending ? '오프라인 · 이 기기에 저장됨' : '오프라인'; word = '오프라인'; }
    else if (!on.length && S.sync.idriveSavedAt != null) {
      const n = idriveChanges();
      cls = n ? 'warn' : 'ok';
      long = n ? `iCloud 파일에 저장 필요 (${n}건)` : 'iCloud 파일과 맞춤';
      word = n ? 'iCloud 저장' : '맞춤'; act = 'iCloud 파일 맞추기';
    } else if (!on.length) {
      const was = S.sync.fileId || S.sync.icloud;
      if (was) cls = 'warn';
      long = was ? '동기화 연결 끊김' : '이 기기에만 저장됨';
      word = was ? '다시 연결' : '동기화 연결'; act = word;
    } else if (S.sync.error) { cls = 'bad'; long = '동기화 일부 실패: ' + S.sync.error; word = '다시 시도'; act = word; }
    else {
      cls = pending ? 'warn' : 'ok';
      long = pending ? `${names} 동기화 대기` : `${withJosa(on)} 맞춤 ` + (S.sync.lastSync ? new Date(S.sync.lastSync).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '');
      word = pending ? '대기' : '맞춤'; act = '지금 동기화';
    }
    dot.className = 'dot' + (cls ? ' ' + cls : '');
    text.textContent = long;
    short.textContent = word;
    btn.disabled = S.syncing || !navigator.onLine;
    btn.title = long + (act ? ' — 눌러서 ' + act : '');
    btn.setAttribute('aria-label', btn.title);
  }

  let syncTimer = 0;
  function markDirty() {
    renderSync();
    clearTimeout(syncTimer);
    if (anyLinked() && navigator.onLine) syncTimer = setTimeout(() => sync(false), 1500);
  }

  /**
   * 연결된 모든 곳(구글 드라이브, iCloud)에서 받아 이 기기 기록과 합친 뒤, 합친 결과를 모두에 올림.
   * 폰이 구글·iCloud 둘 다, 회사 iPad가 iCloud만 연결돼 있어도 결국 모두 같아짐.
   * connectGoogle: 구글 로그인 창을 띄움 (버튼을 눌렀을 때만)
   */
  async function sync(interactive, connectGoogle, selectAccount) {
    if (S.syncing) return;
    let changed = false;
    if (!navigator.onLine) { renderSync(); if (interactive) toast('오프라인입니다. 기록은 이 기기에 저장되어 있고, 인터넷이 되면 동기화합니다.'); return; }
    const errors = [];
    try {
      if (connectGoogle && (!DRIVE.signedIn() || selectAccount)) {
        await DRIVE.signIn({ selectAccount, hint: S.sync.googleEmail });
        try { localStorage.setItem('logbook.driveConnected', '1'); } catch (e) { /* 무시 */ }
        const acc = await DRIVE.account().catch(() => null);
        if (acc && acc.email) {
          if (S.sync.googleEmail && acc.email !== S.sync.googleEmail && !selectAccount) {
            // 다시 연결하다가 다른 계정을 골랐음 → 그 계정의 파일로 맞춤
            toast(`다른 계정(${acc.email})으로 연결됐습니다. 이 계정의 드라이브와 맞춥니다.`, 6000);
          }
          if (acc.email !== S.sync.googleEmail) S.sync = Object.assign({}, S.sync, { fileId: null });
          S.sync = Object.assign({}, S.sync, { googleEmail: acc.email });
          await DB.set('sync', S.sync);
        }
      }
      const on = linked();
      if (!on.length) { renderSync(); return; }
      S.syncing = true; renderSync();
      const merge = async text => { const m = await applyRemote(L.readBackup(text)); if (m.changed) changed = true; };

      // 1) 받아서 합치기
      let gId = null, ckTag = null;
      const ok = {};
      if (on.includes('google')) {
        try {
          if (!S.sync.googleEmail) { const acc = await DRIVE.account().catch(() => null); if (acc && acc.email) S.sync = Object.assign({}, S.sync, { googleEmail: acc.email }); }
          gId = await DRIVE.findFile(S.sync.fileId); if (gId) await merge(await DRIVE.download(gId)); ok.google = true;
        }
        catch (e) { errors.push('구글: ' + e.message); }
      }
      if (on.includes('icloud')) {
        try { const d = await ICLOUD.download(); if (d) { await merge(d.text); ckTag = d.tag; } ok.icloud = true; }
        catch (e) { errors.push('iCloud: ' + e.message); }
      }
      // 2) 합친 결과 올리기
      if (ok.google) {
        try { S.sync.fileId = await DRIVE.upload(gId, backupText()); } catch (e) { errors.push('구글: ' + e.message); }
      }
      if (ok.icloud) {
        try {
          try { await ICLOUD.upload(backupText(), ckTag); }
          catch (e) {
            if (!/CONFLICT|OPLOCK/i.test(e.code || e.message)) throw e;
            const d = await ICLOUD.download(); // 그 사이 다른 기기가 올렸음 → 다시 합치고 올림
            if (d) await merge(d.text);
            await ICLOUD.upload(backupText(), d && d.tag);
          }
          S.sync.icloud = true;
        } catch (e) { errors.push('iCloud: ' + e.message); }
      }
      S.sync = Object.assign({}, S.sync, { lastSync: errors.length ? S.sync.lastSync : Date.now(), error: errors.join(' / ') });
      await DB.set('sync', S.sync);
      if (errors.length) toast('동기화 실패 — ' + errors.join(' / '), 8000);
      else if (interactive) toast(withJosa(on) + ' 맞췄습니다.');
    } catch (err) {
      S.sync.error = err.message;
      if (interactive || !err.needLogin) toast('동기화 실패: ' + err.message, 7000);
    } finally {
      S.syncing = false;
      // 받은 변경이 있을 때만 화면을 다시 그림 (입력 중인 칸이 끊기지 않게)
      if (changed) render(); else { renderSync(); if (S.view === 'set') refreshSyncStatus(); }
    }
  }

  /** 구글 계정 바꾸기: 지금 계정 연결을 끊고 계정 고르는 창을 띄움. 이 기기 기록은 새 계정 드라이브와 합쳐짐 */
  async function switchGoogle() {
    const was = S.sync.googleEmail;
    if (!confirm(`다른 구글 계정으로 바꿀까요?\n\n` +
      `• 계정 고르는 창에서 새 계정을 고르면, 이 기기의 기록이 새 계정 드라이브의 ${DRIVE.FILE_NAME}와 합쳐져 올라갑니다.\n` +
      `• ${was ? `지금 계정(${was})` : '지금 계정'}의 드라이브 파일은 지우지 않고 그대로 남습니다.\n` +
      `• 회사(워크스페이스) 계정은 고르지 마세요.`)) return;
    DRIVE.signOut();
    S.sync = Object.assign({}, S.sync, { fileId: null, googleEmail: '', lastSync: 0, error: '' });
    await DB.set('sync', S.sync);
    refreshSyncStatus();
    await sync(true, true, true);
    if (S.sync.googleEmail) toast(`${S.sync.googleEmail} 계정으로 바꿨습니다.`, 5000);
    if (S.view === 'set') refreshSyncStatus();
  }
  async function disconnectGoogle() {
    if (!confirm(`구글 드라이브 연결을 끊을까요?${S.sync.googleEmail ? `\n(${S.sync.googleEmail})` : ''}\n\n이 기기 기록과 드라이브 파일은 그대로 남고, 자동 동기화만 멈춥니다.`)) return;
    DRIVE.signOut();
    try { localStorage.removeItem('logbook.driveConnected'); } catch (e) { /* 무시 */ }
    S.sync = Object.assign({}, S.sync, { fileId: null, googleEmail: '', error: '' });
    await DB.set('sync', S.sync);
    renderSync(); refreshSyncStatus();
    toast('구글 드라이브 연결을 끊었습니다.');
  }

  $('syncBtn').addEventListener('click', () => {
    if (anyLinked()) return sync(true);
    if (S.sync.fileId && !ICLOUD.configured()) return sync(true, true); // 구글만 쓰던 경우: 바로 다시 연결
    show('set');
    setTimeout(() => { const el = $('syncSec'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
  });
  window.addEventListener('online', () => { renderSync(); if (anyLinked()) sync(false); else startICloud(); });
  window.addEventListener('offline', renderSync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && anyLinked()) sync(false); });
  setInterval(() => { if (anyLinked() && navigator.onLine && document.visibilityState === 'visible') sync(false); }, 10 * 60000);

  /* ---------- iCloud ---------- */

  function startICloud() {
    if (!ICLOUD.configured() || !navigator.onLine) return Promise.resolve(null);
    return ICLOUD.setUp().catch(err => { S.icloudError = err.message; if (S.view === 'set') refreshSyncStatus(); return null; });
  }
  ICLOUD.onChange(signed => {
    S.icloudError = '';
    renderSync();
    if (S.view === 'set') refreshSyncStatus();
    if (signed) sync(false);
  });

  /** 설정 화면의 동기화 상태 글자만 바꿈 (입력 중인 칸이 끊기지 않게 전체를 다시 그리지 않음) */
  function refreshSyncStatus() {
    const g = $('gStatus'), c = $('ckStatus'), gb = $('setSync');
    if (g) g.textContent = DRIVE.signedIn() ? '연결됨' : (S.sync.fileId ? '연결 끊김 (1시간마다 다시 연결 필요)' : '연결 안 됨');
    if (gb) gb.textContent = DRIVE.signedIn() ? '지금 동기화' : S.sync.fileId ? '다시 연결' : '구글 드라이브 연결';
    const ga = $('gAccount'), on = !!(S.sync.fileId || DRIVE.signedIn());
    if (ga) ga.textContent = S.sync.googleEmail || (on ? '확인 중…' : '—');
    if ($('gSwitch')) $('gSwitch').hidden = !on;
    if ($('gOff')) $('gOff').hidden = !on;
    if (c) c.textContent = !ICLOUD.configured() ? '설정 필요' : S.icloudError ? '오류: ' + S.icloudError : ICLOUD.signedIn() ? '연결됨 (로그인 유지)' : '아래 Apple 버튼으로 로그인하세요';
    const id = $('idStatus');
    if (id) {
      const n = idriveChanges();
      id.textContent = S.sync.idriveSavedAt == null ? '아직 저장 안 함' :
        `마지막 저장 ${new Date(S.sync.idriveSavedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` + (n ? ` · 그 뒤 바뀐 기록 ${n}건` : ' · 최신');
    }
    const ls = $('lastSyncText');
    if (ls) ls.textContent = S.sync.lastSync ? new Date(S.sync.lastSync).toLocaleString('ko-KR') : '아직 안 함';
  }

  /* ===================== 시작 ===================== */

  let installEvt = null;
  window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installEvt = ev; const b = $('installNow'); if (b) b.hidden = false; });

  function installHint() {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    $('installText').innerHTML = ios
      ? 'Safari 공유 버튼 → <b>홈 화면에 추가</b>로 설치하면 비행기 모드에서도 열리고, 기록이 지워지지 않게 보호됩니다.'
      : '브라우저 메뉴(⋮) → <b>홈 화면에 추가</b> 또는 <b>앱 설치</b>로 설치하면 비행기 모드에서도 열리고, 기록이 지워지지 않게 보호됩니다.';
    $('installNow').addEventListener('click', async () => {
      if (!installEvt) return;
      installEvt.prompt();
      await installEvt.userChoice.catch(() => {});
      installEvt = null; $('installNow').hidden = true;
    });
    let closed = false;
    try { closed = localStorage.getItem('logbook.installHintClosed') === '1'; } catch (e) { /* 무시 */ }
    $('installHint').hidden = standalone || closed;
    $('installClose').addEventListener('click', () => {
      $('installHint').hidden = true;
      try { localStorage.setItem('logbook.installHintClosed', '1'); } catch (e) { /* 무시 */ }
    });
  }

  async function start() {
    installHint();
    try {
      const [entries, settings, sync] = await Promise.all([DB.allEntries(), DB.get('settings'), DB.get('sync')]);
      S.entries = entries || [];
      S.settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
      S.settings.carry = Object.assign({}, DEFAULT_SETTINGS.carry, S.settings.carry || {});
      S.sync = sync || {};
      airports = L.airportDB(S.settings.airports);
      if (!S.settings.instr2 && (!settings || !settings.instrumentRule || settings.instrumentRule === 'flight')) {
        S.settings.instrumentRule = 'flight2'; S.settings.instr2 = true; DB.set('settings', S.settings);
      }
    } catch (err) {
      toast('저장소를 열 수 없습니다: ' + err.message, 8000);
    }
    await ensureSims().catch(() => []);
    await dropDuplicatePlans().catch(() => 0);
    await recomputeRealNight().catch(() => 0);
    render();
    DB.persist();
    if (DRIVE.signedIn() && navigator.onLine) sync(false);
    startICloud(); // 로그인돼 있으면 onChange → 자동 동기화
    // 새로 고침: 새 버전이 있는지 확인하고 다시 불러옴 (기록은 이 기기 저장소에 그대로)
    $('reloadBtn').title = `새로 고침 (지금 v${window.LOGBOOK_VERSION})`;
    $('reloadBtn').setAttribute('aria-label', `새로 고침 (지금 v${window.LOGBOOK_VERSION})`);
    $('reloadBtn').addEventListener('click', async () => {
      if (S.syncing) return toast('동기화가 끝나면 다시 눌러 주세요.');
      busy(true, '최신 버전 확인 중…');
      try {
        const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
        if (reg && navigator.onLine) {
          await Promise.race([reg.update(), new Promise(r => setTimeout(r, 5000))]);
          if (reg.waiting) reg.waiting.postMessage('skipWaiting');
        }
      } catch (e) { /* 오프라인이면 그냥 다시 불러옴 */ }
      location.reload();
    });
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    // 글자 인식 엔진을 미리 불러 둠 (첫 스캔이 빨라지고, 오프라인 대비 캐시됨)
    setTimeout(() => OCR.load().catch(() => {}), 1500);
  }

  start();
})();
