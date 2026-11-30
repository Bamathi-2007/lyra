# LYRA — Language-enabled Your Rights Assistant

LYRA is a microphone-first Indian civic-services assistant built with TanStack Start, React 19, TypeScript, Tailwind CSS v4, and Nitro.

It starts cleanly **without any secret keys** in **Demo Mode**, and automatically enables full **Live Mode** (Gemini text, JPEG/PNG/PDF form understanding, and Gemini Live bidirectional voice) when `GEMINI_API_KEY` is configured.

---

## Quick Start (Keyless Demo Mode — No API Key Required)

```sh
git clone <https://github.com/Bamathi-2007/lyra>
cd lyra
npm install --legacy-peer-deps
npm run dev
```

Open `http://localhost:8080/` in your browser.

In **Demo Mode** (when `GEMINI_API_KEY` is unset):
- The server starts without errors and serves the full LYRA interface with a `DEMO MODE` indicator.
- Sample scheme queries return clearly labelled `[DEMO MODE]` offline previews grounded in LYRA's curated Central Government scheme records (PM-KISAN, Ayushman Bharat PM-JAY, PM Awas Yojana, PMMVY, NSAP).
- Gemini Live voice and AI document/PDF analysis are explicitly disabled and explained in the UI rather than simulated.

---

## Optional: Enable Live Mode (Gemini API & Gemini Live Voice)

1. Copy `.env.example` to `.env.local`:
   ```sh
   cp .env.example .env.local
   ```
2. Add your Google Gemini API key to `.env.local` (`.env` and `*.local` are excluded from Git):
   ```env
   GEMINI_API_KEY=your_api_key_here
   ```
3. Start the dev server:
   ```sh
   npm run dev
   ```

---

## Verification & Production Build

```sh
npm test
npx tsc --noEmit
npm run build
```

Preview the production build locally:

```sh
npx vite preview
```
