"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { Activity, Car, Flame, Layers3, Pause, Play } from "lucide-react";
import OsmMapCanvas, { type OsmPoint } from "@/components/map/OsmMapCanvas";
import { Button } from "@/components/ui/button";
import { getTripPoints, type B2BLang, type Trip } from "./mockData";

const RIYADH = { lat: 24.7136, lng: 46.6753 };

const demandZones = [
  {
    label: "KAFD",
    labelAr: "كافد",
    point: { lat: 24.7673, lng: 46.6437 },
    count: 42,
    level: "high",
  },
  {
    label: "Al Olaya",
    labelAr: "العليا",
    point: { lat: 24.7116, lng: 46.6743 },
    count: 35,
    level: "high",
  },
  {
    label: "King Abdullah Financial District",
    labelAr: "حي السفارات",
    point: { lat: 24.6851, lng: 46.6264 },
    count: 23,
    level: "medium",
  },
  {
    label: "Al Malqa",
    labelAr: "الملقا",
    point: { lat: 24.8072, lng: 46.6125 },
    count: 16,
    level: "low",
  },
] as const;

const SERVICE_ZONE: [number, number][] = [
  [24.86, 46.54],
  [24.88, 46.73],
  [24.75, 46.82],
  [24.62, 46.76],
  [24.62, 46.6],
  [24.72, 46.53],
];

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    };
    return entities[character] ?? character;
  });
}

function translatedStatus(status: Trip["status"], lang: B2BLang) {
  if (lang === "ar") {
    if (status === "ongoing") return "جارية";
    if (status === "delayed") return "متأخرة";
    if (status === "scheduled") return "مجدولة";
    if (status === "completed") return "مكتملة";
    return "ملغاة";
  }
  return status.charAt(0).toUpperCase() + status.slice(1);
}

interface MapLayers {
  demand: LayerGroup;
  coverage: LayerGroup;
  vehicles: LayerGroup;
}

