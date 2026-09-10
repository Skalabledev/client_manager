"use client";

import {
  Bell,
  Building2,
  KanbanSquare,
  LayoutDashboard,
  LogOut,
  Mail,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { LogoMark } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Tableau de bord", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/pipeline", label: "Pipeline", icon: KanbanSquare },
  { href: "/rappels", label: "Rappels", icon: Bell },
  { href: "/messagerie", label: "Messagerie", icon: Mail },
  { href: "/reglages", label: "Réglages", icon: Settings },
];

// Nav items are chrome: mono, uppercase, wide tracking. The active one gets
// a violet rail that draws itself top-down; hover steps up the fill ladder.
const ITEM =
  "relative flex w-full items-center gap-3 px-5 py-3 font-mono text-[11px] font-medium tracking-[0.12em] uppercase transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:origin-top before:scale-y-0 before:bg-primary before:transition-transform before:duration-[280ms] before:ease-[var(--ease)]";

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r bg-card">
      <Link
        href="/"
        className="flex items-end gap-2.5 border-b px-5 py-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset"
      >
        <LogoMark />
        <span className="min-w-0">
          <span className="block font-heading text-[17px] leading-none font-bold tracking-tight">
            Client Manager
          </span>
          <span className="mt-1.5 block font-mono text-[10px] leading-none tracking-[0.16em] text-subtle uppercase">
            Skalable
          </span>
        </span>
      </Link>

      <nav className="flex flex-1 flex-col py-3">
        {NAV.map(({ href, label, icon: Icon }) => {
          // "/" would otherwise prefix-match every route.
          const active =
            href === "/" ? pathname === "/" : pathname.startsWith(href);

          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                ITEM,
                active
                  ? "bg-[var(--fill-1)] text-foreground before:scale-y-100"
                  : "text-muted-foreground hover:bg-[var(--fill-3)] hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t">
        <ThemeToggle className="w-full px-5 py-3.5" />
        <button
          type="button"
          onClick={async () => {
            await fetch("/auth/logout", { method: "POST" });
            // Full reload so the proxy sees the cleared cookie.
            window.location.href = "/login";
          }}
          className={cn(
            ITEM,
            "border-t text-muted-foreground hover:bg-[var(--fill-3)] hover:text-foreground",
          )}
        >
          <LogOut className="size-3.5 shrink-0" strokeWidth={1.75} />
          Se déconnecter
        </button>
      </div>
    </aside>
  );
}
