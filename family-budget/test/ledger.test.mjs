import assert from "node:assert/strict";
import test from "node:test";
import { DELETE, GET, POST } from "../api/entries.js";
import { addEntries, entryFromClient, listEntries } from "../lib/ledger.js";

const origin = "http://127.0.0.1:4173";
const houseCode = "correct-horse-battery";
process.env.HOUSEHOLD_CODE = houseCode;

test("one household book is shared inside a stage and kept out of the other", async () => {
  delete process.env.HOUSEHOLD_CODE;
  const closed = await GET(new Request(`${origin}/api/entries`));
  assert.equal(closed.status, 503);
  process.env.HOUSEHOLD_CODE = houseCode;

  const before = await listEntries("production");
  assert.equal(before.some((entry) => entry.memo === "장보기"), true);
  assert.equal(before.some((entry) => entry.memo === "외식"), true);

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

  await addEntries("production", [entry]);
  const production = await listEntries("production");
  const preview = await listEntries("preview");
  assert.equal(production.some((item) => item.id === entry.id), true);
  assert.equal(preview.some((item) => item.id === entry.id), false);

  const created = await POST(writeRequest("POST", { entry }));
  assert.equal(created.status, 201);
  const listed = await GET(writeRequest("GET"));
  assert.equal(listed.status, 200);
  const body = await listed.json();
  assert.equal(body.entries.some((item) => item.id === entry.id), true);

  const missing = await GET(writeRequest("GET", null, { "x-gagye-request": "1" }));
  assert.equal(missing.status, 401);
  const wrong = await GET(writeRequest("GET", null, { "x-household-code": "not-the-code", "x-gagye-request": "1" }));
  assert.equal(wrong.status, 401);

  const blocked = await POST(writeRequest("POST", { entry: { ...entry, id: "test-blocked" } }, { "x-household-code": houseCode }));
  assert.equal(blocked.status, 403);

  const removed = await DELETE(writeRequest("DELETE", null, undefined, `${origin}/api/entries?id=${entry.id}`));
  assert.equal(removed.status, 204);
  const after = await listEntries("production");
  assert.equal(after.some((item) => item.id === entry.id), false);
});

function writeRequest(method, payload, headers = { "x-gagye-request": "1", "x-household-code": houseCode, origin }, url = `${origin}/api/entries`) {
  return new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: payload == null ? undefined : JSON.stringify(payload),
  });
}
