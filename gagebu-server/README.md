# 가계부 서버 버전 (Netlify Functions + Netlify Blobs)

- `public/index.html` — 가계부 화면. 접속 키는 URL 해시(`#key=...`) 또는 `localStorage.gagebu_key`에서 읽고, 내역·목표·기간은 서버(`/api/gagebu`)에서 불러온다.
- `netlify/functions/gagebu.mjs` — Netlify Functions v2 핸들러. Netlify Blobs(`gagebu-data` 스토어)에 JSON 하나(`state`)로 저장한다.
- 인증: 요청 헤더 `x-gagebu-key`가 환경변수 `GAGEBU_KEY`와 같아야 한다. (미설정 시 500, 불일치 시 401)

## API

- `GET /api/gagebu` → `{ entries, goals, period, updatedAt }`
- `POST /api/gagebu`
  - `{ "action": "upsert", "entry": { id, date, memo, amount, cat?, order? } }`
  - `{ "action": "delete", "id": "..." }`
  - `{ "action": "settings", "patch": { "goals": {...} | null, "period": { start, end } | null } }`
  - `{ "action": "replace", "entries": [...], "goals"?, "period"? }`
  - `{ "action": "merge", "entries": [...], "overwrite"?: boolean }`
  - 모두 저장 후 최신 상태 `{ entries, goals, period, updatedAt }`를 돌려준다.

개인 내역과 접속 키는 저장소에 커밋하지 않는다.
