import { notFound, redirect } from "next/navigation";
import { NAVIGATION_CATEGORIES } from "@/app/components/navigation/nav-config";

type CategoryRouteProps = {
  params: Promise<{ department: string; subcategory: string }>;
};

/**
 * Navigation currently advertises line-level links, while the approved
 * catalogue contract only classifies products by department. Resolve those
 * links to the real department filter until product-level classification is
 * backed by approved catalogue data.
 */
export default async function CategoryRoute({ params }: CategoryRouteProps) {
  const { department, subcategory } = await params;
  const category = NAVIGATION_CATEGORIES.find((item) => item.id === department);
  const isKnownLine = category?.items.some(
    (item) => new URL(item.href, "https://store.invalid").pathname.split("/").at(-1) === subcategory,
  );

  if (!category || !isKnownLine) notFound();

  redirect(`/?department=${encodeURIComponent(category.id)}#catalogue`);
}
