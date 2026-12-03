import { TripBuilder } from "@/components/trip/TripBuilder";
import { requirePageUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Montando a viagem · TravelAgent" };

export default async function NewTripPage() {
  await requirePageUser("/trip/new");
  return <TripBuilder />;
}
