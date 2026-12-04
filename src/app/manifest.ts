import type { MetadataRoute } from "next";
import { getDict } from "@/lib/i18n/dict";
import { intlTag } from "@/lib/i18n/locale";
import { getLocale } from "@/lib/i18n/server";

/** Manifesto do app instalável (Chrome/Android "Instalar app", iOS usa apple-icon + appleWebApp do layout). */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const locale = await getLocale();
  return {
    id: "/",
    name: "TravelAgent",
    short_name: "TravelAgent",
    description: getDict(locale).app.description,
    lang: intlTag(locale),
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
