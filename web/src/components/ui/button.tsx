import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-[9px] rounded-none bg-clip-padding font-mono text-[13px] font-medium tracking-[0.04em] whitespace-nowrap transition-[transform,box-shadow,background-color,opacity] duration-200 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[0_0_0_1px_color-mix(in_oklab,var(--primary)_35%,white)] hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--primary)_55%,white)] active:opacity-85",
        outline:
          "bg-[var(--fill-1)] text-foreground shadow-[inset_0_0_0_1px_var(--input)] hover:bg-[var(--fill-3)] hover:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)]",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        ghost:
          "bg-[var(--fill-1)] text-foreground shadow-[inset_0_0_0_1px_var(--input)] hover:bg-[var(--fill-3)] hover:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_45%,transparent)]",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:ring-destructive/20",
        link: "bg-transparent px-0 text-foreground shadow-none hover:text-accent-tx",
      },
      size: {
        default: "h-auto px-[22px] py-[14px]",
        xs: "h-7 gap-1 px-3 text-[11px] [&_svg:not([class*='size-'])]:size-3",
        sm: "h-auto px-4 py-2.5 text-[12px]",
        lg: "h-auto px-[26px] py-4 text-[13.5px]",
        icon: "size-10 p-0",
        "icon-xs": "size-7 p-0 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-9 p-0",
        "icon-lg": "size-11 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
