import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
await mkdir(dist, { recursive: true });
for (const name of ["index.html", "styles.css", "app.js", "favicon.ico"]) {
  await copyFile(join(root, name), join(dist, name));
}
console.log("static: wrote dist");
