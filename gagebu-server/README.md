# 가계부 서버 버전 (Netlify Functions + Netlify Blobs)

- `public/index.html` — 가계부 화면. 접속 키 없이 링크만 열면 내역·목표·기간을 서버(`/api/gagebu`)에서 불러온다. 예전 `#key=...` 링크로 들어와도 해시만 지우고 정상 로드한다.
- `netlify/functions/gagebu.mjs` — Netlify Functions v2 핸들러. Netlify Blobs(`gagebu-data` 스토어)에 JSON 하나(`state`)로 저장한다.
- 인증: 없다. 무작위 사이트 이름(서브도메인)이 사실상 접근 보호 역할을 하며, 환경변수 설정이 필요 없다.
- 출처 제한: 요청에 `Origin` 헤더가 있으면 요청 URL의 origin과 같을 때만 허용하고 다르면 403을 돌려준다. 같은 출처 호출과 `Origin` 헤더가 없는 호출은 그대로 통과한다.

## API

- `GET /api/gagebu` → `{ entries, goals, period, updatedAt }`
- `POST /api/gagebu`
  - `{ "action": "upsert", "entry": { id, date, memo, amount, cat?, order? } }`
  - `{ "action": "delete", "id": "..." }`
  - `{ "action": "settings", "patch": { "goals": {...} | null, "period": { start, end } | null } }`
  - `{ "action": "replace", "entries": [...], "goals"?, "period"? }`
  - `{ "action": "merge", "entries": [...], "overwrite"?: boolean }`
  - 모두 저장 후 최신 상태 `{ entries, goals, period, updatedAt }`를 돌려준다.

개인 내역은 저장소에 커밋하지 않는다.
