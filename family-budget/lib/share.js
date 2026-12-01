import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "./db.js";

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

export function attemptBucket() {
  // Forwarded IP headers are chosen by the caller, so they cannot name the bucket.
  return "share:platform";
}

export async function provisionBook(stage, query = sql) {
  const existing = await query("select stage from share_links where stage = $1", [stage]);
  if (existing.length > 0) return;
  const prior = await query(
    "select id from households where stage = $1 order by created_at asc limit 1",
    [stage],
  );
  const now = new Date().toISOString();
  let householdId = prior[0]?.id ?? "";
  if (!householdId) {
    householdId = `h_${randomBytes(16).toString("hex")}`;
    await query("insert into households (id, stage, created_at) values ($1, $2, $3)", [householdId, stage, now]);
  }
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  const inserted = await query(
    `insert into share_links (stage, household_id, token_hash, created_at)
     values ($1, $2, $3, $4)
     on conflict (stage) do nothing
     returning stage`,
    [stage, householdId, hash, now],
  );
  if (inserted.length === 0) return;
  await query(
    `insert into share_delivery (stage, token, created_at) values ($1, $2, $3)
     on conflict (stage) do nothing`,
    [stage, token, now],
  );
  await query(
    `update entries as entry
     set household_id = $1
     where entry.stage = $2
       and entry.household_id is null
       and not exists (
         select 1 from entries as other
         where other.household_id = $1 and other.id = entry.id
       )`,
    [householdId, stage],
  );
}

export async function deliveryToken(stage, query = sql) {
  const rows = await query("select token from share_delivery where stage = $1", [stage]);
  const token = rows[0]?.token;
  return typeof token === "string" ? token : "";
}

export async function enterWithToken(stage, token, bucket) {
  const link = await linkFor(stage);
  const given = typeof token === "string" ? token.trim() : "";
  if (link && given.length <= 80 && sameSecret(given, link.tokenHash)) {
    await clearFailures(bucket);
    return { ok: true };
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
  return { stage, householdId: link.householdId };
}

export async function bookIsReady(stage) {
  return (await linkFor(stage)) !== null;
}

async function linkFor(stage) {
  const rows = await sql("select household_id, token_hash from share_links where stage = $1", [stage]);
  if (rows.length === 0) return null;
  return { householdId: rows[0].household_id, tokenHash: rows[0].token_hash };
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

function sameSecret(given, storedHash) {
  if (!given || typeof storedHash !== "string" || storedHash.length !== 64) return false;
  const actual = createHash("sha256").update(given).digest("hex");
  return timingSafeEqual(Buffer.from(actual), Buffer.from(storedHash));
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}
