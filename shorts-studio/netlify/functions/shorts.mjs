// 숏츠공방 서버 — Netlify Functions v2 + Netlify Blobs
//
// 인증: 없음. 무작위 사이트 이름(서브도메인)이 사실상 접근 보호 역할.
// 출처 제한: Origin 헤더가 있으면 같은 출처만 허용, 다르면 403.
//
// API (모두 /api/ 아래, netlify.toml 리다이렉트로 이 함수 하나가 받는다):
//   GET  /api/load
//   GET  /api/thumb?vid=<11자>
//   GET  /api/trending?tag=골프|전체|... | ?q=검색어 [&refresh=1]
//   POST /api/projects                         { value }
//   POST /api/projects/<pid>/shorts            { shorts: [...], deduct?, note? }
//   POST /api/projects/<pid>/shorts/<sid>      { hook, captions, comment, hashtags, channel, template }
//   POST /api/projects/<pid>/shorts/<sid>/render
//   POST /api/projects/<pid>/status            { status }
//   POST /api/projects/<pid>/delete

import { getStore } from "@netlify/blobs";

const STORE_NAME = "shorts-data";
const STATE_KEY = "state";
const TEMPLATES = ["black", "comment", "bold", "clean"];
const STATUSES = ["new", "waiting", "ready", "rendering", "done"];

const KEYWORDS = [
  { kw: "드라이버 비거리 20m 늘리기", tag: "골프", why: "겨울 실내 연습장 시즌에 잘 먹히는 주제" },
  { kw: "아이언 뒤땅 고치는 3분 루틴", tag: "골프", why: "초보 골퍼가 가장 많이 찾는 검색어" },
  { kw: "포핸드 임팩트 순간 손목", tag: "테니스", why: "슬로모션 장면 하나로 정리되는 주제" },
  { kw: "서브 토스가 자꾸 흔들릴 때", tag: "테니스", why: "댓글로 질문이 많이 달리는 고민" },
  { kw: "40대 남자 겨울 코디 3가지", tag: "패션", why: "시즌성 강하고 착장 비교가 잘 붙어요" },
  { kw: "아저씨가 무신사에서 사면 안 되는 것", tag: "패션", why: "반전 후킹이 잘 먹히는 주제" },
  { kw: "하무니기리 인형 언박싱", tag: "인형", why: "인형 채널 첫 영상으로 좋은 소재" },
  { kw: "모치냐미 돈키호테 한정 굿즈", tag: "인형", why: "한정판·품절 키워드가 붙어요" },
  { kw: "퇴근 후 쇼츠로 월세 벌기", tag: "부업", why: "직장인 부업 관심이 뜨거운 키워드" },
  { kw: "롱폼 하나로 쇼츠 세 편 뽑기", tag: "부업", why: "크리에이터가 바로 저장하는 실전 팁" },
];

const GUIDE = [
  { no: 1, t: "첫 1.5초에 결론부터", d: "\"3주 만에 20m 늘었습니다\"처럼 결과를 먼저 던지고 이유는 그 다음에 보여 줘요." },
  { no: 2, t: "한 편에 메시지 하나", d: "설명은 덜어내고 장면 하나만 남겨요. 두 가지를 말하면 하나도 안 남아요." },
  { no: 3, t: "자막은 5~8자씩 짧게", d: "한 줄에 단어 하나씩, 큰 글씨로 끊어 주면 무음으로 봐도 다 읽혀요." },
  { no: 4, t: "댓글 유도 한 줄", d: "\"여러분 스윙은 몇 도인가요?\"처럼 답하기 쉬운 질문을 영상 끝에 붙여요." },
  { no: 5, t: "48시간 안에 다음 편", d: "같은 키워드로 2~3편 이어 올리면 알고리즘이 채널을 다시 찾아와요." },
];

const PLANS = [
  { name: "무료 체험", price: "0원", unit: "", credits: 3, shorts: 3,
    rows: ["쇼츠 3편", "동시 작업 1개", "프로젝트 30일 보관"] },
  { name: "프로", price: "19,900원", unit: "/월", credits: 60, shorts: 48,
    rows: ["월 60크레딧 · 쇼츠 약 48편", "동시 작업 1개", "프로젝트 30일 보관"] },
  { name: "스타터", price: "19,900원", unit: "/월 · 반기 결제", credits: 200, shorts: 160,
    rows: ["월 200크레딧 · 쇼츠 약 160편", "동시 작업 2개", "숏폼 전략 가이드 PDF"] },
  { name: "전문가", price: "48,000원", unit: "/월", credits: 600, shorts: 480,
    rows: ["월 600크레딧 · 쇼츠 약 480편", "동시 작업 3개", "전략 가이드 · 인기 필터 전체"] },
];

