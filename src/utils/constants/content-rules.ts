/**
 * What a reader skips on a page, shared by the article finder
 * (utils/content/article.ts) and the "main" translation scope
 * (utils/host/dom/content-scope.ts), so both agree on what page chrome is.
 */

/** Elements that never hold article text: code, media, chrome and form controls. */
export const SKIP_TAGS: ReadonlySet<string> = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "OBJECT", "VIDEO", "AUDIO", "NAV", "HEADER", "FOOTER", "ASIDE", "FORM", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "MENU", "DIALOG"])

/** ARIA landmark and widget roles of page chrome. */
export const SKIP_ROLES: ReadonlySet<string> = new Set(["navigation", "banner", "contentinfo", "complementary", "search", "menu", "menubar", "dialog", "toolbar", "tablist"])

/**
 * Control and status roles skipped in the main scope only. The page summary
 * keeps them: an alert in an article, such as an install note, is context.
 */
export const CONTROL_AND_STATUS_ROLES: ReadonlySet<string> = new Set(["button", "switch", "tooltip", "status", "alert"])

/**
 * Autocomplete and pickers skipped in the main scope: translating
 * their options changes what the page submits or matches.
 */
export const FORM_WIDGET_ROLES: ReadonlySet<string> = new Set(["combobox", "listbox", "option", "searchbox", "textbox", "spinbutton", "slider"])

/**
 * Class and id words of boxes beside the article: sidebars, infoboxes,
 * tables of contents, announcement bars, bylines, footers and other
 * metadata. In the "main" scope a box named with one of them is skipped
 * unless it holds paragraphs of prose (utils/host/dom/content-noise.ts).
 */
export const AUXILIARY_WORDS: ReadonlySet<string> = new Set(["sidebar", "infobox", "navbox", "toc", "announcement", "announcements", "breadcrumb", "breadcrumbs", "byline", "meta", "metadata", "subtext", "baseline", "deck", "kicker", "eyebrow", "dateline", "footer"])

/** Class and id words of controls styled as buttons, badges or tags. */
export const CONTROL_WORDS: ReadonlySet<string> = new Set(["btn", "button", "badge", "pill", "chip", "tag", "tags"])

/**
 * Words of layout utility classes, such as "align-baseline" or
 * "ltx_align_baseline": a class with one of them names a layout, not a box.
 */
export const LAYOUT_UTILITY_WORDS: ReadonlySet<string> = new Set(["align", "valign", "va", "items", "self", "justify", "place"])
