// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { sendMessage } from "@/utils/message"
import { configWithMode, nextAnimationFrame, setUpHostContentTests, storeConfig } from "./host-content-harness"

const hostContent = setUpHostContentTests({ pageTranslation: false })
const WRAPPER = `.${CONTENT_WRAPPER_CLASS}`
const PASSAGE = "Only the paragraph under the pointer should be translated."

function hover(target: Element) {
  target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, composed: true }))
}

function press(key = "q", target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, altKey: true, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

describe("hover translation", () => {
  it.each(["bilingual", "translationOnly"] as const)("toggles one paragraph in %s mode while page translation is off", async (mode) => {
    document.body.innerHTML = `<nav><p id="passage">${PASSAGE}</p></nav><p id="other">Another paragraph entirely.</p>`
    await storeConfig(configWithMode(mode))
    await hostContent.start()
    const paragraph = document.querySelector("#passage")!

    hover(paragraph)
    expect(press()).toBe(true)
    await vi.waitFor(() => expect(paragraph.textContent).toContain(`translated: ${PASSAGE}`))
    expect(document.querySelector("#other")?.querySelector(WRAPPER)).toBeNull()
    expect(hostContent.translationRequests).toEqual([PASSAGE])
    expect(hostContent.stateMessages).toEqual([])

    hover(paragraph.querySelector(WRAPPER)!)
    expect(press()).toBe(true)
    await vi.waitFor(() => expect(paragraph.textContent).toBe(PASSAGE))
    expect(paragraph.querySelector(WRAPPER)).toBeNull()
    expect(hostContent.stateMessages).toEqual([])
  })

  it("keeps a hovered paragraph from being requested again when page translation starts", async () => {
    document.body.innerHTML = `<p id="passage">${PASSAGE}</p><p id="other">This other paragraph should also be translated.</p>`
    await storeConfig(configWithMode("bilingual"))
    await hostContent.start()
    hover(document.querySelector("#passage")!)
    press()
    await vi.waitFor(() => expect(document.querySelector("#passage")?.textContent).toContain("translated:"))
    expect(hostContent.stateMessages).toEqual([])

    await sendMessage("askManagerToTogglePageTranslation", { enabled: true })
    await vi.waitFor(() => expect(document.querySelector("#other")?.textContent).toContain("translated:"))
    expect(hostContent.translationRequests.filter(text => text === PASSAGE)).toHaveLength(1)
    expect(document.querySelectorAll(`#passage ${WRAPPER}`)).toHaveLength(1)
    expect(hostContent.stateMessages).toEqual([true])
  })

  it("ignores the shortcut during editing", async () => {
    document.body.innerHTML = `<p>${PASSAGE}</p><input>`
    await storeConfig(configWithMode("bilingual"))
    await hostContent.start()
    hover(document.querySelector("p")!)

    expect(press("q", document.querySelector("input")!)).toBe(false)
    await nextAnimationFrame()
    expect(hostContent.translationRequests).toEqual([])
  })

  it("skips a hovered paragraph already in the target language", async () => {
    document.body.innerHTML = "<p>这段文字已经是中文，不需要翻译。</p>"
    await storeConfig(configWithMode("bilingual"))
    await hostContent.start()
    const paragraph = document.querySelector("p")!
    hover(paragraph)
    expect(press()).toBe(true)
    await nextAnimationFrame()
    expect(paragraph.querySelector(WRAPPER)).toBeNull()
    expect(hostContent.translationRequests).toEqual([])
    expect(hostContent.stateMessages).toEqual([])
  })

  it("binds nothing for an empty shortcut and rebinds after a config change", async () => {
    document.body.innerHTML = `<p>${PASSAGE}</p>`
    const config = configWithMode("bilingual")
    await storeConfig({ ...config, translate: { ...config.translate, hover: { shortcut: "" } } })
    await hostContent.start()
    const paragraph = document.querySelector("p")!
    hover(paragraph)
    expect(press()).toBe(false)
    expect(hostContent.translationRequests).toEqual([])

    await storeConfig({ ...config, translate: { ...config.translate, hover: { shortcut: "Alt+W" } } })
    await nextAnimationFrame()
    hover(paragraph)
    expect(press()).toBe(false)
    expect(press("w")).toBe(true)
    await vi.waitFor(() => expect(paragraph.textContent).toContain("translated:"))

    hostContent.invalidate()
    hover(paragraph)
    expect(press("w")).toBe(false)
  })
})
