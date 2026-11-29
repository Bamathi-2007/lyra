import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { VoicePreferences, VoiceSupport } from "@/hooks/use-lyra-conversation";
import type { Language } from "@/lib/lyra/languages";
import { LanguagePreference } from "./LanguagePreference";

export function SettingsPanel({
  language,
  onLanguageChange,
  preferences,
  onPreferencesChange,
  support,
}: {
  language: Language | null;
  onLanguageChange: (language: Language) => void;
  preferences: VoicePreferences;
  onPreferencesChange: (preferences: VoicePreferences) => void;
  support: VoiceSupport | null;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 hover:bg-secondary hover:text-foreground"
          aria-label="Settings"
        >
          <Settings className="size-5" aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="font-display">Settings</SheetTitle>
          <SheetDescription>Language and audio preferences.</SheetDescription>
        </SheetHeader>
        <div className="grid gap-7 px-4 pb-6">
          <LanguagePreference language={language} onChange={onLanguageChange} />

          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="lyra-spoken" className="leading-snug">
                Read responses aloud
              </Label>
              <Switch
                id="lyra-spoken"
                checked={preferences.spokenResponses}
                onCheckedChange={(spokenResponses) =>
                  onPreferencesChange({ ...preferences, spokenResponses })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="lyra-slow" className="leading-snug">
                Speak more slowly
              </Label>
              <Switch
                id="lyra-slow"
                checked={preferences.slowSpeech}
                disabled={!preferences.spokenResponses}
                onCheckedChange={(slowSpeech) =>
                  onPreferencesChange({ ...preferences, slowSpeech })
                }
              />
            </div>
            {support && !support.output && (
              <p className="text-sm text-muted-foreground">
                This browser can't read responses aloud, so they are shown in writing only.
              </p>
            )}
          </div>

          <p className="rounded-xl border border-border bg-muted/50 p-3 text-sm leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">Provisional voice.</span> Listening and
            speaking currently use your browser's built-in speech features. Quality and the
            languages available depend on your device.
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
