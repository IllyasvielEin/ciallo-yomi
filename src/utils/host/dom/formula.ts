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

function copyOfFormula(formula: Element): Element {
  const copy = formula.cloneNode(true) as Element
  // The copy must not take the ids, and with them the links, of the formula in the page.
  copy.removeAttribute("id")
  copy.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"))
  return copy
}

/**
 * Replaces each placeholder in the text of `container` with a copy of its
 * formula. A placeholder of no formula is removed.
 */
export function insertFormulaCopies(container: Element, formulas: readonly Element[]): void {
  if (formulas.length === 0)
    return
  const doc = container.ownerDocument
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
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
      if (formula)
        fragment.append(copyOfFormula(formula))
    })
    text.replaceWith(fragment)
  }
}
