import { useState } from "react";
import { FileText, Image as ImageIcon, Link2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { FormAttachment } from "@/lib/lyra/attachments";
import { FormImageUpload } from "./FormImageUpload";
import { FormUrlInput } from "./FormUrlInput";

export function AttachmentControl({
  attachment,
  onChange,
}: {
  attachment: FormAttachment | null;
  onChange: (attachment: FormAttachment | null) => void;
}) {
  const [open, setOpen] = useState(false);

  function attach(next: FormAttachment) {
    onChange(next);
    setOpen(false);
  }

  return (
    <div className="flex max-w-full flex-col items-center gap-2">
      {attachment && (
        <div className="grid max-w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-full border border-border bg-card/70 py-1 pr-1 pl-2">
          {attachment.kind === "image" ? (
            <img
              src={attachment.previewUrl}
              alt="Preview of the attached form"
              className="size-9 rounded-full object-cover"
            />
          ) : attachment.kind === "pdf" ? (
            <span
              role="img"
              aria-label="PDF document"
              className="grid size-9 place-items-center rounded-full bg-secondary text-accent"
            >
              <FileText className="size-4" aria-hidden="true" />
            </span>
          ) : (
            <span className="grid size-9 place-items-center rounded-full bg-secondary">
              <Link2 className="size-4 text-accent" aria-hidden="true" />
            </span>
          )}
          <span className="truncate text-sm text-foreground">
            {attachment.kind === "url" ? attachment.url : attachment.file.name}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-9 rounded-full hover:bg-secondary hover:text-foreground"
            aria-label="Remove attached form"
            onClick={() => onChange(null)}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}
      {attachment && (
        <p className="max-w-md text-center text-xs text-muted-foreground">
          LYRA can read uploaded images and PDFs to explain their fields, without storing them or
          submitting forms.
        </p>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            className="h-11 gap-2 px-4 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <Paperclip className="size-4" aria-hidden="true" />
            {attachment ? "Change form" : "Add a form"}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Add a form</DialogTitle>
            <DialogDescription>
              Share a photo or PDF of a form, or the link to an online form.
            </DialogDescription>
          </DialogHeader>
          <Tabs defaultValue="photo">
            <TabsList className="grid h-11 w-full grid-cols-2">
              <TabsTrigger value="photo" className="gap-2">
                <ImageIcon className="size-4" aria-hidden="true" />
                Photo / PDF
              </TabsTrigger>
              <TabsTrigger value="link" className="gap-2">
                <Link2 className="size-4" aria-hidden="true" />
                Link
              </TabsTrigger>
            </TabsList>
            <TabsContent value="photo" className="pt-4">
              <FormImageUpload
                onSelect={(file) => {
                  if (file.type.trim().toLowerCase() === "application/pdf") {
                    attach({ kind: "pdf", file });
                  } else {
                    attach({ kind: "image", file, previewUrl: URL.createObjectURL(file) });
                  }
                }}
              />
            </TabsContent>
            <TabsContent value="link" className="pt-4">
              <FormUrlInput onSubmit={(url) => attach({ kind: "url", url })} />
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </div>
  );
}
