import assert from "node:assert/strict";
import test from "node:test";
import { DELETE, GET, POST } from "../api/entries.js";
import { GET as getShare, POST as postShare } from "../api/share.js";
import { entryFromClient } from "../lib/ledger.js";

const origin = "http://127.0.0.1:4173";

test("the couple opens one book from the address they share", async () => {
  const locked = await GET(call("GET", "/api/entries"));
  assert.equal(locked.status, 401);
  const closed = await getShare(call("GET", "/api/share"));
  assert.equal(closed.status, 200);
  assert.deepEqual(await closed.json(), { open: false });

  const entry = entryFromClient({
    id: "test-shared-rent",
    type: "expense",
    date: "2026-12-01",
    amount: 4500,
    category: "교통",
    memo: "버스",
    cycle: "none",
    currency: "KRW",
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  assert.ok(entry);

  const created = await postShare(call("POST", "/api/share", { payload: {} }));
  assert.equal(created.status, 200);
  const createdBody = await created.json();
  const husband = cookieFrom(created);
  const listed = await GET(call("GET", "/api/entries", { cookie: husband }));
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).entries.some((item) => item.memo === "장보기"), true);

  const again = await postShare(call("POST", "/api/share", { payload: {}, ip: "203.0.113.20" }));
  assert.equal(again.status, 409);
  assert.equal(again.headers.get("set-cookie"), null);

  const saved = await POST(call("POST", "/api/entries", { cookie: husband, payload: { entry } }));
  assert.equal(saved.status, 201);
  const wife = await postShare(call("POST", "/api/share", {
    payload: { token: createdBody.token },
    ip: "203.0.113.30",
  }));
  assert.equal(wife.status, 200);
  const wifeBook = await GET(call("GET", "/api/entries", { cookie: cookieFrom(wife) }));
  assert.equal((await wifeBook.json()).entries.some((item) => item.memo === "버스"), true);

  const removed = await DELETE(call("DELETE", `/api/entries?id=${entry.id}`, { cookie: cookieFrom(wife) }));
  assert.equal(removed.status, 204);

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const wrong = await postShare(call("POST", "/api/share", {
      payload: { token: "not-the-family-address" },
      ip: "203.0.113.40",
    }));
    assert.equal(wrong.status, 401);
  }
  const exhausted = await postShare(call("POST", "/api/share", {
    payload: { token: "still-not-the-address" },
    ip: "203.0.113.40",
  }));
  assert.equal(exhausted.status, 429);
  const stillWorks = await postShare(call("POST", "/api/share", {
    payload: { token: createdBody.token },
    ip: "203.0.113.40",
  }));
  assert.equal(stillWorks.status, 200);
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
