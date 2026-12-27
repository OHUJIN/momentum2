// 숏츠공방 — AI 분석 백그라운드 함수 (Netlify Background Function, 최대 15분)
//
// POST { pid } → Gemini API로 영상/키워드를 분석해 프로젝트에 후보를 채운다.
// 상태는 Netlify Blobs("shorts-data" 스토어)에 있고, 메인 함수(shorts.mjs)가 시작시킨다.
// 응답은 클라이언트에 돌려주지 않으므로 결과는 스토어에만 쓴다.

import { getStore } from "@netlify/blobs";
import { readState, writeState, geminiAnalyze, applyAnalysis } from "./shorts.mjs";

const STORE_NAME = "shorts-data";

export default async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  let body = {};
  try {
    body = (await req.json()) || {};
  } catch (e) {
    body = {};
  }
  const pid = String(body.pid || "");
  if (!pid) return new Response("no pid", { status: 400 });

  const store = getStore({ name: STORE_NAME, consistency: "strong" });
  const state = await readState(store);
  const p = state.projects.find((x) => x.id === pid);
  if (!p) return new Response("not found", { status: 404 });

  try {
    const raw = await geminiAnalyze(p);
    applyAnalysis(state, p, raw);
  } catch (err) {
    p.status = "new";
    p.note = String((err && err.message) || err).slice(0, 200);
  }
  await writeState(store, state);
  return new Response("done");
};
