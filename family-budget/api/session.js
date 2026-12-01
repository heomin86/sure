import { bookStage, viewerFrom } from "../lib/access.js";
import {
  attemptBucket,
  clearFailures,
  createSession,
  deleteSession,
  loginAccount,
  readCookie,
  recordFailure,
  registerOwner,
  sessionCookie,
  SESSION_COOKIE,
  tooManyAttempts,
} from "../lib/accounts.js";
import { allowedWrite, fail, json, readBody } from "../lib/http.js";

export async function GET(request) {
  try {
    const viewer = await viewerFrom(request);
    if (!viewer) return json({ email: null, role: null });
    return json({ email: viewer.email, role: viewer.role });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const body = await readBody(request);
  if (body.error) return json({ error: body.error }, body.status);
  const mode = body.value.mode === "register" ? "register" : "login";
  const bucket = attemptBucket(request, "login");
  try {
    const stage = await bookStage(request);
    const result = mode === "register"
      ? await registerOwner({ email: body.value.email, password: body.value.password, stage })
      : await loginAccount({ email: body.value.email, password: body.value.password });
    if (!result.ok) return refused(request, bucket, result);
    await clearFailures(bucket);
    const token = await createSession(result.userId);
    const viewer = await viewerFrom(cookieRequest(request, token));
    return json(
      { email: result.email, role: viewer?.role ?? null },
      200,
      { "set-cookie": sessionCookie(token, request) },
    );
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  try {
    await deleteSession(readCookie(request, SESSION_COOKIE));
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", request) });
  } catch (error) {
    return fail(error);
  }
}

async function refused(request, bucket, result) {
  if (result.status === 401) {
    if (await tooManyAttempts(bucket)) return json({ error: "시도가 너무 많습니다. 잠시 뒤에 다시 해 주세요." }, 429);
    await recordFailure(bucket);
  }
  return json({ error: result.error }, result.status);
}

function cookieRequest(request, token) {
  const headers = new Headers(request.headers);
  headers.set("cookie", `${SESSION_COOKIE}=${token}`);
  return new Request(request.url, { method: request.method, headers });
}
