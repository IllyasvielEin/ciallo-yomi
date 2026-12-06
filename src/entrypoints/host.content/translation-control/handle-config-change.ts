import type { PageTranslationManager } from "./page-translation"
import type { Config } from "@/types/config/config"
import { watchLocalConfig } from "@/utils/config/storage"

/**
 * Handles config changes and re-translates page when translation mode or scope changes
 * while page translation is active.
 */
export function handleTranslationModeChange(
  newConfig: Config | null,
  oldConfig: Config | null,
  manager: PageTranslationManager,
): void {
  const changed = newConfig && oldConfig && (
    newConfig.translate.mode !== oldConfig.translate.mode
    || newConfig.translate.page.scope !== oldConfig.translate.page.scope
  )

  // restart() keeps the page translation on for the tab: unlike stop(), it does not tell the background that translation is off.
  if (changed && manager.isActive) {
    void manager.restart()
  }
}

/**
 * Watches the stored config for changes from the popup or the options page.
 * Returns the function that stops the watch.
 */
export function watchConfigChanges(manager: PageTranslationManager, rebindShortcuts: () => void): () => void {
  return watchLocalConfig((newConfig, oldConfig) => {
    handleTranslationModeChange(newConfig, oldConfig, manager)
    // A missing config keeps the bindings, so that the page shortcut can still explain the missing setup.
    if (newConfig && (newConfig.translate.page.shortcut !== oldConfig?.translate.page.shortcut
      || newConfig.translate.hover.shortcut !== oldConfig?.translate.hover.shortcut)) {
      rebindShortcuts()
    }
  })
}
