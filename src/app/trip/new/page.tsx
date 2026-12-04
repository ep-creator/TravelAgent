import { TripBuilder } from "@/components/trip/TripBuilder";
import { requirePageUser } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).build.title };
}

export default async function NewTripPage() {
  await requirePageUser("/trip/new");
  return <TripBuilder />;
}
