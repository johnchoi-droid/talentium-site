/**
 * 연길 자주학 코치 양성과정 — 강의 보기 API (Cloudflare Pages Function)
 * 주소: https://talentium.co.kr/yanji/api   (페이지: /yanji/)
 *
 * 왜 Apps Script가 아니라 여기서 하나?
 *   연길(중국)에서는 구글(script.google.com)이 막혀 있습니다. talentium.co.kr(Cloudflare)은 열리므로
 *   입장 확인과 영상 목록은 여기서 돌려주고, 시청 기록은 이 함수가 서버 쪽에서 구글 시트로 넘깁니다.
 *   (코치의 휴대폰은 talentium.co.kr하고만 통신)
 *
 * ■ 영상 추가: 아래 VIDEOS에 한 줄 넣고 배포.command 더블클릭
 * ■ 입장 코드 변경: functions/yanji/_secrets.js의 ACCESS_CODES 수정 후 배포 (예전 코드는 지우면 바로 막힘)
 * ■ 시청 기록: 구글 시트 '연길 코치 강의실 기록'(입장·시청 진도 탭). LOG_URL을 비우면 기록 안 함.
 *
 * 이 파일은 dist/에 들어가지 않아 방문자가 내용을 볼 수 없습니다.
 */

import { ACCESS_CODES, LOG_URL, LOG_KEY } from './_secrets.js';   // 입장 코드·기록 주소(git 제외 파일)


// course: 묶음 이름(페이지에서 이 이름으로 묶어 보여 줌, 적힌 순서대로)
// vimeo: 영상 번호(주소 끝 숫자). Vimeo에서 '임베드 전용 + talentium.co.kr'로 설정해야 재생됨
// 2026 연길 강의 (12.01-12.02) 폴더 — Vimeo 패밀리온더락 팀 라이브러리
const VIDEOS = [
  { no: 1, course: '12월 1일(화)', title: '인사', date: '2026-12-01', vimeo: '1252572673' },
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


export async function onRequestPost({ request, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, code: 'bad_input' }); }
  if (body.website) return json({ ok: false, code: 'bad_code' });              // 숨은 칸(스팸 봇)

  const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const code = String(body.code || '').replace(/\s+/g, '').toLowerCase();
  if (name.replace(/\s/g, '').length < 2) return json({ ok: false, code: 'bad_input' });
  if (!ACCESS_CODES.includes(code)) return json({ ok: false, code: 'bad_code' });

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const country = (request.cf && request.cf.country) || '';

  if (body.action === 'watch') {
    const v = VIDEOS.find(x => x.no === Number(body.video));
    if (!v) return json({ ok: false, code: 'bad_input' });
    log(waitUntil, {
      type: 'watch', name, video: v.no, title: v.title, course: v.course, ev: String(body.ev || '').slice(0, 10),
      pct: clamp(body.pct, 0, 100), sec: clamp(body.sec, 0, 900), country
    });
    return json({ ok: true });
  }

  log(waitUntil, { type: 'enter', name, country, ua: (request.headers.get('User-Agent') || '').slice(0, 160), ip: ip.replace(/\.\d+$/, '.x') });
  return json({ ok: true, name, videos: VIDEOS });
}

export function onRequestGet() { return json({ ok: true, service: 'yanji-coach' }); }

function log(waitUntil, row) {
  if (!LOG_URL) return;
  waitUntil(fetch(LOG_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ yanji: LOG_KEY }, row)), redirect: 'follow'
  }).catch(() => {}));
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(Number(n) || 0))); }
function json(o) {
  return new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
