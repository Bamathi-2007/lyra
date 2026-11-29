import { createFileRoute } from "@tanstack/react-router";
import { LyraScreen } from "@/components/lyra/LyraScreen";

const title = "LYRA – Your voice, your access";
const description =
  "Speak to LYRA in your own language to understand government schemes, find public services and get help with application forms in India.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LyraScreen,
});
