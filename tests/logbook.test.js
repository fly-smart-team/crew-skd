// 로그북 공통 로직 테스트: node --test tests/logbook.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logbook/logbook-core.js');

const W = 1126, H = 2000;
const tok = (text, x0, x1, yc, h = 52) => ({ text, x0: x0 / W, y0: (yc - h / 2) / H, x1: x1 / W, y1: (yc + h / 2) / H });
const utc = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi);

// 실제 MCDU 사진(OZ731 RKSI→VVTS)에서 글자 위치를 잰 OCR 결과. 오른쪽이 잘려 VVT / 25NOV2 / 2341 로 읽히는 상황
const photo = () => [
  tok('AOC OOOI STATUS 1/3', 205, 1126, 462, 60),
  tok('FLIGHT ID', 75, 470, 545), tok('ORIG/DEST', 748, 1126, 545),
  tok('OZØ731', 75, 340, 617), tok('RKSI/VVT', 748, 1126, 617),
  tok('RETURN', 120, 385, 688), tok('UTC', 570, 695, 688), tok('DATE', 925, 1095, 688),
  tok('----Z', 80, 295, 762), tok('Ø5Ø9', 527, 697, 762), tok('25NOV2', 840, 1126, 755),
  tok('OUT', 125, 250, 835), tok('OFF', 975, 1095, 828),
  tok('2319Z', 80, 295, 908), tok('2341', 930, 1126, 902),
  tok('IN', 125, 210, 982), tok('←', 395, 440, 970), tok('ON', 1020, 1100, 975),
  tok('Ø5Ø4Z', 80, 295, 1055), tok('Ø453', 930, 1126, 1045),
  tok('BLOCK', 125, 345, 1127), tok('FLIGHT', 845, 1100, 1118),
  tok('Ø545', 85, 255, 1200), tok('Ø512', 935, 1105, 1188),
  tok('RETURN TO', 130, 525, 1268), tok('<AOC MENU', 85, 485, 1335, 64), tok('PRINT*', 890, 1126, 1328, 64),
  tok('PROG', 175, 315, 1665), tok('PERF', 400, 530, 1660), tok('INIT', 640, 740, 1658), tok('DATA', 850, 975, 1655)
];

const merged = () => [
  tok('AOC OOOI STATUS 1/3', 205, 1126, 462, 60),
  tok('FLIGHT ID ORIG/DEST', 75, 1126, 545), tok('0Z0731 RKSI/VVTS', 75, 1126, 617),
  tok('RETURN UTC DATE', 120, 1095, 688), tok('----Z 0509 25NOV26', 80, 1126, 760),
  tok('OUT OFF', 125, 1095, 832), tok('2319Z 2341Z', 80, 1126, 905),
  tok('IN ON', 125, 1100, 978), tok('0504Z 0453Z', 80, 1126, 1050),
  tok('BLOCK FLIGHT', 125, 1100, 1122), tok('0545 0512', 85, 1105, 1194)
];

const ct = L.clock.text;

test('실제 사진 배치 해석', () => {
  const r = L.parseOOOI(photo());
  assert.equal(r.isOOOIPage, true);
  assert.equal(r.flightID, 'OZ731');
  assert.equal(r.origin, 'RKSI');
  assert.equal(r.destination, 'VVTS');
  assert.ok(r.notes.some(n => n.field === 'destination' && n.kind === 'guessed'));
  assert.deepEqual([r.out, r.off, r.on, r.in].map(ct), ['2319', '2341', '0453', '0504']);
  assert.equal(r.block, 345);
  assert.equal(r.flight, 312);
  assert.equal(ct(r.screenUTC), '0509');
  assert.deepEqual([r.screenDay, r.screenMonth, r.screenYear], [25, 11, null]);
  assert.ok(L.checksumsPass(r));
  assert.ok(!r.notes.some(n => n.kind === 'missing' || n.kind === 'mismatch'));
});

test('한 줄로 묶인 OCR 결과', () => {
  const r = L.parseOOOI(merged());
  assert.equal(r.flightID, 'OZ731');
  assert.equal(r.destination, 'VVTS');
  assert.deepEqual([r.out, r.off, r.on, r.in].map(ct), ['2319', '2341', '0453', '0504']);
  assert.equal(r.screenYear, 2026);
  assert.ok(L.checksumsPass(r));
});

test('한 글자 오인식을 검산으로 수정', () => {
  const t = photo(); t.find(x => x.text === '2319Z').text = '2349Z';
  const r = L.parseOOOI(t);
  assert.equal(ct(r.out), '2319');
  assert.ok(r.notes.some(n => n.field === 'out' && n.kind === 'corrected'));
});

test('후보가 여럿이면 고치지 않고 표시', () => {
  const t = photo(); t.find(x => x.text === 'Ø453').text = 'Ø458';
  const r = L.parseOOOI(t);
  const corrected = r.notes.some(n => n.kind === 'corrected'), flagged = r.notes.some(n => n.kind === 'mismatch');
  assert.ok(corrected || flagged);
  if (corrected) assert.equal(ct(r.on), '0453');
});

test('반사로 안 보인 값은 계산', () => {
  const r = L.parseOOOI(photo().filter(x => x.text !== 'Ø453'));
  assert.equal(ct(r.on), '0453');
  assert.ok(r.notes.some(n => n.field === 'on' && n.kind === 'derived'));
  assert.ok(!r.notes.some(n => n.field === 'on' && n.kind === 'missing'));
});

test('BLOCK 값이 없을 때 FLIGHT 값을 가져가지 않음', () => {
  const r = L.parseOOOI(photo().filter(x => x.text !== 'Ø545'));
  assert.equal(r.flight, 312);
  assert.equal(r.block, 345);
});

test('OOOI 화면이 아님', () => {
  assert.equal(L.parseOOOI([tok('PERF TAKE OFF', 100, 900, 400), tok('V1 142', 100, 400, 480)]).isOOOIPage, false);
});

test('값 해석기', () => {
  assert.equal(L.parse.flightID('OZØ731'), 'OZ731');
  assert.equal(L.parse.flightID('0Z0731'), 'OZ731');
  assert.equal(L.parse.flightID('7C1302'), '7C1302');
  assert.equal(ct(L.parse.zulu('Ø5Ø4Z')), '0504');
  assert.equal(ct(L.parse.zulu('23192')), '2319');
  assert.equal(L.parse.zulu('----Z'), null);
  assert.equal(L.parse.zulu('2519Z'), null);
  assert.equal(L.parse.duration('Ø545'), 345);
  assert.deepEqual(L.parse.route('RK5I/VVT5'), ['RKSI', 'VVTS']);
  assert.equal(L.parse.screenDate('25NOV26').year, 2026);
  assert.equal(L.parseHMM('8584:14'), 8584 * 60 + 14);
  assert.equal(L.parseHMM('0575'), null);
  assert.equal(L.hmm(345), '5:45');
});

test('자정을 넘는 날짜 붙이기', () => {
  const r = L.parseOOOI(photo());
  const ref = L.referenceTime(r, utc(2026, 11, 25, 5, 30));
  assert.equal(ref, utc(2026, 11, 25, 5, 9));
  const t = L.resolveTimes(r, ref);
  assert.equal(t.out, utc(2026, 11, 24, 23, 19));
  assert.equal(t.off, utc(2026, 11, 24, 23, 41));
  assert.equal(t.on, utc(2026, 11, 25, 4, 53));
  assert.equal(t.in, utc(2026, 11, 25, 5, 4));
});

test('연도가 잘리면 사진 날짜에 가까운 해', () => {
  const ref = L.referenceTime({ screenDay: 31, screenMonth: 12, screenUTC: 23 * 60 + 50 }, utc(2027, 1, 1, 0, 5));
  assert.equal(ref, utc(2026, 12, 31, 23, 50));
});

test('스캔 → 로그북 기록', () => {
  const r = L.parseOOOI(photo());
  const t = L.resolveTimes(r, L.referenceTime(r, utc(2026, 11, 25, 6, 0)));
  const e = L.recalc(L.newEntry({ flightNumber: r.flightID, origin: r.origin, destination: r.destination, out: t.out, off: t.off, on: t.on, in: t.in }),
    { takeoff: true, landing: true });
  assert.equal(e.logDate, '2026-11-25');
  assert.equal(e.block, 345);
  assert.equal(e.flight, 312);
  assert.equal(e.night, 0);
  assert.equal(e.instrument, 312);
  assert.equal(e.takeoffs, 1);
  assert.equal(e.nightLandings, 0);
});

