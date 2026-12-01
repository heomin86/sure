import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DELETE, GET, POST } from "../api/entries.js";
import { DELETE as deleteSession, GET as getSession, POST as postSession } from "../api/session.js";
import { POST as postInvite } from "../api/invites.js";
import { POST as postJoin } from "../api/join.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT) || 4173;
const files = {
  "/": "index.html",
  "/index.html": "index.html",
  "/styles.css": "styles.css",
  "/app.js": "app.js",
  "/favicon.ico": "favicon.ico",
};
const types = {
  "index.html": "text/html; charset=utf-8",
  "styles.css": "text/css; charset=utf-8",
  "app.js": "text/javascript; charset=utf-8",
  "favicon.ico": "image/x-icon",
};
const routes = {
  "/api/entries": { GET, POST, DELETE },
  "/api/session": { GET: getSession, POST: postSession, DELETE: deleteSession },
  "/api/invites": { POST: postInvite },
  "/api/join": { POST: postJoin },
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host || "127.0.0.1"}`);
    const route = routes[url.pathname];
    if (route) {
      await serveApi(req, res, url, route);
      return;
    }
    const file = files[url.pathname];
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const body = await readFile(join(root, file));
    res.writeHead(200, { "content-type": types[file], "x-content-type-options": "nosniff" });
    res.end(body);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "request failed");
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    }
    res.end(JSON.stringify({ error: "저장하지 못했습니다." }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`ledger listening on http://127.0.0.1:${port}`);
});

async function serveApi(req, res, url, handlers) {
  const handler = handlers[req.method ?? ""];
  if (!handler) {
    res.writeHead(405, { allow: "GET, POST, DELETE" });
    res.end();
    return;
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? await readBody(req) : undefined,
  });
  const response = await handler(request);
  const bytes = Buffer.from(await response.arrayBuffer());
  const out = { "x-content-type-options": "nosniff" };
  response.headers.forEach((value, key) => {
    if (key === "set-cookie") return;
    out[key] = value;
  });
  if (typeof response.headers.getSetCookie === "function") {
    const cookies = response.headers.getSetCookie();
    if (cookies.length === 1) out["set-cookie"] = cookies[0];
    else if (cookies.length > 1) out["set-cookie"] = cookies;
  }
  res.writeHead(response.status, out);
  res.end(bytes);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 80_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
