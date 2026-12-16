import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/appUrl") {
      return {
        url: new URL("../src/lib/appUrl.ts", import.meta.url).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

process.env.APP_URL =
  "https://commuter.example,https://www.commuter.example";
const { default: sitemap } = await import("../src/app/sitemap.ts");

test("sitemap includes pages for both configured APP_URL values", () => {
  const urls = sitemap().map((entry) => entry.url);

  assert.deepEqual(urls, [
    "https://commuter.example",
    "https://commuter.example/faq",
    "https://commuter.example/contact",
    "https://commuter.example/terms",
    "https://commuter.example/privacy",
    "https://www.commuter.example",
    "https://www.commuter.example/faq",
    "https://www.commuter.example/contact",
    "https://www.commuter.example/terms",
    "https://www.commuter.example/privacy",
  ]);
});