// 회사 Flight Log 실제 줄과 비교
const flight = (o, d, out, inn, pf = true, extra = {}) =>
  L.recalc(L.newEntry(Object.assign({ origin: L.airportDB().get(o).icao, destination: L.airportDB().get(d).icao, out, in: inn }, extra)),
    { takeoff: pf, landing: pf });

test('ICN-CTS 블록 2:40, 한국 날짜', () => {
  const e = flight('ICN', 'CTS', utc(2026, 10, 31, 23, 2), utc(2026, 11, 1, 1, 42));
  assert.equal(e.block, 160);
  assert.equal(e.logDate, '2026-11-01');
});

test('ICN-SGN 야간 비행', () => {
  const e = flight('ICN', 'SGN', utc(2026, 11, 10, 10, 32), utc(2026, 11, 10, 16, 13));
  assert.equal(e.block, 341);
  assert.ok(e.night >= 335, String(e.night));
  assert.equal(e.nightTakeoffs, 1);
  assert.equal(e.nightLandings, 1);
});

test('TPE-ICN 해질녘', () => {
  const e = flight('TPE', 'ICN', utc(2026, 11, 4, 9, 5), utc(2026, 11, 4, 11, 32));
  assert.equal(e.block, 147);
  assert.ok(e.night >= 95 && e.night <= 130, String(e.night));
  assert.equal(e.nightTakeoffs, 0);
  assert.equal(e.nightLandings, 1);
});

test('이륙만 / 착륙만', () => {
  const e = L.newEntry({ origin: 'RCTP', destination: 'RKSI', out: utc(2026, 11, 4, 9, 5), in: utc(2026, 11, 4, 11, 32) });
  L.recalc(e, { takeoff: true, landing: false });
  assert.deepEqual([e.takeoffs, e.nightTakeoffs, e.landings, e.nightLandings], [1, 0, 0, 0]);
  L.recalc(e, { takeoff: false, landing: true });
  assert.deepEqual([e.takeoffs, e.landings, e.nightLandings], [0, 1, 1]);
});

test('태양 고도', () => {
  assert.ok(Math.abs(L.sunElevation(utc(2026, 6, 21, 3, 35), 37.46, 126.44) - 76) < 1.5);
  assert.ok(L.sunElevation(utc(2026, 6, 21, 15, 35), 37.46, 126.44) < -20);
});

test('90일 이착륙', () => {
  const asOf = utc(2026, 11, 25, 6, 0);
  const recs = [
    flight('ICN', 'CTS', utc(2026, 8, 20, 0, 0), utc(2026, 8, 20, 2, 30)),
    flight('GMP', 'CJU', utc(2026, 11, 14, 1, 6), utc(2026, 11, 14, 2, 20)),
    flight('CJU', 'GMP', utc(2026, 11, 14, 3, 9), utc(2026, 11, 14, 4, 23)),
    flight('GMP', 'KIX', utc(2026, 11, 14, 23, 29), utc(2026, 11, 15, 1, 9), false)
  ];
  let s = L.recency(recs, asOf);
  assert.equal(s.flightTakeoffs, 2);
  assert.equal(s.isCurrent, false);
  assert.equal(s.validUntil, null);
  recs.push(L.newEntry({ logDate: '2026-10-30', isSimulator: true, takeoffs: 3, landings: 3 }));
  recs.push(Object.assign(flight('ICN', 'TPE', utc(2026, 11, 20, 0, 0), utc(2026, 11, 20, 2, 30)), { deleted: true }));
  s = L.recency(recs, asOf);
  assert.equal(s.simLandings, 3);
  assert.equal(s.flightTakeoffs, 2); // 삭제된 기록 제외
  assert.equal(s.isCurrent, true);
  assert.ok(s.validUntil > asOf);
});

test('이월 누계', () => {
  const carry = { total: 8584 * 60 + 14, pic: 1954 * 60 + 12, night: 0, instrument: 0, asOf: '2026-11-21' };
  const old = flight('ICN', 'CSX', utc(2026, 11, 20, 12, 9), utc(2026, 11, 20, 15, 36));
  const neu = flight('ICN', 'SGN', utc(2026, 11, 24, 23, 19), utc(2026, 11, 25, 5, 4));
  const t = L.totals([old, neu], carry);
  assert.equal(t.total, 8584 * 60 + 14 + 345);
  assert.equal(t.pic, 1954 * 60 + 12 + 345);
  assert.equal(t.flights, 1);
  assert.equal(L.totals([old, neu], null, { from: '2026-11-01', through: '2026-11-30' }).total, 207 + 345);
});

test('백업·합치기', () => {
  const a = flight('ICN', 'CTS', utc(2026, 10, 31, 23, 2), utc(2026, 11, 1, 1, 42));
  const b = L.readBackup(JSON.stringify(L.makeBackup([a], { total: 100 })));
  assert.equal(b.entries[0].id, a.id);
  assert.equal(b.carryForward.total, 100);
  assert.throws(() => L.readBackup('{"x":1}'));
  const edited = Object.assign({}, a, { remarks: '고침', updatedAt: a.updatedAt + 1000 });
  const gone = Object.assign({}, a, { deleted: true, updatedAt: a.updatedAt - 1000 });
  const m = L.mergeEntries([a], [edited, L.newEntry({ logDate: '2026-11-02' })]);
  assert.equal(m.added, 1); assert.equal(m.updated, 1);
  assert.equal(m.merged.find(e => e.id === a.id).remarks, '고침');
  assert.equal(L.mergeEntries([a], [gone]).updated, 0); // 오래된 삭제는 무시
});

test('회사 양식 CSV', () => {
  const e = flight('ICN', 'CTS', utc(2026, 10, 31, 23, 2), utc(2026, 11, 1, 1, 42), true,
    { off: utc(2026, 10, 31, 23, 20), on: utc(2026, 11, 1, 1, 27), flightNumber: 'OZ174', registration: 'HL8399', aircraftType: 'A321', remarks: 'a, b' });
  L.recalc(e, {});
  const row = L.toCSV([e]).split('\r\n')[1];
  assert.ok(row.startsWith('2026/11/01,A321,HL8399,OZ174,ICN-CTS,,C,10/31 23:02,11/01 01:42,2:40,2:07,'), row);
  assert.ok(row.endsWith(',*,*,2320,0127,,"a, b"'), row);
});

// 실제 MCDU 사진을 Tesseract.js로 읽은 결과 (빗금 0, Z, 화면 테두리 잡티 등으로 여러 글자가 틀림)
const real = name => require('./fixtures/' + name);
const four = r => [r.out, r.off, r.on, r.in].map(ct).concat([r.block, r.flight]);

test('실제 OCR 결과: 오독을 검산으로 모두 복원', () => {
  const r = L.parseOOOI(real('oooi-tesseract-oz731.json'));
  assert.equal(r.flightID, 'OZ731');
  assert.deepEqual([r.origin, r.destination], ['RKSI', 'VVTS']);
  assert.deepEqual(four(r), ['2319', '2341', '0453', '0504', 345, 312]);
  assert.equal(r.confident, true);
  assert.ok(r.notes.some(n => n.field === 'out' && n.kind === 'corrected'));
  assert.ok(!r.notes.some(n => n.kind === 'mismatch'));
});

test('실제 OCR 결과: 기울어진 사진 여러 번 읽은 것 합치기', () => {
  const sets = real('oooi-tesseract-oz731-tilted.json');
  assert.ok(Array.isArray(sets[0]) && sets.length >= 2);
  const first = L.parseOOOI(sets[0]);
  assert.equal(first.confident, false); // 한 번만 읽어서는 부족
  const r = L.parseOOOI(sets);
  assert.deepEqual(four(r), ['2319', '2341', '0453', '0504', 345, 312]);
});

test('사진 기울기 추정', () => {
  const sets = real('oooi-tesseract-oz731-tilted.json');
  const skew = L.estimateSkew(sets[0], 1126 / 2000);
  assert.ok(Math.abs(skew) > 2 && Math.abs(skew) < 6, String(skew));
});

