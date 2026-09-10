import { cn } from "@/lib/utils";

// Four ascending bars in a 26px box; only the last is violet, and it glows.
// It is a bar chart scaling up — the product name.
const BARS = [
  { height: "36%", lead: false },
  { height: "58%", lead: false },
  { height: "78%", lead: false },
  { height: "100%", lead: true },
];

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex h-[26px] shrink-0 items-end gap-[3px]", className)}
    >
      {BARS.map(({ height, lead }) => (
        <span
          key={height}
          className={cn(
            "w-[5px] rounded-[1.5px]",
            lead ? "bg-primary" : "bg-brand",
          )}
          style={{
            height,
            boxShadow: lead
              ? "0 0 12px color-mix(in oklab, var(--primary) 70%, transparent)"
              : undefined,
          }}
        />
      ))}
    </span>
  );
}

export function Logo({
  wordmark = "Client Manager",
  className,
}: {
  wordmark?: string;
  className?: string;
}) {
  return (
    <span className={cn("flex items-end gap-2.5", className)}>
      <LogoMark />
      <span className="sr-only">Skalable</span>
      <span className="font-heading text-[19px] leading-none font-bold tracking-tight">
        {wordmark}
      </span>
    </span>
  );
}
