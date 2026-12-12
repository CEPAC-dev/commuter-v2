import test from "node:test";
import assert from "node:assert/strict";
import { createGoogleMapsNavigationUrl } from "../src/lib/googleMapsNavigation.ts";

test("Google Maps navigation URL targets the station with driving navigation", () => {
  const result = createGoogleMapsNavigationUrl({ lat: 30.0444, lng: 31.2357 });
  assert.ok(result);

  const url = new URL(result);
  assert.equal(url.origin, "https://www.google.com");
  assert.equal(url.pathname, "/maps/dir/");
  assert.equal(url.searchParams.get("api"), "1");
  assert.equal(url.searchParams.get("destination"), "30.0444,31.2357");
  assert.equal(url.searchParams.get("travelmode"), "driving");
  assert.equal(url.searchParams.get("dir_action"), "navigate");
  assert.equal(url.searchParams.has("origin"), false);
});

test("Google Maps navigation URL is unavailable without valid coordinates", () => {
  assert.equal(createGoogleMapsNavigationUrl(null), null);
  assert.equal(
    createGoogleMapsNavigationUrl({ lat: Number.NaN, lng: 31.2357 }),
    null,
  );
});
