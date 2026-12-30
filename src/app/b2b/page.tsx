import B2BExperience from "@/components/b2b/B2BExperience";
import { loadB2bPortalSnapshot } from "@/lib/repositories/b2b.repo";
import { loadProviderPortalSnapshot } from "@/lib/repositories/fleet.repo";

export const metadata = { title: "Commuter B2B" };
export const dynamic = "force-dynamic";

export default async function B2BPage({
  searchParams,
}: {
  searchParams: Promise<{
    lang?: string | string[];
    org?: string;
    provider?: string;
  }>;
}) {
  const {
    lang: rawLang,
    org: orgParam,
    provider: providerParam,
  } = await searchParams;
  const lang =
    rawLang === "en" || (Array.isArray(rawLang) && rawLang[0] === "en")
      ? "en"
      : "ar";

  const [
    { liveEmployees, liveTrips, livePortal },
    { liveProvider, liveProviderTrips },
  ] = await Promise.all([
    loadB2bPortalSnapshot(typeof orgParam === "string" ? orgParam : null),
    loadProviderPortalSnapshot(
      typeof providerParam === "string" ? providerParam : null,
    ),
  ]);

  return (
    <B2BExperience
      initialRole="corporate"
      initialSection="overview"
      initialLang={lang}
      liveEmployees={liveEmployees}
      liveTrips={liveTrips}
      livePortal={livePortal}
      liveProvider={liveProvider}
      liveProviderTrips={liveProviderTrips}
    />
  );
}
