export const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};

const MAX_BODY = 80_000;

export function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

export function fail(error) {
  console.error(error instanceof Error ? error.message : "request failed");
  return json({ error: "저장하지 못했습니다." }, 500);
}

export async function readBody(request) {
  const claimed = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(claimed) && claimed > MAX_BODY) {
    return { error: "기록이 너무 큽니다.", status: 413 };
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: "입력값을 확인해 주세요.", status: 400 };
  }
  if (text.length > MAX_BODY) return { error: "기록이 너무 큽니다.", status: 413 };
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { error: "입력값을 확인해 주세요.", status: 400 };
    }
    return { value };
  } catch {
    return { error: "입력값을 확인해 주세요.", status: 400 };
  }
}

export function allowedWrite(request) {
  if (request.headers.get("x-gagye-request") !== "1") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
