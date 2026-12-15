"use client";

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { MapPin } from "lucide-react";
import OsmMapCanvas from "@/components/map/OsmMapCanvas";
import { useClientLocale } from "@/lib/i18n/client";
import {
  fitPoints,
  svgIcon,
  type LatLng,
} from "@/components/map/leafletLayers";

interface Props {
  pickup?: LatLng | null;
  dropoff?: LatLng | null;
  height?: number;
  rounded?: number;
  interactive?: boolean;
  stops?: LatLng[];
  stations?: LatLng[];
  routeCoordinates?: LatLng[];
  showRecenterControl?: boolean;
  recenterLabel?: string;
  driverLocation?: LatLng & {
    heading?: number | null;
    stale?: boolean;
  };
  simulateDriver?: boolean;
  simulationLabel?: string;
}

const PICKUP_ICON = svgIcon(
  `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="16" fill="#0B1E3D" stroke="#00C2A8" stroke-width="3"/><circle cx="18" cy="18" r="6" fill="#fff"/></svg>`,
  36,
  36,
  [18, 18],
);
const DROPOFF_ICON = svgIcon(
  `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="48"><path d="M18 0C8.06 0 0 8.06 0 18c0 13.05 18 32.4 18 32.4S36 31.05 36 18C36 8.06 27.94 0 18 0z" fill="#00C2A8"/><circle cx="18" cy="18" r="8" fill="#fff"/><circle cx="18" cy="18" r="4.5" fill="#0B1E3D"/></svg>`,
  36,
  48,
);
const STOP_ICON = svgIcon(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#F5A623" stroke="#fff" stroke-width="3"/></svg>`,
  24,
  24,
  [12, 12],
);
const STATION_ICON = svgIcon(
  `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><rect x="3" y="3" width="20" height="20" rx="6" fill="#00C2A8" stroke="#fff" stroke-width="3"/><rect x="9" y="9" width="8" height="8" rx="2" fill="#fff"/></svg>`,
  26,
  26,
  [13, 13],
);

function valid(point?: LatLng | null): point is LatLng {
  return !!point && Number.isFinite(point.lat) && Number.isFinite(point.lng);
}

function Placeholder({ height, rounded }: { height: number; rounded: number }) {
  const { t } = useClientLocale();
  return (
    <div
      style={{
        height,
        borderRadius: rounded,
        background: "#eef2f6",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        color: "#9aa7b4",
      }}
    >
      <MapPin size={18} />
      <span style={{ fontSize: 12, fontWeight: 600 }}>{t("map.route_preview")}</span>
    </div>
  );
}

