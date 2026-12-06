import type { Config } from "@/types/config/config"
import type { TranslationScope } from "@/types/config/translate"
import { i18n } from "#imports"
import { toast } from "@/components/toast"
import { getLocalConfig } from "@/utils/config/storage"
import { BLOCK_ATTRIBUTE, CONTENT_WRAPPER_CLASS, PARAGRAPH_ATTRIBUTE, WALKED_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { DONT_WALK_AND_TRANSLATE_TAGS } from "@/utils/constants/dom-rules"
import { PARAGRAPH_UPDATE_DELAY_MS, PARAGRAPH_UPDATE_MAX_DELAY_MS, PRELOAD_MARGIN_PX, PRELOAD_THRESHOLD, SCROLL_DWELL_MS } from "@/utils/constants/translate"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { batchDOMOperation } from "@/utils/host/dom/batch-dom"
import { hasNoWalkAncestor, isDontWalkIntoAndDontTranslateAsChildElement, isDontWalkIntoButTranslateAsChildElement, isHTMLElement, isTextNode, isTranslatedWrapperNode } from "@/utils/host/dom/filter"
import { deepQueryTopLevelSelector } from "@/utils/host/dom/find"
import { walkAndLabelElement } from "@/utils/host/dom/traversal"
import { originalNodesMap } from "@/utils/host/translate/core/translation-state"
import { removeTranslatedWrapperWithRestore } from "@/utils/host/translate/dom/translation-cleanup"
import { removeAllTranslatedWrapperNodes, translateWalkedElement } from "@/utils/host/translate/node-manipulation"
import { validateTranslationConfigAndToast } from "@/utils/host/translate/translate-text"
import { translateTextForPageTitle } from "@/utils/host/translate/translate-variants"
import { resetTranslationProgress } from "@/utils/host/translate/ui/translation-progress"
import { getOrCreateWebPageContext } from "@/utils/host/translate/webpage-context"
import { logger } from "@/utils/logger"
import { sendMessage } from "@/utils/message"
import { findHoverParagraph } from "./bind-hover-translation-shortcut"

type SimpleIntersectionOptions = Omit<IntersectionObserverInit, "threshold"> & {
  threshold?: number
}

/** Attributes that can show or hide content: the walk skips hidden elements and closed panels. */
const WALKABILITY_ATTRIBUTES = ["style", "class", "hidden", "aria-hidden", "aria-expanded", "open"]

const MUTATION_OBSERVER_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: WALKABILITY_ATTRIBUTES,
}

/** A change inside Ciallo Yomi's own translation, which never needs a new translation. */
const OWN_CONTENT = Symbol("own content")

/**
 * The paragraph a node is part of. A translated paragraph is translated
 * again when its text changes; a paragraph that is only walked reads its
 * text when it is translated.
 */
type ParagraphOfNode = { paragraph: HTMLElement, translated: boolean } | typeof OWN_CONTENT | null

/** Whether `node` is inside `ancestor`, also inside the shadow root of a host in it. */
function isInside(ancestor: HTMLElement, node: Node): boolean {
  if (ancestor.contains(node))
    return true
  for (let root = node.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
    if (ancestor.contains(root.host))
      return true
  }
  return false
}

interface IPageTranslationManager {
  /**
   * Indicates whether the page translation is currently active
   */
  readonly isActive: boolean

  /**
   * Starts the automatic page translation functionality
   * Registers observers, touch triggers and set storage
   */
  start: () => Promise<void>

  /**
   * Stops the automatic page translation functionality
   * Cleans up all observers and removes translated content and set storage
   */
  stop: () => void

  /**
   * Refreshes translation after an in-document route change without disabling
   * the tab-level page translation session.
   */
  restart: () => Promise<void>

  /**
   * Translates the paragraph that contains `target`, or restores it when it
   * is already translated. Works whether or not page translation is active,
   * ignores the translation scope, and leaves the tab's page translation
   * state alone. Paragraphs already in the target language stay as they are.
   */
  toggleParagraphTranslation: (target: Element) => Promise<void>

  /**
   * Cancels the pending paragraph translations without changing the page.
   */
  cancelParagraphTranslations: () => void

  /**
   * Stops following the page without changing it, for a content script that
   * is being replaced: pending translations no longer change the page, and
   * changes the site makes to the page start no translation.
   */
  detach: () => void
}

export class PageTranslationManager implements IPageTranslationManager {
  private static readonly DEFAULT_INTERSECTION_OPTIONS: SimpleIntersectionOptions = {
    root: null,
    rootMargin: `${PRELOAD_MARGIN_PX}px`,
    threshold: PRELOAD_THRESHOLD,
  }

