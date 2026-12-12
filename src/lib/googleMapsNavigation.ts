import type { GeoPoint } from "@/types/geo";

export function createGoogleMapsNavigationUrl(
  destination: Pick<GeoPoint, "lat" | "lng"> | null | undefined,
): string | null {
  if (
    !destination ||
    !Number.isFinite(destination.lat) ||
    !Number.isFinite(destination.lng)
  ) {
    return null;
  }

  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  url.searchParams.set(
    "destination",
    `${destination.lat},${destination.lng}`,
  );
  url.searchParams.set("travelmode", "driving");
  url.searchParams.set("dir_action", "navigate");
  return url.toString();
}
