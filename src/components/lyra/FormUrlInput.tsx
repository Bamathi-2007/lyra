import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkFormUrl } from "@/lib/lyra/attachments";

export function FormUrlInput({ onSubmit }: { onSubmit: (url: string) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = checkFormUrl(value);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    onSubmit(checked.value);
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <Label htmlFor="lyra-form-url">Web address of the form</Label>
      <Input
        id="lyra-form-url"
        inputMode="url"
        autoComplete="url"
        placeholder="https://"
        className="h-12"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "lyra-url-error" : undefined}
        onChange={(event) => setValue(event.target.value)}
      />
      {error && (
        <p id="lyra-url-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="h-12">
        Add link
      </Button>
    </form>
  );
}
