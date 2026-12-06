import type { TranslationScope } from "@/types/config/translate"
import type { SiteContentRule } from "@/utils/constants/site-content-rules"
import { CONTROL_AND_STATUS_ROLES, FORM_WIDGET_ROLES, SKIP_ROLES, SKIP_TAGS } from "@/utils/constants/content-rules"
import { SITE_CONTENT_RULES } from "@/utils/constants/site-content-rules"
import { isMainScopeNoise } from "./content-noise"

/** The built-in rule for a hostname, matched exactly or as a parent domain. */
export function getSiteContentRule(hostname: string, rules: readonly SiteContentRule[] = SITE_CONTENT_RULES): SiteContentRule | null {
  const host = hostname.toLowerCase()
  return rules.find(rule => rule.hosts.some(h => host === h || host.endsWith(`.${h}`))) ?? null
}

/**
 * Whether the walk must not enter `element` under `scope`: page chrome and
 * form widgets in "main" (see constants/content-rules.ts), elements outside
 * every `include` selector of the site's rule in "main", and the rule's
 * `exclude` selectors in any scope. An element that contains an `include`
 * match is walked into even if it is outside one. On a site without a rule,
 * "main" also skips the page noise that content-noise.ts finds.
 */
export function isExcludedByScope(
  element: HTMLElement,
  scope: TranslationScope,
  rule: SiteContentRule | null = getSiteContentRule(window.location.hostname),
): boolean {
  if (rule?.exclude?.length && element.matches(rule.exclude.join(",")))
    return true
  if (scope === "full")
    return false

  const role = element.getAttribute("role") ?? ""
  const skippedTag = SKIP_TAGS.has(element.tagName)
    && (element.tagName !== "HEADER" || !element.closest("article, main"))
  if (skippedTag || SKIP_ROLES.has(role) || CONTROL_AND_STATUS_ROLES.has(role) || FORM_WIDGET_ROLES.has(role) || element.hasAttribute("aria-autocomplete"))
    return true

  if (!rule)
    return isMainScopeNoise(element)
  const selector = rule.include.join(",")
  return !element.closest(selector) && !element.querySelector(selector)
}