// ---------- 뜨는 영상 (2차 가공 가능 = 크리에이티브 커먼즈) ----------

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const HOT_TAGS = [
  { tag: "전체", qs: [] },
  { tag: "예능", qs: ["유튜브 예능", "예능 하이라이트", "웃긴 예능"] },
  { tag: "골프", qs: ["골프", "골프 스윙"] },
  { tag: "테니스", qs: ["테니스", "테니스 레슨"] },
  { tag: "인형", qs: ["인형", "봉제인형"] },
  { tag: "패션", qs: ["남자 패션", "남자 코디"] },
  { tag: "부업", qs: ["쇼츠 부업", "부업"] },
];
// 유튜브 검색 필터: 기본은 '이번 달'(EgQIBBAB)만, 2차 가공 허용(크리에이티브 커먼즈)은 cc=1일 때만 더한다.
const HOT_SP_MONTH = "EgQIBBAB";
const HOT_SP_CC = "EgQIBDAB";
const HOT_TTL = 900; // 15분

// ---------- 공용 ----------

function requestOrigin(req) {
  try {
    return new URL(req.url).origin;
  } catch (e) {
    return "";
  }
}

function isCrossOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  return origin !== requestOrigin(req);
}

function json(req, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function rid(n) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  for (let i = 0; i < n; i++) out += chars[buf[i] % chars.length];
  return out;
}

function ytId(value) {
  const v = String(value || "").trim();
  const m = v.match(/(?:youtu\.be\/|v=|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  if (v.indexOf("http") < 0 && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  return null;
}

// ---------- 상태 ----------

function emptyState() {
  return {
    account: { plan: "무료 체험", credits: 3, used: 0 },
    projects: [],
    updatedAt: null,
  };
}

function normalizeState(raw) {
  const st = emptyState();
  if (!raw || typeof raw !== "object") return st;
  if (raw.account && typeof raw.account === "object") {
    st.account = {
      plan: typeof raw.account.plan === "string" ? raw.account.plan : "무료 체험",
      credits: Number.isFinite(Number(raw.account.credits)) ? Number(raw.account.credits) : 3,
      used: Number.isFinite(Number(raw.account.used)) ? Number(raw.account.used) : 0,
    };
  }
  if (Array.isArray(raw.projects)) {
    st.projects = raw.projects.filter((p) => p && typeof p === "object" && typeof p.id === "string").map((p) => ({
      id: p.id,
      created: Number(p.created) || 0,
      kind: p.kind === "url" ? "url" : "keyword",
      url: typeof p.url === "string" ? p.url : "",
      video_id: typeof p.video_id === "string" ? p.video_id : "",
      title: typeof p.title === "string" ? p.title : "",
      channel: typeof p.channel === "string" ? p.channel : "",
      status: STATUSES.indexOf(p.status) >= 0 ? p.status : "new",
      credits_used: Number(p.credits_used) || 0,
      note: typeof p.note === "string" ? p.note : "",
      shorts: Array.isArray(p.shorts) ? p.shorts.filter((s) => s && typeof s === "object" && typeof s.id === "string") : [],
    }));
  }
  st.updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : null;
  return st;
}

export async function readState(store) {
  const raw = await store.get(STATE_KEY, { type: "json" });
  return normalizeState(raw);
}

export async function writeState(store, state) {
  state.updatedAt = new Date().toISOString();
  await store.setJSON(STATE_KEY, state);
}

function loadBody(state) {
  const projects = state.projects
    .slice()
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .slice(0, 60);
  return {
    ok: true,
    account: state.account,
    projects,
    keywords: KEYWORDS,
    guide: GUIDE,
    plans: PLANS,
    hot_tags: HOT_TAGS.map((x) => x.tag),
  };
}

export function cleanShort(item, pos) {
  function s(key, n) {
    let v = item && item[key] !== undefined && item[key] !== null ? item[key] : "";
    if (Array.isArray(v)) v = v.join("\n");
    return String(v).slice(0, n);
  }
  let caps = (item && item.captions) || [];
  if (typeof caps === "string") caps = caps.split("\n").map((x) => x.trim()).filter(Boolean);
  if (!Array.isArray(caps)) caps = [];
  caps = caps.map((c) => String(c).slice(0, 200)).slice(0, 12);
  let tpl = (item && item.template) || "black";
  if (TEMPLATES.indexOf(tpl) < 0) tpl = "black";
  let score = parseInt(item && item.score, 10);
  if (!Number.isFinite(score)) score = 0;
  return {
    id: "s_" + rid(10),
    pos,
    hook: s("hook", 300),
    start: s("start", 12),
    end: s("end", 12),
    reason: s("reason", 500),
    score: Math.max(0, Math.min(100, score)),
    captions: caps,
    comment: s("comment", 300),
    hashtags: s("hashtags", 300),
    template: tpl,
    channel: s("channel", 60),
    updated: Date.now() / 1000,
    want_render: null,
  };
}

// ---------- AI 분석 (Gemini API) ----------

function envGet(name) {
  try {
    if (typeof Netlify !== "undefined" && Netlify.env && typeof Netlify.env.get === "function") {
      const v = Netlify.env.get(name);
      if (v) return v;
    }
  } catch (e) {}
  try {
    if (typeof process !== "undefined" && process.env && process.env[name]) return process.env[name];
  } catch (e) {}
  return "";
}

export function geminiKey() {
  return envGet("GEMINI_API_KEY");
}

function geminiModel() {
  return envGet("GEMINI_MODEL") || "gemini-2.5-flash";
}

const SHORTS_SCHEMA = {
  type: "OBJECT",
  properties: {
    shorts: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          hook: { type: "STRING" },
          start: { type: "STRING" },
          end: { type: "STRING" },
          reason: { type: "STRING" },
          score: { type: "INTEGER" },
          captions: { type: "ARRAY", items: { type: "STRING" } },
          comment: { type: "STRING" },
          hashtags: { type: "STRING" },
          channel: { type: "STRING" },
        },
        required: ["hook", "start", "end", "reason", "score", "captions", "comment", "hashtags", "channel"],
        propertyOrdering: ["hook", "start", "end", "reason", "score", "captions", "comment", "hashtags", "channel"],
      },
    },
  },
  required: ["shorts"],
};

