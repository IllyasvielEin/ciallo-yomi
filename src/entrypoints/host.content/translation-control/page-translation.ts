import type { Config } from "@/types/config/config"
import type { TranslationScope } from "@/types/config/translate"
import { i18n } from "#imports"
import { toast } from "@/components/toast"
import { getLocalConfig } from "@/utils/config/storage"
import { CONTENT_WRAPPER_CLASS, PARAGRAPH_ATTRIBUTE, WALKED_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { PRELOAD_MARGIN_PX, PRELOAD_THRESHOLD, SCROLL_DWELL_MS } from "@/utils/constants/translate"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { hasNoWalkAncestor, isDontWalkIntoAndDontTranslateAsChildElement, isDontWalkIntoButTranslateAsChildElement, isHTMLElement } from "@/utils/host/dom/filter"
import { deepQueryTopLevelSelector } from "@/utils/host/dom/find"
import { walkAndLabelElement } from "@/utils/host/dom/traversal"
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
   * Cancels the pending paragraph translations without changing the page,
   * for a content script that is being replaced.
   */
  cancelParagraphTranslations: () => void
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
  private walkBlockedElementsCache = new WeakSet<HTMLElement>()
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

    this.isPageTranslating = false
    this.walkId = null
    this.walkController?.abort()
    this.walkController = null
    this.walkBlockedElementsCache = new WeakSet()
    this.stopDocumentTitleTracking()
    resetTranslationProgress()

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect()
      this.intersectionObserver = null
    }
    this.dwellTimers.forEach(timer => clearTimeout(timer))
    this.dwellTimers.clear()
    this.mutationObservers.forEach(observer => observer.disconnect())
    this.mutationObservers = []

    void removeAllTranslatedWrapperNodes()
  }

  private async translateVisibleParagraph(paragraph: HTMLElement, walkId: string, signal: AbortSignal, observer: IntersectionObserver): Promise<void> {
    if (!paragraph.isConnected || paragraph.closest(`.${CONTENT_WRAPPER_CLASS}`) || this.pendingHoverTranslations.has(paragraph))
      return

    const config = await getLocalConfig()
    if (signal.aborted || this.pendingHoverTranslations.has(paragraph))
      return
    if (!config) {
      logger.error("Global config is not initialized")
      return
    }
    // A paragraph nested in this one waits until it is near the viewport itself.
    await translateWalkedElement(paragraph, walkId, config, false, signal, undefined, (nested) => {
      if (!signal.aborted)
        observer.observe(nested)
    })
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
    const wasWalkBlocked = this.walkBlockedElementsCache.has(element)
    const isWalkBlockedNow = this.isWalkBlockedElement(element, scope)

    // Update cache with current state
    if (isWalkBlockedNow) {
      this.walkBlockedElementsCache.add(element)
    }
    else {
      this.walkBlockedElementsCache.delete(element)
    }

    return wasWalkBlocked === true && isWalkBlockedNow === false
  }

  /**
   * Initialize walkability state for an element and its descendants
   */
  private addWalkBlockedElements(element: HTMLElement, scope: TranslationScope): void {
    const walkBlockedElements = deepQueryTopLevelSelector(element, el => this.isWalkBlockedElement(el, scope))
    walkBlockedElements.forEach(el => this.walkBlockedElementsCache.add(el))
  }

  /**
   * Start observing mutations for a container and all its shadow roots
   */
  private observeMutations(container: HTMLElement): void {
    const mutationObserver = new MutationObserver((records) => {
      void this.handleMutationRecords(records)
    })

    mutationObserver.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden", "aria-hidden"],
    })

    this.mutationObservers.push(mutationObserver)
    this.observeIsolatedDescendantsMutations(container)
  }

  private async handleMutationRecords(records: MutationRecord[]): Promise<void> {
    const walkId = this.walkId
    const config = await getLocalConfig()
    if (!walkId || walkId !== this.walkId)
      return
    if (!config) {
      logger.error("Global config is not initialized")
      return
    }

    for (const rec of records) {
      if (rec.type === "childList") {
        rec.addedNodes.forEach((node) => {
          if (isHTMLElement(node) && !this.isInHoverRestoredParagraph(node)) {
            this.addWalkBlockedElements(node, config.translate.page.scope)
            void this.observeTopLevelParagraphs(node, config)
            this.observeIsolatedDescendantsMutations(node)
          }
        })
      }
      else if (this.isWalkabilityAttributeMutation(rec)) {
        const el = rec.target
        if (isHTMLElement(el) && this.didChangeToWalkable(el, config.translate.page.scope)) {
          void this.observeTopLevelParagraphs(el, config)
        }
      }
    }
  }

  private isInHoverRestoredParagraph(node: HTMLElement): boolean {
    for (let element: HTMLElement | null = node; element; element = element.parentElement) {
      if (this.hoverRestoredParagraphs.has(element))
        return true
    }
    return false
  }

  private isWalkabilityAttributeMutation(record: MutationRecord): boolean {
    return record.type === "attributes"
      && (record.attributeName === "style"
        || record.attributeName === "class"
        || record.attributeName === "hidden"
        || record.attributeName === "aria-hidden")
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
