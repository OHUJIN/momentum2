// 가계부 서버 저장소 — Netlify Functions v2 + Netlify Blobs
//
// 환경변수:
//   GAGEBU_KEY  : 접속 키(필수). 모든 요청은 헤더 x-gagebu-key 가 이 값과 같아야 한다.
//
// API:
//   GET  /api/gagebu  -> { entries, goals, period, updatedAt }
//   POST /api/gagebu  { action: "upsert" | "delete" | "settings" | "replace" | "merge", ... }
//                     -> 저장 후 최신 상태 { entries, goals, period, updatedAt } 반환

import { timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORE_NAME = "gagebu-data";
const STATE_KEY = "state";
const CATEGORIES = ["식비", "카페", "교통", "쇼핑", "구독", "고정비", "기타"];
const MAX_ENTRIES = 5000;
const MAX_IMPORT = 5000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-gagebu-key",
  "Access-Control-Max-Age": "86400"
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS
    }
  });
}

function emptyState() {
  return { entries: [], goals: null, period: null, updatedAt: null };
}

function keysMatch(provided, expected) {
  const a = Buffer.from(String(provided || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}

function isIsoDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function cleanEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id || id.length > 80) return null;
  const date = typeof raw.date === "string" ? raw.date : "";
  if (!isIsoDate(date)) return null;
  if (typeof raw.memo !== "string") return null;
  if (typeof raw.amount !== "number" || !Number.isFinite(raw.amount)) return null;
  const entry = {
    id,
    date,
    memo: raw.memo.slice(0, 200),
    amount: Math.round(raw.amount),
    order: typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : 0
  };
  if (typeof raw.cat === "string" && raw.cat.trim()) entry.cat = raw.cat.trim().slice(0, 30);
  return entry;
}

function cleanEntries(list) {
  if (!Array.isArray(list)) return null;
  const map = new Map();
  for (const raw of list.slice(0, MAX_IMPORT)) {
    const entry = cleanEntry(raw);
    if (entry) map.set(entry.id, entry);
  }
  return Array.from(map.values());
}

function cleanGoals(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  for (const cat of CATEGORIES) {
    const n = Number(raw[cat]);
    out[cat] = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  return out;
}

function cleanPeriod(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  if (!isIsoDate(raw.start) || !isIsoDate(raw.end) || raw.start > raw.end) return undefined;
  return { start: raw.start, end: raw.end };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== "object") return emptyState();
  const entries = cleanEntries(raw.entries) || [];
  const goals = cleanGoals(typeof raw.goals === "undefined" ? null : raw.goals);
  const period = cleanPeriod(typeof raw.period === "undefined" ? null : raw.period);
  return {
    entries: entries.slice(0, MAX_ENTRIES),
    goals: goals === undefined ? null : goals,
    period: period === undefined ? null : period,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null
  };
}

function getStateStore() {
  // 강한 일관성(strong)으로 읽어 저장 직후 새로고침에도 최신 상태를 돌려준다.
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

async function readState(store) {
  const raw = await store.get(STATE_KEY, { type: "json" });
  return normalizeState(raw);
}

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const expectedKey = process.env.GAGEBU_KEY;
  if (!expectedKey) {
    return json({ error: "server_not_configured", message: "GAGEBU_KEY is not set" }, 500);
  }

  const providedKey = req.headers.get("x-gagebu-key") || "";
  if (!keysMatch(providedKey, expectedKey)) {
    return json({ error: "unauthorized", message: "접속 키가 올바르지 않습니다." }, 401);
  }

  let store;
  try {
    store = getStateStore();
  } catch (err) {
    return json({ error: "store_unavailable", message: "저장소에 연결하지 못했습니다." }, 500);
  }

  try {
    if (req.method === "GET") {
      const state = await readState(store);
      return json(state, 200);
    }

    if (req.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }

    let body;
    try {
      body = await req.json();
    } catch (e) {
      return json({ error: "invalid_json" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "invalid_body" }, 400);
    }

    const state = await readState(store);
    const action = body.action;

    if (action === "upsert") {
      const entry = cleanEntry(body.entry);
      if (!entry) return json({ error: "invalid_entry" }, 400);
      const idx = state.entries.findIndex(e => e.id === entry.id);
      if (idx >= 0) state.entries[idx] = { ...state.entries[idx], ...entry };
      else state.entries.push(entry);
      if (state.entries.length > MAX_ENTRIES) {
        return json({ error: "too_many_entries" }, 400);
      }
    } else if (action === "delete") {
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (!id) return json({ error: "invalid_id" }, 400);
      state.entries = state.entries.filter(e => e.id !== id);
    } else if (action === "settings") {
      const patch = body.patch && typeof body.patch === "object" ? body.patch : body;
      if (Object.prototype.hasOwnProperty.call(patch, "goals")) {
        const goals = cleanGoals(patch.goals);
        if (goals === undefined) return json({ error: "invalid_goals" }, 400);
        state.goals = goals;
      }
      if (Object.prototype.hasOwnProperty.call(patch, "period")) {
        const period = cleanPeriod(patch.period);
        if (period === undefined) return json({ error: "invalid_period" }, 400);
        state.period = period;
      }
    } else if (action === "replace") {
      const entries = cleanEntries(body.entries);
      if (!entries) return json({ error: "invalid_entries" }, 400);
      state.entries = entries;
      if (Object.prototype.hasOwnProperty.call(body, "goals")) {
        const goals = cleanGoals(body.goals);
        if (goals === undefined) return json({ error: "invalid_goals" }, 400);
        state.goals = goals;
      }
      if (Object.prototype.hasOwnProperty.call(body, "period")) {
        const period = cleanPeriod(body.period);
        if (period === undefined) return json({ error: "invalid_period" }, 400);
        state.period = period;
      }
    } else if (action === "merge") {
      const incoming = cleanEntries(body.entries);
      if (!incoming) return json({ error: "invalid_entries" }, 400);
      const map = new Map(state.entries.map(e => [e.id, e]));
      const overwrite = body.overwrite === true;
      for (const entry of incoming) {
        if (!map.has(entry.id) || overwrite) map.set(entry.id, entry);
      }
      if (map.size > MAX_ENTRIES) return json({ error: "too_many_entries" }, 400);
      state.entries = Array.from(map.values());
    } else {
      return json({ error: "unknown_action" }, 400);
    }

    state.updatedAt = new Date().toISOString();
    await store.setJSON(STATE_KEY, state);
    return json(state, 200);
  } catch (err) {
    console.error("gagebu function error", err);
    return json({ error: "server_error", message: "서버에서 처리하지 못했습니다." }, 500);
  }
};
