import { FlaskConical, WifiOff, Zap } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { mockControls } from "@/services/adapters/mock-adapter";

/**
 * Development preview indicator and recovery test controls.
 * Imported lazily behind `import.meta.env.DEV` so it is absent from production bundles.
 */
export function DevPreviewControl() {
  const [notice, setNotice] = useState<string | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 3500);
  };

  return (
    <Popover>
      <PopoverTrigger
        className="focus-ring-lime inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-sm border border-lime/50 bg-pavilion-raised px-2 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-lime hover:bg-pavilion-line/60 sm:min-h-[34px]"
        aria-label="Development preview controls"
      >
        <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden md:inline">Development preview</span>
        <span className="hidden sm:inline md:hidden">Preview</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] rounded-md border-border p-4 shadow-float">
        <p className="eyebrow text-muted-foreground">Development preview</p>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Running against the isolated in-browser mock adapter. Production builds use the real
          backend only.
        </p>

        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p className="text-xs font-bold text-foreground">Test realtime recovery</p>
          <button
            type="button"
            onClick={() => {
              mockControls.dropConnection(6000);
              flash("Socket dropped for 6s. Watch reconnect + replay.");
            }}
            className="focus-ring flex min-h-[40px] w-full items-center gap-2 rounded-md border border-control bg-card px-3 text-left text-[13px] font-semibold text-foreground hover:bg-muted"
          >
            <WifiOff className="size-4 text-warning" aria-hidden="true" />
            Drop connection (6 seconds)
          </button>
          <button
            type="button"
            onClick={() => {
              mockControls.skipNextDelivery();
              flash("Next delivery skipped on socket. Gap recovery will fetch it.");
            }}
            className="focus-ring flex min-h-[40px] w-full items-center gap-2 rounded-md border border-control bg-card px-3 text-left text-[13px] font-semibold text-foreground hover:bg-muted"
          >
            <Zap className="size-4 text-info" aria-hidden="true" />
            Skip next delivery (gap test)
          </button>
          {notice ? (
            <p role="status" className="text-xs font-medium text-primary">
              {notice}
            </p>
          ) : null}
        </div>

        <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
          <p className="font-bold text-foreground">Preview account</p>
          <p className="mt-0.5 font-mono">fan@krikbuzz.dev / pavilion123</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
