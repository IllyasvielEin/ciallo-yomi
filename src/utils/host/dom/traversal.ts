import type { Config } from "@/types/config/config"
import type { TranslationScope } from "@/types/config/translate"
import type { TransNode } from "@/types/dom"
import {
  BLOCK_ATTRIBUTE,
  INLINE_ATTRIBUTE,
  PARAGRAPH_ATTRIBUTE,
  WALKED_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { FORCE_BLOCK_TAGS } from "@/utils/constants/dom-rules"
import { getSiteContentRule, isExcludedByScope } from "./content-scope"
import {
  isCustomForceBlockTranslation,
  isDontWalkIntoAndDontTranslateAsChildElement,
  isDontWalkIntoButTranslateAsChildElement,
  isFormulaElement,
  isHTMLElement,
  isShallowBlockHTMLElement,
  isShallowInlineHTMLElement,
  isTextNode,
} from "./filter"
import { formulaText } from "./formula"

const NON_NEWLINE_WHITESPACE_RE = /[^\S\n]/

/**
 * The text of `node` to translate. With `formulas`, each visible formula
 * gives a placeholder and joins the list (see formula.ts); without, formulas
 * give no text.
 */
export function extractTextContent(
  node: TransNode,
  config: Config,
  scope: TranslationScope | null = config.translate.page.scope,
  formulas?: Element[],
): string {
  if (isTextNode(node)) {
    const text = node.textContent ?? ""
    const trimmed = text.trim()
    if (trimmed === "")
      return " "
    const leadingWs = text.slice(0, text.length - text.trimStart().length)
    const trailingWs = text.slice(text.trimEnd().length)
    const hasLeading = NON_NEWLINE_WHITESPACE_RE.test(leadingWs)
    const hasTrailing = NON_NEWLINE_WHITESPACE_RE.test(trailingWs)
    return (hasLeading ? " " : "") + trimmed + (hasTrailing ? " " : "")
  }

  // Handle <br> elements as line breaks
  if (isHTMLElement(node) && node.tagName === "BR") {
    return "\n"
  }

  // We already don't walk and label the element which isDontWalkIntoElement
  // for the parent element we already walk and label, if we have a notranslate element inside this parent element,
  // we should extract the text content of the parent.
  // Historical regression
  // if (isDontWalkIntoButTranslateAsChildElement(node)) {
  //   return ''
  // }

  if (isFormulaElement(node)) {
    return formulaText(node, formulas)
  }

  if (isDontWalkIntoAndDontTranslateAsChildElement(node, scope)) {
    return ""
  }

  const childNodes = [...node.childNodes]
  return childNodes.reduce((text: string, child: Node): string => {
    // TODO: support SVGElement in the future
    if (isTextNode(child) || isHTMLElement(child)) {
      return text + extractTextContent(child, config, scope, formulas)
    }
    return text
  }, "")
}

export function walkAndLabelElement(
  element: HTMLElement,
  walkId: string,
  config: Config,
  scope: TranslationScope | null = config.translate.page.scope,
  rule = getSiteContentRule(window.location.hostname),
): { forceBlock: boolean, isInlineNode: boolean } {
  if (isDontWalkIntoButTranslateAsChildElement(element) || isDontWalkIntoAndDontTranslateAsChildElement(element, scope, rule)) {
    return {
      forceBlock: false,
      isInlineNode: false,
    }
  }

  element.setAttribute(WALKED_ATTRIBUTE, walkId)

  if (element.shadowRoot) {
    for (const child of element.shadowRoot.children) {
      if (isHTMLElement(child)) {
        walkAndLabelElement(child, walkId, config, scope, rule)
      }
    }
  }

  let hasInlineNodeChild = false
  let forceBlock = false
  // A site's include ancestors are traversal paths only. Their own text and
  // their inline children must not cause an enclosing paragraph to absorb them.
  const outsideSiteContent = scope === "main" && rule && !element.closest(rule.include.join(","))

  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent?.trim()) {
        hasInlineNodeChild = true
      }
      continue
    }

    if (isHTMLElement(child)) {
      if (scope && isExcludedByScope(child, scope, rule)) {
        // Translate this part separately if its parent would include the
        // excluded descendant in an HTML translation request.
        forceBlock = true
        continue
      }
      if (isDontWalkIntoButTranslateAsChildElement(child) || isDontWalkIntoAndDontTranslateAsChildElement(child, scope, rule))
        continue
      const result = walkAndLabelElement(child, walkId, config, scope, rule)

      forceBlock = forceBlock || result.forceBlock

      if (result.isInlineNode) {
        hasInlineNodeChild = true
      }
    }
  }

  if (outsideSiteContent) {
    element.removeAttribute(PARAGRAPH_ATTRIBUTE)
    return { forceBlock: false, isInlineNode: false }
  }

  if (hasInlineNodeChild) {
    element.setAttribute(PARAGRAPH_ATTRIBUTE, "")
  }

  // force block will force the current and ancestor elements to be block node
  forceBlock = forceBlock || FORCE_BLOCK_TAGS.has(element.tagName)

  if (element.textContent?.trim() === "" && !forceBlock) {
    return {
      forceBlock: false,
      isInlineNode: false,
    }
  }

  const isInlineNode = isShallowInlineHTMLElement(element)

  if (isShallowBlockHTMLElement(element) || forceBlock || isCustomForceBlockTranslation(element)) {
    element.setAttribute(BLOCK_ATTRIBUTE, "")
  }
  else if (isInlineNode) {
    element.setAttribute(INLINE_ATTRIBUTE, "")
  }

  return {
    forceBlock,
    isInlineNode,
  }
}
