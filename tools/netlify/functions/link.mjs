// The live link: the iPad leaves its progress here, the phone reads it.
//   PUT /api/link?id=<game id>   body: the progress code (see site/js/trace.js)
//   GET /api/link?id=<game id>   -> the last code, or nothing (204)
// The code only holds the days she has already solved, scrambled; the phone checks it against the
// encrypted game, so a wrong or made-up code does nothing.
import { getStore } from "@netlify/blobs";

const headers = { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" };
const answer = (status, body = null) => new Response(body, { status, headers });

export default async (req) => {
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!/^[a-f0-9]{16}$/.test(id)) return answer(400);
  const store = getStore({ name: "radar-link", consistency: "strong" });
  if (req.method === "GET") {
    const code = await store.get(id);
    return code ? answer(200, code) : answer(204);
  }
  if (req.method === "PUT") {
    const code = await req.text();
    if (!/^[0-9A-HJKMNP-TV-Z-]{8,48}$/.test(code)) return answer(400);
    await store.set(id, code);
    return answer(204);
  }
  return answer(405);
};

export const config = { path: "/api/link" };
