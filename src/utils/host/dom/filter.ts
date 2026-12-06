import type { TranslationScope } from "@/types/config/translate"
import type { TransNode } from "@/types/dom"
import type { SiteContentRule } from "@/utils/constants/site-content-rules"
import {
  BLOCK_ATTRIBUTE,
  BLOCK_CONTENT_CLASS,
  CONTENT_WRAPPER_CLASS,
  INLINE_ATTRIBUTE,
  INLINE_CONTENT_CLASS,
  NOTRANSLATE_CLASS,
} from "@/utils/constants/dom-labels"
import { CUSTOM_DONT_WALK_INTO_ELEMENT_SELECTOR_MAP, CUSTOM_FORCE_BLOCK_TRANSLATION_SELECTOR_MAP, DONT_WALK_AND_TRANSLATE_TAGS, DONT_WALK_BUT_TRANSLATE_TAGS, FORCE_BLOCK_TAGS, FORMULA_SELECTOR, VISUALLY_HIDDEN_CLASSES } from "@/utils/constants/dom-rules"
import { getSiteContentRule, isExcludedByScope } from "./content-scope"

export function isEditable(element: HTMLElement): boolean {
  const tag = element.tagName
  if (tag === "INPUT" || tag === "TEXTAREA")
    return true
  if (element.isContentEditable)
    return true
  return false
}

// shallow means only check the node itself, not the children
// if a shallow inline node has children are block node, then it's block node rather than inline node
export function isShallowInlineTransNode(node: Node): boolean {
  if (isTextNode(node) && node.textContent?.trim()) {
    return true
  }
  else if (isHTMLElement(node)) {
    return isShallowInlineHTMLElement(node)
  }
  return false
}

// treat large floating letter on some news websites as inline node
// for example: https://www.economist.com/business/2025/08/21/china-is-quietly-upstaging-america-with-its-open-models
function isLargeInitialFloatingLetter(element: HTMLElement, computedStyle: CSSStyleDeclaration): boolean {
  return computedStyle.float === "left" && !!element.nextSibling && isShallowInlineTransNode(element.nextSibling)
}

function isInlineDisplay(display: string): boolean {
  const normalizedDisplay = display.trim().toLowerCase()

  if (!normalizedDisplay) {
    return false
  }

  if (normalizedDisplay === "contents") {
    return true
  }

  if (normalizedDisplay.startsWith("inline")) {
    return true
  }

  return [
    "ruby",
    "ruby-base",
    "ruby-text",
    "ruby-base-container",
    "ruby-text-container",
  ].includes(normalizedDisplay)
}

export function isShallowInlineHTMLElement(element: HTMLElement): boolean {
  // to prevent too many inline nodes that make <body> as a paragraph node
  if (!element.textContent?.trim()) {
    return false
  }

  if (FORCE_BLOCK_TAGS.has(element.tagName)) {
    return false
  }

  const computedStyle = window.getComputedStyle(element)

  if (isLargeInitialFloatingLetter(element, computedStyle)) {
    return true
  }

  return isInlineDisplay(computedStyle.display)
}

// Note: !(inline node) != block node because of `notranslate` class and all cases not in the if else block
export function isShallowBlockTransNode(node: Node): boolean {
  if (isTextNode(node)) {
    return false
  }
  else if (isHTMLElement(node)) {
    return isShallowBlockHTMLElement(node)
  }
  return false
}

export function isShallowBlockHTMLElement(element: HTMLElement): boolean {
  if (FORCE_BLOCK_TAGS.has(element.tagName)) {
    return true
  }

  const computedStyle = window.getComputedStyle(element)

  if (isLargeInitialFloatingLetter(element, computedStyle)) {
    return false
  }

  return !isInlineDisplay(computedStyle.display)
}

export function isCustomDontWalkIntoElement(element: HTMLElement): boolean {
  const dontWalkIntoElementSelectorList = CUSTOM_DONT_WALK_INTO_ELEMENT_SELECTOR_MAP[window.location.hostname] ?? []

  const dontWalkSelector = dontWalkIntoElementSelectorList.join(",")

  if (!dontWalkSelector)
    return false

  return element.matches(dontWalkSelector)
}

export function isCustomForceBlockTranslation(element: HTMLElement): boolean {
  const forceBlockSelectorList = CUSTOM_FORCE_BLOCK_TRANSLATION_SELECTOR_MAP[window.location.hostname] ?? []

  const forceBlockSelector = forceBlockSelectorList.join(",")

  if (!forceBlockSelector)
    return false

  return element.matches(forceBlockSelector)
}

export function isDontWalkIntoButTranslateAsChildElement(element: HTMLElement): boolean {
  const dontWalkClass = element.classList.contains(NOTRANSLATE_CLASS)

  const dontWalkTag = DONT_WALK_BUT_TRANSLATE_TAGS.has(element.tagName)

  // Historical regression
  // const dontWalkAttr = element.getAttribute('translate') === 'no'

  return dontWalkClass || dontWalkTag
}

