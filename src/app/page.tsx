import { Hero } from "@/components/Hero";
import { SiteHeader } from "@/components/SiteHeader";

export default function Home() {
  return (
    // pointer-events-none no contêiner: as áreas vazias deixam arrastar o globo que está por trás
    <div className="pointer-events-none relative flex min-h-screen flex-col overflow-hidden">
      <div className="pointer-events-auto">
        <SiteHeader />
      </div>
      <Hero />
    </div>
  );
}
