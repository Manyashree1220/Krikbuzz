import { cn } from "@/lib/utils";

/** Geometric K with a seam-less cricket-ball dot. Original mark; not derived from any existing brand. */
export function BrandMark({
  className,
  tone = "dark",
}: {
  className?: string;
  tone?: "dark" | "light";
}) {
  const ink = tone === "dark" ? "var(--pavilion-foreground)" : "var(--pavilion)";
  const dot = tone === "dark" ? "var(--lime)" : "var(--primary)";
  return (
    <svg
      viewBox="0 0 40 40"
      className={cn("size-6 shrink-0 sm:size-7", className)}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 3h7v34H4z" fill={ink} />
      <path d="M13 20 25 3h9L22.5 19 34 37h-9z" fill={ink} />
      <circle cx="33.5" cy="20" r="5" fill={dot} />
    </svg>
  );
}

export function Wordmark({
  tone = "dark",
  className,
}: {
  tone?: "dark" | "light";
  className?: string;
}) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 sm:gap-2", className)}>
      <BrandMark tone={tone} />
      <span
        className={cn(
          "whitespace-nowrap font-display text-[19px] font-bold uppercase leading-none tracking-[0.02em] sm:text-[22px]",
          tone === "dark" ? "text-pavilion-foreground" : "text-pavilion",
        )}
      >
        Krikbuzz <span className={tone === "dark" ? "text-lime" : "text-primary"}>Live</span>
      </span>
    </span>
  );
}
