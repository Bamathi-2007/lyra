<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Voice and conversation logic lives in `src/lib/lyra/` and `src/hooks/use-lyra-conversation.ts`; components in `src/components/lyra/` only render state and call the hook's actions. Why: real speech and AI services must be swappable without touching the interface.
- Speech goes through the functions exported by `src/lib/lyra/speech.ts`, and answers through `assistantService` in `src/lib/lyra/assistant.ts`. Why: these are the integration points for future speech-to-text, text-to-speech, OCR and AI services.
- `assistantService` returns `unavailable` until a real service is connected; never add canned or mock answers. Why: the app must not show fabricated civic information.
- Brand colours are tokens in `src/styles.css`; components use tokens and the `lyra-*` classes there, never literal colours. Why: one place to keep the exact palette.
