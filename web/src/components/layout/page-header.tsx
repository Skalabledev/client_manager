import type { ReactNode } from "react";

/**
 * Display type is the one place the size scales with the viewport; the
 * eyebrow above it is the mono metadata line the marketing site uses for
 * section labels.
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: ReactNode;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b px-8 pt-8 pb-6">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-2 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-[clamp(1.5rem,2.4vw,2.125rem)] leading-[1.05]">
          {title}
        </h1>
        {subtitle ? (
          <div className="mt-2 text-sm text-muted-foreground">{subtitle}</div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
