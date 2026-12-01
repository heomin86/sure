// Members of one household can read and change that household's book.
// A preview host keeps a separate copy so it does not write the live book.
import { authorize } from "../lib/access.js";
import { allowedWrite, fail, json, readBody } from "../lib/http.js";
import { addEntries, entryFromClient, listEntries, removeEntry } from "../lib/ledger.js";

const MAX_BATCH = 200;

export async function GET(request) {
  const access = await authorize(request);
  if (!access.ok) return denied(access.status);
  try {
    const entries = await listEntries(access.householdId);
    return json({ entries });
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
    const entries = await addEntries(access.householdId, access.stage, items);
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
    await removeEntry(access.householdId, id);
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return fail(error);
  }
}

function denied(status) {
  if (status === 403) return json({ error: "이 가계부의 구성원이 아닙니다." }, 403);
  if (status === 500) return json({ error: "저장하지 못했습니다." }, 500);
  return json({ error: "받은 주소로 열어 주세요." }, 401);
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