test('화면 UTC를 못 읽었으면 촬영 시각 사용 (자정 직후 촬영)', () => {
  const r = { screenDay: 26, screenMonth: 11, screenYear: 2026, screenUTC: null };
  const shot = utc(2026, 11, 26, 0, 5);
  assert.equal(L.referenceTime(r, shot, true), shot);
  const t = L.resolveTimes({ out: 18 * 60, off: 18 * 60 + 15, on: 23 * 60 + 40, in: 23 * 60 + 50 }, shot);
  assert.equal(t.in, utc(2026, 11, 25, 23, 50));
  assert.equal(L.referenceTime(r, utc(2026, 12, 20, 0, 0), true), utc(2026, 11, 26, 23, 59)); // 촬영 시각이 동떨어지면 화면 날짜
});

test('공항 코드 한 글자 오독 수정', () => {
  const t = photo(); t.find(x => x.text === 'RKSI/VVT').text = 'RKST/VYTS';
  const r = L.parseOOOI(t);
  assert.deepEqual([r.origin, r.destination], ['RKSI', 'VVTS']);
});

/* ===== 조종사 역할·경력·양식 ===== */

const fl = (o, d, out, inn, extra) => L.recalc(L.newEntry(Object.assign({ origin: o, destination: d, out, in: inn, aircraftType: 'A321', registration: 'HL8399' }, extra)),
  { takeoff: true, landing: true });

test('예전 Duty 코드에서 역할 읽기', () => {
  assert.equal(L.fnOf({ duty: 'C' }), 'PIC');
  assert.equal(L.fnOf({ duty: 'F' }), 'SIC');
  assert.equal(L.fnOf({ duty: 'I' }), 'PIC');
  assert.equal(L.instructingOf({ duty: 'I' }), true);
  assert.equal(L.fnOf({ fn: 'PICUS', duty: 'F' }), 'PICUS');
});

test('역할별 시간과 회사 Duty 코드', () => {
  const e = fl('RKSI', 'RJCC', utc(2026, 10, 31, 23, 2), utc(2026, 11, 1, 1, 42), { fn: 'PIC', instructing: true });
  assert.deepEqual(L.functionTime(e), { pic: 160, picus: 0, sic: 0, relief: 0, dual: 0, instructor: 160, examiner: 0 });
  assert.equal(e.duty, 'C');
  const f = fl('RKSI', 'RJCC', utc(2026, 10, 31, 23, 2), utc(2026, 11, 1, 1, 42), { fn: 'SIC' });
  assert.equal(f.duty, 'F');
  assert.equal(f.ifr, 160); // IFR 기본 = 블록
});

test('경력 단계', () => {
  const periods = [{ from: '2012-03-01', fn: 'SIC', title: '부기장' }, { from: '2019-07-01', fn: 'PIC', title: '기장' }, { from: '2023-01-15', fn: 'PIC', title: '교관', instructor: true }];
  assert.equal(L.careerAt(periods, '2015-05-05').title, '부기장');
  assert.equal(L.careerAt(periods, '2019-07-01').title, '기장');
  assert.equal(L.careerAt(periods, '2026-11-25').instructor, true);
  assert.equal(L.careerAt(periods, '2010-01-01'), null);
});

test('FAA 야간 (일몰 1시간 후)', () => {
  const icn = L.airportDB().get('RKSI');
  const s = L.sunTimes(utc(2026, 11, 10, 9, 0), icn.lat, icn.lon); // 18:00 KST
  assert.equal(s.up, false);
  const setKst = new Date(s.set + 9 * 3600e3).toISOString().slice(11, 16);
  assert.ok(setKst >= '17:15' && setKst <= '17:35', setKst);
  assert.equal(L.isFaaNight(s.set + 30 * 60000, icn), false);
  assert.equal(L.isFaaNight(s.set + 70 * 60000, icn), true);
  assert.equal(L.isFaaNight(utc(2026, 11, 10, 3, 0), icn), false); // 정오
});

test('누계: 이월 + 역할별', () => {
  const carry = { total: 600000, pic: 100000, sic: 400000, instructor: 5000, landingsDay: 900, asOf: '2026-11-21' };
  const a = fl('RKSI', 'VVTS', utc(2026, 11, 24, 23, 19), utc(2026, 11, 25, 5, 4), { fn: 'PIC', instructing: true, approaches: 1, holding: true });
  const b = fl('RKSI', 'RJCC', utc(2026, 11, 20, 0, 0), utc(2026, 11, 20, 2, 0), { fn: 'PIC' }); // 이월 기준일 이전
  const t = L.totalsFull([a, b], carry);
  assert.equal(t.total, 600000 + 345);
  assert.equal(t.pic, 100000 + 345);
  assert.equal(t.sic, 400000);
  assert.equal(t.instructor, 5000 + 345);
  assert.equal(t.multiPilot, 345);
  assert.equal(t.xc, 345);
  assert.equal(t.landingsDay, 901);
  assert.equal(t.approaches, 1);
});

test('FAA 최근 비행 요건', () => {
  const asOf = utc(2026, 11, 25, 12, 0);
  const list = [];
  for (let i = 0; i < 6; i++) list.push(fl('RKSI', 'RJCC', utc(2026, 9, 1 + i, 0, 0), utc(2026, 9, 1 + i, 2, 0), { approaches: 1, holding: i === 0 }));
  // 야간 착륙 3회 (KST 밤 11시 착륙)
  for (let i = 0; i < 3; i++) list.push(fl('RJCC', 'RKSI', utc(2026, 11, 10 + i, 11, 30), utc(2026, 11, 10 + i, 14, 0)));
  const c = L.faaCurrency(list, asOf);
  assert.equal(c.night.landings, 3);
  assert.equal(c.night.isCurrent, true);
  assert.equal(c.instrument.approaches, 6);
  assert.equal(c.instrument.isCurrent, true);
  assert.equal(new Date(c.instrument.validUntil).toISOString().slice(0, 10), '2027-03-31');
});

test('ICAO 양식: 칸 값, 페이지 합계, 이월', () => {
  const carry = { total: 100 * 60, pic: 40 * 60, sic: 60 * 60, multiPilot: 100 * 60, landingsDay: 10, asOf: '2026-10-31' };
  const list = [
    fl('RKSI', 'RJCC', utc(2026, 11, 1, 0, 0), utc(2026, 11, 1, 2, 0), { fn: 'PIC' }),
    fl('RJCC', 'RKSI', utc(2026, 11, 1, 3, 0), utc(2026, 11, 1, 5, 30), { fn: 'SIC', picName: 'KIM' }),
    fl('RKSI', 'VVTS', utc(2026, 11, 24, 23, 19), utc(2026, 11, 25, 5, 4), { fn: 'PIC' }),
    L.newEntry({ logDate: '2026-11-10', isSimulator: true, aircraftType: 'A320', fstdType: 'FFS', block: 240, takeoffs: 2, landings: 2 })
  ];
  const log = L.buildLog(list, { format: 'icao', carry, rowsPerPage: 2 });
  assert.equal(log.rowCount, 4);
  assert.equal(log.pages.length, 2);
  const col = k => log.cols.findIndex(c => c.key === k);
  const r0 = log.pages[0].rows[0].cells;
  assert.equal(r0[col('date')], '01/11/26');
  assert.equal(r0[col('depPlace')], 'RKSI');
  assert.equal(r0[col('depTime')], '00:00');
  assert.equal(r0[col('acType')], 'Airbus A321');
  assert.equal(r0[col('picName')], 'SELF');
  assert.equal(log.pages[0].rows[1].cells[col('picName')], 'KIM');
  assert.equal(log.pages[0].broughtForward.total, 6000);
  assert.equal(log.pages[0].pageTotal.total, 270);
  assert.equal(log.pages[1].broughtForward.total, 6270);
  assert.equal(log.pages[1].total.total, 6270 + 345);
  assert.equal(log.pages[1].total.fnPic, 2400 + 120 + 345);
  assert.equal(log.pages[1].total.fnCop, 3600 + 150);
  assert.equal(log.pages[1].total.fstdTime, 240);
  assert.equal(log.pages[1].rows[0].cells[col('fstdType')], 'A320 FFS');
  // 기간 지정: 시작 전 기록은 이월에 들어감
  const nov24 = L.buildLog(list, { format: 'icao', carry, from: '2026-11-20' });
  assert.equal(nov24.rowCount, 1);
  assert.equal(nov24.pages[0].broughtForward.total, 6000 + 270);
});

