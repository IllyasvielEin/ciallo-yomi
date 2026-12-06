import type { PageTranslationManager } from "./page-translation"

/**
 * The paragraph a hover shortcut acts on: the nearest ancestor of `target`
 * (inclusive) that the walk would treat as one paragraph, skipping
 * translated wrappers, editable fields and Ciallo Yomi's own UI. Null when
 * the pointer is over nothing translatable.
 *
 * TODO(track-a): implement.
 */
export function findHoverParagraph(_target: Element | null): HTMLElement | null {
  return null
}

/**
 * Tracks the element under the pointer and, on the configured hover
 * shortcut, toggles the translation of its paragraph through
 * `manager.toggleParagraphTranslation`. Typing into a field never triggers
 * it, a matched press does not reach the page, and an empty shortcut binds
 * nothing. Returns the function that removes the listeners.
 *
 * TODO(track-a): implement and call from runtime.ts next to
 * bindTranslationShortcutKey; rebind when translate.hover.shortcut changes.
 */
export async function bindHoverTranslationShortcut(
  _manager: PageTranslationManager,
  _target: Document = document,
): Promise<() => void> {
  return () => {}
}
