import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { sql } from "./db.js";
import { STARTER_ENTRIES, addEntries } from "./ledger.js";

const scryptAsync = promisify(scrypt);
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 8;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const INVITE_MS = 24 * 60 * 60 * 1000;

export const SESSION_COOKIE = "gagye_session";

let dummyHashPromise;

export function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 200) return "";
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return "";
  return email;
}

export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < 10 || password.length > 200) return "short";
  return "";
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${Buffer.from(hash).toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const parts = typeof stored === "string" ? stored.split("$") : [];
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const cost = Number(parts[1]);
  const block = Number(parts[2]);
  const parallel = Number(parts[3]);
  if (cost !== 16384 || block !== 8 || parallel !== 1) return false;
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = Buffer.from(await scryptAsync(password, salt, expected.length, { N: cost, r: block, p: parallel }));
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function attemptBucket(request, purpose) {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0].trim().slice(0, 80);
  const address = first || (request.headers.get("x-real-ip") ?? "").trim().slice(0, 80) || "local";
  const key = createHash("sha256").update(address).digest("hex").slice(0, 32);
  return `${purpose}:${key}`;
}

export async function tooManyAttempts(bucket) {
  const rows = await sql("select failures, window_start from auth_attempts where bucket = $1", [bucket]);
  if (rows.length === 0) return false;
  if (Date.now() - new Date(rows[0].window_start).getTime() > WINDOW_MS) return false;
  return Number(rows[0].failures) >= MAX_FAILURES;
}

export async function recordFailure(bucket) {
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

export async function clearFailures(bucket) {
  await sql("delete from auth_attempts where bucket = $1", [bucket]);
}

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

export async function registerOwner({ email, password, stage }) {
  const user = await insertUser(email, password);
  if (!user.ok) return user;
  const now = new Date().toISOString();
  const householdId = `h_${randomBytes(16).toString("hex")}`;
  await sql("insert into households (id, stage, created_at) values ($1, $2, $3)", [householdId, stage, now]);
  await sql(
    "insert into members (household_id, user_id, stage, role) values ($1, $2, $3, 'owner')",
    [householdId, user.userId, stage],
  );
  try {
    await addEntries(householdId, stage, STARTER_ENTRIES);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "starter entries skipped");
  }
  return { ok: true, userId: user.userId, email: user.email };
}

export async function registerUser({ email, password }) {
  return insertUser(email, password);
}

export async function loginAccount({ email, password }) {
  const normal = normalizeEmail(email);
  if (!normal) return { ok: false, status: 400, error: "이메일을 확인해 주세요." };
  if (passwordProblem(password)) return { ok: false, status: 400, error: "비밀번호는 10자 이상으로 정해 주세요." };
  const rows = await sql("select id, email, password_hash from users where email = $1", [normal]);
  const stored = rows[0]?.password_hash ?? (await placeholderHash());
  const match = await verifyPassword(password, stored);
  if (!rows[0] || !match) return { ok: false, status: 401, error: "이메일 또는 비밀번호가 맞지 않습니다." };
  return { ok: true, userId: rows[0].id, email: rows[0].email };
}

export async function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  await sql("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)", [
    digest(token),
    userId,
    expires,
  ]);
  return token;
}

export async function deleteSession(token) {
  if (!token) return;
  await sql("delete from sessions where token_hash = $1", [digest(token)]);
}

export async function sessionUser(token) {
  if (!token || token.length > 200) return null;
  const rows = await sql(
    `select users.id, users.email
     from sessions
     join users on users.id = sessions.user_id
     where sessions.token_hash = $1 and sessions.expires_at > now()`,
    [digest(token)],
  );
  if (rows.length === 0) return null;
  return { userId: rows[0].id, email: rows[0].email };
}

export async function membership(userId, stage) {
  const rows = await sql(
    "select household_id, role from members where user_id = $1 and stage = $2",
    [userId, stage],
  );
  if (rows.length === 0) return null;
  return { householdId: rows[0].household_id, role: rows[0].role };
}

export async function createInvite({ householdId, stage }) {
  const open = await sql(
    "select count(*) as count from invites where household_id = $1 and used_by is null and expires_at > now()",
    [householdId],
  );
  if (Number(open[0]?.count ?? 0) >= 3) {
    return { ok: false, status: 409, error: "쓰지 않은 초대 코드가 이미 있습니다." };
  }
  const code = randomBytes(18).toString("base64url");
  const expires = new Date(Date.now() + INVITE_MS).toISOString();
  await sql(
    "insert into invites (token_hash, household_id, stage, expires_at) values ($1, $2, $3, $4)",
    [digest(code), householdId, stage, expires],
  );
  return { ok: true, code };
}

export async function redeemInvite({ userId, stage, code }) {
  const existing = await membership(userId, stage);
  if (existing) return { ok: false, status: 409, error: "이미 가계부에 참여하고 있습니다." };
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{20,80}$/.test(code)) {
    return { ok: false, status: 401, error: "초대 코드가 맞지 않습니다." };
  }
  const rows = await sql(
    `update invites
     set used_by = $1
     where token_hash = $2 and stage = $3 and used_by is null and expires_at > now()
     returning household_id`,
    [userId, digest(code), stage],
  );
  if (rows.length === 0) return { ok: false, status: 401, error: "초대 코드가 맞지 않습니다." };
  try {
    await sql(
      "insert into members (household_id, user_id, stage, role) values ($1, $2, $3, 'member')",
      [rows[0].household_id, userId, stage],
    );
  } catch (error) {
    if (error.code !== "23505") throw error;
    return { ok: false, status: 409, error: "이미 가계부에 참여하고 있습니다." };
  }
  return { ok: true, role: "member" };
}

async function insertUser(email, password) {
  const normal = normalizeEmail(email);
  if (!normal) return { ok: false, status: 400, error: "이메일을 확인해 주세요." };
  if (passwordProblem(password)) return { ok: false, status: 400, error: "비밀번호는 10자 이상으로 정해 주세요." };
  const userId = `u_${randomBytes(16).toString("hex")}`;
  try {
    await sql("insert into users (id, email, password_hash, created_at) values ($1, $2, $3, $4)", [
      userId,
      normal,
      await hashPassword(password),
      new Date().toISOString(),
    ]);
  } catch (error) {
    if (error.code === "23505") return { ok: false, status: 409, error: "이미 있는 이메일입니다. 들어가기를 눌러 주세요." };
    throw error;
  }
  return { ok: true, userId, email: normal };
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function placeholderHash() {
  dummyHashPromise ??= hashPassword("placeholder-password");
  return dummyHashPromise;
}