test('FAA 양식: 10진수 시간과 SIC 합산', () => {
  const list = [fl('RKSI', 'RJCC', utc(2026, 11, 1, 0, 0), utc(2026, 11, 1, 2, 20), { fn: 'PICUS', approaches: 1, approachType: 'ILS 01R' })];
  const log = L.buildLog(list, { format: 'faa' });
  const cols = log.cols, cells = log.pages[0].rows[0].cells;
  const v = k => L.cellText(cols.find(c => c.key === k), cells[cols.findIndex(c => c.key === k)], log.format);
  assert.equal(v('sic'), '2.3');
  assert.equal(v('pic'), '');
  assert.equal(v('cat'), 'AMEL');
  assert.ok(v('remarks').includes('PICUS') && v('remarks').includes('ILS 01R'));
  const csv = L.formatCSV(list, { format: 'faa' });
  assert.ok(csv.split('\r\n')[0].includes('Total duration of flight'));
});

/* ===== 월간 스케줄 → 예정 비행 ===== */
const XLSX = require('xlsx');
const SKD = require('../skd-core.js');
const LS = require('../logbook/logbook-skd.js');
const skdRows = () => XLSX.utils.sheet_to_json(XLSX.readFile(require('path').join(__dirname, 'fixtures', 'sample.xls')).Sheets['sheet 1'], { header: 1, raw: false, defval: '' });

test('스케줄 → 예정 비행 (기장 입장)', () => {
  const D = SKD.parseSkd(skdRows());
  const r = LS.importSchedule(D, { careers: [{ from: '2020-01-01', fn: 'PIC', aircraftType: 'A321' }] });
  assert.equal(r.add.length, 6);
  const a = r.add[0];
  assert.equal(a.planned, true);
  assert.equal(a.flightNumber, 'OZ8236');
  assert.deepEqual([a.origin, a.destination], ['RKPC', 'RKTU']);
  assert.equal(a.schedOut, utc(2026, 12, 1, 10, 15)); // 19:15 KST
  assert.equal(a.schedIn, utc(2026, 12, 1, 11, 25));
  assert.equal(a.logDate, '2026-12-01');
  assert.equal(a.fn, 'PIC');
  assert.equal(a.roleSure, true);
  assert.equal(a.picName, '');
  assert.equal(a.aircraftType, 'A321');
  assert.ok(a.crew.includes('김부기 F/O'));
  const last = r.add[5]; // 12/31 23:30 → 01/01 00:40 KST
  assert.equal(last.schedIn, utc(2026, 12, 31, 15, 40));
  // 예정 비행은 누계·출력에 안 들어감
  assert.equal(L.totalsFull(r.add).flights, 0);
  assert.equal(L.buildLog(r.add, { format: 'icao' }).rowCount, 0);
  // 다시 가져오면 중복 안 됨
  const again = LS.importSchedule(D, { existing: r.add });
  assert.equal(again.add.length, 0);
  assert.equal(again.skipped, 6);
});

test('스케줄 → 예정 비행 (부기장 입장: 기장 이름 자동)', () => {
  const D = Object.assign({}, SKD.parseSkd(skdRows()));
  D.emp = '100002';
  D.legs = D.legs.filter(l => l.crew.some(c => c.emp === '100002'));
  const r = LS.importSchedule(D, {});
  assert.equal(r.add.length, 5);
  assert.equal(r.add[0].fn, 'SIC');
  assert.equal(r.add[0].picName, '홍길동');
  assert.equal(r.add[0].duty, 'F');
});

test('직급으로 역할 추정', () => {
  assert.deepEqual(LS.roleFrom('', 'CAP'), { fn: 'PIC', sure: false });
  assert.deepEqual(LS.roleFrom('F', 'CAP'), { fn: 'SIC', sure: true });
  assert.deepEqual(LS.roleFrom('X', 'TRAINEE'), { fn: null, sure: false });
});

test('스캔과 예정 비행 연결', () => {
  const D = SKD.parseSkd(skdRows());
  const planned = LS.importSchedule(D, {}).add;
  const m = LS.matchPlanned(planned, 'OZ8237', utc(2026, 12, 1, 11, 58));
  assert.equal(m.flightNumber, 'OZ8237');
  assert.equal(LS.matchPlanned(planned, 'OZ8237', utc(2026, 12, 5, 11, 58)), null);
  // 편명을 못 읽었으면 시각이 가장 가까운 예정 비행
  assert.equal(LS.matchPlanned(planned, '', utc(2026, 12, 2, 9, 45)).flightNumber, 'OZ8149');
});

/* ===== Crew Roster Report (xlsx) — 가상 승무원 데이터, 실제와 같은 칸 배치 ===== */
function cwpRows(meCode = 'P1', meId = '9000001') {
  const blank = () => Array(20).fill('');
  const r = cells => { const a = blank(); for (const [i, v] of Object.entries(cells)) a[i] = v; return a; };
  const head = r({ 1: 'Flight/Activity ', 2: 'From', 3: 'STD', 4: 'To', 5: 'STA', 6: 'A/C', 7: 'Acting rank', 8: 'Duty', 10: 'PIC code', 11: 'Crew ID', 12: 'Name', 14: 'Comment', 16: 'Special Duty Code' });
  const leg = (fl, from, std, to, sta, ac, code, id, name, rank) => r({ 1: fl, 2: from, 3: std, 4: to, 5: sta, 6: ac, 7: rank, 8: 'FLY', 10: code, 11: id, 13: name });
  const crew = (code, id, name, rank, duty = 'FLY') => r({ 7: rank, 8: duty, 10: code, 11: id, 13: name });
  const other = meCode === 'P1' ? ['F1', '9000002', 'KIM FO', 'FO'] : ['P1', '9000003', 'PARK CAP', 'CAP'];
  return [
    r({ 1: 'HONG GILDONG  | 9000001  | 32S  | CAP ', 9: 'FLY 10:00 TVL 00:00 DO 10' }),
    head,
    leg('KE333Z', 'ICN', '2026-12-08 12:50', 'PEK', '2026-12-08 14:10', '32A', meCode, meId, 'HONG GILDONG', meCode === 'P1' ? 'CAP' : 'FO'),
    crew(...other),
    leg('KE358Z', 'CAN', '2026-12-16 01:15', 'ICN', '2026-12-16 05:40', '2QB', meCode, meId, 'HONG GILDONG', meCode === 'P1' ? 'CAP' : 'FO'),
    head, // 페이지가 바뀌어 머리글이 다시 나오고, 앞 비행의 승무원이 이어짐
    crew(...other),
    r({ 1: 'SBY', 2: 'ICN', 3: '2026-12-20 08:00', 4: 'ICN', 5: '2026-12-20 16:00', 7: 'CAP', 8: 'SBY', 11: meId, 13: 'HONG GILDONG' })
  ];
}

test('Crew Roster: 양식 판별과 현지 시각 → UTC', () => {
  assert.equal(LS.detectFormat(cwpRows()), 'cwp');
  assert.equal(LS.detectFormat(skdRows()), 'skd');
  const r = LS.importRoster(cwpRows(), { careers: [{ from: '2020-01-01', fn: 'PIC', aircraftType: 'A321' }] });
  assert.equal(r.format, 'cwp');
  assert.equal(r.emp, '9000001');
  assert.equal(r.add.length, 2);
  assert.deepEqual(r.other, ['SBY (SBY)']);
  const [a, b] = r.add;
  assert.equal(a.flightNumber, 'KE333');
  assert.deepEqual([a.origin, a.destination], ['RKSI', 'ZBAA']);
  assert.equal(a.schedOut, utc(2026, 12, 8, 3, 50));   // 12:50 KST
  assert.equal(a.schedIn, utc(2026, 12, 8, 6, 10));    // 14:10 베이징
  assert.equal(b.schedOut, utc(2026, 12, 15, 17, 15)); // 01:15 광저우
  assert.equal(b.schedIn, utc(2026, 12, 15, 20, 40));  // 05:40 KST
  assert.equal(b.logDate, '2026-12-16');
  assert.equal(a.fn, 'PIC');
  assert.equal(a.acCode, '32A');
  assert.equal(a.aircraftType, 'A321');
  assert.ok(b.crew.includes('KIM FO')); // 페이지 넘어간 승무원 줄도 붙음
});

test('Crew Roster: 부기장(F1)이면 기장(P1) 이름 자동', () => {
  const r = LS.importRoster(cwpRows('F1'), {});
  assert.equal(r.add[0].fn, 'SIC');
  assert.equal(r.add[0].picName, 'PARK CAP');
  assert.equal(LS.roleFromCode('P2', 'CAP').fn, 'RELIEF');
});