function analysisPrompt(p) {
  if (p.kind === "url") {
    return [
      "너는 유튜브 쇼츠 편집자다. 아래 유튜브 영상을 보고, 9:16 세로 쇼츠로 다시 만들었을 때 사람들이 머물러 볼 만한 구간 4개를 골라라.",
      "영상 제목: " + (p.title || ""),
      "",
      "규칙:",
      "- 구간은 영상 안에서 실제로 이어지는 20~60초 길이. start와 end는 영상의 시각을 MM:SS 또는 HH:MM:SS 형식으로 적어라.",
      "- hook: 첫 1.5초에 화면에 띄울 후킹 제목. 25자 이내, 궁금하게.",
      "- reason: 왜 이 구간이 뜨는지 1~2문장.",
      "- score: 터질 가능성 0~100 정수. 가장 좋은 것부터 score 내림차순으로 4개.",
      "- captions: 영상에서 들리는 말을 5~8줄로 끊어 적어라. 한 줄은 5~14자, 말하듯이.",
      "- comment: 댓글을 부르는 질문 한 줄.",
      "- hashtags: #태그 3~5개를 공백으로 구분해 한 문자열로.",
      "- channel: 영상의 채널 이름(모르면 빈 문자열).",
      "- 영상이 한국어가 아니어도 결과는 전부 한국어로 써라.",
      "- 결과는 {\"shorts\": [...]} JSON 하나만.",
    ].join("\n");
  }
  return [
    "너는 유튜브 쇼츠 기획자다. 아래 키워드로 쇼츠를 만들 때 쓸 기획안 4개를 만들어라.",
    "키워드: " + (p.title || ""),
    "",
    "규칙:",
    "- start, end는 빈 문자열로 둬라.",
    "- hook: 첫 1.5초에 띄울 후킹 제목. 25자 이내.",
    "- reason: 이 후보의 기획 의도와 구성을 1~3문장.",
    "- score: 기대 가능성 0~100 정수, 좋은 것부터 내림차순 4개.",
    "- captions: 쇼츠에서 말할 대본 5~8줄. 한 줄 5~14자, 말하듯이.",
    "- comment: 댓글을 부르는 질문 한 줄.",
    "- hashtags: #태그 3~5개를 공백으로 구분한 한 문자열.",
    "- channel: 채널명 (모르면 빈 문자열).",
    "- 결과는 {\"shorts\": [...]} JSON 하나만.",
  ].join("\n");
}

function parseGeminiJson(text) {
  let t = String(text || "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  let obj;
  try {
    obj = JSON.parse(t);
  } catch (e) {
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) obj = JSON.parse(t.slice(a, b + 1));
    else throw new Error("AI 응답을 읽지 못했어요.");
  }
  const arr = Array.isArray(obj) ? obj : (obj && obj.shorts);
  if (!Array.isArray(arr) || !arr.length) throw new Error("AI가 후보를 만들지 못했어요.");
  return arr.slice(0, 6);
}

