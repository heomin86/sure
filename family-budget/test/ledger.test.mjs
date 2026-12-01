import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { DELETE, GET, POST } from "../api/entries.js";
import { GET as getShare, POST as postShare } from "../api/share.js";
import { sql } from "../lib/db.js";
import { entryFromClient } from "../lib/ledger.js";
import { deliveryToken, provisionBook } from "../lib/share.js";

const origin = "http://127.0.0.1:4173";

test("only the provisioned address opens the book", async () => {
  process.env.VERCEL = "1";
  const shipped = (await readdir("migrations")).filter((file) => file.endsWith(".sql"));
  for (const file of shipped) {
    const source = await readFile(`migrations/${file}`, "utf8");
    assert.equal(/\b[0-9a-f]{64}\b/.test(source), false, file);
  }

  const locked = await GET(call("GET", "/api/entries"));
  assert.equal(locked.status, 401);
  const closed = await getShare(call("GET", "/api/share"));
  assert.deepEqual(await closed.json(), { open: false });

  const blocked = await postShare(call("POST", "/api/share", { payload: {} }));
  assert.equal(blocked.status, 403);
  assert.equal("token" in await blocked.json(), false);
  assert.equal(blocked.headers.get("set-cookie"), null);

  await provisionBook("production");
  const plain = await postShare(call("POST", "/api/share", { payload: {} }));
  assert.equal(plain.status, 200);
  assert.deepEqual(await plain.json(), { open: true });
  const plainBook = await GET(call("GET", "/api/entries", { cookie: cookieFrom(plain) }));
  assert.equal(plainBook.status, 200);
  assert.equal((await plainBook.json()).entries.some((item) => item.memo === "장보기"), true);
  const token = await deliveryToken("production");
  assert.equal(token.length, 43);
  const stored = await sql("select token_hash from share_links where stage = 'production'");
  assert.equal(createHash("sha256").update(token).digest("hex"), stored[0].token_hash);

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

  const throughProxy = await postShare(new Request("http://internal.local/api/share", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gagye-request": "1",
      origin: "https://family-budget-book.apps.grok.bot",
      host: "internal.local",
      "x-forwarded-host": "family-budget-book.apps.grok.bot",
      "x-forwarded-for": "203.0.113.50",
      "x-real-ip": "203.0.113.51",
    },
    body: JSON.stringify({ token }),
  }));
  assert.equal(throughProxy.status, 200);
  const rewritten = await postShare(new Request("http://internal.local/api/share", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gagye-request": "1",
      origin: "https://family-budget-book.apps.grok.bot",
      host: "internal.local",
    },
    body: JSON.stringify({ token }),
  }));
  assert.equal(rewritten.status, 200);
  const fromPage = await postShare(new Request("http://internal.local/api/share", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gagye-request": "1",
      referer: "https://family-budget-book.apps.grok.bot/",
      host: "internal.local",
    },
    body: JSON.stringify({ token }),
  }));
  assert.equal(fromPage.status, 200);
  const sameSite = await postShare(new Request("http://internal.local/api/share", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gagye-request": "1",
      "sec-fetch-site": "same-origin",
      host: "internal.local",
    },
    body: JSON.stringify({ token }),
  }));
  assert.equal(sameSite.status, 200);
  const foreign = await postShare(new Request("http://internal.local/api/share", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gagye-request": "1",
      origin: "https://evil.example",
      host: "internal.local",
      "x-forwarded-host": "family-budget-book.apps.grok.bot",
    },
    body: JSON.stringify({ token }),
  }));
  assert.equal(foreign.status, 403);

  const husband = await postShare(call("POST", "/api/share", { payload: { token } }));
  assert.equal(husband.status, 200);
  assert.deepEqual(await husband.json(), { open: true });
  const husbandCookie = cookieFrom(husband);
  const opened = await getShare(call("GET", "/api/share", { cookie: husbandCookie }));
  assert.deepEqual(await opened.json(), { open: true });
  const listed = await GET(call("GET", "/api/entries", { cookie: husbandCookie }));
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).entries.some((item) => item.memo === "장보기"), true);

  const saved = await POST(call("POST", "/api/entries", { cookie: husbandCookie, payload: { entry } }));
  assert.equal(saved.status, 201);
  const wife = await postShare(call("POST", "/api/share", {
    payload: { token },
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
      ip: `203.0.113.${attempt + 1}`,
      headers: { "x-real-ip": `198.51.100.${attempt + 1}` },
    }));
    assert.equal(wrong.status, 401);
  }
  const rotated = await postShare(call("POST", "/api/share", {
    payload: { token: "still-not-the-address" },
    ip: "198.51.100.77",
    headers: { "x-real-ip": "198.51.100.78", "x-vercel-forwarded-for": "198.51.100.79" },
  }));
  assert.equal(rotated.status, 429);
  const stillWorks = await postShare(call("POST", "/api/share", {
    payload: { token },
    ip: "198.51.100.79",
    headers: { "x-real-ip": "198.51.100.80" },
  }));
  assert.equal(stillWorks.status, 200);
  assert.deepEqual(await stillWorks.json(), { open: true });

  delete process.env.VERCEL;
  const ownerSession = await getShare(call("GET", "/api/share", { cookie: husbandCookie }));
  assert.deepEqual(await ownerSession.json(), { open: true });
  const owner = await getShare(call("GET", "/api/share"));
  const ownerBody = await owner.json();
  assert.equal(ownerBody.open, false);
  assert.equal(
    createHash("sha256").update(String(ownerBody.token)).digest("hex"),
    stored[0].token_hash,
  );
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
