import type { Config } from "@/types/config/config"
import type { TranslationScope } from "@/types/config/translate"
import {
  BLOCK_ATTRIBUTE,
  CONTENT_WRAPPER_CLASS,
  PARAGRAPH_ATTRIBUTE,
  WALKED_ATTRIBUTE,
} from "../../../constants/dom-labels"
import { isExcludedByScope } from "../../dom/content-scope"
import { isBlockTransNode, isHTMLElement, isTextNode, isTransNode } from "../../dom/filter"
import { isFlexContainer } from "../ui/translation-utils"
import { translateNodes } from "./translation-modes"

/**
 * Translates the walked element and its walked descendants. After `signal`
 * aborts, the translation no longer changes the page. With
 * `deferParagraph`, the descendant paragraphs that would be translated on
 * their own are handed to it instead, so that each waits for its own turn.
 */
export async function translateWalkedElement(
  element: HTMLElement,
  walkId: string,
  config: Config,
  toggle: boolean = false,
  signal?: AbortSignal,
  scope: TranslationScope | null = config.translate.page.scope,
  deferParagraph?: (paragraph: HTMLElement) => void,
): Promise<void> {
  if (signal?.aborted)
    return

  // if the walkId is not the same, return
  if (element.getAttribute(WALKED_ATTRIBUTE) !== walkId)
    return

  const promises: Promise<void>[] = []
  const translateChild = (child: HTMLElement) => {
    if (deferParagraph && child.hasAttribute(PARAGRAPH_ATTRIBUTE) && child.getAttribute(WALKED_ATTRIBUTE) === walkId)
      deferParagraph(child)
    else
      promises.push(translateWalkedElement(child, walkId, config, toggle, signal, scope, deferParagraph))
  }

  if (element.hasAttribute(PARAGRAPH_ATTRIBUTE)) {
    let hasBlockNodeChild = false

    for (const child of element.childNodes) {
      if (isHTMLElement(child) && child.getAttribute(WALKED_ATTRIBUTE) === walkId && child.hasAttribute(BLOCK_ATTRIBUTE)) {
        hasBlockNodeChild = true
        break
      }
    }

    const isFlexParent = isFlexContainer(element)

    if (!hasBlockNodeChild) {
      if (toggle || !element.querySelector(`.${CONTENT_WRAPPER_CLASS}`))
        promises.push(translateNodes([element], walkId, toggle, config, false, signal, scope))
    }
    else {
      // prevent children change during iteration
      const children = [...element.childNodes]
      let consecutiveInlineNodes: ChildNode[] = []
      const translateInlineGroup = () => {
        const hasWrapper = consecutiveInlineNodes.some(node => isHTMLElement(node)
          && (node.classList.contains(CONTENT_WRAPPER_CLASS) || node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)))
        if (consecutiveInlineNodes.length && (toggle || !hasWrapper))
          promises.push(translateNodes(consecutiveInlineNodes, walkId, toggle, config, !isFlexParent, signal, scope))
        consecutiveInlineNodes = []
      }
      for (const child of children) {
        if (scope && isHTMLElement(child) && isExcludedByScope(child, scope)) {
          continue
        }
        if (isTransNode(child) && isBlockTransNode(child) && !isTextNode(child) && child.getAttribute(WALKED_ATTRIBUTE) === walkId) {
          translateInlineGroup()
          translateChild(child)
        }
        else {
          consecutiveInlineNodes.push(child)
        }
      }

      translateInlineGroup()
    }
  }
  else {
    for (const child of element.childNodes) {
      if (isHTMLElement(child)) {
        translateChild(child)
      }
    }
    if (element.shadowRoot) {
      for (const child of element.shadowRoot.children) {
        if (isHTMLElement(child)) {
          translateChild(child)
        }
      }
    }
  }
  // This simultaneously ensures that when concurrent translation
  // and external await call this function, all translations are completed
  await Promise.all(promises)
}