test('Crew Roster: 기종 코드 매핑과 스캔 연결(편명 끝 문자 무시)', () => {
  const r = LS.importRoster(cwpRows(), { aircraft: [{ code: '32A', name: 'Airbus A321', mp: true, me: true, cls: 'AMEL', turbine: true }] });
  assert.equal(r.add[0].aircraftType, '32A');
  assert.equal(L.aircraftInfo('32A', [{ code: '32A', name: 'Airbus A321' }]).name, 'Airbus A321');
  assert.equal(LS.matchPlanned(r.add, 'KE333', utc(2026, 12, 8, 3, 55)).flightNumber, 'KE333');
});

test('회사 기종 코드 → A321', () => {
  const r = LS.importRoster(cwpRows(), { careers: [{ from: '2020-01-01', fn: 'PIC', aircraftType: 'B777' }] });
  assert.equal(r.add[0].aircraftType, 'A321'); // 32A
  assert.equal(r.add[1].aircraftType, 'A321'); // 2QB
  assert.equal(L.aircraftInfo('3QR').name, 'Airbus A321');
  // 설정에서 코드를 따로 정하면 그게 우선
  assert.equal(LS.importRoster(cwpRows(), { aircraft: [{ code: '32A', name: 'Airbus A321neo' }] }).add[0].aircraftType, '32A');
});

/* ===== 함께 탄 조종사 · 취소된 비행 ===== */
test('스케줄에서 함께 탄 조종사 이름', () => {
  const a = LS.importRoster(cwpRows('P1'), {}).add[0];
  assert.equal(a.picName, '');
  assert.equal(a.copilotName, 'KIM FO');
  const b = LS.importRoster(cwpRows('F1'), {}).add[0];
  assert.equal(b.picName, 'PARK CAP');
  assert.equal(b.copilotName, '');
  const s = LS.importRoster(skdRows(), {}).add[0];
  assert.equal(s.copilotName, '김부기');
});

test('다시 가져올 때 빠진 예정 비행 = 취소', () => {
  const first = LS.importRoster(cwpRows(), {}).add;
  const manual = L.newEntry({ planned: true, source: 'manual', flightNumber: 'KE999', logDate: '2026-12-10', schedOut: utc(2026, 12, 10, 0, 0) });
  const gone = L.newEntry({ planned: true, source: 'schedule', flightNumber: 'KE111', logDate: '2026-12-09', schedOut: utc(2026, 12, 9, 0, 0) });
  const outside = L.newEntry({ planned: true, source: 'schedule', flightNumber: 'KE222', logDate: '2026-11-30', schedOut: utc(2026, 11, 30, 0, 0) });
  const r = LS.importRoster(cwpRows(), { existing: first.concat([manual, gone, outside]) });
  assert.equal(r.add.length, 0);
  assert.deepEqual(r.cancelled.map(e => e.flightNumber), ['KE111']); // 직접 만든 것·기간 밖은 그대로
});

test('함께 탄 사람 찾기', () => {
  const mk = (d, extra) => L.recalc(L.newEntry(Object.assign({ origin: 'RKSI', destination: 'RJBB', out: utc(2026, 11, d, 0, 0), in: utc(2026, 11, d, 2, 0) }, extra)), { takeoff: true, landing: true });
  const list = [
    mk(1, { fn: 'PIC', copilotName: 'KIM FO' }),
    mk(5, { fn: 'PIC', copilotName: 'kim fo, LEE FO' }),
    mk(9, { fn: 'SIC', picName: 'PARK CAP', crewList: [{ name: 'PARK CAP', rank: 'CAP', code: 'P1' }] }),
    Object.assign(L.newEntry({ planned: true, copilotName: 'KIM FO', logDate: '2026-11-20' }))
  ];
  assert.deepEqual(L.crewNamesOf(list[2]), ['PARK CAP']);
  const idx = L.crewIndex(list);
  assert.equal(idx[0].name, 'KIM FO');
  assert.equal(idx[0].count, 2); // 예정 비행은 빼고, 대소문자 무시
  assert.equal(idx[0].first, '2026-11-01');
  assert.equal(idx[0].last, '2026-11-05');
  assert.deepEqual(L.crewIndex(list, 'park').map(x => x.name), ['PARK CAP']);
});

test('취소 감지는 그 달 전체 기준, 함께 탄 사람은 고친 이름 우선', () => {
  const first = LS.importRoster(skdRows(), {}).add; // 12/01 ~ 12/31
  const onlyFirstDay = skdRows().slice(0, 9);      // 12/01 비행만 남은 스케줄
  const r = LS.importRoster(onlyFirstDay, { existing: first });
  assert.deepEqual(r.cancelled.map(e => e.flightNumber), ['OZ8148', 'OZ8149', 'OZ8984', 'OZ8999']);
  const e = Object.assign({}, first[0], { copilotName: 'LEE FO' });
  assert.deepEqual(L.crewNamesOf(e), ['LEE FO']); // 스케줄 원래 부기장(김부기)은 빼고
});

/* ===== 로그북 목록 보기 ===== */
test('목록: 오늘·예정 / 기록 / 전체, 정렬, 필터', () => {
  const now = utc(2026, 11, 27, 3, 0), today = '2026-11-27';
  const rec = (d, extra) => L.recalc(L.newEntry(Object.assign({ origin: 'RKSI', destination: 'RJBB', aircraftType: 'A321', out: utc(2026, 11, d, 0, 0), in: utc(2026, 11, d, 2, 0) }, extra)), { takeoff: true, landing: true });
  const plan = (d, extra) => L.newEntry(Object.assign({ planned: true, source: 'schedule', flightNumber: 'KE' + d, origin: 'RKSS', destination: 'RKPC', logDate: `2026-11-${String(d).padStart(2, '0')}`, schedOut: utc(2026, 11, d, 1, 0), schedIn: utc(2026, 11, d, 2, 10) }, extra));
  const list = [
    rec(10, { flightNumber: 'OZ10', fn: 'PIC' }), rec(20, { flightNumber: 'OZ20', fn: 'SIC', registration: 'HL8399' }), rec(27, { flightNumber: 'OZ27', fn: 'PIC', instructing: true }),
    L.newEntry({ isSimulator: true, logDate: '2026-11-15', block: 240 }),
    plan(25), plan(27), plan(28), plan(30), Object.assign(plan(29), { deleted: true })
  ];
  const ids = v => v.items.map(e => e.flightNumber || 'SIM');
  const up = L.logView(list, { tab: 'up', sort: 'asc', now, today });
  assert.deepEqual(ids(up), ['OZ27', 'KE27', 'KE28', 'KE30']); // 오늘 비행부터
  assert.deepEqual(up.stale.map(e => e.flightNumber), ['KE25']);   // 기록 안 한 지난 예정
  assert.equal(up.totals.planned, 3);
  assert.equal(up.totals.plannedBlock, 210);
  assert.deepEqual(ids(L.logView(list, { tab: 'up', sort: 'desc', now, today })), ['KE30', 'KE28', 'KE27', 'OZ27']);
  const r = L.logView(list, { tab: 'rec', sort: 'desc', now, today });
  assert.deepEqual(ids(r), ['OZ27', 'OZ20', 'SIM', 'OZ10']);
  assert.equal(r.totals.flights, 3);
  assert.equal(r.totals.block, 360);
  const all = L.logView(list, { tab: 'all', sort: 'asc', now, today });
  assert.equal(all.items[all.todayIndex].logDate, '2026-11-27');
  // 필터
  const f = (filter, tab = 'rec') => ids(L.logView(list, { tab, sort: 'asc', now, today, filter }));
  assert.deepEqual(f({ fn: 'PIC' }), ['OZ10', 'OZ27']);
  assert.deepEqual(f({ fn: 'SIC' }), ['OZ20']);
  assert.deepEqual(f({ fn: 'instr' }), ['OZ27']);
  assert.deepEqual(f({ kind: 'sim' }), ['SIM']);
  assert.deepEqual(f({ reg: 'hl 8399' }), ['OZ20']);
  assert.deepEqual(f({ period: 'custom', from: '2026-11-15', to: '2026-11-20' }), ['SIM', 'OZ20']);
  assert.deepEqual(f({ apt: 'CJU' }, 'all'), ['KE25', 'KE27', 'KE28', 'KE30']);
  assert.deepEqual(L.periodRange('lastMonth', '2026-01-15'), ['2025-12-01', '2025-12-31']);
  assert.deepEqual(L.periodRange('90d', '2026-11-27'), ['2026-08-30', '2026-11-27']);
  assert.equal(L.filterActive({ period: '', night: false }), false);
  assert.equal(L.filterActive({ fn: 'PIC' }), true);
});

