import type { Config } from "@/types/config/config"
import type { TranslationMode, TranslationScope } from "@/types/config/translate"
import type { TransNode } from "@/types/dom"
import {
  CONTENT_WRAPPER_CLASS,
  NOTRANSLATE_CLASS,
  TRANSLATION_MODE_ATTRIBUTE,
  WALKED_ATTRIBUTE,
} from "../../../constants/dom-labels"
import { batchDOMOperation } from "../../dom/batch-dom"
import { isMetadataText } from "../../dom/content-noise"
import { isExcludedByScope } from "../../dom/content-scope"
import { isBlockTransNode, isHTMLElement, isInlineTransNode, isTextNode, isTransNode } from "../../dom/filter"
import { unwrapDeepestOnlyHTMLChild } from "../../dom/find"
import { insertFormulaCopies, outerHTMLWithFormulaPlaceholders, withoutFormulaPlaceholders } from "../../dom/formula"
import { getOwnerDocument } from "../../dom/node"
import { extractTextContent } from "../../dom/traversal"
import { removeTranslatedWrapperWithRestore } from "../dom/translation-cleanup"
import { insertTranslatedNodeIntoWrapper } from "../dom/translation-insertion"
import { findPreviousTranslatedWrapperInside } from "../dom/translation-wrapper"
import { shouldFilterSmallParagraph } from "../filter-small-paragraph"
import { isParagraphInTargetLanguage } from "../target-language-skip"
import { prepareTranslationText } from "../text-preparation"
import { setTranslationDirAndLang } from "../translation-attributes"
import { createSpinnerInside, getTranslatedTextAndRemoveSpinner } from "../ui/spinner"
import { isNumericContent } from "../ui/translation-utils"
import { isTranslatingInWalk, MARK_ATTRIBUTES_REGEX, markTranslating, originalNodesMap, unmarkTranslating } from "./translation-state"

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g

function getDisplayTranslation(sourceText: string, translatedText: string | undefined) {
  if (translatedText === undefined) {
    return undefined
  }

  return prepareTranslationText(sourceText) === prepareTranslationText(translatedText)
    ? ""
    : translatedText
}

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6"

function isInHeading(node: Node): boolean {
  return !!(isHTMLElement(node) ? node : node.parentElement)?.closest(HEADING_SELECTOR)
}

/**
 * Text not worth a request: no letters, a number, a single character, the
 * target language already, or, in the "main" scope, only metadata such as
 * a date or a count. A heading is never metadata, even "Science Today".
 */
function isUntranslatableText(text: string, config: Config, scope: TranslationScope | null, node: Node): boolean {
  const words = withoutFormulaPlaceholders(text).trim()
  return !words
    || isNumericContent(words)
    || shouldFilterSmallParagraph(words)
    || (scope === "main" && !isInHeading(node) && isMetadataText(words))
    || isParagraphInTargetLanguage(words, config.language.targetCode)
}

/**
 * Translates the nodes in the mode of the config. After `signal` aborts, the
 * translation no longer changes the page.
 */
export async function translateNodes(
  nodes: ChildNode[],
  walkId: string,
  toggle: boolean = false,
  config: Config,
  forceBlockTranslation: boolean = false,
  signal?: AbortSignal,
  scope: TranslationScope | null = config.translate.page.scope,
): Promise<void> {
  const translationMode = config.translate.mode
  if (translationMode === "translationOnly") {
    await translateNodeTranslationOnlyMode(nodes, walkId, config, toggle, signal, scope)
  }
  else if (translationMode === "bilingual") {
    await translateNodesBilingualMode(nodes, walkId, config, toggle, forceBlockTranslation, signal, scope)
  }
}

