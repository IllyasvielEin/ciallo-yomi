import { MARK_ATTRIBUTES } from "../../../constants/dom-labels"

// State management for translation operations

/** One translation of some nodes: the walk it belongs to, and the signal that ends it. */
export interface TranslationAttempt {
  walkId: string
  signal?: AbortSignal
}

/**
 * The attempt that is translating each node. An attempt skips the nodes that
 * a live attempt of its walk is already translating. A later walk, or an
 * attempt after an aborted one, translates them again: the earlier attempt no
 * longer changes the page.
 */
const translatingNodes = new WeakMap<ChildNode, TranslationAttempt>()

export function isTranslatingInWalk(nodes: ChildNode[], walkId: string): boolean {
  return nodes.every((node) => {
    const attempt = translatingNodes.get(node)
    return attempt?.walkId === walkId && !attempt.signal?.aborted
  })
}

export function markTranslating(nodes: ChildNode[], attempt: TranslationAttempt): void {
  nodes.forEach(node => translatingNodes.set(node, attempt))
}

/** Unmarks the nodes that this attempt is translating, and keeps the marks of a later one. */
export function unmarkTranslating(nodes: ChildNode[], attempt: TranslationAttempt): void {
  nodes.forEach((node) => {
    if (translatingNodes.get(node) === attempt)
      translatingNodes.delete(node)
  })
}

/**
 * The original nodes that a translation-only wrapper replaced. Restoring puts
 * these same nodes back, so that they keep their listeners and their place.
 */
export const originalNodesMap = new WeakMap<HTMLElement, ChildNode[]>()

// Pre-compiled regex for better performance - removes all mark attributes
export const MARK_ATTRIBUTES_REGEX = new RegExp(`\\s*(?:${[...MARK_ATTRIBUTES].join("|")})(?:=['""][^'"]*['""]|=[^\\s>]*)?`, "g")
