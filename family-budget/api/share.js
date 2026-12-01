import { bookStage, viewerFrom } from "../lib/access.js";
import {
  attemptBucket,
  createBook,
  createShareSession,
  deleteShareSession,
  enterWithToken,
  readCookie,
  sessionCookie,
  SESSION_COOKIE,
} from "../lib/share.js";
import { allowedWrite, fail, json, readBody } from "../lib/http.js";

export async function GET(request) {
  try {
    const viewer = await viewerFrom(request);
    if (!viewer) return json({ open: false });
    return json({ open: true, token: viewer.token });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const body = await readBody(request);
  if (body.error) return json({ error: body.error }, body.status);
  const bucket = attemptBucket(request);
  try {
    const stage = await bookStage(request);
    const token = typeof body.value.token === "string" ? body.value.token : "";
    const result = token
      ? await enterWithToken(stage, token, bucket)
      : await createBook(stage);
    if (!result.ok) return json({ error: result.error }, result.status);
    const session = await createShareSession(stage);
    return json({ open: true, token: result.token }, 200, { "set-cookie": sessionCookie(session, request) });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  try {
    await deleteShareSession(readCookie(request, SESSION_COOKIE));
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", request) });
  } catch (error) {
    return fail(error);
  }
}
