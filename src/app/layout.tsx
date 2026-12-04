import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { MapStage } from "@/components/map/MapStage";
import { LocaleProvider } from "@/lib/i18n/client";
import { getDict } from "@/lib/i18n/dict";
import { intlTag } from "@/lib/i18n/locale";
import { getLocale } from "@/lib/i18n/server";

// Fontes empacotadas localmente (@fontsource): o build não depende de acesso ao Google Fonts.
const sans = localFont({
  variable: "--font-instrument-sans",
  src: [
    { path: "../../node_modules/@fontsource/instrument-sans/files/instrument-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/instrument-sans/files/instrument-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/instrument-sans/files/instrument-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
});
const serif = localFont({
  variable: "--font-instrument-serif",
  src: [
    { path: "../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = getDict(await getLocale());
  return {
    title: "TravelAgent",
    applicationName: "TravelAgent",
    description: t.app.description,
    // iPhone "Adicionar à Tela de Início": nome e barra de status (o ícone vem de app/apple-icon.png)
    appleWebApp: { capable: true, title: "TravelAgent", statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f1ea" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1533" },
  ],
};

// Aplica o tema salvo antes da primeira pintura (evita piscar claro→escuro).
const themeScript = `try{var t=localStorage.getItem("theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const t = getDict(locale);
  return (
    <html lang={intlTag(locale)} suppressHydrationWarning className={`${sans.variable} ${serif.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-bg font-sans text-ink">
        <a
          href="#main-content"
          className="sr-only pointer-events-auto focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-bg"
        >
          {t.app.skipToContent}
        </a>
        <LocaleProvider locale={locale}>
          <MapStage />
        {/* pointer-events-none: as áreas vazias deixam passar o mouse para o mapa que fica atrás;
            cada página liga pointer-events-auto no que é interface */}
          <div className="pointer-events-none relative z-10 flex min-h-full flex-1 flex-col">{children}</div>
        </LocaleProvider>
      </body>
    </html>
  );
}
