import type { PageTranslationManager } from "./page-translation"
import { getLocalConfig } from "@/utils/config/storage"
import { CONTENT_WRAPPER_CLASS, PARAGRAPH_ATTRIBUTE, REACT_SHADOW_HOST_CLASS } from "@/utils/constants/dom-labels"
import { hasNoWalkAncestor, isDontWalkIntoAndDontTranslateAsChildElement, isDontWalkIntoButTranslateAsChildElement, isHTMLElement, isShallowInlineHTMLElement } from "@/utils/host/dom/filter"
import { eventMatchesHotkey, isEditableTarget } from "@/utils/hotkeys"
import { logger } from "@/utils/logger"

/**
 * The paragraph a hover shortcut acts on: the nearest ancestor of `target`
 * (inclusive) that the walk would treat as one paragraph, skipping
 * translated wrappers, editable fields and Ciallo Yomi's own UI. Null when
 * the pointer is over nothing translatable.
 */
export function findHoverParagraph(target: Element | null): HTMLElement | null {
  if (!target?.isConnected || isEditableTarget(target) || target.closest(`.${REACT_SHADOW_HOST_CLASS}, [data-jiandao-host-toast]`))
    return null

  let paragraph: HTMLElement | null = null
  const wrapper = target.closest(`.${CONTENT_WRAPPER_CLASS}`)
  const start = wrapper ? wrapper.parentElement : target
  for (let element = start; element && element !== target.ownerDocument.documentElement; element = element.parentElement) {
    if (!isHTMLElement(element) || isDontWalkIntoAndDontTranslateAsChildElement(element, null))
      return null
    if (isDontWalkIntoButTranslateAsChildElement(element))
      continue
    const hasInlineChild = [...element.childNodes].some(child => (
      child.nodeType === Node.TEXT_NODE
        ? child.textContent?.trim()
        : isHTMLElement(child)
          && !isDontWalkIntoButTranslateAsChildElement(child)
          && !isDontWalkIntoAndDontTranslateAsChildElement(child, null)
          && isShallowInlineHTMLElement(child)
    ))
    const hasBlockParagraph = [...element.children].some(child => isHTMLElement(child)
      && child.textContent?.trim()
      && !child.classList.contains(CONTENT_WRAPPER_CLASS)
      && !isShallowInlineHTMLElement(child)
      && !isDontWalkIntoAndDontTranslateAsChildElement(child, null)
      && !isDontWalkIntoButTranslateAsChildElement(child))
    if (hasBlockParagraph)
      break
    if (hasInlineChild || element.hasAttribute(PARAGRAPH_ATTRIBUTE))
      paragraph = element
    if (!isShallowInlineHTMLElement(element))
      break
  }
  return paragraph && !hasNoWalkAncestor(paragraph, null) ? paragraph : null
}

/**
 * Tracks the element under the pointer and, on the configured hover
 * shortcut, toggles the translation of its paragraph through
 * `manager.toggleParagraphTranslation`. Typing into a field never triggers
 * it, a matched press does not reach the page, and an empty shortcut binds
 * nothing. Returns the function that removes the listeners.
 */
export async function bindHoverTranslationShortcut(
  manager: PageTranslationManager,
  target: Document = document,
): Promise<() => void> {
  const shortcut = (await getLocalConfig())?.translate.hover.shortcut
  if (!shortcut)
    return () => {}

  let hovered: Element | null = null
  const trackPointer = (event: MouseEvent) => {
    const element = event.composedPath()[0]
    hovered = element instanceof Element ? element : null
  }
  const clearPointer = (event: PointerEvent) => {
    if (!event.relatedTarget)
      hovered = null
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || isEditableTarget(event.composedPath()[0]) || !eventMatchesHotkey(event, shortcut))
      return
    event.preventDefault()
    event.stopPropagation()
    if (hovered)
      void manager.toggleParagraphTranslation(hovered).catch(error => logger.error("Failed to toggle paragraph translation", error))
  }
  target.addEventListener("pointerover", trackPointer, true)
  target.addEventListener("pointerout", clearPointer, true)
  target.addEventListener("mousemove", trackPointer, true)
  target.addEventListener("keydown", onKeyDown, true)
  return () => {
    target.removeEventListener("pointerover", trackPointer, true)
    target.removeEventListener("pointerout", clearPointer, true)
    target.removeEventListener("mousemove", trackPointer, true)
    target.removeEventListener("keydown", onKeyDown, true)
  }
}
