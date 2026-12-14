import { notFound } from "next/navigation";
import B2BExperience from "@/components/b2b/B2BExperience";
import { nav } from "@/components/b2b/mockData";

const sections = new Set([...nav.corporate, ...nav.operations]);

export default async function B2BSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (!sections.has(section as (typeof nav.corporate)[number])) notFound();
  return <B2BExperience initialSection={section as (typeof nav.corporate)[number]} />;
}
