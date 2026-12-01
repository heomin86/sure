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

const PAGE_HOSTS = new Set([
  "family-budget-book.apps.grok.bot",
  "127.0.0.1:4173",
  "localhost:4173",
]);

export function allowedWrite(request) {
  if (request.headers.get("x-gagye-request") !== "1") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "same-site") return true;
  const caller = callerHost(request);
  if (!caller) return false;
  // The published runtime rewrites the request host, so the page origin does
  // not match it. A third-party page cannot send this custom header.
  if (requestHosts(request).has(caller)) return true;
  return PAGE_HOSTS.has(caller);
}

function callerHost(request) {
  for (const header of ["origin", "referer"]) {
    const value = request.headers.get(header);
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      return url.host.toLowerCase();
    } catch {
      // A malformed source is ignored so the next header can be tried.
    }
  }
  return "";
}

function requestHosts(request) {
  const hosts = new Set();
  const add = (value) => {
    const host = String(value ?? "").split(",")[0].trim().toLowerCase();
    if (host) hosts.add(host);
  };
  try {
    add(new URL(request.url).host);
  } catch {
    // A request with no usable URL can still name its host in headers.
  }
  add(request.headers.get("host"));
  add(request.headers.get("x-forwarded-host"));
  return hosts;
}
