import { Mic, RotateCcw } from "lucide-react";
import type { VoiceStatus } from "@/hooks/use-lyra-conversation";

const COPY: Record<VoiceStatus, { action: string; status: string }> = {
  idle: { action: "Start speaking", status: "Microphone ready" },
  listening: { action: "Stop listening", status: "Listening… tap when you finish" },
  processing: { action: "Please wait", status: "One moment…" },
  speaking: { action: "Skip and speak now", status: "LYRA is speaking… tap to reply" },
  error: { action: "Try again", status: "Tap to try again" },
};

const BAR_DELAYS = ["0s", "0.15s", "0.3s", "0.45s", "0.6s"];

export function MicButton({
  status,
  disabled,
  onPress,
}: {
  status: VoiceStatus;
  disabled?: boolean;
  onPress: () => void;
}) {
  const copy = COPY[status];
  return (
    <div className="flex flex-col items-center gap-6">
      <div className="relative grid size-44 place-items-center sm:size-52">
        {status === "listening" && (
          <>
            <span className="lyra-ring absolute inset-0 rounded-full" aria-hidden="true" />
            <span
              className="lyra-ring absolute inset-0 rounded-full"
              style={{ animationDelay: "1s" }}
              aria-hidden="true"
            />
          </>
        )}
        {status === "processing" && (
          <span className="lyra-spinner absolute -inset-2 rounded-full" aria-hidden="true" />
        )}
        <button
          type="button"
          data-state={status}
          aria-label={copy.action}
          aria-disabled={status === "processing" || disabled ? true : undefined}
          onClick={disabled ? undefined : onPress}
          className="lyra-mic relative grid size-full cursor-pointer place-items-center rounded-full text-primary-foreground outline-hidden focus-visible:ring-4 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background aria-disabled:cursor-default"
        >
          {status === "speaking" ? (
            <span className="flex h-16 items-center gap-1.5 text-accent" aria-hidden="true">
              {BAR_DELAYS.map((delay) => (
                <span
                  key={delay}
                  className="lyra-bar h-full w-2 rounded-full bg-current"
                  style={{ animationDelay: delay }}
                />
              ))}
            </span>
          ) : status === "error" ? (
            <RotateCcw className="size-16 text-destructive" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Mic
              className={
                status === "listening"
                  ? "size-20 text-accent"
                  : status === "processing"
                    ? "size-20 opacity-60"
                    : "size-20"
              }
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
        </button>
      </div>
      <p
        role="status"
        className={
          status === "listening" || status === "speaking"
            ? "text-base font-medium text-accent"
            : "text-base font-medium text-muted-foreground"
        }
      >
        {copy.status}
      </p>
    </div>
  );
}
