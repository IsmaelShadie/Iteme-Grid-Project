import { NextRequest } from "next/server";
export async function POST(_req: NextRequest) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return Response.json({ ok: true }, { headers: { "set-cookie": `iteme_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`, "cache-control": "no-store" } });
}
