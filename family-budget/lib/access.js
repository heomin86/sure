import { getIdentity } from "../cursor/identity.js";
import { membership, readCookie, sessionUser, SESSION_COOKIE } from "./accounts.js";

// A person can open a book only with their own signed-in session and a
// membership row. A shared passphrase is not a credential.

export async function bookStage(request) {
  try {
    const identity = await getIdentity(request);
    if (identity.verified && identity.stage === "preview") return "preview";
  } catch {
    // A visitor with no signed-in identity still gets a page.
  }
  if (process.env.VERCEL_ENV === "preview") return "preview";
  return "production";
}

export async function viewerFrom(request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const user = await sessionUser(token);
  if (!user) return null;
  const stage = await bookStage(request);
  const member = await membership(user.userId, stage);
  return {
    stage,
    userId: user.userId,
    email: user.email,
    role: member?.role ?? null,
    householdId: member?.householdId ?? null,
  };
}

export async function authorize(request) {
  try {
    const viewer = await viewerFrom(request);
    if (!viewer) return { ok: false, status: 401 };
    if (!viewer.householdId) return { ok: false, status: 403 };
    return { ok: true, ...viewer };
  } catch (error) {
    console.error(error instanceof Error ? error.message : "access failed");
    return { ok: false, status: 500 };
  }
}