export async function geminiAnalyze(p) {
  const key = geminiKey();
  if (!key) throw new Error("AI 분석 키가 아직 설정되지 않았어요.");
  const parts = [{ text: analysisPrompt(p) }];
  if (p.kind === "url" && p.video_id) {
    parts.push({ file_data: { file_uri: "https://www.youtube.com/watch?v=" + p.video_id } });
  }
  const api = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(geminiModel()) + ":generateContent?key=" + encodeURIComponent(key);
  const r = await fetch(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { temperature: 0.6, responseMimeType: "application/json", responseSchema: SHORTS_SCHEMA },
    }),
    signal: AbortSignal.timeout(240000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = (j && j.error && j.error.message) || ("AI " + r.status);
    throw new Error("AI 요청 실패: " + String(msg).slice(0, 140));
  }
  const cand = j && j.candidates && j.candidates[0];
  const txt = cand && cand.content && cand.content.parts ? cand.content.parts.map((x) => x.text || "").join("") : "";
  return parseGeminiJson(txt);
}

export function applyAnalysis(state, p, rawShorts) {
  p.shorts = [];
  for (let i = 0; i < rawShorts.length; i++) {
    p.shorts.push(cleanShort(rawShorts[i] && typeof rawShorts[i] === "object" ? rawShorts[i] : {}, i));
  }
  if (!p.credits_used) {
    state.account.credits = Math.max(0, state.account.credits - 1);
    state.account.used = state.account.used + 1;
    p.credits_used = 1;
  }
  p.status = "ready";
  p.note = "";
  p.updated = Date.now() / 1000;
}

// ---------- 뜨는 영상 ----------

function walkKey(o, key, out) {
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) walkKey(o[i], key, out);
  } else if (o && typeof o === "object") {
    const keys = Object.keys(o);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = o[k];
      if (k === key) out.push(v);
      walkKey(v, key, out);
    }
  }
}

function cnt(text) {
  const t = String(text || "").replace(/,/g, "");
  const m = t.match(/([0-9]+(?:\.[0-9]+)?)\s*(억|만|천|M|K|B)?/);
  if (!m) return 0;
  let v = parseFloat(m[1]);
  const mult = { "억": 1e8, "만": 1e4, "천": 1e3, "M": 1e6, "K": 1e3, "B": 1e9 };
  if (m[2]) v *= mult[m[2]];
  return Math.round(v);
}

function ageHours(text) {
  const t = String(text || "");
  let m = t.match(/(\d+)\s*(초|분|시간|일|주|개월|년)\s*전/);
  if (m) {
    const n = parseInt(m[1], 10);
    const u = { "초": 1 / 3600, "분": 1 / 60, "시간": 1, "일": 24, "주": 168, "개월": 720, "년": 8760 };
    return n * u[m[2]];
  }
  m = t.match(/(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago/i);
  if (m) {
    const n = parseInt(m[1], 10);
    const u = { second: 1 / 3600, minute: 1 / 60, hour: 1, day: 24, week: 168, month: 720, year: 8760 };
    return n * u[m[2].toLowerCase()];
  }
  if (t.indexOf("방금") >= 0 || t.toLowerCase().indexOf("just now") >= 0) return 0.05;
  return null;
}

function extractResults(data) {
  const items = [];
  const vids = [];
  walkKey(data, "videoRenderer", vids);
  for (let n = 0; n < vids.length; n++) {
    const v = vids[n];
    try {
      if (!v.videoId) continue;
      let title = "";
      if (v.title && Array.isArray(v.title.runs)) title = v.title.runs.map((x) => x.text || "").join("");
      if (!title && v.title && v.title.simpleText) title = v.title.simpleText;
      let channel = "";
      if (v.longBylineText && Array.isArray(v.longBylineText.runs)) channel = v.longBylineText.runs.map((x) => x.text || "").join("");
      items.push({
        vid: v.videoId,
        title,
        channel,
        views_text: (v.viewCountText && v.viewCountText.simpleText) || "",
        age_text: (v.publishedTimeText && v.publishedTimeText.simpleText) || "",
        length: (v.lengthText && v.lengthText.simpleText) || "",
        short: false,
      });
    } catch (e) {}
  }
  const sh = [];
  walkKey(data, "shortsLockupViewModel", sh);
  for (let n = 0; n < sh.length; n++) {
    const s = sh[n];
    try {
      let vid = "";
      if (s.onTap && s.onTap.innertubeCommand && s.onTap.innertubeCommand.reelWatchEndpoint) {
        vid = s.onTap.innertubeCommand.reelWatchEndpoint.videoId || "";
      }
      if (!vid && s.entityId) vid = String(s.entityId).split("-").pop();
      if (!vid) continue;
      const om = s.overlayMetadata || {};
      const title = String((om.primaryText && om.primaryText.content) || "").trim();
      const parts = (om.secondRow && om.secondRow.metadataParts) || [];
      const meta = parts.length && parts[0].text ? (parts[0].text.content || "") : "";
      const seg = meta.split("·").map((x) => x.trim());
      items.push({
        vid,
        title,
        channel: "",
        views_text: seg[0] || "",
        age_text: seg[1] || "",
        length: "",
        short: true,
      });
    } catch (e) {}
  }
  return items;
}

function findToken(data) {
  const cont = [];
  walkKey(data, "continuationItemRenderer", cont);
  for (let i = 0; i < cont.length; i++) {
    const c = cont[i];
    const cmd = c && c.continuationEndpoint && c.continuationEndpoint.continuationCommand;
    if (cmd && cmd.token) return cmd.token;
  }
  return null;
}

async function ytInitial(q, sp) {
  const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(q) + "&sp=" + (sp || HOT_SP_MONTH) + "&hl=ko&gl=KR";
  const r = await fetch(url, {
    headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" },
    signal: AbortSignal.timeout(3000),
  });
  if (!r.ok) throw new Error("youtube " + r.status);
  const html = await r.text();
  const marker = "var ytInitialData = ";
  const i = html.indexOf(marker);
  if (i < 0) throw new Error("no ytInitialData");
  const rest = html.slice(i + marker.length);
  let end = rest.indexOf(";</script>");
  if (end < 0) end = rest.indexOf("</script>");
  if (end < 0) throw new Error("no ytInitialData end");
  const data = JSON.parse(rest.slice(0, end));
  const km = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  const vm = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
  return {
    items: extractResults(data),
    token: findToken(data),
    key: km ? km[1] : "",
    ver: vm ? vm[1] : "",
  };
}

async function ytMore(token, key, ver) {
  const u = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false" + (key ? "&key=" + encodeURIComponent(key) : "");
  const body = JSON.stringify({
    context: { client: { clientName: "WEB", clientVersion: ver || "2.20241201.00.00", hl: "ko", gl: "KR" } },
    continuation: token,
  });
  const r = await fetch(u, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/json", "Accept-Language": "ko-KR,ko;q=0.9" },
    body,
    signal: AbortSignal.timeout(3000),
  });
  if (!r.ok) throw new Error("youtube more " + r.status);
  const data = await r.json();
  return { items: extractResults(data), token: findToken(data) };
}

