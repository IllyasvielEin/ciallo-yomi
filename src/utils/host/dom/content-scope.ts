import type { TranslationScope } from "@/types/config/translate"
import type { SiteContentRule } from "@/utils/constants/site-content-rules"
import { SITE_CONTENT_RULES } from "@/utils/constants/site-content-rules"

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
 * match is walked into even if it is outside one.
 *
 * TODO(track-a): implement. Until then nothing is excluded, as before.
 */
export function isExcludedByScope(
  _element: HTMLElement,
  _scope: TranslationScope,
  _rule: SiteContentRule | null = getSiteContentRule(window.location.hostname),
): boolean {
  return false
}
