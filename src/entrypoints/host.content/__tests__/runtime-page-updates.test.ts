// @vitest-environment jsdom

import { expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { PARAGRAPH_UPDATE_DELAY_MS, SCROLL_DWELL_MS } from "@/utils/constants/translate"
import { sendMessage } from "@/utils/message"
import { configWithMode, nextAnimationFrame, setUpHostContentTests, storeConfig } from "./host-content-harness"

const hostContent = setUpHostContentTests()

const TRUNCATED = "The launch went well and the team is already planning the next flight…"
const EXPANDED = "The launch went well and the team is already planning the next flight to the moon later this year."

const wrappersIn = (element: Element) => element.querySelectorAll(`.${CONTENT_WRAPPER_CLASS}`)

/** Waits until the page has had time for an update check, a dwell and a translation. */
async function settle(ms = PARAGRAPH_UPDATE_DELAY_MS + SCROLL_DWELL_MS + 200) {
  await new Promise(resolve => setTimeout(resolve, ms))
  await nextAnimationFrame()
}

async function startIn(mode: "bilingual" | "translationOnly", scope: "main" | "full" = "full") {
  const config = configWithMode(mode)
  await storeConfig({ ...config, translate: { ...config.translate, page: { ...config.translate.page, scope } } })
  await hostContent.start()
}

async function stopPageTranslation() {
  await sendMessage("askManagerToTogglePageTranslation", { enabled: false })
  await vi.waitFor(() => expect(document.querySelector(`.${CONTENT_WRAPPER_CLASS}`)).toBeNull())
  await nextAnimationFrame()
}

it("bilingual: translates a paragraph again when the site expands its text in place", async () => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${TRUNCATED}`))

  ;(post.firstChild as Text).data = EXPANDED
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`))
  await settle()
  expect(wrappersIn(post)).toHaveLength(1)
  expect(hostContent.translationRequests).toEqual([TRUNCATED, EXPANDED])

  await stopPageTranslation()
  expect(post.textContent).toBe(EXPANDED)
})

it("bilingual: merges added text, an added span and a removed ellipsis into one new translation", async () => {
  document.body.innerHTML = `<article><div id="post"><span>The launch went well and the team is planning</span><span class="more">…</span></div></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(wrappersIn(post)).toHaveLength(1))
  await settle()

  post.querySelector(".more")!.remove()
  post.append(" the next flight", Object.assign(document.createElement("span"), { textContent: " to the moon this year." }))
  const merged = "The launch went well and the team is planning the next flight to the moon this year."
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${merged}`))
  await settle()
  expect(wrappersIn(post)).toHaveLength(1)
  expect(hostContent.translationRequests).toEqual(["The launch went well and the team is planning…", merged])

  await stopPageTranslation()
  expect(post.textContent).toBe(merged)
})

it("translation only: translates again when the site changes an original text node that the translation replaced", async () => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  const text = post.firstChild as Text
  await startIn("translationOnly")
  await vi.waitFor(() => expect(post.textContent).toBe(`translated: ${TRUNCATED}`))
  expect(text.isConnected).toBe(false)
  await settle()

  // React keeps the text node and updates it, although it is out of the page.
  text.data = EXPANDED
  await vi.waitFor(() => expect(post.textContent).toBe(`translated: ${EXPANDED}`))
  await settle()
  expect(wrappersIn(post)).toHaveLength(1)

  await stopPageTranslation()
  expect(post.textContent).toBe(EXPANDED)
  expect(post.firstChild).toBe(text)
})

it("translation only: keeps the content the site adds next to a translation and translates it with the paragraph", async () => {
  document.body.innerHTML = `<article><p id="post">The launch went well and the team is planning</p></article>`
  const post = document.querySelector("#post")!
  await startIn("translationOnly")
  await vi.waitFor(() => expect(post.textContent).toBe("translated: The launch went well and the team is planning"))
  await settle()

  const more = Object.assign(document.createElement("span"), { textContent: " the next flight to the moon." })
  post.append(more)
  const merged = "The launch went well and the team is planning the next flight to the moon."
  await vi.waitFor(() => expect(post.textContent).toBe(`translated: ${merged}`))
  await settle()
  expect(wrappersIn(post)).toHaveLength(1)

  await stopPageTranslation()
  expect(post.textContent).toBe(merged)
  expect(post.lastChild).toBe(more)
})

