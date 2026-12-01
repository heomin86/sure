// Anyone who knows the household code may read and change the one shared book.
// A preview host keeps a separate copy so it does not write the live book.
import { authorize } from "../lib/access.js";
import { addEntries, entryFromClient, listEntries, removeEntry } from "../lib/ledger.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};

const MAX_BODY = 80_000;
const MAX_BATCH = 200;

export async function GET(request) {
  const access = await authorize(request);
  if (!access.ok) return denied(access.status);
  try {
    const entries = await listEntries(access.stage);
    return Response.json({ entries }, { headers: JSON_HEADERS });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request) {
  const access = await authorize(request);
  if (!access.ok) return denied(access.status);
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const body = await readBody(request);
  if (body.error) return json({ error: body.error }, body.status);
  const items = itemsFrom(body.value);
  if (!items) return json({ error: "기록을 확인해 주세요." }, 400);
  try {
    const entries = await addEntries(access.stage, items);
    return json({ entries }, 201);
  } catch (error) {
    if (error.code === "full") return json({ error: "가계부에 더 기록할 수 없습니다." }, 409);
    return fail(error);
  }
}

export async function DELETE(request) {
  const access = await authorize(request);
  if (!access.ok) return denied(access.status);
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    await removeEntry(access.stage, id);
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  } catch (error) {
    return fail(error);
  }
}

function denied(status) {
  if (status === 503) return json({ error: "집 암호가 아직 없습니다." }, 503);
  if (status === 429) return json({ error: "시도가 너무 많습니다. 잠시 뒤에 다시 해 주세요." }, 429);
  return json({ error: "집 암호가 맞지 않습니다." }, 401);
}

function itemsFrom(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (value.entry && value.entries) return null;
  const source = value.entry ? [value.entry] : value.entries;
  if (!Array.isArray(source) || source.length < 1 || source.length > MAX_BATCH) return null;
  const items = [];
  for (const item of source) {
    const entry = entryFromClient(item);
    if (!entry) return null;
    items.push(entry);
  }
  return items;
}

async function readBody(request) {
  const claimed = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(claimed) && claimed > MAX_BODY) {
    return { error: "기록이 너무 큽니다.", status: 413 };
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: "기록을 확인해 주세요.", status: 400 };
  }
  if (text.length > MAX_BODY) return { error: "기록이 너무 큽니다.", status: 413 };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "기록을 확인해 주세요.", status: 400 };
  }
}

function allowedWrite(request) {
  if (request.headers.get("x-gagye-request") !== "1") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function json(body, status) {
  return Response.json(body, { status, headers: JSON_HEADERS });
}

function fail(error) {
  console.error(error instanceof Error ? error.message : "ledger request failed");
  return json({ error: "저장하지 못했습니다." }, 500);
}
