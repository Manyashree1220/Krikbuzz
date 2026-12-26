import { CircleAlert, LoaderCircle, Radio, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ConnectionStatus as Status } from "@/contracts/events.types";
import { formatTime, pluralize } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { useConnectionStore } from "@/stores/connection.store";

const LABEL: Record<Status, string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  catching_up: "Catching up",
  offline: "Offline",
  unavailable: "Unavailable",
};

const LONG_LABEL: Record<Status, string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  catching_up: "Catching up",
  offline: "Offline",
  unavailable: "Connection unavailable",
};

function StatusIcon({ status, className }: { status: Status; className?: string }) {
  const props = { className: cn("size-3.5 shrink-0", className), "aria-hidden": true } as const;
  switch (status) {
    case "live":
      return <Radio {...props} />;
    case "connecting":
    case "reconnecting":
    case "catching_up":
      return <LoaderCircle {...props} className={cn(props.className, "animate-spin")} />;
    case "offline":
      return <WifiOff {...props} />;
    case "unavailable":
      return <CircleAlert {...props} />;
  }
}

const TONE: Record<Status, string> = {
  live: "text-lime",
  connecting: "text-pavilion-muted",
  reconnecting: "text-warning-soft",
  catching_up: "text-warning-soft",
  offline: "text-warning-soft",
  unavailable: "text-wicket-soft",
};

/** Icon + word, never colour alone. Used in the compact strip. */
export function ConnectionLabel({ className }: { className?: string }) {
  const status = useConnectionStore((s) => s.status);
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-xs font-bold", TONE[status], className)}
    >
      <StatusIcon status={status} />
      {LABEL[status]}
    </span>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tnum text-right text-[13px] font-bold text-foreground">{value}</dd>
    </div>
  );
}

/** Status button on the scoreboard with an optional popover of real connection details. */
export function ConnectionStatus() {
  const status = useConnectionStore((s) => s.status);
  const lastSeq = useConnectionStore((s) => s.lastContiguousSeq);
  const lastDeliveryAt = useConnectionStore((s) => s.lastDeliveryAt);
  const recovered = useConnectionStore((s) => s.recoveredTotal);
  const transport = useConnectionStore((s) => s.transport);

  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "tap -my-2 inline-flex items-center gap-1.5 rounded-sm px-2 text-xs font-bold focus-ring-lime hover:bg-pavilion-raised",
          TONE[status],
        )}
        aria-label={`Connection: ${LONG_LABEL[status]}. Show connection details`}
      >
        <StatusIcon status={status} />
        <span>{LABEL[status]}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[280px] rounded-md border-border p-4 shadow-float">
        <p className="eyebrow text-muted-foreground">Connection details</p>
        <dl className="mt-2">
          <Row label="State" value={LONG_LABEL[status]} />
          <Row label="Last contiguous sequence" value={lastSeq > 0 ? `#${lastSeq}` : "None yet"} />
          <Row
            label="Last delivery received"
            value={formatTime(lastDeliveryAt, true) ?? "Not available"}
          />
          <Row label="Deliveries recovered" value={String(recovered)} />
          <Row label="Transport" value={transport ?? "Not connected"} />
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Honest status line under the scoreboard: shown only when the client is not confirmed
 * live, plus a short confirmation after a recovery. Announced politely to screen readers.
 */
export function ConnectionBanner() {
  const status = useConnectionStore((s) => s.status);
  const recovering = useConnectionStore((s) => s.recovering);
  const lastRecovery = useConnectionStore((s) => s.lastRecovery);
  const [showRecovery, setShowRecovery] = useState(false);

  useEffect(() => {
    if (!lastRecovery) return;
    setShowRecovery(true);
    const timer = window.setTimeout(() => setShowRecovery(false), 5000);
    return () => window.clearTimeout(timer);
  }, [lastRecovery]);

  let message: string | null = null;
  let detail: string | null = null;
  let tone: "warn" | "ok" | "error" = "warn";

  if (status === "reconnecting" && recovering) {
    message = "Connection lost. Reconnecting…";
    detail = "Showing the last confirmed score. It may be out of date.";
  } else if (status === "catching_up" && recovering) {
    message = "Restoring missed deliveries…";
  } else if (status === "offline") {
    message = "You're offline.";
    detail = "Showing the last confirmed score. It may be out of date.";
  } else if (status === "unavailable") {
    message = "Connection unavailable.";
    detail = "Still trying to reach the match server. The score shown may be out of date.";
    tone = "error";
  } else if (status === "live" && showRecovery && lastRecovery) {
    message =
      lastRecovery.count > 0
        ? `Caught up · ${pluralize(lastRecovery.count, "delivery", "deliveries")} restored.`
        : "Reconnected.";
    tone = "ok";
  }

  return (
    <div role="status" aria-live="polite" className="empty:hidden">
      {message ? (
        <div
          className={cn(
            "animate-fade-in px-4 py-2 text-[13px] lg:px-8",
            tone === "warn" && "bg-warning-soft text-warning",
            tone === "error" && "bg-wicket-soft text-wicket",
            tone === "ok" && "bg-four-soft text-primary",
          )}
        >
          <div className="mx-auto flex max-w-[1320px] flex-wrap items-baseline gap-x-2">
            <span className="font-bold">{message}</span>
            {detail ? <span>{detail}</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
