/** The site header's links, in order, and when each one shows as the current page. */

export type NavItem = {
  href: string;
  label: string;
  /** Paths where this link is the current section: the path itself and any page below it. */
  match: readonly string[];
};

export const SITE_NAV: readonly NavItem[] = [
  // The saver's dashboard, and the main circle's live draw.
  { href: "/app", label: "Save", match: ["/app", "/live"] },
  { href: "/circles", label: "Circles", match: ["/circles", "/c"] },
  { href: "/grants", label: "Grants", match: ["/grants"] },
  // Each win links to its draw's verify page.
  { href: "/winners", label: "Winners", match: ["/winners", "/draws"] },
  { href: "/try-to-cheat", label: "Try to cheat", match: ["/try-to-cheat"] },
];

/** `prefix` itself or a page below it: "/c" matches "/c/123" but not "/circles". */
export function pathMatches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Whether `item` is the section of the page at `pathname`. */
export function isNavItemActive(item: NavItem, pathname: string): boolean {
  return item.match.some((prefix) => pathMatches(pathname, prefix));
}
