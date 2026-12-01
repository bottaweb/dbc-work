// Local test server (no Netlify account needed): node dev/local-server.mjs
// Serves /public, routes /api/* to the function, stores blobs in ./.local-blobs
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import { setEnvironmentContext } from "@netlify/blobs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
process.env.ADMIN_PASSWORD ||= "admin123";

const blobs = new BlobsServer({ directory: path.join(root, ".local-blobs"), token: "local", port: 0 });
const { port: bport } = await blobs.start();
const url = `http://localhost:${bport}`;
setEnvironmentContext({ siteID: "local-site", token: "local", edgeURL: url, uncachedEdgeURL: url });

const { default: handler } = await import(path.join(root, "netlify/functions/api.mjs"));
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };

const PORT = Number(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  if (u.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(u, {
      method: req.method, headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    const r = await handler(request, {});
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let p = u.pathname === "/" ? "/index.html" : u.pathname === "/admin" ? "/admin.html" : u.pathname;
  try {
    const file = await fs.readFile(path.join(root, "public", path.normalize(p)));
    res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
    res.end(file);
  } catch {
    res.writeHead(404); res.end("Not found");
  }
}).listen(PORT, () => console.log(`Local: http://localhost:${PORT}  (admin password: ${process.env.ADMIN_PASSWORD})`));
