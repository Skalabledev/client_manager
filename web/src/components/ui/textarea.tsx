import { cn } from "cn";
import type * as React from "react";

// Same box as Input: fill-2 at rest, fill-3 focused, inset ring for the edge.
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full resize-none rounded-none border-none bg-[var(--fill-2)] px-3.5 py-[13px] text-[15px] leading-[1.5] shadow-[inset_0_0_0_1px_var(--input)] transition-[box-shadow,background-color] duration-200 outline-none placeholder:text-muted-foreground focus-visible:bg-[var(--fill-3)] focus-visible:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:shadow-[inset_0_0_0_1px_var(--destructive)]",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
