"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * The one `rounded-full` in the app: it reads as a physical switch, which is
 * the design system's stated exception. The knob's glow is the same violet
 * shadow the logo's lead bar carries.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  // The theme is only known on the client; render the switch in its light
  // position on the server so the markup matches.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const dark = mounted && resolvedTheme === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={dark ? "Passer en mode clair" : "Passer en mode sombre"}
      onClick={() => setTheme(dark ? "light" : "dark")}
      className={cn(
        "group/toggle flex items-center gap-2.5 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30",
        className,
      )}
    >
      <span
        aria-hidden
        className="relative h-[18px] w-[32px] shrink-0 rounded-full bg-[var(--fill-3)] shadow-[inset_0_0_0_1px_var(--input)] transition-colors duration-200 group-hover/toggle:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)]"
      >
        <span
          className={cn(
            "absolute top-[3px] left-[3px] size-3 rounded-full transition-[translate,background-color] duration-200 ease-[var(--ease)]",
            dark
              ? "translate-x-[14px] bg-primary shadow-[0_4px_12px_-4px_color-mix(in_oklab,var(--primary)_70%,transparent)]"
              : "bg-foreground/50",
          )}
        />
      </span>
      {dark ? "Sombre" : "Clair"}
    </button>
  );
}
