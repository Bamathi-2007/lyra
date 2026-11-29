import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkFormImage } from "@/lib/lyra/attachments";

export function FormImageUpload({ onSelect }: { onSelect: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Take or choose a clear photo of the paper form, up to 10 MB.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="Form photo"
        aria-describedby={error ? "lyra-photo-error" : undefined}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const checked = checkFormImage(file);
          if (!checked.ok) {
            setError(checked.message);
            return;
          }
          setError(null);
          onSelect(file);
        }}
      />
      <Button
        type="button"
        variant="outline"
        className="h-12 justify-center gap-2"
        onClick={() => input.current?.click()}
      >
        <Camera className="size-5" aria-hidden="true" />
        Choose a photo
      </Button>
      {error && (
        <p id="lyra-photo-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