it("translates panels that an ancestor shows by changing its class", async () => {
  const panel = "The panel explains how the rocket returns to the launch site after the flight."
  document.body.innerHTML = `<style>.collapsed .panel { display: none }</style>
    <article><p>The visible introduction to the launch of the new rocket this week.</p>
    <section id="accordion" class="collapsed"><div><p class="panel" id="panel">${panel}</p></div></section></article>`
  await startIn("bilingual")
  await settle()
  expect(hostContent.translationRequests).not.toContain(panel)

  document.querySelector("#accordion")!.className = "expanded"
  await vi.waitFor(() => expect(document.querySelector("#panel")!.textContent).toContain(`translated: ${panel}`))
})

it("translates the content of a <details> element when it opens", async () => {
  const body = "The details explain how the engines were tested before the launch of the rocket."
  document.body.innerHTML = `<style>details:not([open]) > .body { display: none }</style>
    <article><details id="details"><summary>More about the engines</summary><p class="body" id="body">${body}</p></details></article>`
  await startIn("bilingual")
  await settle()
  expect(hostContent.translationRequests).not.toContain(body)

  document.querySelector("#details")!.setAttribute("open", "")
  await vi.waitFor(() => expect(document.querySelector("#body")!.textContent).toContain(`translated: ${body}`))
})

it("translates a paragraph inside an open shadow root again when its text changes", async () => {
  document.body.innerHTML = `<article><div id="host"></div></article>`
  const root = document.querySelector("#host")!.attachShadow({ mode: "open" })
  root.innerHTML = `<section><p id="post">${TRUNCATED}</p></section>`
  const post = root.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${TRUNCATED}`))

  ;(post.firstChild as Text).data = EXPANDED
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`))
  expect(wrappersIn(post)).toHaveLength(1)
})

it("sends no request for changes that leave the source text as it was", async () => {
  document.body.innerHTML = `<article><p id="post">The stream has <span id="count">1200</span> viewers watching the launch right now.</p></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(wrappersIn(post)).toHaveLength(1))
  await settle()
  const requests = hostContent.translationRequests.length

  // A counter ticks, the site writes the same text again, and something changes inside the translation.
  document.querySelector("#count")!.textContent = "1201"
  const sameText = post.firstChild as Text
  sameText.replaceWith(document.createTextNode(sameText.data))
  wrappersIn(post)[0].append(document.createElement("span"))
  await settle()

  expect(hostContent.translationRequests).toHaveLength(requests)
  expect(wrappersIn(post)).toHaveLength(1)
})

it("sends one request for a burst of writes", async () => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(wrappersIn(post)).toHaveLength(1))
  await settle()

  const text = post.firstChild as Text
  for (const end of [" to", " to the", " to the moon", " to the moon later", " to the moon later this year."]) {
    text.data = TRUNCATED.replace("…", end)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`))
  await settle()
  expect(hostContent.translationRequests).toEqual([TRUNCATED, EXPANDED])
})

it("keeps a paragraph restored with the hover shortcut as it is when the site changes it", async () => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  await startIn("translationOnly")
  await vi.waitFor(() => expect(post.textContent).toBe(`translated: ${TRUNCATED}`))

  post.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, composed: true }))
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "q", code: "KeyQ", altKey: true, bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(post.textContent).toBe(TRUNCATED))
  ;(post.firstChild as Text).data = EXPANDED
  await settle()

  expect(post.textContent).toBe(EXPANDED)
  expect(hostContent.translationRequests).toEqual([TRUNCATED])
})

it("does not retry a failed translation while the text stays the same", async () => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  const { onMessage } = await import("@/utils/message")
  const removeFailure = onMessage("enqueueTranslateRequest", () => {
    throw new Error("service unavailable")
  })
  try {
    // The failing handler replaces the harness handler for this test.
    await startIn("bilingual")
    await vi.waitFor(() => expect(post.querySelector(".jiandao-translation-error-container")).not.toBeNull())
    await settle(1_000)
    expect(post.querySelectorAll(".jiandao-translation-error-container")).toHaveLength(1)
    expect(post.textContent).toBe(TRUNCATED)
  }
  finally {
    removeFailure()
  }
})

