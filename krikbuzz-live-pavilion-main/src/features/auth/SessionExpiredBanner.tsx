import { AlertCircle, X } from "lucide-react";

import { useAuthStore } from "@/stores/auth.store";

/** Notice shown once when the server returns 401 for a previously stored bearer token. */
export function SessionExpiredBanner() {
  const sessionExpired = useAuthStore((s) => s.sessionExpired);
  const dismissExpiry = useAuthStore((s) => s.dismissExpiry);
  const openPrompt = useAuthStore((s) => s.openPrompt);

  if (!sessionExpired) return null;

  return (
    <div role="alert" className="border-b border-warning/30 bg-warning-soft text-warning">
      <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-3 px-4 py-2 text-[13px] lg:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <p className="truncate font-medium">
            Your session expired. You can keep watching live, or{" "}
            <button
              type="button"
              onClick={() => {
                dismissExpiry();
                openPrompt("login", "Log back in to continue participating.");
              }}
              className="focus-ring rounded-sm font-bold underline underline-offset-2"
            >
              log in again
            </button>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={dismissExpiry}
          aria-label="Dismiss session expired notice"
          className="focus-ring inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm hover:bg-warning/10"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
