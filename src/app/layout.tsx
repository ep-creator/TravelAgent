import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { MapStage } from "@/components/map/MapStage";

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

export const metadata: Metadata = {
  title: "TravelAgent",
  applicationName: "TravelAgent",
  description: "Uma agente de viagem que pergunta antes de sugerir.",
  // iPhone "Adicionar à Tela de Início": nome e barra de status (o ícone vem de app/apple-icon.png)
  appleWebApp: { capable: true, title: "TravelAgent", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f1ea" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1533" },
  ],
};

// Aplica o tema salvo antes da primeira pintura (evita piscar claro→escuro).
const themeScript = `try{var t=localStorage.getItem("theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" suppressHydrationWarning className={`${sans.variable} ${serif.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-bg font-sans text-ink">
        <a
          href="#main-content"
          className="sr-only pointer-events-auto focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-bg"
        >
          Pular para o conteúdo
        </a>
        <MapStage />
        {/* pointer-events-none: as áreas vazias deixam passar o mouse para o mapa que fica atrás;
            cada página liga pointer-events-auto no que é interface */}
        <div className="pointer-events-none relative z-10 flex min-h-full flex-1 flex-col">{children}</div>
      </body>
    </html>
  );
}
