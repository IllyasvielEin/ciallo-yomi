/**
 * Built-in content rules for sites whose markup has no usable article
 * landmark. In the "main" scope only text inside `include` is translated;
 * `exclude` is never walked into, in any scope. Selectors marked "verify"
 * still need checking against the live site.
 */
export interface SiteContentRule {
  /** Hostnames, matched exactly or as a parent domain ("x.com" matches "mobile.x.com"). */
  readonly hosts: readonly string[]
  /** "main" scope: translate only inside these. */
  readonly include: readonly string[]
  /** Never walk into these, whatever the scope. */
  readonly exclude?: readonly string[]
}

export const SITE_CONTENT_RULES: readonly SiteContentRule[] = [
  {
    hosts: ["x.com", "twitter.com"],
    include: [
      "[data-testid=\"tweetText\"]",
      "[data-testid=\"UserDescription\"]",
      // Long-form articles (verify).
      "[data-testid=\"twitterArticleRichTextView\"]",
      "[data-testid=\"twitter-article-title\"]",
      // Card titles of shared links (verify).
      "[data-testid=\"card.layoutLarge.detail\"]",
    ],
    exclude: [
      "[data-testid=\"User-Name\"]",
      "[role=\"group\"]",
      "[data-testid=\"sidebarColumn\"]",
      "[data-testid=\"primaryColumn\"] [role=\"tablist\"]",
    ],
  },
]
