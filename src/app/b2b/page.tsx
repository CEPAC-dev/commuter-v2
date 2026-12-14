import B2BExperience from "@/components/b2b/B2BExperience";

export const metadata = { title: "Commuter B2B" };

export default async function B2BPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { lang: rawLang } = await searchParams;
  const lang = rawLang === "en" || (Array.isArray(rawLang) && rawLang[0] === "en")
    ? "en"
    : "ar";

  return (
    <B2BExperience
      initialRole="corporate"
      initialSection="overview"
      initialLang={lang}
    />
  );
}
