import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_BATCH_TRANSLATE_PROMPT, DEFAULT_TRANSLATE_SYSTEM_PROMPT } from "@/utils/constants/prompt"
import { composeTranslateSystemPrompt, getTranslatePromptFromConfig } from "../translate"

describe("composeTranslateSystemPrompt", () => {
  it("places the default batch rules ahead of the document metadata", () => {
    const result = composeTranslateSystemPrompt(DEFAULT_TRANSLATE_SYSTEM_PROMPT, true)

    expect(result.indexOf("## Translation Rules")).toBeLessThan(result.indexOf("## Multi-paragraph Translation Rules"))
    expect(result.indexOf("## Multi-paragraph Translation Rules")).toBeLessThan(result.indexOf("## Document Metadata"))
    expect(result).toContain(DEFAULT_BATCH_TRANSLATE_PROMPT.trimEnd())
  })

  it("keeps the prefix through the batch rules identical across titles", () => {
    const [first, second] = ["First page", "A different page"].map(webTitle =>
      getTranslatePromptFromConfig(DEFAULT_CONFIG.translate, "English", "Text", { isBatch: true, context: { webTitle } }).systemPrompt,
    )

    const prefix = first.slice(0, first.indexOf("## Document Metadata"))
    expect(prefix).toContain(DEFAULT_BATCH_TRANSLATE_PROMPT.trimEnd())
    expect(second.startsWith(prefix)).toBe(true)
    expect(first).toContain("Webpage title: First page")
    expect(second).toContain("Webpage title: A different page")
  })

  it("preserves the non-batch prompt byte for byte", () => {
    expect(composeTranslateSystemPrompt(DEFAULT_TRANSLATE_SYSTEM_PROMPT, false)).toBe(DEFAULT_TRANSLATE_SYSTEM_PROMPT)
  })

  it("appends batch rules to a custom prompt with no page tokens", () => {
    expect(composeTranslateSystemPrompt("Translate {{input}}.", true)).toBe(`Translate {{input}}.\n\n${DEFAULT_BATCH_TRANSLATE_PROMPT}`)
  })
})