// 세로 영상(Shorts 꼴)은 i.ytimg.com/vi/<id>/oar2.jpg 가 200, 가로 영상은 404다.
async function checkVertical(vid) {
  try {
    const r = await fetch("https://i.ytimg.com/vi/" + vid + "/oar2.jpg", {
      method: "HEAD",
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(1500),
    });
    return r.ok;
  } catch (e) {
    return false;
  }
}

function lenSec(text) {
  const parts = String(text || "").split(":").map((x) => parseInt(x, 10));
  if (!parts.length) return 0;
  let s = 0;
  for (let i = 0; i < parts.length; i++) {
    if (!Number.isFinite(parts[i])) return 0;
    s = s * 60 + parts[i];
  }
  return s;
}

async function hotRank(store, raw, midOnly) {
  const seen = {};
  let out = [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    if (!it || !it.vid || seen[it.vid]) continue;
    seen[it.vid] = true;
    if (String(it.age_text || "").indexOf("스트리밍") >= 0) continue;
    if (String(it.views_text || "").indexOf("시청자") >= 0) continue;
    if (midOnly) {
      // 미드폼 = 가로 영상. Shorts를 빼고, 가로/세로는 oar2.jpg로 판정한다.
      if (it.short) continue;
    }
    const views = cnt(it.views_text);
    const age = ageHours(it.age_text);
    if (age === null || age > 24 * 35 || views < 100) continue;
    out.push({
      vid: it.vid,
      title: it.title,
      channel: it.channel,
      views_text: it.views_text,
      age_text: it.age_text,
      length: it.length,
      short: !!it.short,
      views,
      age_h: Math.round(age * 10) / 10,
      vel: Math.round(views / Math.max(age, 1)),
    });
  }
  out.sort((a, b) => b.vel - a.vel);
  if (midOnly && out.length) {
    // 미드폼은 가로 영상만: 세로 영상은 걸러 낸다(판정은 영상마다 캐시).
    let orient = null;
    try {
      orient = await store.get("orient", { type: "json" });
    } catch (e) {}
    if (!orient || typeof orient !== "object") orient = {};
    const need = [];
    for (let i = 0; i < out.length && need.length < 36; i++) {
      if (!Object.prototype.hasOwnProperty.call(orient, out[i].vid)) need.push(out[i].vid);
    }
    let dirty = false;
    for (let i = 0; i < need.length; i += 8) {
      const batch = need.slice(i, i + 8);
      const res = await Promise.all(batch.map((vid) => checkVertical(vid)));
      for (let j = 0; j < batch.length; j++) {
        orient[batch[j]] = res[j] ? 1 : 0;
        dirty = true;
      }
    }
    if (dirty) {
      try {
        await store.setJSON("orient", orient);
      } catch (e) {}
    }
    out = out.filter((x) => orient[x.vid] === 0);
  }
  for (let i = 0; i < out.length; i++) out[i].rank = i + 1;
  return out;
}

