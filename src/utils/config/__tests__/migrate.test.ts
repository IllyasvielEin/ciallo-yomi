import { describe, expect, it } from "vitest"
import { CONFIG_VERSION } from "@/types/config/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { migrateStoredConfig, upgradeConfigVersion } from "../migrate"

/** A service as Plainly 1.0 stored it: the model is an object and options use the AI SDK's names. */
const legacyConfig = {
  ...DEFAULT_CONFIG,
  version: undefined,
  providersConfig: [
    {
      id: "openai-default",
      name: "OpenAI",
      enabled: true,
      provider: "openai",
      apiKey: "sk-old",
      model: { model: "gpt-5-mini", isCustomModel: false, customModel: null },
      providerOptions: { reasoningEffort: "minimal" },
    },
  ],
}

function withoutVersion(config: object): Record<string, unknown> {
  const { version: _, ...rest } = config as Record<string, unknown>
  return rest
}

describe("migrateStoredConfig", () => {
  it("keeps a config at the current version", () => {
    expect(migrateStoredConfig(DEFAULT_CONFIG)).toEqual({ ok: true, config: DEFAULT_CONFIG })
  })

  it("reads a config without version, as 1.1.0 stored it, as version 1", () => {
    expect(migrateStoredConfig(withoutVersion(DEFAULT_CONFIG))).toEqual({ ok: true, config: DEFAULT_CONFIG })
  })

  it("reports a conflict for the 1.0 shape instead of converting it", () => {
    const result = migrateStoredConfig(withoutVersion(legacyConfig))
    expect(result.ok).toBe(false)
  })

  it("reports a conflict for a config from a newer build", () => {
    const result = migrateStoredConfig({ ...DEFAULT_CONFIG, version: CONFIG_VERSION + 1 })
    expect(result).toEqual({ ok: false, reason: `config version ${CONFIG_VERSION + 1} is newer than ${CONFIG_VERSION}` })
  })

  it("reports a conflict for a value that is not a config", () => {
    expect(migrateStoredConfig("config").ok).toBe(false)
    expect(migrateStoredConfig({ ...DEFAULT_CONFIG, version: "1" }).ok).toBe(false)
  })
})

describe("config version 2", () => {
  function asVersion1(config: typeof DEFAULT_CONFIG, pageShortcut = config.translate.page.shortcut): Record<string, unknown> {
    const { hover: _, ...translate } = config.translate
    const { scope: __, ...page } = translate.page
    return { ...config, version: 1, translate: { ...translate, page: { ...page, shortcut: pageShortcut } } }
  }

  it("adds the main scope and the default hover shortcut to a version 1 config", () => {
    expect(migrateStoredConfig(asVersion1(DEFAULT_CONFIG))).toEqual({ ok: true, config: DEFAULT_CONFIG })
  })

  it("leaves the hover shortcut empty when the page shortcut already uses its key", () => {
    const result = migrateStoredConfig(asVersion1(DEFAULT_CONFIG, "Alt+Q"))
    expect(result.ok && result.config.translate.hover.shortcut).toBe("")
    expect(result.ok && result.config.translate.page).toEqual({ shortcut: "Alt+Q", scope: "main" })
  })

  it("rejects a hover shortcut equal to the page shortcut", () => {
    const config = { ...DEFAULT_CONFIG, translate: { ...DEFAULT_CONFIG.translate, hover: { shortcut: DEFAULT_CONFIG.translate.page.shortcut } } }
    expect(migrateStoredConfig(config).ok).toBe(false)
  })
})

describe("upgradeConfigVersion", () => {
  const migrations = {
    2: (config: Record<string, unknown>) => ({ ...config, steps: ["2"] }),
    3: (config: Record<string, unknown>) => ({ ...config, steps: [...config.steps as string[], "3"] }),
  }

  it("runs each step from the stored version to the target in order", () => {
    expect(upgradeConfigVersion({ version: 1 }, 3, migrations)).toEqual({ ok: true, config: { version: 3, steps: ["2", "3"] } })
    expect(upgradeConfigVersion({ version: 2, steps: [] }, 3, migrations)).toEqual({ ok: true, config: { version: 3, steps: ["3"] } })
  })

  it("fails when a step on the way is missing", () => {
    expect(upgradeConfigVersion({ version: 1 }, 4, migrations)).toEqual({ ok: false, reason: "no migration from config version 3 to 4" })
  })
})
