import { getIdentity } from "../cursor/identity.js";
import { readCookie, shareViewer, SESSION_COOKIE } from "./share.js";

// The couple opens one book with the address they sent each other.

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
  const stage = await bookStage(request);
  return shareViewer(readCookie(request, SESSION_COOKIE), stage);
}

export async function isAppOwner(request) {
  let identity;
  try {
    identity = await getIdentity(request);
  } catch {
    return false;
  }
  if (!identity?.verified) return false;
  if (identity.kind === "key") return typeof identity.ownerUserId === "number";
  if (identity.kind !== "person") return false;
  if (identity.appVisibility === "private") return true;
  return identity.appVisibility === "team" && identity.teamRole === "admin";
}

export async function authorize(request) {
  try {
    const viewer = await viewerFrom(request);
    if (!viewer) return { ok: false, status: 401 };
    return { ok: true, ...viewer };
  } catch (error) {
    console.error(error instanceof Error ? error.message : "access failed");
    return { ok: false, status: 500 };
  }
}
