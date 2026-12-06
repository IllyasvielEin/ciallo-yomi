import { FORCE_INLINE_TRANSLATION_TAGS } from "../../../constants/dom-rules"

// Pattern matches numbers with optional thousand separators and decimal points
// Examples: "123", "1,234", "1,234.56", "1 234", "1.234,56" (European format)
const NUMERIC_PATTERN = /^[\d\s,.-]+$/
const CONTAINS_DIGIT_RE = /\d/

// Helper function to check if content is purely numeric
export function isNumericContent(text: string): boolean {
  // Remove whitespace and check if remaining content is numeric
  // Allow numbers, decimals, commas, and common numeric separators
  const cleanedText = text.trim()
  if (!cleanedText)
    return false

  if (!NUMERIC_PATTERN.test(cleanedText))
    return false

  // Additional check: ensure there's at least one digit
  return CONTAINS_DIGIT_RE.test(cleanedText)
}

export function isFlexContainer(element: HTMLElement | null): boolean {
  const display = element && window.getComputedStyle(element).display
  return display === "flex" || display === "inline-flex"
}

export function isForceInlineTranslation(paragraph: HTMLElement | null, container: HTMLElement | null): boolean {
  return (paragraph !== null && FORCE_INLINE_TRANSLATION_TAGS.has(paragraph.tagName))
    || isFlexContainer(container)
    || (container !== paragraph && isFlexContainer(paragraph))
}
