import { Hero } from "@/components/Hero";
import { SiteHeader } from "@/components/SiteHeader";
import { requirePageUser } from "@/lib/auth/session";
import { defaultTripStore } from "@/lib/trip/store";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requirePageUser("/");
  const initialTrips = await defaultTripStore().list(
    50,
    { ...(user ? { ownerId: user.id, includeUnowned: user.role === "admin" } : {}), locale: await getLocale() },
  );
  return (
    // pointer-events-none no contêiner: as áreas vazias deixam arrastar o globo que está por trás
    <div className="pointer-events-none relative flex min-h-screen flex-col overflow-hidden">
      <div className="pointer-events-auto">
        <SiteHeader />
      </div>
      <Hero initialTrips={initialTrips} />
    </div>
  );
}
