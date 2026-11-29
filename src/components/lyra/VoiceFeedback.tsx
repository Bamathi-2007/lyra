import { MicOff, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VoiceErrorCode } from "@/lib/lyra/speech";

const MESSAGES: Record<VoiceErrorCode, { title: string; help: string }> = {
  "permission-denied": {
    title: "LYRA can't use your microphone",
    help: "Allow the microphone for this site in your browser's settings, then try again.",
  },
  "no-microphone": {
    title: "No microphone found",
    help: "Connect or switch on a microphone, then try again.",
  },
  "no-speech": {
    title: "I didn't hear anything",
    help: "Move closer to the microphone and speak after you tap.",
  },
  network: {
    title: "Voice recognition is unreachable",
    help: "Your browser's speech service needs an internet connection. Check it and try again.",
  },
  unsupported: {
    title: "This browser can't listen yet",
    help: "Voice input currently relies on the browser. Please open LYRA in Chrome or Edge.",
  },
  aborted: { title: "Listening was stopped", help: "Tap the microphone to start again." },
  unknown: { title: "Something went wrong", help: "Please try again." },
};

export function VoiceFeedback({ error, onRetry }: { error: VoiceErrorCode; onRetry?: () => void }) {
  const message = MESSAGES[error];
  const Icon = error === "permission-denied" || error === "no-microphone" ? MicOff : TriangleAlert;
  return (
    <div
      role="alert"
      className="flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-destructive/50 bg-destructive/10 px-5 py-4 text-center sm:flex-row sm:text-left"
    >
      <Icon className="size-6 shrink-0 text-destructive" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{message.title}</p>
        <p className="text-sm text-muted-foreground">{message.help}</p>
      </div>
      {onRetry && (
        <Button variant="outline" className="h-11 shrink-0 px-5" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
