"use client";

import { LockKeyhole } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function LoginForm() {
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
        // A full navigation rather than router.push: the new cookie has to
        // reach the proxy, and a client-side transition would not carry it
        // into the gated route's first request.
        const next = params.get("next");
        window.location.href = next?.startsWith("/") ? next : "/";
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
    <form onSubmit={submit} className="w-full max-w-sm space-y-5">
      <div className="space-y-1.5">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <LockKeyhole className="size-4" />
          </span>
          <div>
            <p className="font-heading text-base font-bold tracking-tight">
              Client Manager
            </p>
            <p className="text-xs text-muted-foreground">Skalable</p>
          </div>
        </div>

        <Label
          htmlFor="password"
          className="text-xs font-medium text-muted-foreground"
        >
          Mot de passe
        </Label>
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

      {error ? (
        <p id="login-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Button type="submit" className="w-full" disabled={busy || !password}>
        {busy ? "Connexion…" : "Se connecter"}
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      {/* useSearchParams needs a Suspense boundary to prerender. */}
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}
