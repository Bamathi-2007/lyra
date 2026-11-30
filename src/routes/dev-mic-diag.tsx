import { createFileRoute } from "@tanstack/react-router";
import { MicDiagnosticBot } from "@/components/dev/MicDiagnosticBot";

function DevMicDiagRoute() {
  if (!import.meta.env.DEV) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        This diagnostic tool is available in development mode only.
      </div>
    );
  }
  return <MicDiagnosticBot />;
}

export const Route = createFileRoute("/dev-mic-diag")({
  component: DevMicDiagRoute,
});
