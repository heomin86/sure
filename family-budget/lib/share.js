import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "./db.js";
import { STARTER_ENTRIES, addEntries } from "./ledger.js";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 8;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export const SESSION_COOKIE = "gagye_session";

export function readCookie(request, name) {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const text = part.trim();
    const split = text.indexOf("=");
    if (split === -1) continue;
    if (text.slice(0, split) === name) return text.slice(split + 1);
  }
  return "";
}

export function sessionCookie(token, request) {
  const secure = typeof request?.url === "string" && request.url.startsWith("https:");
  const parts = [
    `${SESSION_COOKIE}=${token ?? ""}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${token ? Math.floor(SESSION_MS / 1000) : 0}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function attemptBucket(request) {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0].trim().slice(0, 80);
  const address = first || (request.headers.get("x-real-ip") ?? "").trim().slice(0, 80) || "local";
  return `share:${createHash("sha256").update(address).digest("hex").slice(0, 32)}`;
}

export async function createBook(stage) {
  const existing = await linkFor(stage);
  if (existing) return { ok: false, status: 409, error: "이미 만들어진 가계부입니다. 받은 주소로 열어 주세요." };
  const prior = await sql("select id from households where stage = $1 order by created_at asc limit 1", [stage]);
  const now = new Date().toISOString();
  let householdId = prior[0]?.id ?? "";
  if (!householdId) {
    householdId = `h_${randomBytes(16).toString("hex")}`;
    await sql("insert into households (id, stage, created_at) values ($1, $2, $3)", [householdId, stage, now]);
    try {
      await addEntries(householdId, stage, STARTER_ENTRIES);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "starter entries skipped");
    }
  }
  const token = randomBytes(18).toString("base64url");
  try {
    await sql("insert into share_links (stage, household_id, token, created_at) values ($1, $2, $3, $4)", [
      stage,
      householdId,
      token,
      now,
    ]);
  } catch (error) {
    if (error.code === "23505") {
      return { ok: false, status: 409, error: "이미 만들어진 가계부입니다. 받은 주소로 열어 주세요." };
    }
    throw error;
  }
  return { ok: true, token };
}

export async function enterWithToken(stage, token, bucket) {
  const link = await linkFor(stage);
  const given = typeof token === "string" ? token.trim() : "";
  if (link && given.length <= 80 && sameSecret(given, link.token)) {
    await clearFailures(bucket);
    return { ok: true, token: link.token };
  }
  if (await tooManyAttempts(bucket)) {
    return { ok: false, status: 429, error: "시도가 너무 많습니다. 잠시 뒤에 다시 해 주세요." };
  }
  await recordFailure(bucket);
  return { ok: false, status: 401, error: "주소가 맞지 않습니다." };
}

export async function createShareSession(stage) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  await sql("insert into share_sessions (token_hash, stage, expires_at) values ($1, $2, $3)", [
    digest(token),
    stage,
    expires,
  ]);
  return token;
}

export async function deleteShareSession(token) {
  if (!token) return;
  await sql("delete from share_sessions where token_hash = $1", [digest(token)]);
}

export async function shareViewer(cookieToken, stage) {
  if (!cookieToken || cookieToken.length > 200) return null;
  const rows = await sql(
    "select stage from share_sessions where token_hash = $1 and expires_at > now()",
    [digest(cookieToken)],
  );
  if (rows.length === 0 || rows[0].stage !== stage) return null;
  const link = await linkFor(stage);
  if (!link) return null;
  return { stage, householdId: link.householdId, token: link.token };
}

async function linkFor(stage) {
  const rows = await sql("select household_id, token from share_links where stage = $1", [stage]);
  if (rows.length === 0) return null;
  return { householdId: rows[0].household_id, token: rows[0].token };
}

async function tooManyAttempts(bucket) {
  const rows = await sql("select failures, window_start from auth_attempts where bucket = $1", [bucket]);
  if (rows.length === 0) return false;
  if (Date.now() - new Date(rows[0].window_start).getTime() > WINDOW_MS) return false;
  return Number(rows[0].failures) >= MAX_FAILURES;
}

async function recordFailure(bucket) {
  const rows = await sql("select failures, window_start from auth_attempts where bucket = $1", [bucket]);
  const now = new Date().toISOString();
  if (rows.length === 0) {
    await sql("insert into auth_attempts (bucket, failures, window_start) values ($1, 1, $2)", [bucket, now]);
    return;
  }
  const fresh = Date.now() - new Date(rows[0].window_start).getTime() > WINDOW_MS;
  const failures = fresh ? 1 : Number(rows[0].failures) + 1;
  await sql("update auth_attempts set failures = $2, window_start = $3 where bucket = $1", [
    bucket,
    failures,
    fresh ? now : rows[0].window_start,
  ]);
}

async function clearFailures(bucket) {
  await sql("delete from auth_attempts where bucket = $1", [bucket]);
}

function sameSecret(given, stored) {
  if (!given || !stored) return false;
  const left = createHash("sha256").update(given).digest();
  const right = createHash("sha256").update(stored).digest();
  return timingSafeEqual(left, right);
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}