test('계기 접근: VISUAL은 계기 접근에서 제외, 순항 교대·옵저버 칸', () => {
  const mk = (extra) => L.recalc(L.newEntry(Object.assign({ origin: 'RKSI', destination: 'RJBB', aircraftType: 'A321', out: utc(2026, 11, 1, 0, 0), in: utc(2026, 11, 1, 2, 0) }, extra)), {});
  const ils = mk({ fn: 'PIC', approaches: 2, approachType: 'ILS' }), vis = mk({ fn: 'PIC', approaches: 1, approachType: 'VISUAL' });
  assert.equal(L.instApproaches(ils), 2);
  assert.equal(L.instApproaches(vis), 0);
  assert.equal(L.totalsFull([ils, vis]).approaches, 2);
  const faa = L.buildLog([ils, vis], { format: 'faa' });
  const col = k => faa.cols.findIndex(c => c.key === k);
  assert.equal(faa.pages[0].rows[0].cells[col('app')], 2);
  assert.ok(faa.pages[0].rows[0].cells[col('remarks')].includes('2× ILS'));
  const crz = mk({ fn: 'RELIEF' }), obs = mk({ fn: 'OBS' });
  const icao = L.buildLog([crz, obs], { format: 'icao' });
  assert.equal(icao.rowCount, 1);                                   // 옵저버는 출력·누계에 안 들어감
  assert.equal(icao.pages[0].pageTotal.fnCop, 120);                  // CRZ → ICAO Co-pilot
  assert.equal(L.buildLog([crz], { format: 'faa' }).pages[0].pageTotal.sic, 120); // CRZ → FAA SIC
  assert.equal(L.totalsFull([crz, obs]).flights, 1);
});

test('실계기: 비행시간 − 2분 규칙', () => {
  const e = L.recalc(L.newEntry({ origin: 'RKSI', destination: 'RJCC', out: utc(2026, 11, 1, 0, 0), off: utc(2026, 11, 1, 0, 15), on: utc(2026, 11, 1, 2, 22), in: utc(2026, 11, 1, 2, 30) }), { instrumentRule: 'flight2' });
  assert.equal(e.flight, 127);
  assert.equal(e.instrument, 125); // 회사 로그북: T/S 2:07 → I/T 2:05
});

/* ===== 회사 Flight Log 사진 (가상 데이터, 실제 OCR 오독 유형을 흉내) ===== */
const CL = require('../logbook/logbook-companylog.js');
test('회사 로그: 줄 해석과 오독 복원', () => {
  const W = (text, x) => ({ text, x0: x - 0.005, x1: x + 0.005 });
  const line = (text, stars) => ({ text, words: text.split(/\s+/).map((t, i) => W(t, 0.02 + i * 0.05)).concat(stars.map(x => W('*', x))) });
  const lines = [
    { text: '| 9000:14 | 2100:48 | 2000:12 2000:12 2400:53 5800:11 | 9:24 hr | 0:0 hr |' },
    line('2026/12/01 |A321|8399 101  ICN-CTS     C  11/3023:02 12/0101:42 2:40 2:07 0:00 [2:05]', [0.94, 0.99]),
    line('2026/12/01] A321 8399 102  CTS-ICN     C 12/0102:59 12/0106:224 3:25 2:59 |0:00|2:57]', [0.94]),
    line('2026/12/03 A321 8279 8993 GMP-CWU     C  12/031006 12/0311:29 1:23 1:00]1:23]0:58|', [0.94]),
    line('[2026/12/03 A321 8279 8988 CM-GMP    C  12/0312:09 12/03 13:23 1:14 0:55\'1:14]0:53|', [0.99]),
    line('|   2026/12/04|A321|8398 736  SGN-ICN      C  12/0317:47 12/0322:59 5:12 442 500440] |', []),
    { text: 'Based on last flight log data from AFLIS                     2026/12/04' }
  ];
  const r = CL.parseCompanyLog(lines);
  assert.equal(r.rows.length, 5);
  const [a, b, c, d, e] = r.rows;
  assert.equal(a.out, utc(2026, 11, 30, 23, 2));     // 12월 1일 줄인데 R/O는 11/30 (UTC)
  assert.equal(a.in, utc(2026, 12, 1, 1, 42));
  assert.deepEqual([a.block, a.flight, a.night, a.instrument], [160, 127, 0, 125]);
  assert.deepEqual([a.takeoff, a.landing], [true, true]);
  assert.equal(b.in, utc(2026, 12, 1, 6, 24));        // "06:224" → 06:24
  assert.deepEqual([b.takeoff, b.landing], [true, false]);
  assert.deepEqual([c.origin, c.destination], ['GMP', 'CJU']); // CWU → 비행시간으로 CJU
  assert.deepEqual([d.origin, d.destination], ['CJU', 'GMP']); // CM → 앞 구간으로 CJU
  assert.deepEqual([d.takeoff, d.landing], [false, true]);
  assert.deepEqual([e.block, e.flight, e.night, e.instrument], [312, 282, 300, 280]); // "442 500440"
  assert.ok(r.rows.every(x => x.ok), JSON.stringify(r.rows.map(x => x.issues)));
  assert.equal(r.summary.total, 9000 * 60 + 14);
  assert.equal(r.summary.asOf, '2026-12-04');
  const carry = CL.carryFromSummary(r.summary, r.rows);
  assert.equal(carry.asOf, '2026-11-30');
  assert.equal(carry.total, 9000 * 60 + 14 - (160 + 205 + 83 + 74 + 312));
  const entry = CL.rowToEntry(a, { airline: 'OZ' });
  assert.equal(entry.flightNumber, 'OZ101');
  assert.deepEqual([entry.origin, entry.destination, entry.fn, entry.block, entry.instrument], ['RKSI', 'RJCC', 'PIC', 160, 125]);
});

test('회사 로그 형식: 기종 계열 누계, 90일 기록, Check·훈련 줄', () => {
  assert.equal(L.typeFamily('A321'), 'A320');
  assert.equal(L.typeFamily('3QR'), 'A320');
  assert.equal(L.typeFamily('B77W'), 'B777');
  const mk = (d, extra) => L.recalc(L.newEntry(Object.assign({ origin: 'RKSI', destination: 'RJBB', aircraftType: 'A321', out: utc(2026, 11, d, 0, 0), in: utc(2026, 11, d, 2, 0) }, extra)), { takeoff: true, landing: true });
  const list = [mk(10, { fn: 'PIC' }), mk(12, { fn: 'SIC' }), mk(14, { fn: 'PIC', aircraftType: 'B738' }),
    L.newEntry({ isSimulator: true, logDate: '2026-11-05', takeoffs: 4, landings: 4, nightTakeoffs: 1, nightLandings: 1, block: 240 })];
  const carry = { total: 6000, pic: 3000, typeName: 'A320', typeTotal: 5000, typePic: 2500, asOf: '2026-10-31' };
  const s = L.companySummary(list, carry, 'A320', '2026-11-01', '2026-11-30');
  assert.deepEqual([s.total, s.typeTotal, s.typePic, s.pic, s.month], [6360, 5240, 2620, 3240, 360]);
  const rec = L.companyRecency(list, utc(2026, 11, 27, 0, 0));
  assert.deepEqual(rec.to, { flight: 3, simDay: 3, simNight: 1, ttl: 7 });
  const r = CL.parseCompanyLog([
    { text: '|     2025/10/26               Recurrent (2nd half)                  SIM        oo       SBE' },
    { text: '2025/11/07                         CAT-I/IIIl Recurrent' },
    { text: '2026/08/31                             Recurrent RTE' },
    { text: '2026/04/25    Recurrent 1st half)   SIM  SBE' },
    { text: '2026/10/30    CAT-I/Il/Ill Recurrent Sim' },
    { text: '2018/06/07    7/0 & L/D    SIMULATOR TRAIN' },
    { text: '|     2018/11/01                   T/0 & L/D                    © SIMULATOR TRAIN|' }
  ]);
  assert.deepEqual(r.checks.map(c => [c.date, c.course, c.kind, c.note]), [
    ['2025-10-26', 'Recurrent (2nd half)', 'SIM', 'SBE'], ['2025-11-07', 'CAT-I/II/III Recurrent', 'SIM', ''], ['2026-08-31', 'Recurrent', 'RTE', ''],
    ['2026-04-25', 'Recurrent (1st half)', 'SIM', 'SBE'], ['2026-10-30', 'CAT-I/II/III Recurrent', 'SIM', '']]);
  assert.deepEqual(r.training, [{ date: '2018-06-07', course: 'T/O & L/D', note: 'SIMULATOR TRAINING' }, { date: '2018-11-01', course: 'T/O & L/D', note: 'SIMULATOR TRAINING' }]);
});