export async function translateNodesBilingualMode(
  nodes: ChildNode[],
  walkId: string,
  config: Config,
  toggle: boolean = false,
  forceBlockTranslation: boolean = false,
  signal?: AbortSignal,
  scope: TranslationScope | null = config.translate.page.scope,
): Promise<void> {
  const transNodes = nodes.filter(node => isTransNode(node))
  if (transNodes.length === 0 || signal?.aborted) {
    return
  }
  const attempt = { walkId, signal }
  try {
    // prevent duplicate translation
    if (isTranslatingInWalk(transNodes, walkId)) {
      return
    }
    markTranslating(transNodes, attempt)

    const lastNode = transNodes.at(-1)!
    const targetNode
      = transNodes.length === 1 && isBlockTransNode(lastNode) && isHTMLElement(lastNode)
        ? unwrapDeepestOnlyHTMLChild(lastNode, scope)
        : lastNode

    const existedTranslatedWrapper = findPreviousTranslatedWrapperInside(targetNode, walkId)
    if (existedTranslatedWrapper) {
      removeTranslatedWrapperWithRestore(existedTranslatedWrapper)
      if (toggle) {
        return
      }
      else {
        unmarkTranslating(transNodes, attempt)
        void translateNodesBilingualMode(nodes, walkId, config, toggle, forceBlockTranslation, signal, scope)
        return
      }
    }

    const formulas: Element[] = []
    const textContent = transNodes.map(node => extractTextContent(node, config, scope, formulas)).join("").trim()
    if (isUntranslatableText(textContent, config, scope, targetNode))
      return

    const ownerDoc = getOwnerDocument(targetNode)
    const translatedWrapperNode = ownerDoc.createElement("span")
    translatedWrapperNode.className = `${NOTRANSLATE_CLASS} ${CONTENT_WRAPPER_CLASS}`
    translatedWrapperNode.setAttribute(TRANSLATION_MODE_ATTRIBUTE, "bilingual" satisfies TranslationMode)
    translatedWrapperNode.setAttribute(WALKED_ATTRIBUTE, walkId)
    setTranslationDirAndLang(translatedWrapperNode, config)
    const spinner = createSpinnerInside(translatedWrapperNode)

    // Batch DOM insertion to reduce layout thrashing
    const insertOperation = () => {
      if (signal?.aborted)
        return
      if (isTextNode(targetNode) || transNodes.length > 1) {
        targetNode.parentNode?.insertBefore(
          translatedWrapperNode,
          targetNode.nextSibling,
        )
      }
      else {
        targetNode.appendChild(translatedWrapperNode)
      }
    }
    batchDOMOperation(insertOperation)

    const realTranslatedText = await getTranslatedTextAndRemoveSpinner(nodes, textContent, spinner, translatedWrapperNode, signal)
    if (signal?.aborted)
      return

    const translatedText = getDisplayTranslation(textContent, realTranslatedText)

    if (!translatedText) {
      // Only remove wrapper if translation returned empty (not needed),
      // but keep it for error display (undefined)
      if (translatedText === "") {
        // Batch the remove operation to execute remove operation after insert operation
        batchDOMOperation(() => translatedWrapperNode.remove())
      }
      return
    }

    const paragraph = transNodes.length === 1 && isHTMLElement(lastNode) ? lastNode : null
    const container = isTextNode(targetNode) || transNodes.length > 1 ? targetNode.parentElement : targetNode
    await insertTranslatedNodeIntoWrapper(
      translatedWrapperNode,
      targetNode,
      translatedText,
      config.translate.translationNodeStyle,
      paragraph ? isBlockTransNode(paragraph) || (forceBlockTranslation && !isInlineTransNode(paragraph)) : forceBlockTranslation,
      paragraph,
      container,
      formulas,
    )
  }
  finally {
    unmarkTranslating(transNodes, attempt)
  }
}

