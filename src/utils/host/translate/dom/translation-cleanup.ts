import { REACT_SHADOW_HOST_CLASS } from "../../../constants/dom-labels"
import { removeReactShadowHost } from "../../../react-shadow-host/create-shadow-host"
import { batchDOMOperation } from "../../dom/batch-dom"
import { isHTMLElement, isTranslatedWrapperNode } from "../../dom/filter"
import { deepQueryTopLevelSelector } from "../../dom/find"
import { originalNodesMap } from "../core/translation-state"

export function removeShadowHostInTranslatedWrapper(wrapper: HTMLElement): void {
  // Remove React shadow hosts (for error components)
  const translationShadowHost = wrapper.querySelector(`.${REACT_SHADOW_HOST_CLASS}`)
  if (translationShadowHost && isHTMLElement(translationShadowHost)) {
    removeReactShadowHost(translationShadowHost)
  }

  // Remove lightweight spinners
  const spinner = wrapper.querySelector(".jiandao-spinner")
  if (spinner) {
    batchDOMOperation(() => spinner.remove())
  }
}

/**
 * Removes a translated wrapper. A translation-only wrapper puts back the
 * original nodes it replaced; a bilingual wrapper is only removed.
 */
export function removeTranslatedWrapperWithRestore(wrapper: HTMLElement): void {
  removeShadowHostInTranslatedWrapper(wrapper)

  const originalNodes = originalNodesMap.get(wrapper)
  originalNodesMap.delete(wrapper)
  batchDOMOperation(() => {
    if (originalNodes)
      wrapper.replaceWith(...originalNodes)
    else
      wrapper.remove()
  })
}

export function removeAllTranslatedWrapperNodes(
  root: Document | ShadowRoot = document,
): void {
  const translatedNodes = deepQueryTopLevelSelector(root, isTranslatedWrapperNode)
  translatedNodes.forEach((contentWrapperNode) => {
    removeTranslatedWrapperWithRestore(contentWrapperNode)
  })
}
