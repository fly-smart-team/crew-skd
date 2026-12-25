/* 정비기록부 결함 문구: 한글 → 영문 대문자 (정비기록부식 약어).
 * 기기 안에서만 동작하는 용어집 치환. 다 바꾸지 못하면 남은 한글을 알려 주고, 앱이 기기 번역·Google 번역으로 넘김.
 * 결함 문구는 주로 명사구라("상승 중 1번 엔진 진동 높음") 낱말 순서를 크게 바꾸지 않고 용어만 바꿈.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LOGBOOK_DEFECT = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // [한글, 영어] — 긴 말부터 바꿈 (예 "착륙등"을 "착륙"보다 먼저)
  const TERMS = [
    // 단계 · 때
    ['지상 활주 중', 'DURING TAXI'], ['지상활주 중', 'DURING TAXI'], ['택시 중', 'DURING TAXI'], ['이륙 활주 중', 'DURING TAKEOFF ROLL'],
    ['이륙 중', 'DURING TAKEOFF'], ['상승 중', 'DURING CLIMB'], ['순항 중', 'DURING CRUISE'], ['강하 중', 'DURING DESCENT'],
    ['접근 중', 'DURING APPROACH'], ['착륙 중', 'DURING LANDING'], ['착륙 후', 'AFTER LANDING'], ['이륙 후', 'AFTER TAKEOFF'],
    ['시동 중', 'DURING ENGINE START'], ['엔진 시동 시', 'DURING ENGINE START'], ['시동 시', 'DURING ENGINE START'], ['푸시백 중', 'DURING PUSHBACK'],
    ['비행 중', 'IN FLIGHT'], ['지상에서', 'ON GROUND'], ['게이트에서', 'AT GATE'], ['출발 전', 'BEFORE DEPARTURE'], ['도착 후', 'AFTER ARRIVAL'],
    ['비행 전 점검', 'PREFLIGHT CHECK'], ['외부 점검', 'WALKAROUND'], ['외부점검', 'WALKAROUND'],
    // 상태
    ['작동하지 않음', 'INOP'], ['작동 안 함', 'INOP'], ['작동안함', 'INOP'], ['작동 불가', 'INOP'], ['안 됨', 'INOP'], ['안됨', 'INOP'], ['고장', 'FAULT'],
    ['불이 들어옴', 'ILLUMINATED'], ['들어옴', 'ILLUMINATED'], ['점등', 'ILLUMINATED'], ['켜지지 않음', 'NOT ILLUMINATED'], ['안 켜짐', 'NOT ILLUMINATED'], ['꺼지지 않음', 'STAYS ON'],
    ['깜빡임', 'FLICKERING'], ['깜박임', 'FLICKERING'], ['간헐적으로', 'INTERMITTENTLY'], ['간헐적', 'INTERMITTENT'], ['계속', 'CONTINUOUSLY'],
    ['리셋 후 정상', 'NORMAL AFTER RESET'], ['재설정 후 정상', 'NORMAL AFTER RESET'], ['리셋 후', 'AFTER RESET'], ['리셋', 'RESET'], ['정상', 'NORMAL'],
    ['비정상', 'ABNORMAL'], ['표시됨', 'DISPLAYED'], ['표시', 'DISPLAYED'], ['뜸', 'DISPLAYED'], ['나타남', 'APPEARED'], ['사라짐', 'DISAPPEARED'],
    ['높음', 'HIGH'], ['낮음', 'LOW'], ['과열', 'OVERHEAT'], ['과다', 'EXCESSIVE'], ['부족', 'LOW'], ['느림', 'SLOW'], ['빠름', 'FAST'],
    ['누유', 'OIL LEAK'], ['누설', 'LEAK'], ['샘', 'LEAKING'], ['새는', 'LEAKING'], ['손상', 'DAMAGED'], ['파손', 'BROKEN'], ['깨짐', 'CRACKED'], ['균열', 'CRACK'],
    ['마모', 'WORN'], ['찢어짐', 'TORN'], ['헐거움', 'LOOSE'], ['풀림', 'LOOSE'], ['빠짐', 'MISSING'], ['없음', 'MISSING'], ['분실', 'MISSING'], ['걸림', 'STUCK'], ['고착', 'STUCK'],
    ['떨림', 'VIBRATION'], ['진동', 'VIBRATION'], ['소음', 'NOISE'], ['이상한 소리', 'ABNORMAL NOISE'], ['냄새', 'ODOR'], ['연기', 'SMOKE'], ['타는 냄새', 'BURNING ODOR'],
    ['오작동', 'MALFUNCTION'], ['작동', 'OPERATION'], ['응답 없음', 'NO RESPONSE'], ['반응 없음', 'NO RESPONSE'], ['잡음', 'STATIC NOISE'], ['끊김', 'INTERRUPTED'],
    ['경고', 'WARNING'], ['주의', 'CAUTION'], ['메시지', 'MSG'], ['경고등', 'WARNING LIGHT'], ['표시등', 'LIGHT'], ['조명', 'LIGHT'], ['등', 'LIGHT'],
    ['심함', 'SEVERE'], ['심하게', 'SEVERELY'], ['심각', 'SEVERE'], ['약간', 'SLIGHT'], ['어두움', 'DIM'], ['흐림', 'DIM'], ['밝음', 'BRIGHT'],
    ['안 나옴', 'NO FLOW'], ['안나옴', 'NO FLOW'], ['안 열림', 'WILL NOT OPEN'], ['안 닫힘', 'WILL NOT CLOSE'], ['안 잠김', 'NOT LOCKED'], ['열림', 'OPEN'], ['닫힘', 'CLOSED'], ['잠김', 'LOCKED'],
    ['외부 점검 시', 'DURING WALKAROUND'], ['점검 시', 'DURING CHECK'],
    // 위치
    ['양쪽', 'BOTH'], ['양측', 'BOTH'],
    ['좌측', 'LH'], ['왼쪽', 'LH'], ['우측', 'RH'], ['오른쪽', 'RH'], ['전방', 'FWD'], ['앞쪽', 'FWD'], ['후방', 'AFT'], ['뒤쪽', 'AFT'], ['상부', 'UPPER'], ['하부', 'LOWER'],
    ['기장석', 'CAPT SIDE'], ['부기장석', 'F/O SIDE'], ['조종석', 'COCKPIT'], ['객실', 'CABIN'], ['화물칸', 'CARGO COMPT'], ['전자장비실', 'AVIONICS COMPT'],
    // 계통 · 부품 (A320 계열 표기)
    ['1번 엔진', 'ENG 1'], ['2번 엔진', 'ENG 2'], ['엔진', 'ENG'], ['보조동력장치', 'APU'], ['역추력', 'REVERSER'], ['시동기', 'STARTER'], ['점화', 'IGNITION'],
    ['착륙등', 'LANDING LIGHT'], ['유도등', 'TAXI LIGHT'], ['활주로 회전등', 'RWY TURN OFF LIGHT'], ['로고등', 'LOGO LIGHT'], ['항법등', 'NAV LIGHT'], ['충돌방지등', 'BEACON LIGHT'], ['섬광등', 'STROBE LIGHT'], ['날개 조명등', 'WING LIGHT'],
    ['착륙장치', 'LANDING GEAR'], ['랜딩기어', 'LANDING GEAR'], ['앞바퀴', 'NOSE WHEEL'], ['노즈 휠', 'NOSE WHEEL'], ['주바퀴', 'MAIN WHEEL'], ['바퀴', 'WHEEL'], ['타이어', 'TIRE'],
    ['브레이크', 'BRAKE'], ['자동 브레이크', 'AUTO BRAKE'], ['오토브레이크', 'AUTO BRAKE'], ['조향', 'STEERING'], ['스티어링', 'STEERING'],
    ['플랩', 'FLAP'], ['슬랫', 'SLAT'], ['스포일러', 'SPOILER'], ['스피드 브레이크', 'SPEED BRAKE'], ['방향타', 'RUDDER'], ['승강타', 'ELEVATOR'], ['보조익', 'AILERON'], ['트림', 'TRIM'],
    ['사이드스틱', 'SIDESTICK'], ['페달', 'PEDAL'], ['추력 레버', 'THRUST LEVER'],
    ['자동조종', 'AP'], ['오토파일럿', 'AP'], ['자동추력', 'A/THR'], ['오토스로틀', 'A/THR'], ['비행 관리', 'FMGC'], ['항법', 'NAV'], ['기상 레이더', 'WX RADAR'], ['레이더', 'RADAR'],
    ['무선', 'RADIO'], ['통신', 'COMM'], ['인터폰', 'INTERPHONE'], ['기내 방송', 'PA'], ['헤드셋', 'HEADSET'], ['마이크', 'MIC'], ['스피커', 'SPEAKER'], ['트랜스폰더', 'XPDR'],
    ['계기', 'INSTRUMENT'], ['화면', 'DISPLAY'], ['디스플레이', 'DISPLAY'], ['주 비행 표시기', 'PFD'], ['항법 표시기', 'ND'],
    ['연료', 'FUEL'], ['연료 펌프', 'FUEL PUMP'], ['연료량', 'FUEL QTY'], ['유압', 'HYD'], ['녹색 유압', 'GREEN HYD'], ['황색 유압', 'YELLOW HYD'], ['청색 유압', 'BLUE HYD'],
    ['오일', 'OIL'], ['압력', 'PRESS'], ['온도', 'TEMP'], ['수량', 'QTY'], ['양', 'QTY'], ['펌프', 'PUMP'], ['밸브', 'VALVE'], ['필터', 'FILTER'], ['센서', 'SENSOR'],
    ['에어컨', 'AIR COND'], ['공조', 'AIR COND'], ['팩', 'PACK'], ['블리드', 'BLEED'], ['여압', 'PRESSURIZATION'], ['객실 고도', 'CABIN ALT'], ['환기', 'VENTILATION'],
    ['제빙', 'ANTI ICE'], ['방빙', 'ANTI ICE'], ['날개 방빙', 'WING ANTI ICE'], ['엔진 방빙', 'ENG ANTI ICE'], ['프로브 가열', 'PROBE HEAT'], ['창문 가열', 'WINDOW HEAT'],
    ['전원', 'ELEC POWER'], ['발전기', 'GEN'], ['배터리', 'BAT'], ['차단기', 'C/B'], ['서킷 브레이커', 'C/B'], ['스위치', 'SW'], ['버튼', 'P/B'], ['노브', 'KNOB'],
    ['화재 감지', 'FIRE DETECTION'], ['화재', 'FIRE'], ['연기 감지기', 'SMOKE DETECTOR'], ['소화기', 'FIRE EXTINGUISHER'], ['산소 마스크', 'OXY MASK'], ['산소', 'OXY'],
    ['출입문', 'DOOR'], ['문', 'DOOR'], ['화물칸 문', 'CARGO DOOR'], ['비상구', 'EMER EXIT'], ['슬라이드', 'SLIDE'], ['창문', 'WINDOW'], ['앞유리', 'WINDSHIELD'], ['와이퍼', 'WIPER'],
    ['좌석', 'SEAT'], ['좌석벨트', 'SEAT BELT'], ['안전벨트', 'SEAT BELT'], ['화장실', 'LAV'], ['갤리', 'GALLEY'], ['오븐', 'OVEN'], ['커피 메이커', 'COFFEE MAKER'], ['물', 'WATER'], ['오수', 'WASTE'],
    ['날개', 'WING'], ['동체', 'FUSELAGE'], ['꼬리', 'TAIL'], ['패널', 'PANEL'], ['덮개', 'COVER'], ['나사', 'SCREW'], ['볼트', 'BOLT'], ['안테나', 'ANTENNA'], ['피토관', 'PITOT'],
    ['조류 충돌', 'BIRD STRIKE'], ['버드 스트라이크', 'BIRD STRIKE'], ['낙뢰', 'LIGHTNING STRIKE'], ['경착륙', 'HARD LANDING'], ['난기류', 'TURBULENCE'],
    ['조치 후', 'AFTER ACTION'], ['확인 요망', 'PLEASE CHECK'], ['점검 요망', 'PLEASE CHECK'], ['점검 바람', 'PLEASE CHECK'], ['확인', 'CHECK'], ['교환', 'REPLACE'], ['요청', 'REQUEST'],
    ['및', 'AND'], ['또는', 'OR'], ['때', 'WHEN'], ['시', 'WHEN'], ['중', 'DURING'], ['후', 'AFTER'], ['전', 'BEFORE'], ['에서', ''], ['으로', 'TO'], ['부터', 'FROM']
  ].sort((a, b) => b[0].length - a[0].length);

  // 영어로 바꾼 말 뒤에 남는 조사·어미 (한글만 떨어져 남은 것)
  const PARTICLES = /(^|\s)(이|가|을|를|은|는|의|에|도|와|과|로|이며|하고|하여|해서|하였음|했음|함|됨|있음|임|입니다|합니다|됩니다|있습니다)(?=\s|$|[.,])/g;

  /** 1번 · 2번 → NO.1 · NO.2 (엔진은 ENG 1 표기가 있어 먼저 바뀜) */
  const numbers = t => t.replace(/(\d+)\s*번(?:\s*째)?/g, 'NO.$1');

  /**
   * 한글 → 영문. 반환 { text, rest: [못 바꾼 한글 낱말], complete }
   * 영문·숫자·기호는 그대로 두고 대문자로
   */
  function translate(ko) {
    let t = ' ' + String(ko || '').replace(/\r/g, '') + ' ';
    t = numbers(t);
    for (const [k, e] of TERMS) {
      // 한글 낱말 일부와 붙어 있어도 바꿈 (예 "엔진진동") — 앞뒤에 칸을 넣어 영어 낱말끼리 붙지 않게
      if (!t.includes(k)) continue;
      // 한 글자 말(등·문·중·후…)은 따로 떨어진 낱말일 때만 — "양쪽"의 "양", "화물"의 "물"을 바꾸지 않게
      if (k.length === 1) t = t.replace(new RegExp(`(^|[\\s,.(])${k}(?:이|가|을|를|은|는|의|에|도)?(?=[\\s,.)]|$)`, 'g'), `$1 ${e} `);
      else t = t.split(k).join(` ${e} `);
    }
    t = t.replace(PARTICLES, '$1');
    t = t.split('\n').map(l => l.replace(/[ \t]+/g, ' ').replace(/\s+([.,])/g, '$1').trim()).join('\n').trim().toUpperCase();
    const rest = [...new Set(t.match(/[\uAC00-\uD7A3]+/g) || [])];
    return { text: t, rest, complete: !rest.length };
  }

  return { translate, TERMS };
});