test('회사 Flight Log PDF: 글자 조각 → 줄 → 기록, Duty 코드 역할, 회사 누계', () => {
  // 한 글자씩 놓인 PDF 글자 조각 (실제 회사 PDF와 같은 칸 위치, 가짜 값)
  const put = (items, y, x, text) => [...text].forEach((c, i) => items.push({ str: c, x: x + i * 4.6, y, w: 4.6, h: 9 }));
  const page = [];
  put(page, 761, 71, '홍길동(GILDONG /HONG)'); put(page, 761, 236, '123456'); put(page, 761, 330, 'A320'); put(page, 761, 423, 'CAP'); put(page, 761, 512, 'KOR');
  put(page, 677, 41, '1000:00'); put(page, 677, 102, '300:00'); put(page, 677, 164, '200:00'); put(page, 677, 225, '200:00'); put(page, 677, 286, '250:00'); put(page, 677, 348, '600:00');
  for (const [x, t] of [[46, 'Date'], [92, 'A/C'], [194, 'Route'], [263, 'Duty'], [311, 'R/O'], [377, 'R/I'], [526, 'T/O'], [553, 'L/D']]) put(page, 558, x, t);
  const row = (y, cells, stars) => { cells.forEach(([x, t]) => put(page, y, x, t)); stars.forEach(x => put(page, y, x, '*')); };
  row(540, [[32, '2026/10/12'], [89, 'A321'], [121, '8356'], [156, '746'], [191, 'HKG-ICN'], [272, 'C'], [294, '10/11'], [321, '17:36'], [357, '10/11'], [385, '21:06'], [419, '3:30'], [445, '3:04'], [472, '3:30'], [498, '3:04']], [558]);
  row(526, [[32, '2026/10/14'], [89, 'A321'], [121, '8534'], [156, '158'], [191, 'ICN-KMI'], [272, 'X'], [294, '10/14'], [321, '00:49'], [357, '10/14'], [385, '02:25'], [419, '1:36'], [445, '1:09'], [472, '0:00'], [498, '1:05']], [531, 558]);
  row(512, [[32, '2016/03/12'], [89, 'A380'], [121, '7625'], [156, '17'], [191, 'ICN-LAX'], [244, 'RR'], [266, '2F'], [294, '03/12'], [321, '11:05'], [357, '03/12'], [385, '21:40'], [419, '10:35'], [445, '10:01'], [472, '2:00'], [498, '10:01']], []);
  row(498, [[32, '2016/03/14'], [89, 'A380'], [121, '7625'], [156, '18'], [191, 'LAX-ICN'], [266, '3E'], [294, '03/14'], [321, '05:00'], [357, '03/14'], [385, '17:30'], [419, '12:30'], [445, '12:00'], [472, '6:00'], [498, '12:00']], []);
  put(page, 222, 58, 'Based on last flight log data from AFLIS'); put(page, 222, 393, '2026/10/14');
  const lines = CL.linesFromPdfItems([page]);
  const r = CL.parsePdfLog(lines);
  assert.equal(r.rows.length, 4);
  const [a, b, c, d] = r.rows;
  assert.deepEqual([a.logDate, a.flightNumber, a.origin, a.destination, a.duty, a.block, a.flight, a.night, a.instrument, a.takeoff, a.landing],
    ['2026-10-12', '746', 'HKG', 'ICN', 'C', 210, 184, 210, 184, false, true]);
  assert.equal(a.out, Date.UTC(2026, 9, 11, 17, 36));
  assert.deepEqual([b.duty, b.takeoff, b.landing, c.irregular, c.duty, d.duty], ['X', true, true, 'RR', '2F', '3E']);
  assert.ok(r.rows.every(x => x.ok));
  assert.deepEqual(r.summary, { total: 60000, typeTotal: 18000, typePic: 12000, pic: 12000, night: 15000, instrument: 36000, asOf: '2026-10-14' });
  assert.equal(r.header.empNo, '123456');
  CL.resolveDuty(r.rows, {});
  assert.deepEqual(r.rows.map(x => x.fn), ['PIC', 'OBS', 'SIC', 'RELIEF']); // X는 Observer, 3E(항로기장)는 부기장 시기라 교대
  assert.deepEqual(['A', '2Q', 'Z1', 'Z', 'X', 'Q', 'P', 'G', 'J', '2D', 'K'].map(c => CL.dutyFn(c)), ['OBS', 'OBS', 'OBS', 'OBS', 'OBS', 'SIC', 'PIC', 'PICUS', 'SIC', 'OBS', 'OBS']);
  // FOM 13.17 · FCRM 6.3 비행근무 Code 표
  const fake = (duty, logDate) => ({ duty, logDate });
  const rs = CL.resolveDuty([fake('F', '2012-01-01'), fake('T', '2012-01-02'), fake('R', '2012-01-03'), fake('C', '2022-01-01'), fake('T', '2022-01-02'),
    fake('R', '2022-01-03'), fake('L', '2022-01-04'), fake('GC', '2022-01-05'), fake('2D', '2022-01-06'), fake('EX', '2022-01-07'), fake('GK', '2022-01-08'), fake('3C', '2022-01-09'), fake('NU', '2012-01-04'), fake('3E', '2012-01-05'), fake('E', '2022-01-10')]);
  assert.deepEqual(rs.map(x => x.fn), ['SIC', 'DUAL', 'PICUS', 'PIC', 'DUAL', 'PICUS', 'PIC', 'RELIEF', 'OBS', 'OBS', 'PIC', 'PIC', 'PICUS', 'RELIEF', 'PIC']);
  assert.deepEqual(rs.map(x => +x.instructing + 2 * x.examining), [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0]);
  CL.resolveDuty(r.rows, { X: 'SIC' }); // 확인 화면에서 바꾼 값이 먼저
  assert.equal(b.fn, 'SIC');
  // 회사 날짜(출발지 현지 날짜) 유지
  const e = CL.rowToEntry(a, { airline: 'KE', tz: 'Asia/Seoul' });
  assert.deepEqual([e.logDate, e.flightNumber, e.block, e.night], ['2026-10-12', 'KE746', 210, 210]);
  // 회사 누계 + 그 뒤 비행
  const later = L.recalc(L.newEntry({ logDate: '2026-10-20', origin: 'RKSI', destination: 'RJBB', aircraftType: 'A321', fn: 'PIC', out: utc(2026, 10, 20, 0, 0), in: utc(2026, 10, 20, 2, 0) }));
  const s = L.companySummary([e, later], null, 'A320', '2026-10-01', '2026-10-31', Object.assign({ typeName: 'A320' }, r.summary));
  assert.deepEqual([s.total, s.typeTotal, s.typePic, s.pic], [60120, 18120, 12120, 12120]);
});

test('두 기기에서 같은 스케줄을 가져와 겹친 예정 비행은 하나만 남김', () => {
  const p = (id, extra) => Object.assign(L.newEntry({ planned: true, logDate: '2026-12-08', flightNumber: 'KE333', origin: 'RKSI', destination: 'ZBAA' }), { id }, extra || {});
  const list = [p('b2'), p('a1'), p('c3', { flightNumber: 'KE334', origin: 'ZBAA', destination: 'RKSI' }), p('d4', { planned: false }), p('e5', { deleted: true })];
  assert.deepEqual(L.duplicatePlanned(list).map(e => e.id), ['b2']); // 어느 기기에서나 id가 가장 작은 a1을 남김
  assert.deepEqual(L.duplicatePlanned([p('x'), p('y', { logDate: '2026-12-09' })]), []);
});

