// @vitest-environment jsdom

import { expect, it, vi } from "vitest"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { sendMessage } from "@/utils/message"
import { configWithMode, nextAnimationFrame, setUpHostContentTests, storeConfig } from "./host-content-harness"

const hostContent = setUpHostContentTests()

const LONG_TITLE = "OpenSSH adds support for composite ML-DSA 87 / ECDSA p384"
const SHORT_TITLE = "Owls in Towels"
const SUBTEXT = "168 points by weeha 4 hours ago | 30 comments"
const HACKER_NEWS = `
  <table id="hnmain"><tr><td><table><tr><td><span class="pagetop"><b><a href="news">Hacker News</a></b><a href="newest">new</a> | <a href="front">past</a> | <a href="ask">ask</a> | <a href="show">show</a></span></td><td><span class="pagetop"><a href="login">login</a></span></td></tr></table></td></tr>
  <tr><td><table>
    <tr class="athing"><td class="title"><span class="rank">1.</span></td><td class="title"><span class="titleline"><a href="https://example.com/1">${LONG_TITLE}</a></span></td></tr>
    <tr><td></td><td class="subtext" id="subtext"><span class="subline"><span class="score">168 points</span> by <a href="user">weeha</a> <span class="age"><a href="item">4 hours ago</a></span> | <a href="item">30 comments</a></span></td></tr>
    <tr class="athing"><td class="title"><span class="rank">2.</span></td><td class="title"><span class="titleline"><a href="https://example.com/2">${SHORT_TITLE}</a></span></td></tr>
  </table></td></tr></table>`

const FIRST_SENTENCE = "If you collected lists of techniques for doing great work in a lot of different fields, what would the intersection look like?"
const SECOND_SENTENCE = "Partly my goal was to create a guide that could be used by someone working in any field."
const ESSAY = `<table><tr valign="top"><td><img src="nav.gif"></td><td width="435"><font size="2">July 2023<br><br>${FIRST_SENTENCE}<br><br>${SECOND_SENTENCE}</font></td></tr></table>`

const FORMULA = `<math id="S2.m1" class="ltx_Math" alttext="d" display="inline"><semantics><mi>d</mi><annotation encoding="application/x-tex">d</annotation></semantics></math>`
const MATH_PARAGRAPH = `Let ${FORMULA} denote the embedding dimension of each attention head in the model.`

/** Waits for the requests to include `expected`, then for the page to settle. */
async function settledRequests(...expected: string[]) {
  await vi.waitFor(() => expect(hostContent.translationRequests).toEqual(expect.arrayContaining(expected)))
  await new Promise(resolve => setTimeout(resolve, 100))
  await nextAnimationFrame()
  return hostContent.translationRequests
}

it("translates Hacker News titles, long or short, and skips the top bar and the subtext in the main scope", async () => {
  document.body.innerHTML = HACKER_NEWS
  await storeConfig(configWithMode("bilingual"))
  await hostContent.start()
  const requests = await settledRequests(LONG_TITLE, SHORT_TITLE)
  expect(requests.toSorted()).toEqual([LONG_TITLE, SHORT_TITLE].toSorted())
})

it("translates the subtext too in the full scope", async () => {
  document.body.innerHTML = HACKER_NEWS
  const config = configWithMode("bilingual")
  await storeConfig({ ...config, translate: { ...config.translate, page: { ...config.translate.page, scope: "full" } } })
  await hostContent.start()
  await settledRequests(LONG_TITLE, SHORT_TITLE, SUBTEXT)
})

it("translates the subtext with the hover shortcut while the main scope skips it", async () => {
  document.body.innerHTML = HACKER_NEWS
  await storeConfig(configWithMode("bilingual"))
  await hostContent.start()
  await settledRequests(LONG_TITLE, SHORT_TITLE)

  const subtext = document.querySelector("#subtext")!
  subtext.querySelector(".score")!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, composed: true }))
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "q", code: "KeyQ", altKey: true, bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(subtext.textContent).toContain(`translated: ${SUBTEXT}`))
})

it("translates each paragraph of a page of tables and line breaks and skips its date line", async () => {
  document.body.innerHTML = ESSAY
  await storeConfig(configWithMode("bilingual"))
  await hostContent.start()
  const requests = await settledRequests(FIRST_SENTENCE, SECOND_SENTENCE)
  expect(requests.toSorted()).toEqual([FIRST_SENTENCE, SECOND_SENTENCE].toSorted())
})

it.each(["bilingual", "translationOnly"] as const)("keeps a formula unchanged in %s mode and shows a copy of it in the translation", async (mode) => {
  document.body.innerHTML = `<article><p id="para">${MATH_PARAGRAPH}</p></article>`
  const paragraph = document.querySelector("#para")!
  const formula = paragraph.querySelector("math")!
  const original = paragraph.innerHTML
  await storeConfig(configWithMode(mode))
  await hostContent.start()

  await vi.waitFor(() => expect(paragraph.querySelector(`.${CONTENT_WRAPPER_CLASS} math`)).not.toBeNull())
  const [request] = hostContent.translationRequests
  expect(request).toContain("⟦0⟧")
  expect(request).not.toContain("<math")
  const copy = paragraph.querySelector(`.${CONTENT_WRAPPER_CLASS} math`)!
  expect(copy).not.toBe(formula)
  expect(copy.getAttribute("alttext")).toBe("d")
  expect(copy.hasAttribute("id")).toBe(false)
  expect(formula.outerHTML).toBe(FORMULA)

  await sendMessage("askManagerToTogglePageTranslation", { enabled: false })
  await vi.waitFor(() => expect(paragraph.querySelector(`.${CONTENT_WRAPPER_CLASS}`)).toBeNull())
  await nextAnimationFrame()
  expect(paragraph.innerHTML).toBe(original)
  expect(paragraph.querySelector("math")).toBe(formula)
})

it("translates a README and its heading and skips its code block, branch button and About sidebar", async () => {
  const readme = "WXT is a framework for building web extensions that takes care of the build, the reload and the publishing."
  document.body.innerHTML = `
    <main><div class="Layout"><div class="Layout-main">
      <div class="file-navigation"><a class="Button--secondary Button" href="/branches"><strong>12</strong> Branches</a></div>
      <article class="markdown-body"><h2>Getting started</h2><p>${readme}</p><pre><code>npx wxt@latest init my-extension</code></pre></article></div>
      <div class="Layout-sidebar"><h2>About</h2><p>Next-gen Web Extension Framework for every browser</p></div>
    </div></main>`
  await storeConfig(configWithMode("bilingual"))
  await hostContent.start()
  const requests = await settledRequests(readme, "Getting started")
  expect(requests.toSorted()).toEqual([readme, "Getting started"].toSorted())
})

it("translates headings and short sentences with a date word in the main scope, and skips a date line", async () => {
  const body = "The weekly science column looks at what researchers learned from the long summer of field work."
  document.body.innerHTML = `<article><h1>Science Today</h1><h4>Lessons from July 2023</h4><p>${body}</p><p>Try again today.</p><p>Updated: Oct 12, 2024</p></article>`
  await storeConfig(configWithMode("bilingual"))
  await hostContent.start()
  const requests = await settledRequests("Science Today", "Lessons from July 2023", body, "Try again today.")
  expect(requests.toSorted()).toEqual(["Science Today", "Lessons from July 2023", body, "Try again today."].toSorted())
})
