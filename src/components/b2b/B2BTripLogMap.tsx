"use client";

import { useCallback, useEffect, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import OsmMapCanvas from "@/components/map/OsmMapCanvas";
import type { TripPoint } from "./mockData";

export type TripLogWaypoint = {
  label: string;
  time: string;
  progress: number;
};

function pointAtProgress(
  points: TripPoint[],
  progress: number,
): TripPoint {
  if (points.length < 2) return points[0];
  const scaled = Math.max(0, Math.min(1, progress)) * (points.length - 1);
  const startIndex = Math.floor(scaled);
  const endIndex = Math.min(points.length - 1, startIndex + 1);
  const fraction = scaled - startIndex;
  const start = points[startIndex];
  const end = points[endIndex];

  return {
    lat: start.lat + (end.lat - start.lat) * fraction,
    lng: start.lng + (end.lng - start.lng) * fraction,
  };
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[character] ?? character,
  );
}

export default function B2BTripLogMap({
  pickup,
  dropoff,
  waypoints,
  lang,
}: {
  pickup: TripPoint;
  dropoff: TripPoint;
  waypoints: TripLogWaypoint[];
  lang: "ar" | "en";
}) {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const onReady = useCallback((nextMap: LeafletMap | null) => {
    setMap(nextMap);
  }, []);
  const pickupLat = pickup.lat;
  const pickupLng = pickup.lng;
  const dropoffLat = dropoff.lat;
  const dropoffLng = dropoff.lng;

  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    let layer: import("leaflet").LayerGroup | null = null;

    const renderRoute = async () => {
      const start = { lat: pickupLat, lng: pickupLng };
      const end = { lat: dropoffLat, lng: dropoffLng };
      const points: TripPoint[] = [start, end];
      try {
        const url = new URL("/api/directions", window.location.origin);
        url.searchParams.set("origin", `${pickupLat},${pickupLng}`);
        url.searchParams.set("dest", `${dropoffLat},${dropoffLng}`);
        const response = await fetch(url);
        if (!response.ok) throw new Error("Directions request failed");
        const routes = await response.json();
        const route = routes?.[0]?.coordinates;
        if (!Array.isArray(route) || route.length < 2) {
          throw new Error("Directions response did not include a route");
        }
        points.splice(
          0,
          points.length,
          ...route.map(([lat, lng]: [number, number]) => ({ lat, lng })),
        );
        if (!cancelled) setRouteUnavailable(false);
      } catch (error) {
        if (!cancelled) setRouteUnavailable(true);
        console.error("Could not load the trip log route", error);
      }

      if (cancelled) return;
      const leaflet = await import("leaflet");
      if (cancelled) return;
      const L = leaflet.default ?? leaflet;
      const routeLayer = L.layerGroup().addTo(map);
      layer = routeLayer;
      L.polyline(
        points.map((point) => [point.lat, point.lng]),
        { color: "#087d70", weight: 5, opacity: 0.85 },
      ).addTo(routeLayer);

      waypoints.forEach((waypoint, index) => {
        const point = pointAtProgress(points, waypoint.progress);
        const isEndpoint =
          waypoint.progress === 0 || waypoint.progress === 1;
        L.circleMarker([point.lat, point.lng], {
          radius: isEndpoint ? 8 : 6,
          color: "#fff",
          weight: 2,
          fillColor: isEndpoint ? "#087d70" : "#F5A623",
          fillOpacity: 1,
        })
          .bindTooltip(
            `${escapeHtml(waypoint.time)} · ${escapeHtml(waypoint.label)}`,
            { direction: "top", offset: [0, -6] },
          )
          .bindPopup(
            `<strong>${index + 1}. ${escapeHtml(waypoint.label)}</strong><br>${escapeHtml(waypoint.time)}`,
          )
          .addTo(routeLayer);
      });

      map.fitBounds(
        points.map((point) => [point.lat, point.lng] as [number, number]),
        { padding: [32, 32], maxZoom: 14 },
      );
    };

    void renderRoute();
    return () => {
      cancelled = true;
      layer?.remove();
    };
  }, [dropoffLat, dropoffLng, map, pickupLat, pickupLng, waypoints]);

  return (
    <div className="relative h-full w-full">
      <OsmMapCanvas
        center={pickup}
        zoom={12}
        className="absolute inset-0"
        onReady={onReady}
      />
      {routeUnavailable && (
        <p className="absolute bottom-3 start-3 z-[1000] rounded-lg bg-white/95 px-3 py-2 text-xs font-medium text-slate-600 shadow">
          {lang === "ar"
            ? "تعذر تحميل المسار التفصيلي؛ يتم عرض مسار تقريبي."
            : "Detailed route unavailable; showing an approximate path."}
        </p>
      )}
    </div>
  );
}