  private isPageTranslating: boolean = false
  private startGeneration = 0
  private intersectionObserver: IntersectionObserver | null = null
  private dwellTimers = new Map<Element, ReturnType<typeof setTimeout>>()
  private pendingHoverTranslations = new Map<HTMLElement, AbortController>()
  /** Paragraphs restored by the hover shortcut; their restored nodes are not new page content. */
  private hoverRestoredParagraphs = new WeakSet<HTMLElement>()
  private mutationObservers: MutationObserver[] = []
  private walkId: string | null = null
  /** Aborts when the walk ends, so that its pending translations no longer change the page. */
  private walkController: AbortController | null = null
  private intersectionOptions: IntersectionObserverInit
  /**
   * The elements the walk skips as hidden or excluded, at the top of each
   * skipped subtree. A set, not a weak set, so that showing an ancestor can
   * find the ones it contains; elements removed from the page are pruned
   * after each batch of changes that removes elements.
   */
  private walkBlockedElements = new Set<HTMLElement>()
  /** The source text of each paragraph this walk translated, to tell when the site changes it. */
  private paragraphSources = new WeakMap<HTMLElement, string>()
  /** Aborts the pending translation of a paragraph whose text changed. */
  private paragraphControllers = new Map<HTMLElement, AbortController>()
  /**
   * The scheduled checks of translated paragraphs the site changed, and the
   * time by which each check runs although the site keeps changing it.
   */
  private paragraphUpdateTimers = new Map<HTMLElement, { timer: ReturnType<typeof setTimeout>, deadline: number }>()
  private paragraphUpdateCounts = new WeakMap<HTMLElement, number>()
  /**
   * The translation-only wrapper that replaced each original node. The site
   * can still change an original while it is out of the page, such as React
   * updating its text, and that change belongs to the wrapper's paragraph.
   */
  private detachedOriginalWrappers = new WeakMap<Node, HTMLElement>()
  private titleObserver: MutationObserver | null = null
  private lastSourceTitle: string | null = null
  private lastAppliedTranslatedTitle: string | null = null
  private titleRequestVersion = 0

  constructor(intersectionOptions: SimpleIntersectionOptions = {}) {
    if (intersectionOptions.threshold !== undefined) {
      if (intersectionOptions.threshold < 0 || intersectionOptions.threshold > 1) {
        throw new Error("IntersectionObserver threshold must be between 0 and 1")
      }
    }

    this.intersectionOptions = {
      ...PageTranslationManager.DEFAULT_INTERSECTION_OPTIONS,
      ...intersectionOptions,
    }
  }

  get isActive(): boolean {
    return this.isPageTranslating
  }

  async start(): Promise<void> {
    if (this.isPageTranslating) {
      console.warn("PageTranslationManager is already active")
      return
    }

    // Claim the session before any await: the background can echo enabled back
    // to this frame while its enable request is still pending.
    this.isPageTranslating = true
    const generation = ++this.startGeneration
    let enableRequested = false
    try {
      const config = await getLocalConfig()
      if (generation !== this.startGeneration)
        return
      if (!config) {
        console.warn("Config is not initialized")
        toast.error(i18n.t("translation.noApiKey"))
        this.stopInternal({ notify: false })
        return
      }

      if (!validateTranslationConfigAndToast({
        providersConfig: config.providersConfig,
        translate: config.translate,
        language: config.language,
      })) {
        this.stopInternal({ notify: false })
        return
      }

      enableRequested = true
      await sendMessage("setAndNotifyPageTranslationStateChangedByManager", {
        enabled: true,
        url: window.location.href,
      })

      if (generation !== this.startGeneration)
        return
      resetTranslationProgress()
      await this.primeDocumentTitleContext(
        config.translate.enableAIContentAware,
      )
      if (generation !== this.startGeneration)
        return
      this.startDocumentTitleTracking()

      // Listen to existing elements when they enter the viewport
      const walkId = getRandomUUID()
      this.walkId = walkId
      const walkController = new AbortController()
      this.walkController = walkController
      this.intersectionObserver = new IntersectionObserver((entries, observer) => {
        if (walkController.signal.aborted)
          return
        for (const entry of entries) {
          const { target } = entry
          if (!entry.isIntersecting) {
            clearTimeout(this.dwellTimers.get(target))
            this.dwellTimers.delete(target)
          }
          else if (isHTMLElement(target) && !this.dwellTimers.has(target)) {
            this.dwellTimers.set(target, setTimeout(() => {
              this.dwellTimers.delete(target)
              observer.unobserve(target)
              void this.translateVisibleParagraph(target, walkId, walkController.signal, observer)
                .catch(error => logger.error("Failed to translate a visible paragraph", error))
            }, SCROLL_DWELL_MS))
          }
        }
      }, this.intersectionOptions)

      // Initialize walkability state for existing elements
      this.addWalkBlockedElements(document.body, config.translate.page.scope)
      await this.observeTopLevelParagraphs(document.body, config)
      if (generation !== this.startGeneration)
        return

      // Start observing mutations from document.body and all shadow roots
      this.observeMutations(document.body)
    }
    catch (error) {
      // A canceled startup must not tear down a newer session.
      if (generation === this.startGeneration)
        this.stopInternal({ notify: enableRequested })
      throw error
    }
  }

