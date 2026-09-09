"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Deliberately does not use useSearchParams: that forces a Suspense boundary,
 * and the form then renders as an empty fallback in the prerendered HTML —
 * a blank page until hydration. The `next` parameter is read from
 * window.location at submit time instead, when it is actually needed.
 */
// Four ascending bars in a 26px box; only the last is violet, and it glows.
const LOGO_BARS = [
  { height: "36%", lead: false },
  { height: "58%", lead: false },
  { height: "78%", lead: false },
  { height: "100%", lead: true },
];

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // proxy.ts sends visitors here with ?error=sso when they came back from the
  // portal still unauthenticated — the hand-off is misconfigured, and this form
  // is the way in until it is fixed. Read in an effect for the same reason the
  // comment above gives for `next`: window does not exist on the server, and
  // seeding state from it would not match the prerendered HTML.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "sso") {
      setError("Session portail refusée — connectez-vous ici.");
    }
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      const res = await fetch("/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (res.ok) {
        const next = new URLSearchParams(window.location.search).get("next");
        // A full navigation, not a router push: the freshly set cookie has to
        // reach the proxy, and a client-side transition would not carry it
        // into the gated route's first request.
        // Relative-path check only — an absolute URL here would be an open
        // redirect straight off the login page.
        window.location.href =
          next?.startsWith("/") && !next.startsWith("//") ? next : "/";
        return;
      }

      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Connexion impossible");
    } catch {
      setError("Le serveur ne répond pas");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-[380px]">
        <div className="mb-10 flex items-end gap-2.5">
          {/* The mark from skalable.fr: four ascending bars, the last one
              violet. It is a bar chart scaling up — the product name. */}
          <span aria-hidden className="flex h-[26px] items-end gap-[3px]">
            {LOGO_BARS.map(({ height, lead }) => (
              <span
                key={height}
                className={`w-[5px] rounded-[1.5px] ${lead ? "bg-primary" : "bg-brand"}`}
                style={{
                  height,
                  boxShadow: lead
                    ? "0 0 12px color-mix(in oklab, var(--primary) 70%, transparent)"
                    : undefined,
                }}
              />
            ))}
          </span>
          <span className="sr-only">Skalable</span>
          <p className="font-heading text-[19px] leading-none font-bold tracking-tight">
            Client Manager
          </p>
        </div>

        <div className="mb-6 border-t border-border pt-6">
          <p className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            Accès restreint
          </p>
          <p className="mt-2 text-[15px] leading-[1.55] text-muted-foreground">
            Cet espace contient les données de vos clients. Entrez le mot de
            passe pour continuer.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="password"
              className="block font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase"
            >
              Mot de passe
            </label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>

          {/* Reserved height so the button does not jump when an error appears. */}
          <div className="min-h-[18px]">
            {error ? (
              <p
                id="login-error"
                role="alert"
                className="font-mono text-[11px] tracking-[0.04em] text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={busy || !password}>
            {busy ? "Connexion…" : "Se connecter"}
          </Button>
        </form>
      </div>
    </main>
  );
}
