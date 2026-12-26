import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Shared empty / error / notice block: a short title, one sentence, optional action. */
export function StatePanel({
  title,
  children,
  action,
  tone = "neutral",
  className,
  icon,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "error";
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn("flex flex-col items-start gap-2 py-6", className)}
    >
      {icon ? <span className={tone === "error" ? "text-wicket" : "text-muted-foreground"}>{icon}</span> : null}
      <p className="text-[15px] font-bold text-foreground">{title}</p>
      {children ? <p className="max-w-prose text-sm text-muted-foreground">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function SkeletonLine({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("block h-3 animate-pulse rounded-sm bg-muted", className)} />;
}
