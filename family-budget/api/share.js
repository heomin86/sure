import { bookStage, isAppOwner, viewerFrom } from "../lib/access.js";
import {
  attemptBucket,
  bookIsReady,
  createShareSession,
  deleteShareSession,
  deliveryToken,
  enterWithToken,
  provisionBook,
  readCookie,
  sessionCookie,
  SESSION_COOKIE,
} from "../lib/share.js";
import { allowedWrite, fail, json, readBody } from "../lib/http.js";

export async function GET(request) {
  try {
    const viewer = await viewerFrom(request);
    // A session check never includes the share address. Only the app owner,
    // before a session exists, can read the address this deployment created.
    if (viewer) return json({ open: true });
    if (!(await isAppOwner(request))) return json({ open: false });
    const stage = await bookStage(request);
    await provisionBook(stage);
    const token = await deliveryToken(stage);
    return json(token ? { open: false, token } : { open: false });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  const body = await readBody(request);
  if (body.error) return json({ error: body.error }, body.status);
  const token = typeof body.value.token === "string" ? body.value.token.trim() : "";
  const bucket = attemptBucket(request);
  try {
    const stage = await bookStage(request);
    if (!token) {
      if (!(await bookIsReady(stage))) return json({ error: "가계부가 아직 없습니다." }, 403);
      const session = await createShareSession(stage);
      return json({ open: true }, 200, { "set-cookie": sessionCookie(session, request) });
    }
    const result = await enterWithToken(stage, token, bucket);
    if (!result.ok) return json({ error: result.error }, result.status);
    const session = await createShareSession(stage);
    return json({ open: true }, 200, { "set-cookie": sessionCookie(session, request) });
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
