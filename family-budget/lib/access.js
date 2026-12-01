import { createHash, timingSafeEqual } from "node:crypto";
import { getIdentity } from "../cursor/identity.js";
import { sql } from "./db.js";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 20;
const MAX_CODE = 200;

export async function bookStage(request) {
  try {
    const identity = await getIdentity(request);
    if (identity.verified && identity.stage === "preview") return "preview";
  } catch {
    // A visitor with no signed-in identity still gets a page.
  }
  if (process.env.VERCEL_ENV === "preview") return "preview";
  return "production";
}

export function expectedHouseCode() {
  return typeof process.env.HOUSEHOLD_CODE === "string" ? process.env.HOUSEHOLD_CODE.trim() : "";
}

export async function authorize(request) {
  if (expectedHouseCode() === "") return { ok: false, status: 503 };
  const stage = await bookStage(request);
  if (await tooManyAttempts(stage)) return { ok: false, status: 429 };
  const expected = expectedHouseCode();
  if (!codesMatch(presentedCode(request), expected)) {
    await noteFailure(stage);
    return { ok: false, status: 401 };
  }
  await clearFailures(stage);
  return { ok: true, stage };
}

function presentedCode(request) {
  const value = request.headers.get("x-household-code");
  if (typeof value !== "string") return "";
  const code = value.trim();
  if (code.length < 1 || code.length > MAX_CODE) return "";
  return code;
}

function codesMatch(given, expected) {
  if (given === "" || expected === "") return false;
  const left = createHash("sha256").update(given).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

async function tooManyAttempts(stage) {
  const rows = await sql("select failures, window_start from auth_attempts where bucket = $1", [stage]);
  if (rows.length === 0) return false;
  if (Date.now() - new Date(rows[0].window_start).getTime() > WINDOW_MS) return false;
  return Number(rows[0].failures) >= MAX_FAILURES;
}

async function noteFailure(stage) {
  const rows = await sql("select failures, window_start from auth_attempts where bucket = $1", [stage]);
  const now = new Date().toISOString();
  if (rows.length === 0) {
    await sql("insert into auth_attempts (bucket, failures, window_start) values ($1, 1, $2)", [stage, now]);
    return;
  }
  const fresh = Date.now() - new Date(rows[0].window_start).getTime() > WINDOW_MS;
  const failures = fresh ? 1 : Number(rows[0].failures) + 1;
  await sql("update auth_attempts set failures = $2, window_start = $3 where bucket = $1", [
    stage,
    failures,
    fresh ? now : rows[0].window_start,
  ]);
}

async function clearFailures(stage) {
  await sql("delete from auth_attempts where bucket = $1", [stage]);
}
