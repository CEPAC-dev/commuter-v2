/**
 * Phase C2 live integration verification against migrated PostgreSQL 16 + PostGIS data.
 * Verifies:
 *   1. Operating cities & regional vehicle catalog (`vehicle_region_configs`)
 *   2. Admin settings, cancellation policy evaluation, map settings, and service zones
 *   3. PostGIS GIST `findNearestStations()` across the 3,687 real migrated stations
 *   4. StationDataset & StationSuggestion DTO compatibility mapping
 */

import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db/prisma";
import { findNearestStations } from "../../src/lib/db/spatial";
import { getAdminSettings } from "../../src/lib/cancellationPolicy";
import { evaluateTripCancellation } from "../../src/lib/passengerCancellationPolicy";
import {
  listVehiclesWithConfigs,
  mapStationDatasetToDto,
  mapStationSuggestionToDto,
} from "../../src/lib/repositories/catalog.repo";
import { mapOperatingCityToDto } from "../../src/lib/mappers/dto";

async function main() {
  // 1. Operating cities
  const cities = await prisma.operatingCity.findMany();
  assert.ok(cities.length >= 3, `Expected >= 3 operating cities, got ${cities.length}`);
  const cairo = cities.find((c) => c.regionCode === "EGY" && c.cityCode === "cairo");
  assert.ok(cairo, "Expected Cairo operating city");
  const cairoDto = mapOperatingCityToDto(cairo);
  assert.equal(cairoDto.cityCode, "cairo");
  assert.ok(typeof cairoDto.mapCenter.lat === "number");

  // 2. Vehicles + normalized VehicleRegionConfig child rows
  const vehicles = await listVehiclesWithConfigs();
  assert.equal(vehicles.length, 7, `Expected 7 migrated vehicles, got ${vehicles.length}`);
  assert.ok(
    vehicles.every((v) => Array.isArray(v.regionConfigs) && v.regionConfigs.length > 0),
    "Every vehicle must have normalized regionConfigs",
  );

  // 3. AdminSettings & passenger cancellation evaluation
  const settings = await getAdminSettings();
  assert.ok(settings.walletReserveAmount >= 0);
  assert.ok(settings.cancellationTiers.length > 0);
  const evalRes = await evaluateTripCancellation("2027-01-10", 200, new Date("2027-01-01T10:00:00Z"));
  assert.equal(evalRes.allowed, true);
  assert.ok(evalRes.refundAmount > 0);

  // 4. Live PostGIS GIST proximity search on the 3,687 migrated stations
  const sampleStation = await prisma.station.findFirst({
    where: { regionCode: "EGY", cityCode: "cairo", active: true },
  });
  assert.ok(sampleStation, "Expected active Cairo stations");
  const nearby = await findNearestStations({
    lat: sampleStation.lat,
    lng: sampleStation.lng,
    regionCode: "EGY",
    cityCode: "cairo",
    radiusMeters: 2500,
    limit: 5,
  });
  assert.ok(nearby.length >= 1, "PostGIS findNearestStations must find real Cairo stations");
  assert.equal(nearby[0].objectId, sampleStation.objectId);
  assert.ok(nearby[0].distanceMeters < 1, "Exact station coordinate should be ~0m away");

  // 5. StationDataset & StationSuggestion DTO mappers
  const ds = await prisma.stationDataset.findFirst();
  assert.ok(ds, "Expected migrated station_datasets");
  const dsDto = mapStationDatasetToDto(ds);
  assert.equal(dsDto._id, ds.id);
  assert.ok(typeof dsDto.file.storageKey === "string");

  const sugg = await prisma.stationSuggestion.findFirst();
  assert.ok(sugg, "Expected migrated station_suggestions");
  const suggDto = mapStationSuggestionToDto(sugg);
  assert.equal(suggDto._id, sugg.id);
  assert.ok(typeof suggDto.requester.name === "string");

  console.log(
    JSON.stringify({
      ok: true,
      operatingCities: cities.length,
      vehicles: vehicles.length,
      nearestStationsFoundWithin2500m: nearby.length,
      closestStationName: nearby[0].name,
      datasetVersionSample: dsDto.version,
      suggestionNumberSample: suggDto.requestNumber,
    }),
  );
  console.log("PHASE_C2_POSTGRES_POSTGIS_VERIFIED_OK");
}

main()
  .catch((err) => {
    console.error("Phase C2 verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
