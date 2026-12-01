import { viewerFrom } from "../lib/access.js";
import { createInvite } from "../lib/accounts.js";
import { allowedWrite, fail, json } from "../lib/http.js";

export async function POST(request) {
  if (!allowedWrite(request)) return json({ error: "이 요청은 받을 수 없습니다." }, 403);
  try {
    const viewer = await viewerFrom(request);
    if (!viewer) return json({ error: "로그인이 필요합니다." }, 401);
    if (viewer.role !== "owner" || !viewer.householdId) {
      return json({ error: "가계부를 연 사람만 초대할 수 있습니다." }, 403);
    }
    const invite = await createInvite({ householdId: viewer.householdId, stage: viewer.stage });
    if (!invite.ok) return json({ error: invite.error }, invite.status);
    return json({ code: invite.code }, 201);
  } catch (error) {
    return fail(error);
  }
}