// AOC FLIGHT LOG 3/3 화면 (합성 값): 시각 4개가 한 줄에 붙어 읽히고, INPUT OOOI 줄은 빗금, 비행시간 라벨은 FLT
const flightLog = () => [
  tok('AOC', 150, 240, 557), tok('FLIGHTLOG', 335, 645, 557), tok('3/3', 795, 880, 565),
  tok('0UT', 180, 272, 610), tok('OFF', 340, 425, 610), tok('ON', 495, 550, 610), tok('IN', 645, 700, 610),
  tok('21150125021502257', 180, 765, 662),          // 0115 0125 0215 0227: 맨앞 0을 2로, 글자 하나를 더 붙여 읽은 경우
  tok('BLOCK', 310, 460, 712), tok('FLT', 555, 640, 712),
  tok('8112', 310, 430, 762), tok('050', 555, 672, 762),
  tok('INPUT', 155, 300, 862), tok('OOOI', 345, 460, 862),
  tok('OUT', 155, 240, 910), tok('OFF', 312, 400, 910), tok('ON', 468, 520, 910), tok('IN', 620, 670, 910),
  tok('115/0125/', 155, 440, 960), tok('0215/0227', 465, 735, 958)
];
test('AOC FLIGHT LOG 화면: 붙어 읽힌 시각과 빗금 줄을 BLOCK·FLT로 검산해 읽음', () => {
  const r = L.parseOOOI(flightLog());
  assert.equal(r.isOOOIPage, true);
  assert.equal(r.layout, 'flightlog');
  const c = m => String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0');
  assert.deepEqual([r.out, r.off, r.on, r.in].map(c), ['0115', '0125', '0215', '0227']);
  assert.equal(r.block, 72); assert.equal(r.flight, 50);
  assert.ok(r.notes.some(n => n.field === 'flightID' && /FLIGHT LOG 화면에는/.test(n.message)));
});

/* ===== Crew Roster Report PDF — 가상 데이터, 회사 PDF와 같은 글자 배치 (보이는 방향 좌표) ===== */
function cwpPdfPages() {
  const H = [['Flight/Activity', 40, 58.9], ['From', 142.3, 23.3], ['STD', 212, 20], ['To', 283.7, 11.7], ['STA', 352.3, 19.5], ['A/C', 441.7, 16.7], ['Acting rank', 486, 50],
    ['Duty', 566.2, 20.6], ['Crew ID', 665, 36.1], ['Name', 762.2, 26.7], ['Comment', 905.8, 43.3], ['Special Duty Code', 1053.1, 82.8]];
  const it = (str, x, y, w) => ({ str, x, y, w });
  const head = y => H.map(([s, x, w]) => it(s, x, y, w)).concat([it('PIC code', 608.9, y + 5.9, 41.1)]);
  const leg = (y, fl, from, std, to, sta, ac, rank, duty, code, id, name) => [it(std, 179, y + 5.9, 78.9), it(fl, 38, y, 41.7), it(from, 140, y, 19), it(to, 276, y, 18), it(sta, 314, y, 78.9),
    it(ac, 421, y, 17.8), it(rank, 490, y, 20), it(duty, 548, y, 18.3), it(code, 616, y, 12), it(id, 659, y, 38.9), it(name, 719, y, 68)];
  const crew = (y, rank, duty, code, id, name) => [it(rank, 490, y, 14), it(duty, 548, y, 18.3), it(code, 616, y, 12), it(id, 659, y, 38.9), it(name, 719, y, 68)];
  return [[it('HONG GILDONG | 9000001 | 32S | CAP', 35, 702, 180), it('FLY 03:30 TVL 01:15 DO 10 RESERVE 2', 566, 702, 188), ...head(670.5),
    ...leg(643.5, 'KE1234Z', 'GMP', '2026-12-04 07:59', 'KIX', '2026-12-04 09:24', '32A', 'CAP', 'FLY', 'P1', '9000001', 'HONG GILDONG'),
    ...crew(618.5, 'FO', 'FLY', 'F1', '9000002', 'KIM FO'),
    ...leg(593.5, 'KE703', 'ICN', '2026-12-20 10:00', 'NRT', '2026-12-20 12:25', '32A', 'CAP', 'FLY', 'P1', '9000001', 'HONG GILDONG')],
  [...head(709.5),
    ...crew(682.5, 'CAP', 'FLY', 'P2', '9000003', 'PARK CAP'),
    ...crew(657.5, 'FO', 'FLY', 'F1', '9000002', 'KIM FO'),
    ...leg(632.5, 'DH1075', 'GMP', '2026-12-30 11:10', 'CJU', '2026-12-30 12:25', '22Q', 'CAP', 'FLY', 'P1', '9000004', 'CHOI CAP'),
    ...crew(607.5, 'FO', 'FLY', 'F1', '9000005', 'JUNG FO'),
    ...crew(582.5, 'CAP', 'TVL', '', '9000001', 'HONG GILDONG')]];
}

test('Crew Roster PDF: 칸 읽기 · 월 합계 · 3 Pilots · 편승', () => {
  const rows = LS.rowsFromPdfItems(cwpPdfPages());
  assert.equal(LS.detectFormat(rows), 'cwp');
  const r = LS.importRoster(rows, { airlineFor: d => (d >= '2026-12-17' ? 'KE' : 'OZ') });
  assert.equal(r.emp, '9000001');
  assert.deepEqual(r.totals, { fly: 210, tvl: 75, do: 10, reserve: 2 });
  assert.equal(r.add.length, 3);
  const [a, b, dh] = r.add;
  assert.equal(a.flightNumber, 'KE1234');
  assert.equal(new Date(a.schedOut).toISOString().slice(11, 16), '22:59'); // KST 07:59 → 전날 22:59Z
  assert.deepEqual(a.crewList, [{ name: 'KIM FO', rank: 'FO', code: 'F1', emp: '9000002', duty: 'FLY' }]);
  assert.equal(a.dutyPattern, '');
  assert.equal(b.dutyPattern, '3'); // 페이지를 넘어 이어진 승무원까지 3명 → 3 Pilots
  assert.equal(b.crewList.length, 2);
  assert.equal(dh.deadhead, true);
  assert.equal(dh.fn, 'OBS');
  assert.equal(dh.dutyCode, 'A');
  assert.equal(dh.flightNumber, 'KE1075');
  assert.equal(dh.schedFlight, 'DH1075');
  assert.equal(r.deadheads, 1);
  // 다시 가져오면 같은 비행 (편명 Z · OZ/KE 달라도)
  const old = r.add.map(e => Object.assign({}, e, { flightNumber: e.flightNumber.replace(/^KE/, 'OZ'), crewList: e.crewList.map(c => ({ name: c.name })) }));
  const r2 = LS.importRoster(rows, { existing: old });
  assert.equal(r2.add.length, 0);
  assert.equal(r2.cancelled.length, 0);
  assert.equal(r2.updated.length, 3); // 사번 보완
  assert.equal(r2.updated[0].crewList[0].emp, '9000002');
});

const DF = require('../logbook/logbook-defect.js');
test('결함 문구 한글 → 영문 (정비 용어집)', () => {
  assert.deepEqual(DF.translate('상승 중 1번 엔진 진동 높음'), { text: 'DURING CLIMB NO.1 ENG VIBRATION HIGH', rest: [], complete: true });
  assert.equal(DF.translate('2번 팩 고장 경고등 들어옴').text, 'NO.2 PACK FAULT WARNING LIGHT ILLUMINATED');
  assert.equal(DF.translate('기장석 앞유리 와이퍼 작동 안 함').text, 'CAPT SIDE WINDSHIELD WIPER INOP');
  assert.equal(DF.translate('양쪽 화물칸 문 표시등 깜빡임').text, 'BOTH CARGO DOOR LIGHT FLICKERING'); // 한 글자 말은 낱말일 때만
  assert.equal(DF.translate('순항 중 ECAM HYD G RSVR LO AIR PRESS 메시지 간헐적으로 뜸').text, 'DURING CRUISE ECAM HYD G RSVR LO AIR PRESS MSG INTERMITTENTLY DISPLAYED');
  const r = DF.translate('좌측 엔진 쿵쾅거림');
  assert.equal(r.complete, false);
  assert.deepEqual(r.rest, ['쿵쾅거림']);
});

test('결함 문구: 한 글자 말 뒤 조사 · "에서"는 뺌', () => {
  assert.equal(DF.translate('객실 뒤쪽 화장실 물이 안 나옴').text, 'CABIN AFT LAV WATER NO FLOW');
  assert.equal(DF.translate('좌측 주바퀴에서 소음').text, 'LH MAIN WHEEL NOISE');
});
