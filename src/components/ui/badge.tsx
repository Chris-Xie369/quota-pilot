import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900",
        secondary:
          "border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)]",
        outline:
          "border-[var(--border)] bg-transparent text-[var(--muted-foreground)]",
        ultra:
          "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
        pro: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
        plus: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, className }))} {...props} />;
}
