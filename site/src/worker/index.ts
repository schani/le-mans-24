// Hands out the page with the two headers that browsers ask for before they allow shared memory.
// The files lie under /game/, so that none of the page's own addresses is a file and every request comes through here.
import { app } from "flingit";

app.get("*", async (c) => {
  const url = new URL(c.req.url);
  url.pathname = "/game" + url.pathname;
  const files = (c.env as { ASSETS: { fetch(r: Request): Promise<Response> } }).ASSETS;
  const r = await files.fetch(new Request(url, { headers: c.req.raw.headers }));
  const headers = new Headers(r.headers);
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  return new Response(r.body, { status: r.status, headers });
});