export default function RouteMapOsm({
  pickup,
  dropoff,
  height = 150,
  rounded = 0,
  interactive = false,
  stops,
  stations,
  routeCoordinates,
  showRecenterControl = false,
  recenterLabel = "Recenter map",
  driverLocation,
  simulateDriver = false,
  simulationLabel = "Active driver · live simulation",
}: Props) {
  const [map, setMap] = useState<L.Map | null>(null);
  const [path, setPath] = useState<LatLng[] | null>(null);
  const driverMarkerRef = useRef<L.Marker | null>(null);
  const simulatedDriverMarkerRef = useRef<L.Marker | null>(null);
  const routeBoundsRef = useRef<L.LatLngBounds | null>(null);
  const userInteractedRef = useRef(false);
  const includedInitialDriverRef = useRef(false);
  const driverLat = driverLocation?.lat;
  const driverLng = driverLocation?.lng;
  const driverHeading = driverLocation?.heading;
  const driverStale = driverLocation?.stale;
  const driverPositionRef = useRef<LatLng | null>(null);
  const ok = valid(pickup) && valid(dropoff);
  const waypointQuery = [...(stops ?? []), ...(stations ?? [])]
    .filter(valid)
    .map((point) => `${point.lat},${point.lng}`)
    .join("|");

  useEffect(() => {
    driverPositionRef.current =
      typeof driverLat === "number" &&
      typeof driverLng === "number" &&
      Number.isFinite(driverLat) &&
      Number.isFinite(driverLng)
        ? { lat: driverLat, lng: driverLng }
        : null;
  }, [driverLat, driverLng]);

  useEffect(() => {
    if (routeCoordinates && routeCoordinates.length > 1) {
      return;
    }
    if (!ok) return;
    let cancelled = false;
    const url = new URL("/api/directions", window.location.origin);
    url.searchParams.set("origin", `${pickup.lat},${pickup.lng}`);
    url.searchParams.set("dest", `${dropoff.lat},${dropoff.lng}`);
    if (waypointQuery) url.searchParams.set("waypoints", waypointQuery);
    fetch(url)
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        if (!cancelled)
          setPath(
            data?.[0]?.coordinates?.map(([lat, lng]: [number, number]) => ({
              lat,
              lng,
            })) ?? null,
          );
      })
      .catch(() => !cancelled && setPath(null));
    return () => {
      cancelled = true;
    };
  }, [
    ok,
    pickup?.lat,
    pickup?.lng,
    dropoff?.lat,
    dropoff?.lng,
    waypointQuery,
    routeCoordinates,
  ]);

  useEffect(() => {
    if (!map || !ok) return;
    const layers = L.layerGroup();
    const route =
      routeCoordinates && routeCoordinates.length > 1
        ? routeCoordinates
        : path?.length
          ? path
          : [pickup, dropoff];
    L.polyline(
      route.map((point) => [point.lat, point.lng]),
      { color: "#4361EE", weight: 12, opacity: 0.15 },
    ).addTo(layers);
    L.polyline(
      route.map((point) => [point.lat, point.lng]),
      { color: "#4361EE", weight: 5, opacity: 0.9 },
    ).addTo(layers);
    L.marker([pickup.lat, pickup.lng], { icon: PICKUP_ICON }).addTo(layers);
    L.marker([dropoff.lat, dropoff.lng], { icon: DROPOFF_ICON }).addTo(layers);
    stops
      ?.filter(valid)
      .forEach((point) =>
        L.marker([point.lat, point.lng], { icon: STOP_ICON }).addTo(layers),
      );
    stations
      ?.filter(valid)
      .forEach((point) =>
        L.marker([point.lat, point.lng], { icon: STATION_ICON }).addTo(layers),
      );
    layers.addTo(map);
    const points = [
      pickup,
      dropoff,
      ...route,
      ...(stops ?? []).filter(valid),
      ...(stations ?? []).filter(valid),
    ];
    const bounds = L.latLngBounds(
      points.map((point) => [point.lat, point.lng] as L.LatLngTuple),
    );
    routeBoundsRef.current = bounds;
    if (!userInteractedRef.current) {
      const pointsToFit = [...points];
      const driverPosition = driverPositionRef.current;
      if (driverPosition) {
        pointsToFit.push(driverPosition);
        includedInitialDriverRef.current = true;
      }
      fitPoints(map, pointsToFit);
    }
    return () => {
      layers.remove();
    };
  }, [
    map,
    ok,
    pickup,
    dropoff,
    path,
    routeCoordinates,
    stops,
    stations,
  ]);

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const markUserInteraction = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".trip-map-recenter-control")
      ) {
        return;
      }
      userInteractedRef.current = true;
    };
    container.addEventListener("pointerdown", markUserInteraction, true);
    container.addEventListener("wheel", markUserInteraction, {
      capture: true,
      passive: true,
    });
    container.addEventListener("keydown", markUserInteraction, true);
    return () => {
      container.removeEventListener("pointerdown", markUserInteraction, true);
      container.removeEventListener("wheel", markUserInteraction, true);
      container.removeEventListener("keydown", markUserInteraction, true);
    };
  }, [map]);

  useEffect(() => {
    if (!map || !showRecenterControl) return;
    const recenter = () => {
      const currentBounds = routeBoundsRef.current;
      if (!currentBounds) return;
      const bounds = L.latLngBounds(
        currentBounds.getSouthWest(),
        currentBounds.getNorthEast(),
      );
      const driverPosition = driverPositionRef.current;
      if (driverPosition) bounds.extend([driverPosition.lat, driverPosition.lng]);
      map.fitBounds(bounds, { padding: [48, 48] });
    };
    const RecenterControl = L.Control.extend({
      onAdd() {
        const container = L.DomUtil.create(
          "div",
          "trip-map-recenter-control",
        );
        const button = L.DomUtil.create(
          "button",
          "",
          container,
        ) as HTMLButtonElement;
        button.type = "button";
        button.setAttribute("aria-label", recenterLabel);
        button.title = recenterLabel;
        button.innerHTML =
          '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
        Object.assign(button.style, {
          background: "#fff",
          border: "1px solid #D9E2EC",
          borderRadius: "10px",
          width: "44px",
          height: "44px",
          display: "grid",
          placeItems: "center",
          cursor: "pointer",
          boxShadow: "0 2px 8px rgba(11,30,61,.16)",
          color: "#0B1E3D",
          padding: "0",
        });
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.disableScrollPropagation(container);
        return container;
      },
    });
    const control = new RecenterControl({ position: "topright" });
    control.addTo(map);
    const button = control
      .getContainer()
      ?.querySelector<HTMLButtonElement>("button");
    button?.addEventListener("click", recenter);
    return () => {
      button?.removeEventListener("click", recenter);
      control.remove();
    };
  }, [map, showRecenterControl, recenterLabel]);

  useEffect(() => {
    if (!map) return;
    if (
      typeof driverLat !== "number" ||
      typeof driverLng !== "number" ||
      !Number.isFinite(driverLat) ||
      !Number.isFinite(driverLng)
    ) {
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      return;
    }

    const color = driverStale ? "#647575" : "#F5A623";
    const heading =
      typeof driverHeading === "number" && Number.isFinite(driverHeading)
        ? driverHeading
        : 0;
    const icon = L.divIcon({
      className: "",
      html: `<span style="display:grid;place-items:center;width:30px;height:30px;border:3px solid #fff;border-radius:50%;background:${color};color:#0B1E3D;font-size:15px;font-weight:900;box-shadow:0 2px 8px rgba(11,30,61,.35);transform:rotate(${heading}deg)">▲</span>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });
    if (!driverMarkerRef.current) {
      driverMarkerRef.current = L.marker(
        [driverLat, driverLng],
        {
          icon,
          keyboard: false,
          zIndexOffset: 1_000,
        },
      ).addTo(map);
    } else {
      driverMarkerRef.current
        .setLatLng([driverLat, driverLng])
        .setIcon(icon);
    }
    if (
      !includedInitialDriverRef.current &&
      !userInteractedRef.current &&
      routeBoundsRef.current
    ) {
      const bounds = L.latLngBounds(
        routeBoundsRef.current.getSouthWest(),
        routeBoundsRef.current.getNorthEast(),
      );
      bounds.extend([driverLat, driverLng]);
      map.fitBounds(bounds, { padding: [48, 48] });
      includedInitialDriverRef.current = true;
    }
  }, [
    map,
    driverLat,
    driverLng,
    driverHeading,
    driverStale,
  ]);

  useEffect(() => {
    if (!map || !simulateDriver || !ok) {
      simulatedDriverMarkerRef.current?.remove();
      simulatedDriverMarkerRef.current = null;
      return;
    }

    const route =
      routeCoordinates && routeCoordinates.length > 1
        ? routeCoordinates
        : path?.length
          ? path
          : [pickup, dropoff];
    const icon = L.divIcon({
      className: "",
      html: '<div style="display:grid;place-items:center;width:36px;height:36px;border:3px solid #fff;border-radius:50%;background:#087d70;box-shadow:0 2px 10px rgba(11,30,61,.35)"><svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14l1.5-6-2-5h-13l-2 5z"/><path d="M4 11h16M7 17v2m10-2v2"/><circle cx="7.5" cy="17" r="1"/><circle cx="16.5" cy="17" r="1"/></svg></div>',
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });
    const marker = L.marker([pickup.lat, pickup.lng], {
      icon,
      keyboard: false,
      zIndexOffset: 1_100,
      title: "Simulated active driver",
    })
      .bindTooltip(simulationLabel, {
        direction: "top",
        offset: [0, -16],
      })
      .addTo(map);
    simulatedDriverMarkerRef.current = marker;

    const frameDurationMs = 24_000;
    const startedAt = performance.now();
    const intervalId = window.setInterval(() => {
      const progress = ((performance.now() - startedAt) % frameDurationMs) /
        frameDurationMs;
      const scaled = progress * (route.length - 1);
      const startIndex = Math.floor(scaled);
      const endIndex = Math.min(route.length - 1, startIndex + 1);
      const fraction = scaled - startIndex;
      const start = route[startIndex];
      const end = route[endIndex];
      marker.setLatLng([
        start.lat + (end.lat - start.lat) * fraction,
        start.lng + (end.lng - start.lng) * fraction,
      ]);
    }, 120);

    return () => {
      window.clearInterval(intervalId);
      marker.remove();
      if (simulatedDriverMarkerRef.current === marker) {
        simulatedDriverMarkerRef.current = null;
      }
    };
  }, [
    map,
    ok,
    path,
    pickup,
    dropoff,
    routeCoordinates,
    simulateDriver,
    simulationLabel,
  ]);

  useEffect(
    () => () => {
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      simulatedDriverMarkerRef.current?.remove();
      simulatedDriverMarkerRef.current = null;
      routeBoundsRef.current = null;
    },
    [],
  );

  if (!ok) return <Placeholder height={height} rounded={rounded} />;
  return (
    <div
      style={{
        height,
        borderRadius: rounded,
        overflow: "hidden",
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      <OsmMapCanvas center={pickup} zoom={13} onReady={setMap} />
    </div>
  );
}
