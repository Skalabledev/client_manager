"use client";

import { cn } from "cn";
import type * as React from "react";

// A label is chrome, not content: the mono eyebrow recipe.
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: vendored shadcn wrapper; callers supply the control
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