async function apiTrending(store, url) {
  let tag = (url.searchParams.get("tag") || "전체").trim();
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
  const force = url.searchParams.get("refresh") === "1";
  const mid = url.searchParams.get("mid") === "1";
  const cc = url.searchParams.get("cc") === "1";
  const more = url.searchParams.get("more") === "1";
  let limit = parseInt(url.searchParams.get("limit") || "30", 10);
  if (!Number.isFinite(limit) || limit < 1) limit = 30;
  if (limit > 150) limit = 150;

  // 캐시 키는 한글을 피한다(Blob 키 안전).
  let key, label, queries;
  if (q) {
    let h = 0;
    for (let i = 0; i < q.length; i++) h = (h * 31 + q.charCodeAt(i)) % 2147483647;
    key = "q_" + h;
    label = "검색 · " + q;
    queries = [q];
  } else {
    let confIdx = HOT_TAGS.findIndex((x) => x.tag === tag);
    if (confIdx < 0) confIdx = 0;
    const conf = HOT_TAGS[confIdx];
    tag = conf.tag;
    label = tag;
    key = conf.qs.length ? "t_" + confIdx : "t_all";
    queries = conf.qs.length ? conf.qs.slice() : HOT_TAGS.filter((x) => x.qs.length).map((x) => x.qs[0]);
  }
  const poolKey = "pool_" + key + (cc ? "_cc" : "_mo") + (mid ? "_m" : "");
  const now = Date.now() / 1000;
  let pool = null;
  try {
    const c = await store.get(poolKey, { type: "json" });
    if (c && Array.isArray(c.raw)) pool = c;
  } catch (e) {}
  const fresh = pool && now - (pool.fetched || 0) < HOT_TTL;
  let fetched = pool ? pool.fetched || 0 : 0;
  let errMsg = "";

  if (!pool || force || (!fresh && !more)) {
    try {
      const results = await Promise.allSettled(queries.map((qq) => ytInitial(qq, cc ? HOT_SP_CC : HOT_SP_MONTH)));
      const raw = [];
      const tokens = [];
      let ykey = "";
      let yver = "";
      let okCount = 0;
      for (let i = 0; i < results.length; i++) {
        if (results[i].status === "fulfilled") {
          const v = results[i].value;
          raw.push.apply(raw, v.items);
          tokens[i] = v.token || null;
          if (v.key) ykey = v.key;
          if (v.ver) yver = v.ver;
          okCount++;
        } else {
          tokens[i] = null;
        }
      }
      if (!okCount) throw new Error("all searches failed");
      pool = { fetched: now, raw: raw.slice(0, 600), tokens, key: ykey, ver: yver };
      fetched = now;
      await store.setJSON(poolKey, pool);
    } catch (e) {
      if (!pool) {
        return json(null, { ok: false, error: "지금 유튜브에서 목록을 못 불러왔어요. 잠시 뒤 다시 눌러 주세요." }, 502);
      }
      // 이미 받아 둔 목록이 있으면 그걸 보여 준다.
    }
  } else if (more && pool) {
    const idxs = [];
    for (let i = 0; i < (pool.tokens || []).length; i++) {
      if (pool.tokens[i]) idxs.push(i);
    }
    if (idxs.length && pool.key && pool.ver) {
      const results = await Promise.allSettled(idxs.map((i) => ytMore(pool.tokens[i], pool.key, pool.ver)));
      let added = 0;
      for (let j = 0; j < results.length; j++) {
        const i = idxs[j];
        if (results[j].status === "fulfilled" && results[j].value) {
          const v = results[j].value;
          pool.raw = pool.raw.concat(v.items);
          pool.tokens[i] = v.token || null;
          added += v.items.length;
        } else {
          pool.tokens[i] = null;
        }
      }
      if (added) {
        pool.raw = pool.raw.slice(0, 600);
        try {
          await store.setJSON(poolKey, pool);
        } catch (e) {}
      }
    }
  }

  try {
    const ranked = await hotRank(store, pool ? pool.raw || [] : [], mid);
    if (pool) {
      if (more) {
        const prevTotal = pool.total || 0;
        if (ranked.length <= prevTotal) {
          pool.dry = (pool.dry || 0) + 1;
          if (pool.dry >= 2) pool.tokens = (pool.tokens || []).map(() => null);
        } else {
          pool.dry = 0;
        }
      }
      pool.total = ranked.length;
      try {
        await store.setJSON(poolKey, pool);
      } catch (e) {}
    }
    const items = ranked.slice(0, limit);
    let tokensLeft = false;
    if (pool && Array.isArray(pool.tokens)) {
      for (let i = 0; i < pool.tokens.length; i++) if (pool.tokens[i]) tokensLeft = true;
    }
    return json(null, {
      ok: true,
      tag,
      q,
      label,
      mid,
      cc,
      fetched,
      cached: !more && !force,
      items,
      total: ranked.length,
      has_more: tokensLeft || ranked.length > items.length,
    });
  } catch (e) {
    return json(null, { ok: false, error: errMsg || "목록을 정리하지 못했어요. 잠시 뒤 다시 눌러 주세요." }, 500);
  }
}