export async function translateNodeTranslationOnlyMode(
  nodes: ChildNode[],
  walkId: string,
  config: Config,
  toggle: boolean = false,
  signal?: AbortSignal,
  scope: TranslationScope | null = config.translate.page.scope,
): Promise<void> {
  const isTransNodeAndNotTranslatedWrapper = (node: Node): node is TransNode => {
    if (isHTMLElement(node) && node.classList.contains(CONTENT_WRAPPER_CLASS))
      return false
    return isTransNode(node)
  }

  const outerTransNodes = nodes.filter(isTransNode)
  if (outerTransNodes.length === 0 || signal?.aborted) {
    return
  }

  let transNodes: TransNode[] = []
  let allChildNodes: ChildNode[] = []
  if (outerTransNodes.length === 1 && isHTMLElement(outerTransNodes[0])) {
    const unwrappedHTMLChild = unwrapDeepestOnlyHTMLChild(outerTransNodes[0], scope)
    allChildNodes = [...unwrappedHTMLChild.childNodes]
    const isExcluded = (child: ChildNode) => !!scope && isHTMLElement(child) && isExcludedByScope(child, scope)
    if (allChildNodes.some(isExcluded)) {
      // Translate the runs between excluded elements, such as a button in a
      // paragraph, one by one, so that the excluded elements stay in place.
      const runs: ChildNode[][] = [[]]
      for (const child of allChildNodes) {
        if (isExcluded(child))
          runs.push([])
        else
          runs.at(-1)!.push(child)
      }
      await Promise.all(runs.filter(run => run.length).map(run => translateNodeTranslationOnlyMode(run, walkId, config, toggle, signal, scope)))
      return
    }
    transNodes = allChildNodes.filter(isTransNodeAndNotTranslatedWrapper)
  }
  else {
    transNodes = outerTransNodes
    allChildNodes = nodes
  }

  if (transNodes.length === 0) {
    return
  }

  const attempt = { walkId, signal }
  try {
    if (isTranslatingInWalk(nodes, walkId)) {
      return
    }
    markTranslating(nodes, attempt)

    const targetNode = transNodes.at(-1)!

    const parentNode = targetNode.parentElement
    if (!parentNode) {
      console.error("targetNode.parentElement is not HTMLElement", targetNode.parentElement)
      return
    }
    const existedTranslatedWrapper = findPreviousTranslatedWrapperInside(targetNode.parentElement, walkId)
    const existedTranslatedWrapperOutside = targetNode.parentElement.closest(`.${CONTENT_WRAPPER_CLASS}`)

    const finalTranslatedWrapper = existedTranslatedWrapperOutside ?? existedTranslatedWrapper
    if (finalTranslatedWrapper && isHTMLElement(finalTranslatedWrapper)) {
      removeTranslatedWrapperWithRestore(finalTranslatedWrapper)
      if (toggle) {
        return
      }
      else {
        // Restoring puts the original nodes back once the batched DOM
        // operation runs; translate them again from the same `nodes`.
        unmarkTranslating(nodes, attempt)
        void translateNodeTranslationOnlyMode(nodes, walkId, config, toggle, signal, scope)
        return
      }
    }

    const innerTextContent = transNodes.map(node => extractTextContent(node, config, scope)).join("")
    if (isUntranslatableText(innerTextContent, config, scope, targetNode))
      return

    const cleanTextContent = (content: string): string => {
      if (!content)
        return content

      let cleanedContent = content.replace(MARK_ATTRIBUTES_REGEX, "")
      cleanedContent = cleanedContent.replace(HTML_COMMENT_RE, " ")

      return cleanedContent
    }

    const formulas: Element[] = []
    const getStringFormatFromNode = (node: Element | Text) => {
      if (isTextNode(node)) {
        return node.textContent
      }
      return outerHTMLWithFormulaPlaceholders(node, formulas)
    }

    const textContent = cleanTextContent(transNodes.map(getStringFormatFromNode).join(""))
    if (!textContent)
      return

    const ownerDoc = getOwnerDocument(targetNode)
    const translatedWrapperNode = ownerDoc.createElement("span")
    translatedWrapperNode.className = `${NOTRANSLATE_CLASS} ${CONTENT_WRAPPER_CLASS}`
    translatedWrapperNode.setAttribute(TRANSLATION_MODE_ATTRIBUTE, "translationOnly" satisfies TranslationMode)
    translatedWrapperNode.setAttribute(WALKED_ATTRIBUTE, walkId)
    translatedWrapperNode.style.display = "contents"
    setTranslationDirAndLang(translatedWrapperNode, config)
    const spinner = createSpinnerInside(translatedWrapperNode)

    // Batch DOM insertion to reduce layout thrashing
    const insertOperation = () => {
      if (signal?.aborted)
        return
      if (isTextNode(targetNode) || transNodes.length > 1) {
        targetNode.parentNode?.insertBefore(
          translatedWrapperNode,
          targetNode.nextSibling,
        )
      }
      else {
        targetNode.appendChild(translatedWrapperNode)
      }
    }
    batchDOMOperation(insertOperation)

    const realTranslatedText = await getTranslatedTextAndRemoveSpinner(nodes, textContent, spinner, translatedWrapperNode, signal)
    if (signal?.aborted)
      return
    const translatedText = realTranslatedText ? getDisplayTranslation(textContent, realTranslatedText) : realTranslatedText

    if (!translatedText) {
      // Keep the wrapper when translation failed so the injected error UI remains visible.
      // Only remove the wrapper when translation returned an empty string.
      if (translatedText === "") {
        // Batch the remove operation to execute remove operation after insert operation
        batchDOMOperation(() => translatedWrapperNode.remove())
      }
      return
    }

    translatedWrapperNode.innerHTML = translatedText
    if (!insertFormulaCopies(translatedWrapperNode, formulas)) {
      // The translation lost a formula placeholder: keep the original, with
      // its formulas, instead of a translation without them.
      batchDOMOperation(() => translatedWrapperNode.remove())
      return
    }

    // Batch final DOM mutations to reduce layout thrashing
    batchDOMOperation(() => {
      if (signal?.aborted)
        return
      // Insert translated content after the last node
      const lastChildNode = allChildNodes.at(-1)!
      lastChildNode.parentNode?.insertBefore(translatedWrapperNode, lastChildNode.nextSibling)

      // Remove all original nodes, and keep them for the restore
      allChildNodes.forEach(childNode => childNode.remove())
      originalNodesMap.set(translatedWrapperNode, allChildNodes)
    })
  }
  finally {
    unmarkTranslating(nodes, attempt)
  }
}
