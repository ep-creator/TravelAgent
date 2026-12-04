import type { MetadataRoute } from "next";

/** Manifesto do app instalável (Chrome/Android "Instalar app", iOS usa apple-icon + appleWebApp do layout). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "TravelAgent",
    short_name: "TravelAgent",
    description: "Uma agente de viagem que pergunta antes de sugerir.",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a1533",
    theme_color: "#0a1533",
    categories: ["travel"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