// ---------- 핸들러 ----------

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  if (isCrossOrigin(req)) {
    return json(req, { ok: false, error: "허용되지 않은 출처에서의 요청입니다." }, 403);
  }

  let store;
  try {
    store = getStore({ name: STORE_NAME, consistency: "strong" });
  } catch (e) {
    return json(req, { ok: false, error: "저장소에 연결하지 못했습니다." }, 500);
  }

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return json(req, { ok: false, error: "bad request" }, 400);
  }
  let path = url.pathname || "/";
  const apiIdx = path.indexOf("/api/");
  if (apiIdx >= 0) path = path.slice(apiIdx);
  else if (path.indexOf("/.netlify/functions/shorts") === 0) path = "/api" + path.slice("/.netlify/functions/shorts".length);

  try {
    // --- GET ---
    if (req.method === "GET") {
      if (path === "/api/load") {
        const state = await readState(store);
        return json(req, loadBody(state), 200);
      }
      if (path === "/api/thumb") {
        const vid = url.searchParams.get("vid") || "";
        if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return new Response("not found", { status: 404 });
        for (const name of ["mqdefault", "hqdefault"]) {
          try {
            const r = await fetch("https://i.ytimg.com/vi/" + vid + "/" + name + ".jpg", {
              headers: { "User-Agent": UA },
              signal: AbortSignal.timeout(5000),
            });
            if (r.ok) {
              const buf = await r.arrayBuffer();
              if (buf.byteLength > 1000 && buf.byteLength < 400000) {
                return new Response(buf, {
                  status: 200,
                  headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" },
                });
              }
            }
          } catch (e) {}
        }
        return new Response("not found", { status: 404 });
      }
      if (path === "/api/trending") {
        return await apiTrending(store, url);
      }
      return json(req, { ok: false, error: "not found" }, 404);
    }

    // --- POST ---
    if (req.method !== "POST") {
      return json(req, { ok: false, error: "method not allowed" }, 405);
    }
    let body = {};
    try {
      body = (await req.json()) || {};
    } catch (e) {
      body = {};
    }
    const state = await readState(store);

    if (path === "/api/projects") {
      const value = String(body.value || "").trim();
      if (!value) return json(req, { ok: false, error: "링크나 키워드를 넣어 주세요." }, 400);
      const val = value.slice(0, 300);
      const linkLike = val.indexOf("http") >= 0 || val.indexOf("youtu") >= 0 || val.indexOf("www.") >= 0;
      const vid = (val.indexOf("http") >= 0 || val.indexOf("youtu") >= 0 || /^[A-Za-z0-9_-]{11}$/.test(val)) ? ytId(val) : null;
      const now = Date.now() / 1000;
      const pid = rid(12);
      let project;
      if (linkLike) {
        if (!vid) return json(req, { ok: false, error: "유튜브 링크를 알아보지 못했어요. 영상 주소를 다시 확인해 주세요." }, 400);
        let title = "";
        let channel = "";
        try {
          const r = await fetch(
            "https://www.youtube.com/oembed?url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + vid) + "&format=json",
            { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(5000) }
          );
          if (r.ok) {
            const j = await r.json();
            title = String(j.title || "").trim();
            channel = String(j.author_name || "").trim();
          }
        } catch (e) {}
        if (!title) title = "유튜브 영상";
        project = {
          id: pid, created: now, kind: "url", url: val, video_id: vid,
          title: title.slice(0, 160), channel: channel.slice(0, 80),
          status: "new", credits_used: 0, note: "", shorts: [],
        };
      } else {
        project = {
          id: pid, created: now, kind: "keyword", url: "", video_id: "",
          title: val.slice(0, 120), channel: "",
          status: "new", credits_used: 0, note: "", shorts: [],
        };
      }
      state.projects.unshift(project);
      await writeState(store, state);
      return json(req, { ok: true, project }, 200);
    }

    const m0 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/analyze$/);
    if (m0) {
      const p = state.projects.find((x) => x.id === m0[1]);
      if (!p) return json(req, { ok: false, error: "프로젝트를 찾을 수 없어요." }, 404);
      if (!geminiKey()) return json(req, { ok: false, error: "AI 분석 키가 아직 설정되지 않았어요." }, 503);
      p.status = "waiting";
      p.note = "";
      await writeState(store, state);
      let started = false;
      try {
        const origin = new URL(req.url).origin;
        const rb = await fetch(origin + "/.netlify/functions/analyze-background", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pid: p.id }),
          signal: AbortSignal.timeout(8000),
        });
        started = rb.status === 202;
      } catch (e) {}
      if (!started) {
        // 백그라운드 함수가 없을 때: 이 요청 안에서 바로 분석한다(최대 60초).
        try {
          const raw = await geminiAnalyze(p);
          applyAnalysis(state, p, raw);
          await writeState(store, state);
          return json(req, { ok: true, pending: false }, 200);
        } catch (err) {
          p.status = "new";
          p.note = String((err && err.message) || err).slice(0, 200);
          await writeState(store, state);
          return json(req, { ok: false, error: p.note }, 500);
        }
      }
      return json(req, { ok: true, pending: true }, 200);
    }

    const m1 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/shorts$/);
    if (m1) {
      const p = state.projects.find((x) => x.id === m1[1]);
      if (!p) return json(req, { ok: false, error: "프로젝트를 찾을 수 없어요." }, 404);
      const items = body.shorts;
      if (!Array.isArray(items) || !items.length) return json(req, { ok: false, error: "shorts가 비어 있어요." }, 400);
      p.shorts = [];
      for (let i = 0; i < items.length; i++) {
        p.shorts.push(cleanShort(items[i] && typeof items[i] === "object" ? items[i] : {}, i));
      }
      const deduct = body.deduct !== false;
      if (deduct && !p.credits_used) {
        state.account.credits = Math.max(0, state.account.credits - 1);
        state.account.used = state.account.used + 1;
        p.credits_used = 1;
      }
      if (typeof body.note === "string") p.note = body.note.slice(0, 300);
      p.status = "ready";
      await writeState(store, state);
      return json(req, { ok: true, project: p }, 200);
    }

    const m2 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/shorts\/([A-Za-z0-9_]+)$/);
    if (m2) {
      const p = state.projects.find((x) => x.id === m2[1]);
      const s = p && p.shorts.find((x) => x.id === m2[2]);
      if (!p || !s) return json(req, { ok: false, error: "쇼츠를 찾을 수 없어요." }, 404);
      if (body.hook !== undefined) s.hook = String(body.hook).slice(0, 300);
      if (body.comment !== undefined) s.comment = String(body.comment).slice(0, 300);
      if (body.hashtags !== undefined) s.hashtags = String(body.hashtags).slice(0, 300);
      if (body.channel !== undefined) s.channel = String(body.channel).slice(0, 60);
      if (body.template !== undefined && TEMPLATES.indexOf(body.template) >= 0) s.template = body.template;
      if (body.captions !== undefined) {
        let caps = body.captions;
        if (Array.isArray(caps)) caps = caps.map((c) => String(c).slice(0, 200)).slice(0, 12);
        else caps = String(caps).split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 12).map((c) => c.slice(0, 200));
        s.captions = caps;
      }
      s.updated = Date.now() / 1000;
      await writeState(store, state);
      return json(req, { ok: true }, 200);
    }

    const m3 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/shorts\/([A-Za-z0-9_]+)\/render$/);
    if (m3) {
      const p = state.projects.find((x) => x.id === m3[1]);
      const s = p && p.shorts.find((x) => x.id === m3[2]);
      if (!p || !s) return json(req, { ok: false, error: "쇼츠를 찾을 수 없어요." }, 404);
      s.want_render = Date.now() / 1000;
      p.status = "rendering";
      await writeState(store, state);
      return json(req, { ok: true }, 200);
    }

    const m4 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/status$/);
    if (m4) {
      const p = state.projects.find((x) => x.id === m4[1]);
      if (!p) return json(req, { ok: false, error: "프로젝트를 찾을 수 없어요." }, 404);
      if (STATUSES.indexOf(body.status) < 0) return json(req, { ok: false, error: "알 수 없는 상태예요." }, 400);
      p.status = body.status;
      await writeState(store, state);
      return json(req, { ok: true }, 200);
    }

    const m5 = path.match(/^\/api\/projects\/([A-Za-z0-9]+)\/delete$/);
    if (m5) {
      state.projects = state.projects.filter((x) => x.id !== m5[1]);
      await writeState(store, state);
      return json(req, { ok: true }, 200);
    }

    return json(req, { ok: false, error: "not found" }, 404);
  } catch (err) {
    console.error("shorts function error", err);
    return json(req, { ok: false, error: "서버에서 처리하지 못했습니다." }, 500);
  }
};