export default function LiveFleetMap({
  trips,
  lang,
  className = "",
}: {
  trips: Trip[];
  lang: B2BLang;
  className?: string;
}) {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [showDemand, setShowDemand] = useState(true);
  const [showCoverage, setShowCoverage] = useState(true);
  const [showVehicles, setShowVehicles] = useState(true);
  const [paused, setPaused] = useState(false);
  const layersRef = useRef<MapLayers | null>(null);
  const pausedRef = useRef(paused);
  const onReady = useCallback((nextMap: LeafletMap | null) => {
    setMap(nextMap);
  }, []);

  const fleet = useMemo(
    () =>
      trips
        .filter((trip) => trip.vehicle !== "—")
        .map((trip) => ({
          trip,
          ...getTripPoints(trip),
          moving: trip.status === "ongoing" || trip.status === "delayed",
        })),
    [trips],
  );
  const movingCount = fleet.filter((vehicle) => vehicle.moving).length;

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (!map) return;
    let cancelled = false;
    let simulationId: number | undefined;
    let layers: MapLayers | null = null;
    let zoomControl: import("leaflet").Control.Zoom | null = null;

    void import("leaflet").then((leafletModule) => {
      if (cancelled) return;
      const L = leafletModule.default ?? leafletModule;
      const demand = L.layerGroup().addTo(map);
      const coverage = L.layerGroup().addTo(map);
      const vehicleLayer = L.layerGroup().addTo(map);
      layers = { demand, coverage, vehicles: vehicleLayer };
      layersRef.current = layers;

      demandZones.forEach((zone) => {
        const color =
          zone.level === "high"
            ? "#ef476f"
            : zone.level === "medium"
              ? "#f5a623"
              : "#00a98a";
        L.circle([zone.point.lat, zone.point.lng], {
          radius: zone.level === "high" ? 850 : 620,
          color,
          weight: 1,
          opacity: 0.28,
          fillColor: color,
          fillOpacity: 0.13,
        }).addTo(demand);
        L.circle([zone.point.lat, zone.point.lng], {
          radius: zone.level === "high" ? 420 : 290,
          color,
          weight: 0,
          fillColor: color,
          fillOpacity: 0.19,
        }).addTo(demand);
        L.circleMarker([zone.point.lat, zone.point.lng], {
          radius: 5,
          color: "#fff",
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
        })
          .bindTooltip(
            `${lang === "ar" ? zone.labelAr : zone.label}: ${zone.count} ${lang === "ar" ? "طلباً تجريبياً / 30 دقيقة" : "simulated requests / 30 min"}`,
          )
          .addTo(demand);
      });

      L.polygon(SERVICE_ZONE, {
        color: "#087d70",
        weight: 2,
        opacity: 0.75,
        dashArray: "7 7",
        fillColor: "#00c2a8",
        fillOpacity: 0.035,
      })
        .bindTooltip(
          lang === "ar" ? "نطاق التغطية التجريبي" : "Demo service coverage",
        )
        .addTo(coverage);

      const animatedMarkers: {
        marker: import("leaflet").Marker;
        pickup: OsmPoint;
        dropoff: OsmPoint;
      }[] = [];

      fleet.forEach(({ trip, pickup, dropoff, moving }) => {
        const color =
          trip.status === "delayed"
            ? "#f5a623"
            : trip.status === "ongoing"
              ? "#00a98a"
              : "#0b1e3d";
        const route = L.polyline(
          [
            [pickup.lat, pickup.lng],
            [dropoff.lat, dropoff.lng],
          ],
          {
            color,
            weight: moving ? 4 : 2,
            opacity: moving ? 0.75 : 0.32,
            dashArray: moving ? undefined : "5 7",
          },
        ).addTo(vehicleLayer);
        const destination = lang === "ar" ? trip.dropoffAr : trip.dropoff;
        const direction = moving
          ? `${lang === "ar" ? "متجه إلى" : "Heading to"} ${escapeHtml(destination)}`
          : translatedStatus(trip.status, lang);
        const tooltip = `<div style="min-width:160px"><strong>${escapeHtml(trip.vehicle)}</strong><br>${escapeHtml(trip.driver)}<br>${direction}</div>`;
        const icon = L.divIcon({
          className: "",
          html: `<div style="display:grid;place-items:center;width:34px;height:34px;border:3px solid #fff;border-radius:12px;background:${color};box-shadow:0 3px 12px rgba(11,30,61,.35);color:white"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14l1.5-6-2-5h-13l-2 5z"/><path d="M4 11h16M7 17v2m10-2v2"/><circle cx="7.5" cy="17" r="1"/><circle cx="16.5" cy="17" r="1"/></svg></div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });
        const marker = L.marker(
          moving
            ? [pickup.lat, pickup.lng]
            : trip.status === "completed"
              ? [dropoff.lat, dropoff.lng]
              : [pickup.lat, pickup.lng],
          {
            icon,
            title: `${trip.vehicle} — ${trip.driver}`,
            alt: `${trip.vehicle}, ${trip.driver}, ${direction}`,
          },
        )
          .bindTooltip(tooltip, { direction: "top", offset: [0, -16] })
          .addTo(vehicleLayer);
        if (moving) animatedMarkers.push({ marker, pickup, dropoff });
        route.bringToFront();
      });

      const points = fleet.flatMap(({ pickup, dropoff }) => [pickup, dropoff]);
      if (points.length) {
        map.fitBounds(
          points.map((point) => [point.lat, point.lng] as [number, number]),
          { padding: [40, 40], maxZoom: 12 },
        );
      } else {
        map.setView([RIYADH.lat, RIYADH.lng], 12);
      }
      zoomControl = L.control.zoom({
        position: lang === "ar" ? "topleft" : "topright",
      });
      zoomControl.addTo(map);

      let progress = 0;
      simulationId = window.setInterval(() => {
        if (pausedRef.current || animatedMarkers.length === 0) return;
        progress = (progress + 0.018) % 2;
        const position = progress <= 1 ? progress : 2 - progress;
        animatedMarkers.forEach(({ marker, pickup, dropoff }) => {
          marker.setLatLng([
            pickup.lat + (dropoff.lat - pickup.lat) * position,
            pickup.lng + (dropoff.lng - pickup.lng) * position,
          ]);
        });
      }, 900);
    });

    return () => {
      cancelled = true;
      if (simulationId !== undefined) window.clearInterval(simulationId);
      zoomControl?.remove();
      layers?.demand.remove();
      layers?.coverage.remove();
      layers?.vehicles.remove();
      if (layersRef.current === layers) layersRef.current = null;
    };
  }, [fleet, lang, map]);

  useEffect(() => {
    if (!map) return;
    const layers = layersRef.current;
    if (!layers) return;
    const syncLayer = (layer: LayerGroup, visible: boolean) => {
      if (visible && !map.hasLayer(layer)) layer.addTo(map);
      if (!visible && map.hasLayer(layer)) map.removeLayer(layer);
    };
    syncLayer(layers.demand, showDemand);
    syncLayer(layers.coverage, showCoverage);
    syncLayer(layers.vehicles, showVehicles);
  }, [map, showCoverage, showDemand, showVehicles]);

  const labels =
    lang === "ar"
      ? {
          title: "التتبع المباشر للأسطول",
          demo: "محاكاة تجريبية",
          vehicles: "المركبات",
          demand: "الطلب",
          coverage: "التغطية",
          pause: "إيقاف المحاكاة",
          resume: "استئناف المحاكاة",
          moving: "مركبات متحركة",
          updated: "تحديث المحاكاة كل ثانية",
          high: "مرتفع",
          medium: "متوسط",
          low: "منخفض",
        }
      : {
          title: "Live fleet tracking",
          demo: "DEMO SIMULATION",
          vehicles: "Vehicles",
          demand: "Demand",
          coverage: "Coverage",
          pause: "Pause simulation",
          resume: "Resume simulation",
          moving: "moving vehicles",
          updated: "Simulation updates every second",
          high: "High",
          medium: "Medium",
          low: "Low",
        };

  return (
    <section
      className={`order-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:order-2 ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-extrabold">{labels.title}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#fff3d9] px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-[#8a5a00]">
              <Activity size={12} />
              {labels.demo}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {movingCount} {labels.moving} · {labels.updated}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={showVehicles ? "secondary" : "outline"}
            aria-pressed={showVehicles}
            onClick={() => setShowVehicles((visible) => !visible)}
            className="h-9 gap-1.5 rounded-lg px-2.5 text-xs"
          >
            <Car size={15} />
            {labels.vehicles}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showDemand ? "secondary" : "outline"}
            aria-pressed={showDemand}
            onClick={() => setShowDemand((visible) => !visible)}
            className="h-9 gap-1.5 rounded-lg px-2.5 text-xs"
          >
            <Flame size={15} />
            {labels.demand}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={showCoverage ? "secondary" : "outline"}
            aria-pressed={showCoverage}
            onClick={() => setShowCoverage((visible) => !visible)}
            className="h-9 gap-1.5 rounded-lg px-2.5 text-xs"
          >
            <Layers3 size={15} />
            {labels.coverage}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={paused}
            onClick={() => setPaused((value) => !value)}
            className="h-9 gap-1.5 rounded-lg px-2.5 text-xs"
          >
            {paused ? <Play size={15} /> : <Pause size={15} />}
            {paused ? labels.resume : labels.pause}
          </Button>
        </div>
      </header>
      <div className="relative h-[500px] bg-[#e8f0ed]">
        <OsmMapCanvas
          center={RIYADH}
          zoom={11}
          className="absolute inset-0"
          onReady={onReady}
        />
        <div className="pointer-events-none absolute start-3 top-3 z-[10] rounded-xl border border-white/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur">
          <p className="text-xs font-extrabold text-[#0B1E3D]">
            Riyadh · OpenStreetMap
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            {paused ? labels.pause : labels.demo}
          </p>
        </div>
        {showDemand && (
          <div className="pointer-events-none absolute bottom-3 start-3 z-[1000] rounded-xl border border-white/80 bg-white/95 p-3 shadow-lg backdrop-blur">
            <p className="mb-2 text-[10px] font-bold text-slate-700">
              {lang === "ar" ? "مستوى الطلب التجريبي" : "Simulated demand"}
            </p>
            <div className="flex items-center gap-3 text-[10px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <i className="h-2.5 w-2.5 rounded-full bg-[#ef476f]" />
                {labels.high}
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="h-2.5 w-2.5 rounded-full bg-[#f5a623]" />
                {labels.medium}
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="h-2.5 w-2.5 rounded-full bg-[#00a98a]" />
                {labels.low}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
