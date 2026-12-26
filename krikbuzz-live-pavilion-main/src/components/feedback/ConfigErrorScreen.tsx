import { ServerCrash } from "lucide-react";

import { Wordmark } from "@/components/brand/Wordmark";

/** Shown instead of the app when no backend is configured. Never replaced by mock data. */
export function ConfigErrorScreen({ problems }: { problems: string[] }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="bg-pavilion px-4 py-3">
        <Wordmark />
      </header>
      <main className="mx-auto w-full max-w-[640px] flex-1 px-4 py-10">
        <ServerCrash className="size-8 text-wicket" aria-hidden="true" />
        <h1 className="mt-4 text-2xl font-bold">Krikbuzz Live isn't connected to a match server</h1>
        <p className="mt-2 text-[15px] text-muted-foreground">
          This build only shows real match data, and its backend connection hasn't been configured. No
          scores are being shown because there is nothing real to show.
        </p>
        <ul role="alert" className="mt-6 space-y-2 border-l-2 border-wicket pl-4 text-sm font-medium">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted-foreground">
          Set <code className="font-bold text-foreground">VITE_API_BASE_URL</code> (and optionally{" "}
          <code className="font-bold text-foreground">VITE_WS_BASE_URL</code>) to the backend address and rebuild.
          Setup steps are in README.md and BACKEND_INTEGRATION.md.
        </p>
      </main>
    </div>
  );
}