  stop(): void {
    this.stopInternal({ notify: true })
  }

  async toggleParagraphTranslation(target: Element): Promise<void> {
    const paragraph = findHoverParagraph(target)
    if (!paragraph)
      return

    const pending = this.pendingHoverTranslations.get(paragraph)
    pending?.abort()
    this.pendingHoverTranslations.delete(paragraph)

    // A paragraph split by <br> has a translation for each part.
    const wrappers = paragraph.querySelectorAll<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)
    wrappers.forEach(removeTranslatedWrapperWithRestore)
    if (pending || wrappers.length) {
      this.hoverRestoredParagraphs.add(paragraph)
      return
    }
    this.hoverRestoredParagraphs.delete(paragraph)

    const controller = new AbortController()
    this.pendingHoverTranslations.set(paragraph, controller)
    try {
      const config = await getLocalConfig()
      if (controller.signal.aborted || !paragraph.isConnected)
        return
      if (!config) {
        toast.error(i18n.t("translation.noApiKey"))
        return
      }
      if (!validateTranslationConfigAndToast(config))
        return

      const walkId = this.walkId ?? getRandomUUID()
      walkAndLabelElement(paragraph, walkId, config, null)
      await translateWalkedElement(paragraph, walkId, config, false, controller.signal, null)
    }
    finally {
      if (this.pendingHoverTranslations.get(paragraph) === controller)
        this.pendingHoverTranslations.delete(paragraph)
    }
  }

  async restart(): Promise<void> {
    if (!this.isPageTranslating) {
      await this.start()
      return
    }

    this.stopInternal({ notify: false })
    await this.start()
  }

  cancelParagraphTranslations(): void {
    for (const controller of this.pendingHoverTranslations.values())
      controller.abort()
    this.pendingHoverTranslations.clear()
  }

  detach(): void {
    this.cancelParagraphTranslations()
    ++this.startGeneration
    this.stopFollowingPage()
    this.titleObserver?.disconnect()
    this.titleObserver = null
    this.titleRequestVersion++
  }

  private stopInternal({ notify }: { notify: boolean }): void {
    this.cancelParagraphTranslations()
    this.hoverRestoredParagraphs = new WeakSet()

    if (!this.isPageTranslating) {
      removeAllTranslatedWrapperNodes()
      return
    }

    ++this.startGeneration
    if (notify) {
      void sendMessage("setAndNotifyPageTranslationStateChangedByManager", {
        enabled: false,
        url: window.location.href,
      }).catch(error => logger.error("Failed to notify page translation stopped", error))
    }

    this.stopFollowingPage()
    this.stopDocumentTitleTracking()
    resetTranslationProgress()

    void removeAllTranslatedWrapperNodes()
  }

  /** Ends the walk: its pending translations no longer change the page, and page changes start none. */
  private stopFollowingPage(): void {
    this.isPageTranslating = false
    this.walkId = null
    this.walkController?.abort()
    this.walkController = null
    this.walkBlockedElements = new Set()
    this.paragraphSources = new WeakMap()
    this.paragraphControllers.clear()
    this.paragraphUpdateTimers.forEach(({ timer }) => clearTimeout(timer))
    this.paragraphUpdateTimers.clear()
    this.paragraphUpdateCounts = new WeakMap()
    this.detachedOriginalWrappers = new WeakMap()

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect()
      this.intersectionObserver = null
    }
    this.dwellTimers.forEach(timer => clearTimeout(timer))
    this.dwellTimers.clear()
    this.mutationObservers.forEach(observer => observer.disconnect())
    this.mutationObservers = []
  }

  private async translateVisibleParagraph(paragraph: HTMLElement, walkId: string, signal: AbortSignal, observer: IntersectionObserver): Promise<void> {
    if (!paragraph.isConnected || paragraph.closest(`.${CONTENT_WRAPPER_CLASS}`) || this.pendingHoverTranslations.has(paragraph))
      return

    // Remember the text being translated, so that a later change of it by the
    // site, such as a "Show more" click, gets a new translation.
    this.paragraphSources.set(paragraph, this.sourceText(paragraph))
    this.paragraphControllers.get(paragraph)?.abort()
    const controller = new AbortController()
    this.paragraphControllers.set(paragraph, controller)
    const paragraphSignal = AbortSignal.any([signal, controller.signal])
    try {
      const config = await getLocalConfig()
      if (paragraphSignal.aborted || this.pendingHoverTranslations.has(paragraph))
        return
      if (!config) {
        logger.error("Global config is not initialized")
        return
      }
      // A paragraph nested in this one waits until it is near the viewport itself.
      await translateWalkedElement(paragraph, walkId, config, false, paragraphSignal, undefined, (nested) => {
        if (!paragraphSignal.aborted)
          observer.observe(nested)
      })
    }
    finally {
      if (this.paragraphControllers.get(paragraph) === controller)
        this.paragraphControllers.delete(paragraph)
    }
  }

  private shouldManageDocumentTitle(): boolean {
    return window === window.top
  }

  private async primeDocumentTitleContext(shouldPrimeWebPageContext: boolean): Promise<void> {
    if (!this.shouldManageDocumentTitle() || !shouldPrimeWebPageContext) {
      return
    }

    try {
      await getOrCreateWebPageContext()
    }
    catch (error) {
      logger.warn("Failed to prime webpage context before translating document title:", error)
    }
  }

  private startDocumentTitleTracking(): void {
    if (!this.shouldManageDocumentTitle()) {
      return
    }

    this.lastSourceTitle = document.title || ""
    this.lastAppliedTranslatedTitle = null
    this.titleRequestVersion = 0

    this.observeDocumentTitle()
    void this.syncDocumentTitle(this.lastSourceTitle)
  }

  private stopDocumentTitleTracking(): void {
    if (!this.shouldManageDocumentTitle()) {
      return
    }

    const currentTitle = document.title || ""
    if (currentTitle !== this.lastAppliedTranslatedTitle) {
      this.lastSourceTitle = currentTitle
    }

    if (this.titleObserver) {
      this.titleObserver.disconnect()
      this.titleObserver = null
    }

    this.titleRequestVersion++

    if (this.lastSourceTitle !== null && document.title !== this.lastSourceTitle) {
      document.title = this.lastSourceTitle
    }

    this.lastSourceTitle = null
    this.lastAppliedTranslatedTitle = null
  }

  private observeDocumentTitle(): void {
    if (!document.head) {
      return
    }

    if (this.titleObserver) {
      this.titleObserver.disconnect()
    }

    this.titleObserver = new MutationObserver(() => {
      this.handleDocumentTitleMutation()
    })

    this.titleObserver.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  }

  private handleDocumentTitleMutation(): void {
    if (!this.isPageTranslating || !this.shouldManageDocumentTitle()) {
      return
    }

    const currentTitle = document.title || ""

    if (currentTitle === this.lastSourceTitle) {
      return
    }

    if (currentTitle === this.lastAppliedTranslatedTitle) {
      return
    }

    this.lastSourceTitle = currentTitle
    void this.syncDocumentTitle(currentTitle)
  }

  private async syncDocumentTitle(sourceTitle: string): Promise<void> {
    if (!sourceTitle.trim() || !this.isPageTranslating || !this.shouldManageDocumentTitle()) {
      return
    }

    const requestVersion = ++this.titleRequestVersion

    try {
      const translatedTitle = await translateTextForPageTitle(sourceTitle)
      if (!this.isPageTranslating || requestVersion !== this.titleRequestVersion) {
        return
      }

      const nextTitle = translatedTitle || sourceTitle
      this.lastAppliedTranslatedTitle = nextTitle

      if (document.title === nextTitle) {
        return
      }

      document.title = nextTitle
    }
    catch (error) {
      if (requestVersion === this.titleRequestVersion) {
        logger.warn("Failed to translate document title:", error)
      }
    }
  }

  private async observeTopLevelParagraphs(container: HTMLElement, existingConfig?: Config): Promise<void> {
    const observer = this.intersectionObserver
    const walkId = this.walkId
    if (!walkId || !observer)
      return

    const config = existingConfig ?? await getLocalConfig()
    if (observer !== this.intersectionObserver)
      return
    if (!config) {
      logger.error("Global config is not initialized")
      return
    }

    // Skip if container has an ancestor that should not be walked into
    if (hasNoWalkAncestor(container, config.translate.page.scope))
      return

    walkAndLabelElement(container, walkId, config)
    // if container itself has paragraph and the id
    if (container.hasAttribute(PARAGRAPH_ATTRIBUTE) && container.getAttribute(WALKED_ATTRIBUTE) === walkId) {
      observer.observe(container)
      return
    }

    const paragraphs = this.collectParagraphElementsDeep(container, walkId)
    const topLevelParagraphs = paragraphs.filter((el) => {
      const ancestor = el.parentElement?.closest(`[${PARAGRAPH_ATTRIBUTE}][${WALKED_ATTRIBUTE}="${CSS.escape(walkId)}"]`)
      // keep it if either:
      //  • no paragraph ancestor at all, or
      //  • the ancestor is *not* inside container
      return !ancestor || !container.contains(ancestor)
    })
    topLevelParagraphs.forEach(el => observer.observe(el))
  }

  /**
   * Recursively collect elements with paragraph attributes from shadow roots and iframes
   */
  private collectParagraphElementsDeep(container: HTMLElement, walkId: string): HTMLElement[] {
    const result: HTMLElement[] = []

    const collectFromContainer = (root: HTMLElement | Document | ShadowRoot) => {
      const elements = root.querySelectorAll<HTMLElement>(`[data-jiandao-paragraph][data-jiandao-walked="${CSS.escape(walkId)}"]`)
      result.push(...[...elements])
    }

    const traverseElement = (element: HTMLElement) => {
      if (element.shadowRoot) {
        collectFromContainer(element.shadowRoot)
        for (const child of element.shadowRoot.children) {
          if (child instanceof HTMLElement) {
            traverseElement(child)
          }
        }
      }

      for (const child of element.children) {
        if (child instanceof HTMLElement) {
          traverseElement(child)
        }
      }
    }

    collectFromContainer(container)
    traverseElement(container)

    return result
  }

  /**
   * Track the same blocked states that the traversal skips, so hidden accordion
   * panels can be re-walked when the site reveals an existing subtree.
   */
  private isWalkBlockedElement(element: HTMLElement, scope: TranslationScope): boolean {
    return isDontWalkIntoButTranslateAsChildElement(element)
      || isDontWalkIntoAndDontTranslateAsChildElement(element, scope)
  }

  /**
   * Handle attribute changes and only trigger observation
   * when element transitions from blocked to walkable.
   */
  private didChangeToWalkable(element: HTMLElement, scope: TranslationScope): boolean {
    const wasWalkBlocked = this.walkBlockedElements.has(element)
    const isWalkBlockedNow = this.isWalkBlockedElement(element, scope)

    // Update cache with current state
    if (isWalkBlockedNow) {
      this.walkBlockedElements.add(element)
    }
    else {
      this.walkBlockedElements.delete(element)
    }

    return wasWalkBlocked === true && isWalkBlockedNow === false
  }

  /**
   * Initialize walkability state for an element and its descendants
   */
  private addWalkBlockedElements(element: HTMLElement, scope: TranslationScope): void {
    const walkBlockedElements = deepQueryTopLevelSelector(element, el => this.isWalkBlockedElement(el, scope))
    walkBlockedElements.forEach(el => this.walkBlockedElements.add(el))
  }

  /**
   * The blocked elements inside `ancestors` that are walkable now: a change of
   * an ancestor's class or `open`, for example, shows the panels it contains.
   * Only the elements known to be blocked are checked, not whole subtrees.
   */
  private takeRevealedDescendants(ancestors: HTMLElement[], scope: TranslationScope): HTMLElement[] {
    const revealed: HTMLElement[] = []
    for (const element of this.walkBlockedElements) {
      if (!element.isConnected && !this.isInDetachedOriginal(element)) {
        this.walkBlockedElements.delete(element)
        continue
      }
      if (ancestors.some(ancestor => ancestor !== element && isInside(ancestor, element)) && !this.isWalkBlockedElement(element, scope)) {
        this.walkBlockedElements.delete(element)
        revealed.push(element)
      }
    }
    return revealed
  }

  /**
   * Forgets the blocked elements that left the page, so that a feed that
   * adds and removes rows does not keep the removed ones. An original node
   * that a translation-only wrapper replaced is still part of the page.
   */
  private pruneWalkBlockedElements(): void {
    for (const element of this.walkBlockedElements) {
      if (!element.isConnected && !this.isInDetachedOriginal(element))
        this.walkBlockedElements.delete(element)
    }
  }

  /**
   * Start observing mutations for a container and all its shadow roots
   */
  private observeMutations(container: HTMLElement): void {
    const mutationObserver = new MutationObserver((records, observer) => {
      this.handleMutationRecords(records, observer)
    })

    mutationObserver.observe(container, MUTATION_OBSERVER_OPTIONS)

    this.mutationObservers.push(mutationObserver)
    this.observeIsolatedDescendantsMutations(container)
  }

  /**
   * Sorts the records without reading the config: text changes only schedule
   * a check of their translated paragraph, so that a ticking clock or typing
   * costs no more than a walk up the tree.
   */
  private handleMutationRecords(records: MutationRecord[], observer: MutationObserver): void {
    const walkId = this.walkId
    if (!walkId)
      return

    const newContent: HTMLElement[] = []
    const attributeTargets = new Set<HTMLElement>()
    let removesElements = false
    for (const record of records) {
      if (record.type === "characterData") {
        this.noteTextChange(record.target, walkId, newContent)
      }
      else if (record.type === "childList") {
        this.sortChildListRecord(record, observer, walkId, newContent)
        removesElements ||= [...record.removedNodes].some(isHTMLElement)
      }
      else if (record.type === "attributes" && isHTMLElement(record.target) && !record.target.closest(`.${CONTENT_WRAPPER_CLASS}`)) {
        attributeTargets.add(record.target)
      }
    }
    if (removesElements && this.walkBlockedElements.size)
      this.pruneWalkBlockedElements()

    if (newContent.length || attributeTargets.size) {
      void this.handleStructureChanges(walkId, newContent, attributeTargets)
        .catch(error => logger.error("Failed to handle page changes", error))
    }
  }

  private sortChildListRecord(record: MutationRecord, observer: MutationObserver, walkId: string, newContent: HTMLElement[]): void {
    for (const node of record.addedNodes) {
      if (isTranslatedWrapperNode(node)) {
        this.watchDetachedOriginals(node as HTMLElement, observer)
      }
      else if (isHTMLElement(node)) {
        newContent.push(node)
      }
      else if (isTextNode(node) && node.data.trim()) {
        this.noteTextChange(node, walkId, newContent)
      }
    }

    // Removing text from a translated paragraph, such as the "…" a "Show
    // more" click replaces, changes its source. Removing a block is not a
    // change of the paragraph around it: that block was translated on its own.
    const removesParagraphText = [...record.removedNodes].some(node => isTextNode(node)
      ? !!node.data.trim()
      : isHTMLElement(node)
        && !isTranslatedWrapperNode(node)
        && !this.detachedOriginalWrappers.get(node)?.isConnected
        && !(node.getAttribute(WALKED_ATTRIBUTE) === walkId && node.hasAttribute(BLOCK_ATTRIBUTE)))
    if (removesParagraphText) {
      const found = this.findParagraphOf(record.target)
      if (found && found !== OWN_CONTENT && found.translated)
        this.scheduleParagraphUpdate(found.paragraph, record.target)
    }
  }

  /**
   * A text node that changed or was added: its translated paragraph gets a
   * check, and an element the walk saw without text becomes new content.
   */
  private noteTextChange(node: Node, walkId: string, newContent: HTMLElement[]): void {
    const parent = node.parentElement
    if (parent?.isContentEditable)
      return
    const found = this.findParagraphOf(node)
    if (found === OWN_CONTENT)
      return
    if (found) {
      if (found.translated)
        this.scheduleParagraphUpdate(found.paragraph, node)
      return
    }
    // Text in no paragraph: an element the walk saw empty becomes one.
    if (parent && parent !== parent.ownerDocument.body && parent.getAttribute(WALKED_ATTRIBUTE) === walkId && !parent.hasAttribute(PARAGRAPH_ATTRIBUTE))
      newContent.push(parent)
  }

  private async handleStructureChanges(walkId: string, newContent: HTMLElement[], attributeTargets: Set<HTMLElement>): Promise<void> {
    const config = await getLocalConfig()
    if (walkId !== this.walkId)
      return
    if (!config) {
      logger.error("Global config is not initialized")
      return
    }
    const scope = config.translate.page.scope

    for (const node of newContent) {
      if (this.isInHoverRestoredParagraph(node))
        continue
      this.addWalkBlockedElements(node, scope)
      this.observeIsolatedDescendantsMutations(node)
      this.handleNewContent(node, config)
    }

    if (!attributeTargets.size)
      return
    const revealed: HTMLElement[] = []
    const ancestors: HTMLElement[] = []
    for (const element of attributeTargets) {
      if (this.didChangeToWalkable(element, scope))
        revealed.push(element)
      else if ((element.firstElementChild || element.shadowRoot) && !this.walkBlockedElements.has(element))
        ancestors.push(element)
    }
    if (ancestors.length && this.walkBlockedElements.size)
      revealed.push(...this.takeRevealedDescendants(ancestors, scope))
    for (const element of revealed) {
      if (this.isInHoverRestoredParagraph(element))
        continue
      // A subtree that was hidden was never walked, so neither were the
      // blocked elements inside it.
      this.addWalkBlockedElements(element, scope)
      this.handleNewContent(element, config)
    }
  }

  /**
   * New or newly shown content. Inline content of a translated paragraph
   * changes that paragraph, which is translated again as a whole; a block, or
   * content outside any paragraph, is observed and translated on its own.
   */
  private handleNewContent(element: HTMLElement, config: Config): void {
    const walkId = this.walkId
    if (!walkId)
      return
    const isConnected = element.isConnected
    if (!isConnected && !this.isInDetachedOriginal(element))
      return
    const found = element.parentNode ? this.findParagraphOf(element.parentNode) : null
    if (found === OWN_CONTENT)
      return
    if (found) {
      // An original node out of the page cannot be walked: its style is unknown.
      if (!isConnected) {
        if (found.translated)
          this.scheduleParagraphUpdate(found.paragraph, element)
        return
      }
      if (hasNoWalkAncestor(element, config.translate.page.scope))
        return
      walkAndLabelElement(element, walkId, config)
      if (!(element.getAttribute(WALKED_ATTRIBUTE) === walkId && element.hasAttribute(BLOCK_ATTRIBUTE))) {
        if (found.translated)
          this.scheduleParagraphUpdate(found.paragraph, element)
        return
      }
    }
    else if (!isConnected) {
      return
    }
    void this.observeTopLevelParagraphs(element, config)
  }

  /**
   * The paragraph that `node` is part of, or OWN_CONTENT inside a
   * translation. An inline paragraph is part of the paragraph around it; a
   * block paragraph is translated on its own, so the search stops there, and
   * at a block that is no paragraph.
   */
  private findParagraphOf(node: Node): ParagraphOfNode {
    const walkId = this.walkId
    let inlineParagraph: HTMLElement | null = null
    for (let current: Node | null = node; current;) {
      if (isHTMLElement(current)) {
        if (current.classList.contains(CONTENT_WRAPPER_CLASS))
          return OWN_CONTENT
        if (this.paragraphSources.has(current))
          return { paragraph: current, translated: true }
        if (current.getAttribute(WALKED_ATTRIBUTE) === walkId) {
          const isParagraph = current.hasAttribute(PARAGRAPH_ATTRIBUTE)
          if (current.hasAttribute(BLOCK_ATTRIBUTE)) {
            const paragraph = isParagraph ? current : inlineParagraph
            return paragraph && { paragraph, translated: false }
          }
          if (isParagraph)
            inlineParagraph ??= current
        }
      }
      const parent: Node | null = current.parentNode
      if (parent) {
        current = parent
        continue
      }
      // The top of an original node that a translation-only wrapper replaced:
      // continue from the wrapper's place in the page.
      const wrapper = this.detachedOriginalWrappers.get(current)
      current = wrapper?.isConnected ? wrapper.parentNode : null
    }
    return inlineParagraph && { paragraph: inlineParagraph, translated: false }
  }

  private isInDetachedOriginal(node: Node): boolean {
    let top = node
    while (top.parentNode)
      top = top.parentNode
    return !!this.detachedOriginalWrappers.get(top)?.isConnected
  }

  /**
   * Observes the original nodes a translation-only wrapper replaced, so that
   * changes the site makes to them while they are out of the page are seen.
   */
  private watchDetachedOriginals(wrapper: HTMLElement, observer: MutationObserver): void {
    for (const original of originalNodesMap.get(wrapper) ?? []) {
      this.detachedOriginalWrappers.set(original, wrapper)
      observer.observe(original, MUTATION_OBSERVER_OPTIONS)
    }
  }

  /**
   * Checks the paragraph again once the site stops changing it, or at the
   * latest twice the delay after the first change, so that a counter ticking
   * in the paragraph does not hold back a change of its text. Each further
   * update of the same paragraph waits twice as long.
   */
  private scheduleParagraphUpdate(paragraph: HTMLElement, changed: Node): void {
    const walkId = this.walkId
    const changedElement = isHTMLElement(changed) ? changed : changed.parentElement
    if (!walkId || this.isInHoverRestoredParagraph(paragraph) || (changedElement && this.isInHoverRestoredParagraph(changedElement)))
      return
    const scheduled = this.paragraphUpdateTimers.get(paragraph)
    clearTimeout(scheduled?.timer)
    const updates = this.paragraphUpdateCounts.get(paragraph) ?? 0
    const delay = Math.min(PARAGRAPH_UPDATE_DELAY_MS * 2 ** updates, PARAGRAPH_UPDATE_MAX_DELAY_MS)
    const now = Date.now()
    const deadline = scheduled?.deadline ?? now + 2 * delay
    const timer = setTimeout(() => {
      this.paragraphUpdateTimers.delete(paragraph)
      if (walkId === this.walkId)
        this.updateChangedParagraph(paragraph, walkId)
    }, Math.min(delay, deadline - now))
    this.paragraphUpdateTimers.set(paragraph, { timer, deadline })
  }

  /**
   * Translates the paragraph again when its source text changed: removes its
   * translations, which in translation-only mode puts back the original
   * nodes with the site's changes, and observes it again, so that it waits
   * for the viewport like any other paragraph.
   */
  private updateChangedParagraph(paragraph: HTMLElement, walkId: string): void {
    const source = this.paragraphSources.get(paragraph)
    if (source === undefined || !paragraph.isConnected || this.isInHoverRestoredParagraph(paragraph) || this.sourceText(paragraph) === source)
      return

    this.paragraphUpdateCounts.set(paragraph, (this.paragraphUpdateCounts.get(paragraph) ?? 0) + 1)
    this.paragraphSources.delete(paragraph)
    this.paragraphControllers.get(paragraph)?.abort()
    this.paragraphControllers.delete(paragraph)
    // A nested paragraph translated on its own keeps its translation.
    for (const wrapper of paragraph.querySelectorAll<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)) {
      const found = wrapper.parentNode && this.findParagraphOf(wrapper.parentNode)
      if (found && found !== OWN_CONTENT && found.paragraph === paragraph)
        removeTranslatedWrapperWithRestore(wrapper)
    }
    // The wrappers leave in a batched DOM operation; walk after it.
    batchDOMOperation(() => {
      if (walkId === this.walkId && paragraph.isConnected)
        void this.observeTopLevelParagraphs(paragraph)
    })
  }

  /**
   * The text of a paragraph as the site wrote it: translation-only wrappers
   * give the original nodes they replaced, bilingual translations and hidden
   * elements give nothing, and numbers are ignored, so that a counter or a
   * clock in a paragraph does not ask for a new translation every second.
   */
  private sourceText(paragraph: HTMLElement): string {
    let text = ""
    const visit = (node: Node) => {
      if (isTextNode(node)) {
        text += node.data
      }
      else if (isHTMLElement(node)) {
        if (node.classList.contains(CONTENT_WRAPPER_CLASS))
          originalNodesMap.get(node)?.forEach(visit)
        else if (!DONT_WALK_AND_TRANSLATE_TAGS.has(node.tagName) && (node === paragraph || !this.walkBlockedElements.has(node) || isDontWalkIntoButTranslateAsChildElement(node)))
          node.childNodes.forEach(visit)
      }
    }
    visit(paragraph)
    return text.replace(/\d+/g, "0").replace(/\s+/g, " ").trim()
  }

  private isInHoverRestoredParagraph(node: HTMLElement): boolean {
    for (let element: HTMLElement | null = node; element; element = element.parentElement) {
      if (this.hoverRestoredParagraphs.has(element))
        return true
    }
    return false
  }

  /**
   * Recursively find and observe shadow roots and iframes in an element and its descendants
   * These can't be found as top level paragraph elements because isolated shadow roots and iframes are not
   * considered as part of the document.
   */
  private observeIsolatedDescendantsMutations(element: HTMLElement): void {
    // Check if this element has a shadow root
    if (element.shadowRoot) {
      for (const child of element.shadowRoot.children) {
        if (isHTMLElement(child)) {
          this.observeMutations(child)
        }
      }
    }

    // Recursively check children
    for (const child of element.children) {
      if (isHTMLElement(child)) {
        this.observeIsolatedDescendantsMutations(child)
      }
    }
  }
}
