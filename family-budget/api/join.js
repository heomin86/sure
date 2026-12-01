import { bookStage, viewerFrom } from "../lib/access.js";
import {
  attemptBucket,
  clearFailures,
  createSession,
  recordFailure,
  redeemInvite,
  registerUser,
  sessionCookie,
  SESSION_COOKIE,
  tooManyAttempts,
} from "../lib/accounts.js";
import { allowedWrite, fail, json, readBody } from "../lib/http.js";

export async function POST(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const body = await readBody(request);
  if (body.error) return json({ error: body.error }, body.status);
  const code = typeof body.value.code === "string" ? body.value.code.trim() : "";
  const bucket = attemptBucket(request, "invite");
  try {
    const stage = await bookStage(request);
    const viewer = await viewerFrom(request);
    if (viewer?.householdId) return json({ error: "이미 가계부에 참여하고 있습니다." }, 409);
    let userId = viewer?.userId ?? null;
    let token = "";
    if (!userId) {
      const created = await registerUser({ email: body.value.email, password: body.value.password });
      if (!created.ok) return json({ error: created.error }, created.status);
      userId = created.userId;
      token = await createSession(userId);
    }
    const joined = await redeemInvite({ userId, stage, code });
    if (!joined.ok) {
      if (joined.status === 401) {
        if (await tooManyAttempts(bucket)) return json({ error: "시도가 너무 많습니다. 잠시 뒤에 다시 해 주세요." }, 429, cookieHeader(token, request));
        await recordFailure(bucket);
      }
      return json({ error: joined.error }, joined.status, cookieHeader(token, request));
    }
    await clearFailures(bucket);
    const signedIn = await viewerFrom(token ? cookieRequest(request, token) : request);
    return json(
      { email: signedIn?.email ?? "", role: signedIn?.role ?? "member" },
      200,
      cookieHeader(token, request),
    );
  } catch (error) {
    return fail(error);
  }
}

function cookieHeader(token, request) {
  if (!token) return {};
  return { "set-cookie": sessionCookie(token, request) };
}

function cookieRequest(request, token) {
  const headers = new Headers(request.headers);
  headers.set("cookie", `${SESSION_COOKIE}=${token}`);
  return new Request(request.url, { method: request.method, headers });
}
