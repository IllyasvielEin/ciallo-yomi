// @vitest-environment jsdom

import { expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS, PARAGRAPH_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { configWithMode, setUpHostContentTests, storeConfig } from "./host-content-harness"

const hostContent = setUpHostContentTests()

it("restarts active page translation when switching from main to full scope", async () => {
  document.body.innerHTML = "<nav><p>Site navigation links</p></nav><p>Article contents.</p>"
  const config = configWithMode("bilingual")
  await storeConfig(config)
  await hostContent.start()
  await vi.waitFor(() => expect(hostContent.translationRequests).toEqual(["Article contents."]))
  expect(document.querySelector(`nav .${CONTENT_WRAPPER_CLASS}`)).toBeNull()

  await storeConfig({ ...config, translate: { ...config.translate, page: { ...config.translate.page, scope: "full" } } })
  await vi.waitFor(() => expect(document.querySelector("nav")?.textContent).toContain("translated: Site navigation links"))
  expect(hostContent.stateMessages).not.toContain(false)
})

it("walks only included X text and observes a tweet appended to the primary column", async () => {
  const originalLocation = window.location
  Object.defineProperty(window, "location", { value: new URL("https://x.com/home"), configurable: true })
  try {
    document.body.innerHTML = `
      <nav><p>Page navigation</p></nav>
      <main data-testid="primaryColumn">Column heading
        <div data-testid="UserDescription">I write about music and literature.</div>
        <article>
          <div data-testid="tweetText">There is a new album out today.<span role="group">Hidden reaction count</span></div>
          <div role="group"><div data-testid="tweetText">Action bar</div></div>
        </article>
        <aside data-testid="sidebarColumn"><div data-testid="tweetText">Sidebar trend</div></aside>
      </main>`
    await storeConfig(configWithMode("bilingual"))
    await hostContent.start()
    await vi.waitFor(() => {
      expect(hostContent.translationRequests).toHaveLength(2)
      expect(hostContent.translationRequests).toContain("I write about music and literature.")
      expect(hostContent.translationRequests).toContain("There is a new album out today.")
    })
    const paragraphs = () => [...document.querySelectorAll(`[${PARAGRAPH_ATTRIBUTE}]`)].map(node => node.getAttribute("data-testid"))
    expect(paragraphs()).toEqual(["UserDescription", "tweetText"])

    const incoming = document.createElement("article")
    incoming.innerHTML = "<div data-testid=\"tweetText\">A new post arrived in the feed.</div>"
    document.querySelector("main")!.append(incoming)
    await vi.waitFor(() => expect(incoming.textContent).toContain("translated: A new post arrived in the feed."))
    expect(paragraphs()).toEqual(["UserDescription", "tweetText", "tweetText"])
    expect(hostContent.translationRequests).toHaveLength(3)
  }
  finally {
    Object.defineProperty(window, "location", { value: originalLocation, configurable: true })
  }
})

it.each(["bilingual", "translationOnly"] as const)("skips target-language paragraphs in %s without UI or a queued request", async (mode) => {
  document.body.innerHTML = `
    <p id="same">今天试了下 DeepSeek V3.2 的 function calling，效果不错</p>
    <p id="different">A paragraph in English that will be translated.</p>`
  await storeConfig(configWithMode(mode))
  const release = hostContent.holdTranslations()

  try {
    await hostContent.start()
    await vi.waitFor(() => expect(document.querySelector("#different .jiandao-spinner")).toBeTruthy())
    expect(document.querySelector(`#same .${CONTENT_WRAPPER_CLASS}, #same .jiandao-spinner`)).toBeNull()
    expect(hostContent.translationRequests).toEqual(["A paragraph in English that will be translated."])
  }
  finally {
    release()
  }
})