it("waits for the viewport before translating a changed paragraph, and skips page chrome in the main scope", async () => {
  // Elements report as visible only when the test says so.
  const observers: ManualIntersectionObserver[] = []
  class ManualIntersectionObserver {
    readonly targets = new Set<Element>()
    constructor(readonly callback: IntersectionObserverCallback) {
      observers.push(this)
    }

    observe(target: Element) { this.targets.add(target) }
    unobserve(target: Element) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
    takeRecords() { return [] }
  }
  vi.stubGlobal("IntersectionObserver", ManualIntersectionObserver)
  const showAll = () => {
    for (const observer of observers)
      observer.callback([...observer.targets].map(target => ({ target, isIntersecting: true }) as IntersectionObserverEntry), observer as unknown as IntersectionObserver)
  }

  document.body.innerHTML = `<nav><p id="menu">Browse the latest launches and the mission archive here</p></nav>
    <article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual", "main")
  showAll()
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${TRUNCATED}`))

  ;(post.firstChild as Text).data = EXPANDED
  document.querySelector("#menu")!.append(" and more launches")
  await settle()
  expect(wrappersIn(post)).toHaveLength(0)
  expect(hostContent.translationRequests).toEqual([TRUNCATED])

  showAll()
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`))
  await settle()
  expect(hostContent.translationRequests).toEqual([TRUNCATED, EXPANDED])
})

it.each(["bilingual", "translationOnly"] as const)("%s: translates the expanded text when the site expands a paragraph while its translation is pending", async (mode) => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  const release = hostContent.holdTranslations()
  await startIn(mode)
  await vi.waitFor(() => expect(hostContent.translationRequests).toEqual([TRUNCATED]))
  await vi.waitFor(() => expect(post.querySelector(".jiandao-spinner")).not.toBeNull())

  ;(post.firstChild as Text).data = EXPANDED
  // The old translation is still pending after the update check and the dwell.
  await settle()
  release()
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`))
  await settle()
  expect(hostContent.translationRequests).toEqual([TRUNCATED, EXPANDED])
  expect(wrappersIn(post)).toHaveLength(1)
  expect(post.querySelector(".jiandao-spinner")).toBeNull()
  expect(post.textContent).not.toContain(`translated: ${TRUNCATED}`)

  await stopPageTranslation()
  expect(post.textContent).toBe(EXPANDED)
})

it.each(["bilingual", "translationOnly"] as const)("%s: a content script that replaces one with a pending translation translates the paragraph", async (mode) => {
  document.body.innerHTML = `<article><p id="post">${TRUNCATED}</p></article>`
  const post = document.querySelector("#post")!
  const release = hostContent.holdTranslations()
  await startIn(mode)
  await vi.waitFor(() => expect(post.querySelector(".jiandao-spinner")).not.toBeNull())

  // An extension update injects a new content script while the answer is pending.
  hostContent.invalidate()
  expect(wrappersIn(post)).toHaveLength(0)
  await hostContent.start()
  await vi.waitFor(() => expect(hostContent.translationRequests).toEqual([TRUNCATED, TRUNCATED]), { timeout: 3_000 })
  release()
  await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${TRUNCATED}`))
  await settle()
  expect(wrappersIn(post)).toHaveLength(1)
  expect(post.querySelector(".jiandao-spinner")).toBeNull()
})

it("translates a change of the text while a counter in the same paragraph keeps ticking", async () => {
  document.body.innerHTML = `<article><p id="post"><span id="text">${TRUNCATED}</span> <span id="count">1</span> people watch.</p></article>`
  const post = document.querySelector("#post")!
  await startIn("bilingual")
  await vi.waitFor(() => expect(wrappersIn(post)).toHaveLength(1))
  await settle()

  let count = 1
  const ticking = setInterval(() => {
    document.querySelector("#count")!.textContent = String(++count)
  }, 100)
  try {
    ;(document.querySelector("#text")!.firstChild as Text).data = EXPANDED
    // Without a latest check time, the check waits until the counter stops.
    await vi.waitFor(() => expect(post.textContent).toContain(`translated: ${EXPANDED}`), { timeout: 4_000 })
  }
  finally {
    clearInterval(ticking)
  }
  expect(wrappersIn(post)).toHaveLength(1)
})
