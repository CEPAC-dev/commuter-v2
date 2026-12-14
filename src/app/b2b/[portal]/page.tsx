import { notFound } from "next/navigation";
import B2BExperience from "@/components/b2b/B2BExperience";
import { nav } from "@/components/b2b/mockData";

const sections = new Set([...nav.corporate, ...nav.operations]);

export default async function B2BSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ portal: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { portal } = await params;
  const isPortal = portal === "authority" || portal === "operations";
  const section = isPortal ? "overview" : portal;
  if (!sections.has(section as (typeof nav.corporate)[number])) notFound();
  const { lang: rawLang } = await searchParams;
  const lang = rawLang === "en" || (Array.isArray(rawLang) && rawLang[0] === "en")
    ? "en"
    : "ar";
  const role: "corporate" | "operations" = isPortal
    ? portal === "operations"
      ? "operations"
      : "corporate"
    : (nav.operations as readonly string[]).includes(section) &&
        !(nav.corporate as readonly string[]).includes(section)
      ? "operations"
      : "corporate";

  return (
    <B2BExperience
      initialSection={section as (typeof nav.corporate)[number]}
      initialRole={role}
      initialLang={lang}
    />
  );
}
