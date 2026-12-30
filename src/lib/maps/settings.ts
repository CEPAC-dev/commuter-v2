import "server-only";

import { prisma } from "@/lib/db/prisma";
import {
  defaultMapSettings,
  type MapCanvasStyle,
  type MapProviderName,
  type MapSettings,
  type OsmMapThemeName,
  type StationAssignmentMode,
} from "@/lib/config/mapSettings";
import { CAPITAL_CITY_CODES, type RegionCode } from "@/lib/config/regions";

export async function getMapSettings(
  regionCode: RegionCode,
  cityCode: string,
): Promise<MapSettings> {
  let stored = await prisma.mapSettings.findUnique({
    where: { regionCode_cityCode: { regionCode, cityCode } },
  });
  if (!stored && cityCode === CAPITAL_CITY_CODES[regionCode]) {
    stored = await prisma.mapSettings.findUnique({
      where: { regionCode_cityCode: { regionCode, cityCode: "" } },
    });
  }
  const fallback = defaultMapSettings(regionCode, cityCode);
  return stored
    ? {
        regionCode,
        cityCode,
        provider: (stored.provider as MapProviderName) ?? fallback.provider,
        canvasStyle:
          (stored.canvasStyle as MapCanvasStyle) ?? fallback.canvasStyle,
        osmTheme: (stored.osmTheme as OsmMapThemeName) ?? fallback.osmTheme,
        showStations: stored.showStations ?? fallback.showStations,
        stationAssignmentMode:
          (stored.stationAssignmentMode as StationAssignmentMode) ??
          fallback.stationAssignmentMode,
        directPointZoneIds:
          stored.directPointZoneIds ?? fallback.directPointZoneIds,
        stationZoneIds: stored.stationZoneIds ?? fallback.stationZoneIds,
        showZones: stored.showZones ?? fallback.showZones,
        showZoneLabels: stored.showZoneLabels ?? fallback.showZoneLabels,
        maskOutsideZones: stored.maskOutsideZones ?? fallback.maskOutsideZones,
      }
    : fallback;
}
