/**
 * 연길 자주학 코치 양성과정 — 코치 강의실 API (Cloudflare Pages Function)
 * 주소: https://talentium.co.kr/yanji/api   (페이지: /yanji/)
 *
 * 왜 Apps Script를 바로 안 쓰나?
 *   연길(중국)에서는 구글(script.google.com)이 막혀 있습니다. talentium.co.kr(Cloudflare)은 열리므로
 *   코치 휴대폰은 여기하고만 통신하고, 이 함수가 서버 쪽에서 구글 시트(Apps Script)와 주고받습니다.
 *
 * ■ 코치 추가: 구글 시트 '연길 코치 강의실 기록' > '코치 명단' 탭에 이름만 적기
 *     → 입장 코드는 자동으로 채워짐(바로 채우려면 https://talentium.co.kr/yanji/api?sync 를 열어 운영진 코드 입력)
 *     → 코드를 막으려면 '사용' 칸에 X
 * ■ 영상 추가: 아래 VIDEOS에 한 줄 넣고 배포.command 더블클릭
 * ■ 비밀 값(기록 주소·키·운영진 코드)은 _secrets.js (git 제외)
 *
 * 이 폴더(functions/)는 dist/에 들어가지 않아 방문자가 내용을 볼 수 없습니다.
 */

import { STAFF_CODES, LOG_URL, LOG_KEY } from './_secrets.js';

// course: 묶음 이름(페이지에서 이 이름으로 묶어 보여 줌, 적힌 순서대로)
// vimeo: 영상 번호(주소 끝 숫자). Vimeo에서 '임베드 전용 + talentium.co.kr'로 설정해야 재생됨
// 2026 연길 강의 (12.01-12.02) 폴더 — Vimeo 패밀리온더락 팀 라이브러리
const VIDEOS = [
  { no: 2, course: '12월 1일(화)', title: '서론', date: '2026-12-01', vimeo: '1252572674' },
  { no: 3, course: '12월 1일(화)', title: '1단원', date: '2026-12-01', vimeo: '1252572672' },
  { no: 4, course: '12월 1일(화)', title: '2단원', date: '2026-12-01', vimeo: '1252572671' },
  { no: 5, course: '12월 1일(화)', title: '3단원', date: '2026-12-01', vimeo: '1252572817' },
  { no: 6, course: '12월 1일(화)', title: '4단원', date: '2026-12-01', vimeo: '1252573418' },
  { no: 7, course: '12월 2일(수)', title: '5단원', date: '2026-12-02', vimeo: '1252579299' },
  { no: 8, course: '12월 2일(수)', title: '6단원', date: '2026-12-02', vimeo: '1252579406' },
  { no: 9, course: '12월 2일(수)', title: '7단원', date: '2026-12-02', vimeo: '1252579423' },
  { no: 10, course: '12월 2일(수)', title: '8단원', date: '2026-12-02', vimeo: '1252579614' },
];

const ROSTER_TTL = 120;        // 명단을 2분 동안 기억(매번 구글에 묻지 않도록)
const MISS_MAX = 20;           // 같은 인터넷(IP)에서 틀린 코드는 10분에 20번까지
const MISS_WINDOW = 600;
const ROSTER_MIN_GAP = 20;     // 모르는 코드가 들어와도 구글에 다시 묻는 건 20초에 한 번까지

export async function onRequestPost({ request, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, code: 'bad_input' }); }
  if (!body || typeof body !== 'object') return json({ ok: false, code: 'bad_input' });
  if (body.website) return json({ ok: false, code: 'bad_code' });              // 숨은 칸(스팸 봇)

  if (typeof body.code !== 'string') return json({ ok: false, code: 'bad_input' });
  const code = body.code.replace(/\s+/g, '').toLowerCase().slice(0, 40);
  if (!code) return json({ ok: false, code: 'bad_input' });

  const miss = await readMisses(request);
  if (miss.n >= MISS_MAX) return json({ ok: false, code: 'busy' });

  // 명단 새로 읽기는 운영진 코드만
  if (body.action === 'sync') {
    if (!lookup(STAFF_CODES, code)) { await addMiss(miss); return json({ ok: false, code: 'bad_code' }); }
    const r = await fetchRoster();
    if (!r) return json({ ok: false, code: 'network' });
    await putCache(r);
    return json({ ok: true, coaches: Object.keys(r).length });
  }

  const name = await whoIs(code, waitUntil);
  if (name === null) return json({ ok: false, code: 'network' });
  if (!name) { await addMiss(miss); return json({ ok: false, code: 'bad_code' }); }

  const country = (request.cf && request.cf.country) || '';

  if (body.action === 'watch') {
    const v = VIDEOS.find(x => x.no === Number(body.video));
    if (!v) return json({ ok: false, code: 'bad_input' });
    send(waitUntil, {
      type: 'watch', name, code, video: v.no, title: v.title, course: v.course, ev: String(body.ev || '').slice(0, 10),
      pct: clamp(body.pct, 0, 100), sec: clamp(body.sec, 0, 900), country
    });
    return json({ ok: true });
  }

  send(waitUntil, { type: 'enter', name, code, country, ua: (request.headers.get('User-Agent') || '').slice(0, 160) });
  return json({ ok: true, name, videos: VIDEOS });
}

