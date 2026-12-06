import type { PageTranslationManager } from "../page-translation"
import type { Config } from "@/types/config/config"
import { describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { handleTranslationModeChange, watchConfigChanges } from "../handle-config-change"

const { watchers } = vi.hoisted(() => ({ watchers: [] as Array<(newConfig: Config | null, oldConfig: Config | null) => void> }))
vi.mock("@/utils/config/storage", () => ({
  watchLocalConfig: (callback: (newConfig: Config | null, oldConfig: Config | null) => void) => {
    watchers.push(callback)
    return () => {}
  },
}))

function createMockConfig(mode: "bilingual" | "translationOnly"): Config {
  return { ...DEFAULT_CONFIG, translate: { ...DEFAULT_CONFIG.translate, mode } }
}

function createMockManager(isActive: boolean): PageTranslationManager {
  return {
    isActive,
    restart: vi.fn().mockResolvedValue(undefined),
  } as unknown as PageTranslationManager
}

describe("handleTranslationModeChange", () => {
  it("should trigger re-translation when mode changes and manager is active", () => {
    const manager = createMockManager(true)

    handleTranslationModeChange(
      createMockConfig("translationOnly"),
      createMockConfig("bilingual"),
      manager,
    )

    expect(manager.restart).toHaveBeenCalled()
  })

  it("restarts active translation when scope changes", () => {
    const manager = createMockManager(true)
    const main = createMockConfig("bilingual")
    const full: Config = { ...main, translate: { ...main.translate, page: { ...main.translate.page, scope: "full" } } }

    handleTranslationModeChange(full, main, manager)

    expect(manager.restart).toHaveBeenCalledOnce()
  })

  it("should not trigger when mode stays the same", () => {
    const manager = createMockManager(true)

    handleTranslationModeChange(
      createMockConfig("bilingual"),
      createMockConfig("bilingual"),
      manager,
    )

    expect(manager.restart).not.toHaveBeenCalled()
  })

  it("should not trigger when manager is not active", () => {
    const manager = createMockManager(false)

    handleTranslationModeChange(
      createMockConfig("translationOnly"),
      createMockConfig("bilingual"),
      manager,
    )

    expect(manager.restart).not.toHaveBeenCalled()
  })
})

describe("watchConfigChanges", () => {
  function withShortcuts(page: string, hover: string): Config {
    return { ...DEFAULT_CONFIG, translate: { ...DEFAULT_CONFIG.translate, page: { ...DEFAULT_CONFIG.translate.page, shortcut: page }, hover: { shortcut: hover } } }
  }

  it("binds both shortcuts again when either changes, and keeps them when the config disappears", () => {
    const rebind = vi.fn()
    watchConfigChanges(createMockManager(false), rebind)
    const notify = watchers.at(-1)!

    notify(withShortcuts("Alt+W", "Alt+Q"), withShortcuts("Alt+E", "Alt+Q"))
    notify(withShortcuts("Alt+W", "Alt+E"), withShortcuts("Alt+W", "Alt+Q"))
    expect(rebind).toHaveBeenCalledTimes(2)

    notify(withShortcuts("Alt+W", "Alt+E"), withShortcuts("Alt+W", "Alt+E"))
    notify(null, withShortcuts("Alt+W", "Alt+E"))
    expect(rebind).toHaveBeenCalledTimes(2)
  })
})
