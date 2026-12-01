import assert from "node:assert/strict";
import test from "node:test";
import { DELETE, GET, POST } from "../api/entries.js";
import { POST as postInvite } from "../api/invites.js";
import { POST as postJoin } from "../api/join.js";
import { POST as postSession } from "../api/session.js";
import { entryFromClient } from "../lib/ledger.js";

const origin = "http://127.0.0.1:4173";
const password = "correct-horse";

test("a household book is open only to its signed-in members", async () => {
  process.env.HOUSEHOLD_CODE = "shared-secret-must-not-work";
  const locked = await GET(call("GET", "/api/entries", {
    headers: { "x-household-code": "shared-secret-must-not-work" },
  }));
  assert.equal(locked.status, 401);

  const entry = entryFromClient({
    id: "test-shared-rent",
    type: "expense",
    date: "2026-12-01",
    amount: 3100000,
    category: "주거",
    memo: "월세",
    cycle: "monthly",
    currency: "KRW",
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  assert.ok(entry);
  assert.equal(entryFromClient({ ...entry, amount: 0 }), null);

  const owner = await postSession(call("POST", "/api/session", {
    ip: "203.0.113.10",
    payload: { email: "owner@example.com", password, mode: "register" },
  }));
  assert.equal(owner.status, 200);
  const ownerCookie = cookieFrom(owner);
  const ownerBook = await GET(call("GET", "/api/entries", { cookie: ownerCookie }));
  assert.equal(ownerBook.status, 200);
  const ownerBody = await ownerBook.json();
  assert.equal(ownerBody.entries.some((item) => item.memo === "장보기"), true);

  const created = await POST(call("POST", "/api/entries", { cookie: ownerCookie, payload: { entry } }));
  assert.equal(created.status, 201);
  const blocked = await POST(call("POST", "/api/entries", {
    cookie: ownerCookie,
    payload: { entry: { ...entry, id: "test-blocked" } },
    headers: { "x-gagye-request": undefined, origin: undefined },
  }));
  assert.equal(blocked.status, 403);

  const other = await postSession(call("POST", "/api/session", {
    ip: "203.0.113.20",
    payload: { email: "other@example.com", password, mode: "register" },
  }));
  assert.equal(other.status, 200);
  const otherBook = await GET(call("GET", "/api/entries", { cookie: cookieFrom(other) }));
  const otherBody = await otherBook.json();
  assert.equal(otherBody.entries.some((item) => item.memo === "월세"), false);

  const invite = await postInvite(call("POST", "/api/invites", { cookie: ownerCookie, payload: {} }));
  assert.equal(invite.status, 201);
  const { code } = await invite.json();
  const joined = await postJoin(call("POST", "/api/join", {
    ip: "203.0.113.30",
    payload: { email: "guest@example.com", password, code },
  }));
  assert.equal(joined.status, 200);
  const guestBook = await GET(call("GET", "/api/entries", { cookie: cookieFrom(joined) }));
  const guestBody = await guestBook.json();
  assert.equal(guestBody.entries.some((item) => item.id === entry.id), true);

  const reused = await postJoin(call("POST", "/api/join", {
    ip: "203.0.113.40",
    payload: { email: "late@example.com", password, code },
  }));
  assert.equal(reused.status, 401);

  const removed = await DELETE(call("DELETE", `/api/entries?id=${entry.id}`, { cookie: cookieFrom(joined) }));
  assert.equal(removed.status, 204);
  const after = await GET(call("GET", "/api/entries", { cookie: ownerCookie }));
  const afterBody = await after.json();
  assert.equal(afterBody.entries.some((item) => item.id === entry.id), false);

  const lockedIp = "203.0.113.50";
  const limitUser = await postSession(call("POST", "/api/session", {
    ip: "203.0.113.51",
    payload: { email: "limit@example.com", password, mode: "register" },
  }));
  assert.equal(limitUser.status, 200);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const wrong = await postSession(call("POST", "/api/session", {
      ip: lockedIp,
      payload: { email: "limit@example.com", password: "not-the-password", mode: "login" },
    }));
    assert.equal(wrong.status, 401);
  }
  const exhausted = await postSession(call("POST", "/api/session", {
    ip: lockedIp,
    payload: { email: "limit@example.com", password: "still-not-right", mode: "login" },
  }));
  assert.equal(exhausted.status, 429);
  const sameAddress = await postSession(call("POST", "/api/session", {
    ip: lockedIp,
    payload: { email: "limit@example.com", password, mode: "login" },
  }));
  assert.equal(sameAddress.status, 200);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await postSession(call("POST", "/api/session", {
      ip: lockedIp,
      payload: { email: "limit@example.com", password: "not-the-password", mode: "login" },
    }));
  }
  const otherAddress = await postSession(call("POST", "/api/session", {
    ip: "203.0.113.60",
    payload: { email: "limit@example.com", password, mode: "login" },
  }));
  assert.equal(otherAddress.status, 200);
});

function call(method, path, { payload = undefined, cookie = "", ip = "203.0.113.10", headers = {} } = {}) {
  const requestHeaders = {
    "content-type": "application/json",
    "x-gagye-request": "1",
    origin,
    "x-forwarded-for": ip,
    ...headers,
  };
  if (cookie) requestHeaders.cookie = cookie;
  for (const [key, value] of Object.entries(requestHeaders)) {
    if (value === undefined) delete requestHeaders[key];
  }
  return new Request(`${origin}${path}`, {
    method,
    headers: requestHeaders,
    body: payload == null ? undefined : JSON.stringify(payload),
  });
}

function cookieFrom(response) {
  const header = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()[0]
    : response.headers.get("set-cookie");
  assert.ok(header);
  return header.split(";")[0];
}
