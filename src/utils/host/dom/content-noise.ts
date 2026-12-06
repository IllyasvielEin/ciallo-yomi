/**
 * Page noise that carries no landmark tag or role, for the "main"
 * translation scope: boxes beside the article, link bars, controls styled as
 * buttons, short table labels, and short blocks outside a <main> that holds
 * the article. Each rule pairs a cheap name or structure signal with a text
 * or layout signal, so that a box of prose is kept whatever it is called.
 * Text-level metadata (dates, counts) is checked per paragraph by
 * isMetadataText.
 */

import { AUXILIARY_WORDS, CONTROL_WORDS, LAYOUT_UTILITY_WORDS } from "@/utils/constants/content-rules"

const HEADING_TAGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6"])
/** Elements that hold the page itself; no rule here skips them. */
const ROOT_TAGS = new Set(["HTML", "BODY", "MAIN", "ARTICLE"])
/** A box that contains one of these holds the article or its title. */
const LANDMARK_SELECTOR = "main, article, [role='main'], h1"
const MAIN_SELECTOR = "main, [role='main']"

/** A box beside the article holds less prose than this in its paragraphs. */
const MAX_AUXILIARY_PROSE_CHARS = 300
/** A main element holds the article when it has this much paragraph text, and this share of the page's. */
const MIN_MAIN_PROSE_CHARS = 400
const MIN_MAIN_PROSE_SHARE = 0.6
/** Outside the article's main, a block shorter than this without a paragraph this long is page furniture. */
const MAX_OUTSIDE_BLOCK_CHARS = 200
const MIN_OUTSIDE_PARAGRAPH_CHARS = 80
/** A link bar: at least this many links, nearly all of its letters linked, and every link short. */
const MIN_BAR_LINKS = 3
const MIN_BAR_LINK_DENSITY = 0.8
const MAX_BAR_AVERAGE_LINK_CHARS = 16
const MAX_BAR_LINK_CHARS = 32
/** A control or a table label is a few words. */
const MAX_LABEL_WORDS = 4
const MAX_LABEL_CHARS = 32
const MAX_CELL_LABEL_WORDS = 5
const MAX_CELL_LABEL_CHARS = 40
/** A cell at most this wide, in CSS pixels, is a narrow column. Zero means no layout, as in tests. */
const MAX_NARROW_CELL_WIDTH = 200

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/gu
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const CAMEL_BOUNDARY_RE = /([a-z\d])([A-Z])/g
const NON_ALPHANUMERIC_RE = /[^a-z\d]+/

/**
 * The verdicts of one task. The walk asks about each element several times
 * while the page cannot change; a later task, after the page has changed,
 * asks again.
 */
let noiseVerdicts = new WeakMap<Element, boolean>()
let dominantMains = new WeakMap<Document, Element | null>()
let clearScheduled = false

function scheduleClear() {
  if (clearScheduled)
    return
  clearScheduled = true
  queueMicrotask(() => {
    noiseVerdicts = new WeakMap()
    dominantMains = new WeakMap()
    clearScheduled = false
  })
}

