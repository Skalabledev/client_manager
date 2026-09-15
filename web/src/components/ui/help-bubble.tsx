"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A small « ? » that explains the thing next to it. Opens on hover and on
 * click, so it works with a mouse, a finger and a keyboard alike; the
 * popup is plain text, never controls.
 */
export function HelpBubble({
  label,
  title,
  children,
  className,
}: {
  /** What the bubble explains, for assistive tech: "Étape Qualifié". */
  label: string;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger
        openOnHover
        delay={150}
        closeDelay={120}
        aria-label={`À propos : ${label}`}
        className={cn(
          "inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full font-mono text-[10px] leading-none text-subtle shadow-[inset_0_0_0_1px_var(--input)] transition-colors duration-200 outline-none select-none hover:text-accent-tx hover:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)] focus-visible:ring-2 focus-visible:ring-ring/30 data-popup-open:text-accent-tx",
          className,
        )}
      >
        ?
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          className="isolate z-50 outline-none"
        >
          <PopoverPrimitive.Popup className="w-72 origin-(--transform-origin) rounded-none bg-popover px-4 py-3 text-popover-foreground shadow-[0_8px_22px_-10px_rgb(0_0_0/45%)] ring-1 ring-foreground/10 duration-200 ease-[var(--ease)] outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
            {title ? (
              <PopoverPrimitive.Title className="mb-1.5 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
                {title}
              </PopoverPrimitive.Title>
            ) : null}
            <PopoverPrimitive.Description
              render={<div />}
              className="text-[13px] leading-relaxed"
            >
              {children}
            </PopoverPrimitive.Description>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
