import { notFound } from "next/navigation";
import B2BExperience from "@/components/b2b/B2BExperience";
import { nav } from "@/components/b2b/mockData";
import { loadB2bPortalSnapshot } from "@/lib/repositories/b2b.repo";
import { loadProviderPortalSnapshot } from "@/lib/repositories/fleet.repo";

export const dynamic = "force-dynamic";

type Role = "corporate" | "operations";
type Section = (typeof nav.corporate)[number] | (typeof nav.operations)[number];

export default async function B2BPortalSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ portal: string; section: string }>;
  searchParams: Promise<{
    lang?: string | string[];
    org?: string;
    provider?: string;
  }>;
}) {
  const { portal, section } = await params;
  if (portal !== "authority" && portal !== "operations") notFound();

  const role: Role = portal === "operations" ? "operations" : "corporate";
  const sections: readonly string[] = nav[role];
  if (!sections.includes(section)) notFound();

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
      initialSection={section as Section}
      initialRole={role}
      initialLang={lang}
      liveEmployees={liveEmployees}
      liveTrips={liveTrips}
      livePortal={livePortal}
      liveProvider={liveProvider}
      liveProviderTrips={liveProviderTrips}
    />
  );
}