function normalizedText(node: Node): string {
  return (node.textContent ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim()
}

function countLettersAndDigits(text: string): number {
  return text.match(LETTER_OR_DIGIT_RE)?.length ?? 0
}

/** Words with a letter or digit, counting each CJK character as half a word. */
export function countWords(text: string): number {
  const cjk = text.match(CJK_RE)?.length ?? 0
  const words = text.replace(CJK_RE, " ").split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length
  return words + Math.ceil(cjk / 2)
}

/** Text that reads as a sentence or more, not a label. */
function isProse(text: string): boolean {
  return countWords(text) >= 12
}

/**
 * The words of an element's class names and id, split at "-", "_" and
 * camelCase humps: "Layout-sidebar" gives "layout" and "sidebar". A class
 * that names a layout utility, such as "align-baseline", gives none.
 */
export function classWords(element: Element): Set<string> {
  const words = new Set<string>()
  for (const name of `${element.getAttribute("class") ?? ""} ${element.id}`.split(/\s+/)) {
    if (!name)
      continue
    const parts = name.replace(CAMEL_BOUNDARY_RE, "$1 $2").toLowerCase().split(NON_ALPHANUMERIC_RE).filter(Boolean)
    if (parts.some(part => LAYOUT_UTILITY_WORDS.has(part)))
      continue
    parts.forEach(part => words.add(part))
  }
  return words
}

function hasWordFrom(words: Set<string>, vocabulary: ReadonlySet<string>): boolean {
  for (const word of words) {
    if (vocabulary.has(word))
      return true
  }
  return false
}

function isInsideParagraph(element: Element): boolean {
  return !!element.parentElement?.closest("p")
}

/** The text in the paragraphs and quotes of `element`, itself included. */
function proseChars(element: Element): number {
  let chars = element.matches("p, blockquote") ? normalizedText(element).length : 0
  for (const paragraph of element.querySelectorAll("p, blockquote"))
    chars += normalizedText(paragraph).length
  return chars
}

function hasParagraphOf(element: Element, minChars: number): boolean {
  if (element.matches("p, blockquote") && normalizedText(element).length >= minChars)
    return true
  for (const paragraph of element.querySelectorAll("p, blockquote")) {
    if (normalizedText(paragraph).length >= minChars)
      return true
  }
  return false
}

/** A link, button, badge or tag styled as a control, with a short label, outside any paragraph. */
function isControlLike(element: HTMLElement, words: Set<string>): boolean {
  if (!hasWordFrom(words, CONTROL_WORDS) || isInsideParagraph(element) || element.querySelector("p, h1, h2, h3, h4, h5, h6, li"))
    return false
  const text = normalizedText(element)
  return text.length <= MAX_LABEL_CHARS && countWords(text) <= MAX_LABEL_WORDS
}

/**
 * A box named as a sidebar, infobox, table of contents, announcement or
 * metadata that holds no prose paragraphs. A heading or paragraph so named
 * is skipped only when it is shorter than a sentence.
 */
function isAuxiliaryBox(element: HTMLElement, words: Set<string>): boolean {
  if (!hasWordFrom(words, AUXILIARY_WORDS) || isInsideParagraph(element) || element.querySelector(LANDMARK_SELECTOR))
    return false
  if (element.tagName === "P" || HEADING_TAGS.has(element.tagName))
    return !isProse(normalizedText(element))
  return proseChars(element) < MAX_AUXILIARY_PROSE_CHARS
}

/**
 * A bar of short links, such as a top navigation, breadcrumbs or a tag
 * list: three or more links that hold nearly all its letters, none of them
 * long. A list of article titles has long links and stays.
 */
function isLinkBar(element: HTMLElement): boolean {
  if (element.tagName === "P" || element.tagName === "A" || HEADING_TAGS.has(element.tagName))
    return false
  const anchors = element.getElementsByTagName("a")
  if (anchors.length < MIN_BAR_LINKS || element.querySelector(LANDMARK_SELECTOR))
    return false

  const linkLengths: number[] = []
  for (const anchor of anchors) {
    const length = countLettersAndDigits(normalizedText(anchor))
    if (length > 0)
      linkLengths.push(length)
  }
  if (linkLengths.length < MIN_BAR_LINKS)
    return false
  const linked = linkLengths.reduce((sum, length) => sum + length, 0)
  const total = countLettersAndDigits(normalizedText(element))
  return total > 0
    && linked / total >= MIN_BAR_LINK_DENSITY
    && linked / linkLengths.length <= MAX_BAR_AVERAGE_LINK_CHARS
    && Math.max(...linkLengths) <= MAX_BAR_LINK_CHARS
}

/**
 * A short label in a table cell: a row header of a key-value table, or a
 * cell of a narrow column next to other cells. A cell with a sentence, a
 * paragraph or a list stays, and so does any cell when there is no layout.
 */
function isTableLabelCell(element: HTMLElement): boolean {
  if (element.tagName !== "TD" && element.tagName !== "TH")
    return false
  const text = normalizedText(element)
  if (!text || text.length > MAX_CELL_LABEL_CHARS || countWords(text) > MAX_CELL_LABEL_WORDS || element.querySelector("p, ul, ol, dl, table, pre"))
    return false
  if (element.tagName === "TH" && element.getAttribute("scope") === "row")
    return true
  if ((element.parentElement?.children.length ?? 0) < 2)
    return false
  // A table with column headers holds data in every column, however narrow.
  const table = element.closest("table")
  if (table && (table.tHead || table.querySelector("th[scope='col']")))
    return false
  // Read the layout last, only for the few cells that got this far.
  const { width } = element.getBoundingClientRect()
  return width > 0 && width <= MAX_NARROW_CELL_WIDTH
}

/** The main element that holds most of the page's paragraph text, if one does. */
function findDominantMain(doc: Document): Element | null {
  if (dominantMains.has(doc))
    return dominantMains.get(doc)!

  let best: Element | null = null
  let bestChars = 0
  for (const candidate of doc.querySelectorAll(MAIN_SELECTOR)) {
    if (candidate.hasAttribute("hidden"))
      continue
    const chars = proseChars(candidate)
    if (chars > bestChars) {
      best = candidate
      bestChars = chars
    }
  }
  // Measure the whole page only for a main that could hold the article.
  const dominant = best && bestChars >= MIN_MAIN_PROSE_CHARS && bestChars >= (doc.body ? proseChars(doc.body) : 0) * MIN_MAIN_PROSE_SHARE ? best : null
  dominantMains.set(doc, dominant)
  return dominant
}

/** Whether `node` is inside `ancestor`, following shadow roots out to their hosts. */
function composedContains(ancestor: Element, node: Node): boolean {
  for (let current: Node | null = node; current; current = current.parentNode ?? (current instanceof ShadowRoot ? current.host : null)) {
    if (current === ancestor)
      return true
  }
  return false
}

/**
 * A short block, without a heading or a prose paragraph, beside a main
 * element that holds the article: an announcement bar, a banner or a widget.
 * Pages without such a main, and the blocks that hold it, are not affected.
 */
function isOutsideDominantMain(element: HTMLElement): boolean {
  const main = findDominantMain(element.ownerDocument)
  if (!main || composedContains(main, element) || element.contains(main))
    return false
  if (HEADING_TAGS.has(element.tagName) || element.querySelector("h1, h2, h3"))
    return false
  return normalizedText(element).length < MAX_OUTSIDE_BLOCK_CHARS && !hasParagraphOf(element, MIN_OUTSIDE_PARAGRAPH_CHARS)
}

/**
 * Whether the "main" scope skips `element` as page noise. The tag, name and
 * link checks come first; text is measured only when they match, and layout
 * is read only for short table cells.
 */
export function isMainScopeNoise(element: HTMLElement): boolean {
  if (ROOT_TAGS.has(element.tagName) || element.getAttribute("role") === "main")
    return false
  const cached = noiseVerdicts.get(element)
  if (cached !== undefined)
    return cached

  const words = classWords(element)
  const noise = isControlLike(element, words)
    || isAuxiliaryBox(element, words)
    || isLinkBar(element)
    || isTableLabelCell(element)
    || isOutsideDominantMain(element)
  noiseVerdicts.set(element, noise)
  scheduleClear()
  return noise
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?"
const TIME_UNIT = "(?:sec(?:ond)?|min(?:ute)?|hour|hr|day|week|month|year|yr)s?"
const DATE_RE = new RegExp([
  // 3 hours ago, 3 years, 1 month ago, an hour ago
  `\\b(?:(?:\\d+|an?)\\s+${TIME_UNIT},?\\s+(?:and\\s+)?)+ago\\b`,
  "\\b(?:just now|yesterday|today)\\b",
  // Oct 12, 2024 / October 12th / 12 Oct 2024 / Oct 2024
  `\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`,
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+\\d{4}\\b`,
  `\\b${MONTH},?\\s+\\d{4}\\b`,
  // 2024-10-12, 2024-10-12T09:30, 10/12/2024, 13:51, 2024年10月12日
  "\\b\\d{4}-\\d{2}-\\d{2}(?:[T\\s]\\d{1,2}:\\d{2}(?::\\d{2})?)?\\b",
  "\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b",
  "\\b\\d{1,2}:\\d{2}(?:\\s*[ap]\\.?m\\.?)?(?=\\s|$|[,.;)])",
  "\\d{4}年\\d{1,2}月(?:\\d{1,2}日)?",
].join("|"), "giu")
const STAT_RE = new RegExp([
  // 120 points, 45 comments, 1.2k stars, 12 branches, 5 min read
  "\\b\\d[\\d,.]*(?:[km]\\+?|\\+)?\\s+(?:points?|pts|comments?|votes?|views?|times|answers?|stars?|forks?|branch(?:es)?|tags?|commits?|repl(?:y|ies)|likes?|shares?|followers?|watchers?|watching|contributors?|releases?|reactions?|upvotes?|subscribers?|members?|min(?:ute)?s?\\s+read)\\b",
  // commit hashes
  "\\b(?=[a-f\\d]*\\d)(?=[a-f\\d]*[a-f])[a-f\\d]{7,40}\\b",
].join("|"), "giu")
const SEPARATOR_RE = /\s[|·•]\s|^[|·•]\s|\s[|·•]$/g
const SENTENCE_END_RE = /[.!?。！？]$/u
const MAX_METADATA_CHARS = 120

/**
 * Text that is only metadata: a date ("Asked 3 years ago", "July 2023"), a
 * count ("Viewed 10k times") or a line of them split by "|", "·" or "•"
 * ("120 points by alice 2 hours ago | 45 comments"). Once the dates, counts
 * and separators are taken out, at most one word, a label such as "Asked",
 * remains, or four on a split line: "Try again today." is a sentence. A
 * sentence never counts.
 */
export function isMetadataText(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim()
  if (!normalized || normalized.length > MAX_METADATA_CHARS)
    return false
  if (SENTENCE_END_RE.test(normalized) && countWords(normalized) >= 6)
    return false
  const separators = normalized.match(SEPARATOR_RE)?.length ?? 0
  const withoutData = normalized.replace(DATE_RE, " ").replace(STAT_RE, " ")
  if (withoutData === normalized)
    return false
  const remaining = countWords(withoutData.replace(SEPARATOR_RE, " ").replace(/[|·•]/g, " "))
  return remaining <= (separators > 0 ? 4 : 1)
}
