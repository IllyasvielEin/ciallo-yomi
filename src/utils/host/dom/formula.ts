import { FORMULA_SELECTOR } from "@/utils/constants/dom-rules"
import { isFormulaElement, isHiddenElement } from "./filter"

/**
 * Formulas in a translated paragraph. The text sent for translation holds a
 * placeholder for each visible formula, so that the translation keeps its
 * place; the translation then shows a copy of the formula there. The
 * formula in the page is never changed or moved.
 */

const PLACEHOLDER_SPLIT_RE = /⟦\s*(\d+)\s*⟧/
const PLACEHOLDER_RE = /⟦\s*\d+\s*⟧/g
const XHTML_NAMESPACE = "http://www.w3.org/1999/xhtml"

export function formulaPlaceholder(index: number): string {
  return `⟦${index}⟧`
}

/** The text without its formula placeholders, for the checks that read the words of a paragraph. */
export function withoutFormulaPlaceholders(text: string): string {
  return text.replace(PLACEHOLDER_RE, " ")
}

/**
 * The placeholder for `formula`, which joins `formulas`. A hidden formula
 * container, such as the MathJax preview after rendering, and any formula
 * when no list collects them, give no text. A MathML element is hidden only
 * through its ancestors, which the walk does not enter.
 */
export function formulaText(formula: Element, formulas?: Element[]): string {
  if (!formulas || (formula.namespaceURI === XHTML_NAMESPACE && isHiddenElement(formula as HTMLElement)))
    return ""
  formulas.push(formula)
  return formulaPlaceholder(formulas.length - 1)
}

/** The formulas in `root` that are not inside another formula. */
function outermostFormulas(root: Element): Element[] {
  return [...root.querySelectorAll(FORMULA_SELECTOR)].filter((formula) => {
    const outer = formula.parentElement?.closest(FORMULA_SELECTOR)
    return !outer || !root.contains(outer)
  })
}

/** The HTML of `element` with a placeholder for each formula in it, which joins `formulas`. */
export function outerHTMLWithFormulaPlaceholders(element: Element, formulas: Element[]): string {
  if (isFormulaElement(element))
    return formulaText(element, formulas)
  const originals = outermostFormulas(element)
  if (originals.length === 0)
    return element.outerHTML
  const copy = element.cloneNode(true) as Element
  const copies = outermostFormulas(copy)
  originals.forEach((original, index) => copies[index]?.replaceWith(formulaText(original, formulas)))
  return copy.outerHTML
}

const LOCAL_URL_REF_RE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g
let copyCount = 0

/**
 * A copy of `formula` that does not take the ids, and with them the links,
 * of the formula in the page. An id that the formula itself refers to, such
 * as a glyph in the <defs> of a MathJax SVG that a <use> draws, gets a new
 * name in the copy, and so do the references to it: the copy keeps drawing
 * after the formula leaves the page. References to ids outside the formula,
 * such as the MathJax global font cache, stay as they are.
 */
function copyOfFormula(formula: Element): Element {
  const copy = formula.cloneNode(true) as Element
  const elements = [copy, ...copy.querySelectorAll("*")]
  const ownIds = new Map<string, Element>()
  for (const element of elements) {
    if (element.id) {
      ownIds.set(element.id, element)
      element.removeAttribute("id")
    }
  }
  if (ownIds.size === 0)
    return copy

  const suffix = `-ciallo-copy-${++copyCount}`
  const renamed = (id: string): string | null => {
    const target = ownIds.get(id)
    if (!target)
      return null
    target.id = id + suffix
    return target.id
  }
  for (const element of elements) {
    for (const attribute of [...element.attributes]) {
      if (attribute.localName === "href" && attribute.value.startsWith("#")) {
        const id = renamed(attribute.value.slice(1))
        if (id)
          attribute.value = `#${id}`
      }
      else if (attribute.value.includes("url(")) {
        attribute.value = attribute.value.replace(LOCAL_URL_REF_RE, (reference, ref: string) => {
          const id = renamed(ref)
          return id ? `url(#${id})` : reference
        })
      }
    }
  }
  return copy
}

/**
 * Replaces each placeholder in the text of `container` with a copy of its
 * formula. A placeholder of no formula is removed. Returns whether every
 * formula got a copy: a translation that lost a placeholder lost a formula.
 */
export function insertFormulaCopies(container: Element, formulas: readonly Element[]): boolean {
  if (formulas.length === 0)
    return true
  const doc = container.ownerDocument
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  const placed = new Set<number>()
  while (walker.nextNode())
    texts.push(walker.currentNode as Text)

  for (const text of texts) {
    // The captured indexes are at the odd positions.
    const parts = text.data.split(PLACEHOLDER_SPLIT_RE)
    if (parts.length === 1)
      continue
    const fragment = doc.createDocumentFragment()
    parts.forEach((part, index) => {
      if (index % 2 === 0) {
        if (part)
          fragment.append(part)
        return
      }
      const formula = formulas[Number(part)]
      if (formula) {
        fragment.append(copyOfFormula(formula))
        placed.add(Number(part))
      }
    })
    text.replaceWith(fragment)
  }
  return placed.size === formulas.length
}
