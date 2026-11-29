import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LANGUAGES, findLanguage, type Language } from "@/lib/lyra/languages";

export function LanguagePreference({
  language,
  onChange,
}: {
  language: Language | null;
  onChange: (language: Language) => void;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="lyra-language">Language</Label>
      <Select
        value={language?.code ?? ""}
        onValueChange={(code) => {
          const next = findLanguage(code);
          if (next) onChange(next);
        }}
      >
        <SelectTrigger id="lyra-language" className="h-11">
          <SelectValue placeholder="Not chosen yet" />
        </SelectTrigger>
        <SelectContent>
          {LANGUAGES.map((item) => (
            <SelectItem key={item.code} value={item.code}>
              {item.nativeName === item.name ? item.name : `${item.nativeName} · ${item.name}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-sm text-muted-foreground">
        You can also just tell LYRA your language by voice.
      </p>
    </div>
  );
}
