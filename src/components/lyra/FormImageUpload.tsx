import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkFormImage } from "@/lib/lyra/attachments";

export function FormImageUpload({ onSelect }: { onSelect: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Choose a clear JPG or PNG photo, or a PDF of the form, up to 5 MB.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label="Form photo or PDF"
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
        <Upload className="size-5" aria-hidden="true" />
        Choose a photo or PDF
      </Button>
      {error && (
        <p id="lyra-photo-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
