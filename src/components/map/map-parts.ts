import type { MapView } from "@/lib/map/view";
import type { IdleSpin } from "./idle-spin";
import type { Frame } from "./map-frame";
import type { Markers } from "./map-markers";
import type { RouteLine } from "./route-line";

/** As peças que cada visão (horizonte ou painel) usa para se montar. */
export type MapParts = { frame: Frame; spin: IdleSpin; markers: Markers; route: RouteLine };

/** De onde o mapa está saindo. `modeChanged`: outro modo ou outro slot. `first`: o mapa acabou de carregar. */
export type ViewChange = { prev: MapView | null; modeChanged: boolean; first: boolean };
