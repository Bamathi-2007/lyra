import type { LyraResponse } from "@/hooks/use-lyra-conversation";

export function ResponseDisplay({
  response,
  heard,
}: {
  response: LyraResponse | null;
  heard: string | null;
}) {
  return (
    <section
      aria-label="LYRA's response"
      className="w-full max-w-xl rounded-2xl border border-border bg-card/60 px-5 py-4 text-center backdrop-blur-sm sm:px-7 sm:py-5"
    >
      <p className="font-display text-xs font-semibold tracking-[0.3em] text-accent">LYRA</p>
      <div aria-live="polite" className="mt-2 min-h-14">
        {response ? (
          <p
            lang={response.languageCode}
            dir="auto"
            className="text-lg leading-relaxed text-foreground sm:text-xl"
          >
            {response.text}
          </p>
        ) : (
          <p className="text-base leading-relaxed text-muted-foreground">
            What LYRA says will also appear here in writing.
          </p>
        )}
      </div>
      {heard && (
        <p dir="auto" className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">
          <span className="font-medium text-foreground/80">You said:</span> “{heard}”
        </p>
      )}
    </section>
  );
}
