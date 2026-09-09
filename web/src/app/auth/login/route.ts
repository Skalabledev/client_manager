import { NextResponse } from "next/server";

import {
  createSessionToken,
  passwordHash,
  SESSION_COOKIE,
  sessionMaxAge,
  verifyPassword,
} from "@/lib/session";

// Deliberately NOT under /api/: next.config.ts rewrites /api/* to the Trust
// backend, and relying on filesystem routes winning that race would be a
// subtle thing to break later.

// One password reachable from the internet deserves some friction. In-process
// state is enough here — there is a single instance behind systemd, and a
// restart clearing the counter is not a meaningful bypass given the delay.
const attempts = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);

  if (!entry || now - entry.first > WINDOW_MS) {
    attempts.set(ip, { count: 1, first: now });
    return false;
  }

  entry.count += 1;
  return entry.count > MAX_ATTEMPTS;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  if (rateLimited(ip)) {
    return NextResponse.json(
      { error: "Trop de tentatives. Réessayez dans quelques minutes." },
      { status: 429 },
    );
  }

  let password = "";
  try {
    const body = await request.json();
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  let ok = false;
  try {
    ok = password.length > 0 && verifyPassword(password, passwordHash());
  } catch (error) {
    // A missing APP_PASSWORD_HASH or SESSION_SECRET is a deployment fault, not
    // a bad password — say so in the log, stay vague in the response.
    console.error("auth misconfigured:", error);
    return NextResponse.json(
      { error: "Authentification non configurée sur le serveur" },
      { status: 500 },
    );
  }

  if (!ok) {
    // Blunt the timing signal between "wrong password" and "rate limited".
    await new Promise((resolve) => setTimeout(resolve, 400));
    return NextResponse.json(
      { error: "Mot de passe incorrect" },
      { status: 401 },
    );
  }

  attempts.delete(ip);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: sessionMaxAge,
  });
  return response;
}
