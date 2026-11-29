import { useEffect, useState } from "react";
import { useLyraConversation, type VoicePreferences } from "@/hooks/use-lyra-conversation";
import type { FormAttachment } from "@/lib/lyra/attachments";
import { AttachmentControl } from "./AttachmentControl";
import { LyraMark } from "./LyraMark";
import { MicButton } from "./MicButton";
import { ResponseDisplay } from "./ResponseDisplay";
import { SettingsPanel } from "./SettingsPanel";
import { VoiceFeedback } from "./VoiceFeedback";

export function LyraScreen() {
  const [preferences, setPreferences] = useState<VoicePreferences>({
    spokenResponses: true,
    slowSpeech: false,
  });
  const [attachment, setAttachment] = useState<FormAttachment | null>(null);
  const lyra = useLyraConversation({ preferences, attachment });

  useEffect(() => {
    if (attachment?.kind !== "image") return;
    const { previewUrl } = attachment;
    return () => URL.revokeObjectURL(previewUrl);
  }, [attachment]);

  const cannotListen = lyra.support?.input === false;
  const started = lyra.response !== null || lyra.status !== "idle";

  return (
    <div className="lyra-stage flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-3 sm:px-8 sm:py-5">
        <div className="flex items-center gap-3">
          <LyraMark className="size-9" />
          <span className="font-display text-xl font-semibold tracking-[0.25em]">LYRA</span>
        </div>
        <div className="flex items-center gap-2">
          {lyra.language && (
            <span
              lang={lyra.language.code}
              className="rounded-full border border-accent/40 px-3 py-1 text-sm text-accent"
            >
              {lyra.language.nativeName}
            </span>
          )}
          <SettingsPanel
            language={lyra.language}
            onLanguageChange={lyra.chooseLanguage}
            preferences={preferences}
            onPreferencesChange={setPreferences}
            support={lyra.support}
          />
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-8 px-4 py-6 sm:gap-10">
        <div className="max-w-3xl text-center">
          <h1 className="font-display text-3xl leading-tight font-semibold text-balance sm:text-5xl">
            Welcome to LYRA.
            <span className="block text-accent">Your voice, your access.</span>
          </h1>
          {!started && (
            <p className="mt-4 text-lg text-muted-foreground">
              Tap the microphone and speak to begin.
            </p>
          )}
        </div>

        <MicButton status={lyra.status} disabled={cannotListen} onPress={lyra.toggleMicrophone} />

        {cannotListen ? (
          <VoiceFeedback error="unsupported" />
        ) : (
          lyra.error && <VoiceFeedback error={lyra.error} onRetry={lyra.toggleMicrophone} />
        )}

        <ResponseDisplay response={lyra.response} heard={lyra.heard} />
      </main>

      <footer className="flex flex-col items-center gap-3 px-4 pt-2 pb-5">
        <AttachmentControl attachment={attachment} onChange={setAttachment} />
        <p className="max-w-md text-center text-xs leading-relaxed text-muted-foreground">
          Early preview: voice uses your browser's built-in speech features, and LYRA's guidance
          service is not connected yet.
        </p>
      </footer>
    </div>
  );
}