// GET /yanji/api?sync → 운영진 코드를 묻는 작은 화면. 코드가 주소(방문 기록·서버 기록)에 남지 않게 POST 로 보냄
export async function onRequestGet({ request }) {
  if (!new URL(request.url).searchParams.has('sync')) return json({ ok: true, service: 'yanji-coach' });
  return new Response(SYNC_PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...SAFE } });
}

const SYNC_PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>코치 명단 새로 읽기</title>
<style>body{font-family:-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;max-width:420px;margin:60px auto;padding:0 20px;color:#222;line-height:1.6}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;margin-top:10px}</style></head>
<body><h1 style="font-size:20px">코치 명단 새로 읽기</h1><p>명단에 이름을 적은 뒤 여기서 운영진 코드를 넣으면 입장 코드가 채워집니다.</p>
<form id="f"><input id="c" type="password" autocomplete="off" placeholder="운영진 코드" required><button>새로 읽기</button></form><p id="m" role="status"></p>
<script>
document.getElementById('f').addEventListener('submit',function(e){e.preventDefault();var m=document.getElementById('m');m.textContent='읽는 중입니다…';
fetch('/yanji/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync',code:document.getElementById('c').value})}).then(function(r){return r.json()}).then(function(d){
m.textContent=d.ok?'코치 '+d.coaches+'명을 읽었습니다. 코치 명단 탭을 새로고침하면 코드가 보입니다.':({bad_code:'운영진 코드가 맞지 않습니다.',busy:'시도가 많았습니다. 10분 뒤에 다시 해 주세요.'}[d.code]||'지금은 읽지 못했습니다. 잠시 뒤 다시 해 주세요.');
}).catch(function(){m.textContent='인터넷 연결을 확인해 주세요.'})});
</script></body></html>`;

// 표에 직접 들어 있는 값만 찾음('constructor' 같은 자바스크립트 기본 이름은 코드로 통하지 않게)
function lookup(table, code) {
  const v = table && Object.hasOwn(table, code) ? table[code] : '';
  return typeof v === 'string' ? v : '';
}

// 틀린 코드 횟수(IP별). 따로 저장소가 없어 Cloudflare 지역 캐시에 세므로 정확한 잠금이 아니라 속도 늦추기용
async function readMisses(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = new Request('https://talentium.co.kr/__yanji_miss/' + encodeURIComponent(ip));
  try {
    const hit = await caches.default.match(key);
    if (hit) { const d = await hit.json(); if (d.until > Date.now()) return { key, n: d.n, until: d.until }; }
  } catch { /* 셀 수 없으면 0으로 봄 */ }
  return { key, n: 0, until: Date.now() + MISS_WINDOW * 1000 };
}
async function addMiss(m) {
  try {
    await caches.default.put(m.key, new Response(JSON.stringify({ n: m.n + 1, until: m.until }),
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + Math.max(1, Math.ceil((m.until - Date.now()) / 1000)) } }));
  } catch { /* 무시 */ }
}

// 코드 → 이름. 없으면 '', 구글이 안 될 때 null
async function whoIs(code, waitUntil) {
  const staff = lookup(STAFF_CODES, code);
  if (staff) return staff;
  const cache = caches.default;
  let roster = null, age = Infinity;
  const hit = await cache.match(rosterKey());
  if (hit) { const d = await hit.json(); roster = d.roster; age = (Date.now() - d.at) / 1000; }
  const known = lookup(roster, code);
  if (known) return known;
  if (roster && age < ROSTER_MIN_GAP) return '';          // 방금 새로 읽었는데도 없음
  const fresh = await fetchRoster();
  if (!fresh) return roster ? '' : null;
  waitUntil(putCache(fresh));
  return lookup(fresh, code);
}

async function fetchRoster() {
  try {
    const r = await fetch(LOG_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ yanji: LOG_KEY, type: 'roster' }), redirect: 'follow', signal: AbortSignal.timeout(15000) });
    const d = await r.json();
    return d && d.ok ? d.coaches : null;
  } catch { return null; }
}
function rosterKey() { return new Request('https://talentium.co.kr/__yanji_roster_cache'); }
function putCache(roster) {
  return caches.default.put(rosterKey(), new Response(JSON.stringify({ at: Date.now(), roster }),
    { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ROSTER_TTL } }));
}

function send(waitUntil, row) {
  waitUntil(fetch(LOG_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ yanji: LOG_KEY }, row)), redirect: 'follow'
  }).catch(() => {}));
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(Number(n) || 0))); }
// _headers 는 함수 응답에 붙지 않아 여기서 따로 붙임
const SAFE = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000' };
function json(o) {
  return new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SAFE } });
}