/** A clip that leaves at most one pixel: rect(0 0 0 0), rect(1px, 1px, 1px, 1px) and the like. */
const TINY_CLIP_RE = /^rect\(\s*[01](?:px)?(?:[\s,]+[01](?:px)?){3}\s*\)$/
const HALF_INSET_RE = /^inset\(\s*50%/

/**
 * Text kept in the page for screen readers only: the common "sr-only"
 * patterns of a one-pixel clip, a 50% inset clip path, or a box of at most
 * one pixel that hides its overflow. The class and tag names catch the same
 * pattern where no style sheet applies, such as in tests.
 */
export function isVisuallyHidden(element: Element, style: CSSStyleDeclaration = window.getComputedStyle(element)): boolean {
  if (TINY_CLIP_RE.test(style.clip.trim()) && (style.position === "absolute" || style.position === "fixed"))
    return true
  if (HALF_INSET_RE.test(style.clipPath.trim()))
    return true
  if (Number.parseFloat(style.width) <= 1 && Number.parseFloat(style.height) <= 1 && /hidden|clip/.test(style.overflow))
    return true
  return VISUALLY_HIDDEN_CLASSES.some(cls => element.classList.contains(cls))
    || element.tagName.toLowerCase().includes("screen-reader")
}

/** Elements a reader cannot see: hidden by attribute, by display or visibility, or visually hidden. */
export function isHiddenElement(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true")
    return true
  const style = window.getComputedStyle(element)
  return style.display === "none" || style.visibility === "hidden" || isVisuallyHidden(element, style)
}

/** Math, rendered or not: MathML and the containers of KaTeX, MathJax and LaTeXML. */
export function isFormulaElement(element: Element): boolean {
  return element.matches(FORMULA_SELECTOR)
}

export function isDontWalkIntoAndDontTranslateAsChildElement(
  element: HTMLElement,
  scope: TranslationScope | null = "full",
  rule?: SiteContentRule | null,
): boolean {
  if (DONT_WALK_AND_TRANSLATE_TAGS.has(element.tagName) || isFormulaElement(element) || isCustomDontWalkIntoElement(element) || isHiddenElement(element))
    return true

  return !!scope && isExcludedByScope(element, scope, rule)
}

export function isInlineTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return true
  }
  return node.hasAttribute(INLINE_ATTRIBUTE)
}

export function isBlockTransNode(node: TransNode): boolean {
  if (isTextNode(node)) {
    return false
  }
  return node.hasAttribute(BLOCK_ATTRIBUTE)
}

/**
 * More reliable check for HTML elements that works across different contexts (iframe, shadow DOM)
 * avoid using instanceof HTMLElement
 * @param node - The node to check
 * @returns Whether the node is an HTML element
 */
export function isHTMLElement(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE
    && node.nodeName !== undefined
    && "tagName" in node
    && "getAttribute" in node
    && "setAttribute" in node
}

export function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE
}

/**
 * More reliable check for Text nodes that works across different contexts
 * avoid using instanceof Text
 * @param node - The node to check
 * @returns Whether the node is a Text node
 */
export function isTextNode(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE
    && "textContent" in node
    && "data" in node
}

export function isTransNode(node: Node): node is TransNode {
  return isHTMLElement(node) || isTextNode(node)
}

export function isIFrameElement(node: Node): node is HTMLIFrameElement {
  return node.nodeType === Node.ELEMENT_NODE
    && node.nodeName === "IFRAME"
}

export function isTranslatedWrapperNode(node: Node) {
  return isHTMLElement(node) && node.classList.contains(CONTENT_WRAPPER_CLASS)
}

/**
 * Check if a node is translated content (block or inline)
 */
export function isTranslatedContentNode(node: Node): boolean {
  return isHTMLElement(node) && (node.classList.contains(BLOCK_CONTENT_CLASS) || node.classList.contains(INLINE_CONTENT_CLASS))
}

/** The parent element, or the host when `element` is at the top of a shadow root. */
function parentOrShadowHost(element: HTMLElement): HTMLElement | null {
  const parent = element.parentElement ?? (element.parentNode instanceof ShadowRoot ? element.parentNode.host : null)
  return parent && isHTMLElement(parent) ? parent : null
}

/**
 * Check if an element has an ancestor that should not be walked into,
 * following shadow roots out to their hosts
 */
export function hasNoWalkAncestor(element: HTMLElement, scope: TranslationScope | null = "full"): boolean {
  const rule = getSiteContentRule(window.location.hostname)
  for (let current = parentOrShadowHost(element); current; current = parentOrShadowHost(current)) {
    if (isDontWalkIntoButTranslateAsChildElement(current) || isDontWalkIntoAndDontTranslateAsChildElement(current, scope, rule)) {
      return true
    }
  }
  return false
}
