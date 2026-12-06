import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/app/quotes")({
  component: () => (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <h1 className="text-3xl font-bold">Quotes</h1>
      <p className="text-lg text-section-dark-fg/70">Coming soon</p>
    </div>
  ),
});
