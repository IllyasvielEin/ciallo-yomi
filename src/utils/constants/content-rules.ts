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
 * Autocomplete and pickers, skipped in every translation scope: translating
 * their options changes what the page submits or matches.
 */
export const FORM_WIDGET_ROLES: ReadonlySet<string> = new Set(["combobox", "listbox", "option", "searchbox", "textbox", "spinbutton", "slider"])
