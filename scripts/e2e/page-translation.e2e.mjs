/* global chrome -- worker.evaluate() runs a callback in the extension service worker. */
import assert from "node:assert/strict"
import { after, afterEach, before, it } from "node:test"
import { configureService, launchBrowser, pressTranslateShortcut, reportFailure } from "./browser.mjs"
import { OTHER_REQUEST_PREFIXES, setupDocumentFor, startFakeService } from "./fake-service.mjs"

let service
let context

before(async () => {
  service = await startFakeService()
})

after(async () => {
  await service.close()
})

/**
 * Starts the browser with the extension and applies a setup document for the
 * fake service on the settings page. Returns the popup page and the extension ID.
 */
async function setUpService() {
  const launched = await launchBrowser()
  context = launched.context
  const { page: popup, extensionId } = launched
  await configureService(popup, extensionId, setupDocumentFor(service.origin))
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  await popup.getByRole("button", { name: /Translate this page/ }).waitFor({ timeout: 10_000 })
  return { popup, extensionId }
}

/**
 * Opens a page of the fake service, translates it with Alt+E and waits for the
 * title and four paragraphs: five translated blocks. Returns the page and the
 * translated texts.
 */
async function translateArticle(path = "/article") {
  const article = await context.newPage()
  await article.goto(`${service.origin}${path}`)
  await pressTranslateShortcut(article)
  const blocks = article.locator(".jiandao-translated-block-content")
  await blocks.nth(4).waitFor({ timeout: 20_000 })
  return { article, translations: await blocks.allTextContents() }
}

afterEach(async (test) => {
  try {
    await reportFailure(test, context)
  }
  finally {
    await context?.close()
    context = undefined
  }
})

it("user translates a page with the shortcut: Given a configured service, When Alt+E is pressed on an article, Then every paragraph gets a translation and the popup shows the count", async () => {
  const { popup } = await setUpService()

  const { translations } = await translateArticle()
  assert.equal(translations.length, 5)
  assert.ok(translations.every(text => text.startsWith("【译】")), `translations: ${translations.join(" | ")}`)
  assert.ok(service.completions().length >= 1, "translation requests reached the service")

  // The popup reads the article tab's state while that tab is in front.
  await popup.reload()
  await popup.getByRole("button", { name: /Show original/ }).waitFor({ timeout: 10_000 })
  await popup.getByText("5 paragraphs").waitFor({ timeout: 10_000 })
})

it("user changes the display mode: Given a translated article in bilingual mode, When the popup changes to Translation only, Then the article shows only the translations and sends no new request", async () => {
  const { popup } = await setUpService()
  const { article } = await translateArticle()
  const requestsBefore = service.completions().length

  await popup.getByRole("button", { name: "Translation only", exact: true }).click()
  await popup.getByRole("button", { name: "Translation only", pressed: true }).waitFor()

  // Each paragraph changes on its own when its translation comes back, so wait until all of them show only a translation.
  await article.waitForFunction(() => [...document.querySelectorAll("h1, p")].every(element => element.textContent.trim().startsWith("【译】")), undefined, { timeout: 10_000 })
    .catch(async (error) => {
      const paragraphs = await article.locator("h1, p").allInnerTexts()
      throw new Error(`not every paragraph shows only its translation: ${paragraphs.join(" | ")}`, { cause: error })
    })
  assert.equal(service.completions().length, requestsBefore, "the translations came from the cache")
})

it("user changes the display mode while the page is translating: Given a slow service and an article translating in bilingual mode, When the popup changes to Translation only before the translations arrive, Then the article shows only the translations", async () => {
  const { popup } = await setUpService()
  const article = await context.newPage()
  await article.goto(`${service.origin}/article`)
  const releaseAnswers = service.holdAnswers()
  try {
    await article.bringToFront()
    await article.locator("body").click()
    await article.keyboard.press("Alt+E")
    await article.locator(".jiandao-spinner").first().waitFor({ timeout: 10_000 })

    await popup.getByRole("button", { name: "Translation only", exact: true }).click()
    await popup.getByRole("button", { name: "Translation only", pressed: true }).waitFor()
    // The page translation restarts: each paragraph waits again for its translation in the new mode.
    await article.locator(".jiandao-translated-content-wrapper[data-jiandao-translation-mode=\"translationOnly\"]").first().waitFor({ timeout: 10_000 })
  }
  finally {
    releaseAnswers()
  }

  await article.waitForFunction(() => [...document.querySelectorAll("h1, p")].every(element => element.textContent.trim().startsWith("【译】")), undefined, { timeout: 10_000 })
    .catch(async (error) => {
      const paragraphs = await article.locator("h1, p").allInnerTexts()
      throw new Error(`not every paragraph shows only its translation: ${paragraphs.join(" | ")}`, { cause: error })
    })
})

it("user translates a copy of an article: Given page context is on and the built-in prompt, When the article is translated and then a copy with another description, Then the copy gets its translations from the cache without a new request", async () => {
  const { popup, extensionId } = await setUpService()
  await popup.goto(`chrome-extension://${extensionId}/options.html`)
  await popup.getByRole("switch", { name: "Use page context" }).click()
  await popup.getByRole("switch", { name: "Use page context", checked: true }).waitFor()

  const requestsBefore = service.translationRequests().length
  const { translations: first } = await translateArticle("/article?description=First")
  const requestsAfterFirst = service.translationRequests().length
  assert.ok(requestsAfterFirst > requestsBefore, "the article reached the service")
  assert.ok(service.messages().some(([message]) => message.content.startsWith(OTHER_REQUEST_PREFIXES.summary)), "page context is on: the summary request reached the service")

  // The built-in prompt sends the page title and summary, not the description, so the model request is the same.
  const { translations: copy } = await translateArticle("/article?description=Second")
  assert.deepEqual(copy, first)
  assert.equal(service.translationRequests().length, requestsAfterFirst, "the copy sent no new translation request")
})

/** Merges `patch` into the stored translate settings, one level deep, the way the settings page writes them. */
async function updateTranslateConfig(patch) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker")
  await worker.evaluate(async (patch) => {
    const { config } = await chrome.storage.local.get("config")
    const translate = { ...config.translate }
    for (const [key, value] of Object.entries(patch))
      translate[key] = typeof value === "object" ? { ...translate[key], ...value } : value
    await chrome.storage.local.set({ config: { ...config, translate } })
  }, patch)
}

/** Opens a page with `body` served by the fake service, and focuses it. */
async function openPage(path, body) {
  service.servePage(path, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title></head><body style="max-width:640px;margin:40px auto;font:16px/1.6 Georgia,serif">${body}</body></html>`)
  const page = await context.newPage()
  await page.goto(`${service.origin}${path}`)
  await page.bringToFront()
  return page
}

/** Moves the pointer onto `locator` and presses `key`. */
async function pressOver(page, locator, key) {
  await locator.hover()
  await page.keyboard.press(key)
}

const translationsIn = (page, selector) => page.locator(`${selector} .jiandao-translated-content-wrapper`).count()

it("user opens a long article: Given a byline and paragraphs far below the viewport, When the page is translated without scrolling, Then only the paragraphs near the viewport are sent until the reader scrolls", async () => {
  await setUpService()
  const page = await openPage("/long", `<h1>Long article</h1><article>By Jane Doe, staff writer
<p id="first">The first paragraph sits at the top of the page and is visible right away.</p>
<p id="last" style="margin-top:4000px">The last paragraph is far below the viewport and waits for the reader.</p></article>`)
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.locator("#first .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.waitForTimeout(1_000)
  assert.equal(await translationsIn(page, "#last"), 0, "the last paragraph has no translation yet")
  assert.ok(!service.translationRequests().some(messages => messages.at(-1).content.includes("waits for the reader")), "the last paragraph was not sent")

  await page.locator("#last").scrollIntoViewIfNeeded()
  await page.locator("#last .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
})

it("user shows the original of a translation-only paragraph with a button: Given a button between two sentences, When the page is translated and shown in the original, Then the button keeps its place and its click handler", async () => {
  await setUpService()
  await updateTranslateConfig({ mode: "translationOnly" })
  const page = await openPage("/button", `<h1>Audio article</h1><article><p id="mixed">English introduction for the listener. <button type="button">Play audio</button> Read on here after the audio.</p></article>`)
  await page.evaluate(() => {
    window.clicks = 0
    document.querySelector("button").addEventListener("click", () => window.clicks++)
  })
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => document.querySelectorAll("#mixed .jiandao-translated-content-wrapper").length === 2 && !document.querySelector("#mixed .jiandao-spinner"), undefined, { timeout: 20_000 })
  assert.match(await page.locator("#mixed").textContent(), /^【译】.*Play audio.*【译】/s, "the button stays between the two translations")

  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
  assert.equal(await page.locator("#mixed").textContent(), "English introduction for the listener. Play audio Read on here after the audio.")
  await page.getByRole("button", { name: "Play audio" }).click()
  assert.equal(await page.evaluate(() => window.clicks), 1, "the original button still has its click handler")
})

it("user translates a paragraph with the hover shortcut: Given a paragraph with a line break and page translation off, When Alt+Q is pressed over it twice, Then both lines are translated and then both translations are removed", async () => {
  await setUpService()
  const page = await openPage("/hover", `<h1>Hover</h1><p id="lines">The first line of this short poem.<br>The second line of this short poem.</p><p id="other">Another paragraph that stays as it is.</p>`)
  const lines = page.locator("#lines")
  await pressOver(page, lines, "Alt+Q")
  await page.waitForFunction(() => document.querySelectorAll("#lines .jiandao-translated-content-wrapper").length === 2 && !document.querySelector("#lines .jiandao-spinner"), undefined, { timeout: 20_000 })
  assert.equal(await translationsIn(page, "#other"), 0, "only the paragraph under the pointer is translated")

  await pressOver(page, lines, "Alt+Q")
  await page.waitForFunction(() => !document.querySelector("#lines .jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
})

it("user restores one paragraph during translation-only page translation: Given a translated paragraph with emphasis, When Alt+Q is pressed over it, Then it shows the original and is not translated again", async () => {
  await setUpService()
  await updateTranslateConfig({ mode: "translationOnly" })
  const page = await openPage("/emphasis", `<h1>Emphasis</h1><article><p id="local">Local article text <em>with emphasis</em> ends here for the reader.</p></article>`)
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.locator("#local .jiandao-translated-content-wrapper").first().waitFor({ timeout: 20_000 })
  await page.waitForFunction(() => !document.querySelector("#local .jiandao-spinner"), undefined, { timeout: 20_000 })

  await pressOver(page, page.locator("#local"), "Alt+Q")
  await page.waitForFunction(() => document.querySelector("#local").textContent === "Local article text with emphasis ends here for the reader.", undefined, { timeout: 10_000 })
  await page.waitForTimeout(1_000)
  assert.equal(await translationsIn(page, "#local"), 0, "the restored paragraph is not translated again")
})

it("user swaps the shortcuts: Given the page shortcut moved to Alt+W and the hover shortcut to Alt+E on an open page, When Alt+E is pressed over a paragraph, Then only that paragraph is translated", async () => {
  const { popup } = await setUpService()
  const page = await openPage("/swap", `<h1>Swap</h1><p id="one">The first paragraph under the pointer.</p><p id="two">The second paragraph stays as it is.</p>`)
  await updateTranslateConfig({ page: { shortcut: "Alt+W" } })
  await updateTranslateConfig({ hover: { shortcut: "Alt+E" } })
  await page.waitForTimeout(500)

  await pressOver(page, page.locator("#one"), "Alt+E")
  await page.locator("#one .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.waitForTimeout(1_000)
  assert.equal(await translationsIn(page, "#two"), 0, "page translation did not start")
  await popup.reload()
  await popup.getByRole("button", { name: /Translate this page/ }).waitFor({ timeout: 10_000 })
})

it("user reads a page with a menu in a shadow root: Given main content scope and a nav that hosts a shadow root, When the menu adds an item after the page is translated, Then the new item stays untranslated", async () => {
  await setUpService()
  const page = await openPage("/shadow", `<h1>Shadow menu</h1><nav><my-menu></my-menu></nav><article><p id="body">The article body that the reader came for.</p></article>
<script>document.querySelector("my-menu").attachShadow({ mode: "open" }).innerHTML = "<section><p>Existing menu item for the site</p></section>"</script>`)
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.locator("#body .jiandao-translated-block-content").waitFor({ timeout: 20_000 })

  await page.evaluate(() => {
    const item = document.createElement("p")
    item.textContent = "New menu item added later by the site"
    document.querySelector("my-menu").shadowRoot.querySelector("section").append(item)
  })
  await page.waitForTimeout(1_500)
  assert.equal(await page.evaluate(() => document.querySelector("my-menu").shadowRoot.querySelectorAll(".jiandao-translated-content-wrapper").length), 0)
})

const FORMULA_PAGE = `<h1>Attention heads</h1><main>
<p id="prose">In this model, <math id="m1" class="ltx_Math" alttext="d" display="inline"><semantics><mi>d</mi><annotation encoding="application/x-tex">d</annotation></semantics></math> is the embedding dimension of each attention head.</p>
<p id="hidden-holder">Every reader of the page can see this sentence about the heads.<span id="clipped" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0">Upvote this post for the screen reader</span></p>
<p>Readers see this sentence too.<span style="position:absolute;clip:rect(0 0 0 0)">Clipped away for the screen reader</span><span style="clip-path:inset(50%)">Go to the comments of this post</span></p>
<table style="width:600px"><tr><td id="label" style="width:120px">Population</td><td id="description">The population of the city proper has grown every year since the war ended.</td></tr></table>
</main>`

/** The texts of the translation requests, joined. */
const sentTexts = () => service.translationRequests().map(messages => messages.at(-1).content).join("\n")

it("user reads a page with hidden text, a narrow label column and a formula: Given the main scope, When the page is translated and then shown in the original, Then only visible prose is sent and the formula never changes", async () => {
  await setUpService()
  const page = await openPage("/formula", FORMULA_PAGE)
  const formulaHTML = () => page.locator("#prose math").first().evaluate(math => math.outerHTML)
  const originalProse = await page.locator("#prose").innerHTML()
  const originalFormula = await formulaHTML()

  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.locator("#description .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.locator("#prose .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.waitForTimeout(1_000)

  const sent = sentTexts()
  assert.match(sent, /In this model, ⟦0⟧ is the embedding dimension/, "the formula is sent as a placeholder")
  assert.doesNotMatch(sent, /<math|Upvote this post|Clipped away|Go to the comments|Population/, `hidden text, formulas and short labels are not sent: ${sent}`)
  assert.equal(await translationsIn(page, "#label"), 0, "the narrow label cell has no translation")
  assert.equal(await formulaHTML(), originalFormula, "the formula in the page is unchanged")

  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
  assert.equal(await page.locator("#prose").innerHTML(), originalProse, "the paragraph with the formula is back as it was")
})

it("user shows the original of a translation-only paragraph with a formula: Given a paragraph with MathML, When it is translated and then shown in the original, Then the same formula element is back unchanged", async () => {
  await setUpService()
  await updateTranslateConfig({ mode: "translationOnly" })
  const page = await openPage("/formula-only", FORMULA_PAGE)
  await page.evaluate(() => {
    window.formula = document.querySelector("#prose math")
    window.formulaHTML = window.formula.outerHTML
  })
  const originalProse = await page.locator("#prose").innerHTML()

  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => document.querySelector("#prose").textContent.startsWith("【译】") && !document.querySelector("#prose .jiandao-spinner"), undefined, { timeout: 20_000 })
  assert.ok(await page.evaluate(() => window.formula.outerHTML === window.formulaHTML), "the detached formula is unchanged while the translation shows")

  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
  assert.equal(await page.locator("#prose").innerHTML(), originalProse)
  assert.ok(await page.evaluate(() => document.querySelector("#prose math") === window.formula && window.formula.outerHTML === window.formulaHTML), "the same formula element is back, unchanged")
})

// A MathJax 3 SVG formula with its glyphs in local <defs>, as the default "local" font cache writes it.
const MATHJAX_SVG = `<mjx-container class="MathJax" jax="SVG"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="2.2ex" height="1.6ex" viewBox="0 -750 1000 750"><defs><path id="MJX-1-TEX-I-1D465" d="M0 -700L480 -700L480 0L0 0Z"></path></defs><g transform="scale(1,-1)"><use data-c="1D465" xlink:href="#MJX-1-TEX-I-1D465"></use></g></svg></mjx-container>`

it("user reads formulas in translation-only mode: Given a MathJax SVG formula and a paragraph whose translation loses its placeholder, When the page is translated, Then the SVG copy still draws its glyph and the other paragraph keeps its original formula", async () => {
  await setUpService()
  await updateTranslateConfig({ mode: "translationOnly" })
  // The fake service answers with the first 24 characters of a paragraph: the first keeps its placeholder, the second loses it.
  const page = await openPage("/formula-svg", `<h1>Formulas</h1><main>
<p id="svg">Sum ${MATHJAX_SVG} of the squares.</p>
<p id="missing">The measured value stays within the allowed range <math alttext="x"><mi>x</mi></math> at all times.</p>
</main>`)
  const glyphWidth = () => page.evaluate(() => document.querySelector("#svg use").getBBox().width)
  const originalWidth = await glyphWidth()
  assert.ok(originalWidth > 0, "the glyph draws before translation")
  const originalMissing = await page.locator("#missing").innerHTML()

  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => document.querySelector("#svg").textContent.startsWith("【译】") && !document.querySelector("#svg .jiandao-spinner"), undefined, { timeout: 20_000 })
  assert.equal(await page.locator("#svg mjx-container").count(), 1, "only the copy of the formula shows")
  assert.equal(await glyphWidth(), originalWidth, "the copy draws its glyph after the formula left the page")

  for (let tries = 0; tries < 100 && !sentTexts().includes("The measured value"); tries++)
    await page.waitForTimeout(100)
  assert.match(sentTexts(), /The measured value stays within the allowed range ⟦0⟧/, "the paragraph with the formula was sent")
  await page.waitForTimeout(1_000)
  assert.equal(await translationsIn(page, "#missing"), 0, "a translation without the formula is not shown")
  assert.equal(await page.locator("#missing").innerHTML(), originalMissing, "the paragraph keeps its original text and formula")
})

const TRUNCATED_POST = "Mission control confirmed the launch window for Friday…"
const EXPANDED_POST = "Mission control confirmed the launch window for Friday and the crew will board at dawn."
const THREAD_START = "The first reply in the thread says the weather looks good"
const THREAD_REST = " for the launch and the second reply agrees with it."
const THREAD_MERGED = `${THREAD_START}${THREAD_REST}`

/**
 * A page that changes its content after it is translated, the way sites do
 * on "Show more": it updates a text node in place (React keeps the node,
 * even out of the page), replaces an ellipsis with more text, shows a
 * collapsed panel and opens a <details>. A counter ticks in one paragraph.
 * In translation-only mode the ellipsis is out of the page, so the site
 * cannot find it to remove it, and only adds the text.
 */
const SHOW_MORE_PAGE = `<style>.collapsed .panel { display: none }</style><h1>Launch updates</h1><article>
<div id="post"><span id="text">${TRUNCATED_POST}</span></div>
<button id="more" type="button">Show more</button>
<div id="thread"><span>${THREAD_START}</span><span id="ellipsis">…</span></div>
<button id="more-thread" type="button">Read more</button>
<p id="live">Viewers watching the launch stream from the visitor center right now: <span id="count">1200</span> people.</p>
<section id="faq" class="collapsed"><div><p class="panel" id="panel">The panel explains how the booster returns to the landing pad after the flight.</p></div></section>
<details id="details"><summary>Engine notes</summary><p id="details-body">Each engine ran for three full minutes on the test stand before the flight.</p></details>
</article>
<script>
window.originalText = document.querySelector("#text").firstChild
document.querySelector("#more").addEventListener("click", () => { window.originalText.data = ${JSON.stringify(EXPANDED_POST)} })
document.querySelector("#more-thread").addEventListener("click", () => {
  document.querySelector("#ellipsis")?.remove()
  document.querySelector("#thread").append(" for the launch", Object.assign(document.createElement("span"), { textContent: " and the second reply agrees with it." }))
})
setInterval(() => {
  const count = document.querySelector("#count")
  count.textContent = String(Number(count.textContent) + 1)
}, 200)
</script>`

/** Whether a translation request after the first `since` included `text`. */
const wasSent = (text, since = 0) => service.translationRequests().slice(since).some(messages => messages.at(-1).content.includes(text))

/** Clicks `button`, then waits until a new request includes `text` and `selector` has exactly one finished translation. */
async function clickAndWaitForUpdatedTranslation(page, button, selector, text) {
  const since = service.translationRequests().length
  await page.locator(button).click()
  for (let tries = 0; tries < 100 && !wasSent(text, since); tries++)
    await page.waitForTimeout(100)
  assert.ok(wasSent(text, since), `a request included: ${text}`)
  await page.waitForFunction(selector => document.querySelectorAll(`${selector} .jiandao-translated-content-wrapper`).length === 1 && !document.querySelector(`${selector} .jiandao-spinner`), selector, { timeout: 20_000 })
}

it("user expands content after the page is translated: Given a translated page in bilingual mode, When the site expands a post in place, adds text to a reply, shows a collapsed panel and opens a <details>, Then each gets one new translation and the ticking counter sends none", async () => {
  await setUpService()
  const page = await openPage("/show-more", SHOW_MORE_PAGE)
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.locator("#post .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.locator("#thread .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  assert.ok(!wasSent("booster returns") && !wasSent("three full minutes"), "the hidden panels were not sent")

  await clickAndWaitForUpdatedTranslation(page, "#more", "#post", EXPANDED_POST)
  await clickAndWaitForUpdatedTranslation(page, "#more-thread", "#thread", THREAD_MERGED)
  await page.locator("#faq").evaluate((faq) => {
    faq.className = "expanded"
  })
  await page.locator("#panel .jiandao-translated-block-content").waitFor({ timeout: 20_000 })
  await page.locator("#details summary").click()
  await page.locator("#details-body .jiandao-translated-block-content").waitFor({ timeout: 20_000 })

  await page.waitForTimeout(1_500)
  const liveRequests = service.translationRequests().filter(messages => messages.at(-1).content.includes("Viewers watching")).length
  assert.equal(liveRequests, 1, "the paragraph with the ticking counter was sent once")
  assert.equal(await translationsIn(page, "#post"), 1, "the expanded post has one translation")

  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
  assert.equal(await page.locator("#post").textContent(), EXPANDED_POST, "the expanded text stays after showing the original")
  assert.equal(await page.locator("#thread").textContent(), THREAD_MERGED)
})

it("user expands a post in translation-only mode: Given a translated post whose text node the site keeps, When the site updates that node and adds text to a reply, Then the translations follow and showing the original gives the expanded text", async () => {
  await setUpService()
  await updateTranslateConfig({ mode: "translationOnly" })
  const page = await openPage("/show-more-only", SHOW_MORE_PAGE)
  await page.locator("h1").click()
  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => ["#post", "#thread"].every(selector => document.querySelector(selector).textContent.startsWith("【译】") && !document.querySelector(`${selector} .jiandao-spinner`)), undefined, { timeout: 20_000 })
  assert.equal(await page.evaluate(() => window.originalText.isConnected), false, "the original text node is out of the page")

  await clickAndWaitForUpdatedTranslation(page, "#more", "#post", EXPANDED_POST)
  // Translation-only requests carry the paragraph's markup, so look for the added span's text.
  await clickAndWaitForUpdatedTranslation(page, "#more-thread", "#thread", "the second reply agrees with it.")
  assert.match(await page.locator("#post").textContent(), /^【译】/)

  await page.keyboard.press("Alt+E")
  await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
  assert.equal(await page.locator("#post").textContent(), EXPANDED_POST)
  assert.equal(await page.evaluate(() => document.querySelector("#text").firstChild === window.originalText), true, "the site's own text node is back")
  assert.equal(await page.locator("#thread").textContent(), `${THREAD_START}…${THREAD_REST}`)
})

for (const mode of ["bilingual", "translationOnly"]) {
  it(`user expands a post while its translation is pending (${mode}): Given a slow service and a post translating, When the site expands it in place and the old answer arrives later, Then the expanded text gets one translation and showing the original gives the expanded text`, async () => {
    await setUpService()
    await updateTranslateConfig({ mode })
    const page = await openPage(`/show-more-pending-${mode}`, SHOW_MORE_PAGE)
    const releaseAnswers = service.holdAnswers()
    let since
    try {
      await page.locator("h1").click()
      await page.keyboard.press("Alt+E")
      await page.locator("#post .jiandao-spinner").waitFor({ timeout: 20_000 })
      assert.ok(wasSent(TRUNCATED_POST), "the truncated post reached the service")
      since = service.translationRequests().length
      await page.locator("#more").click()
      // Longer than the update check and the dwell: the old answer is still pending.
      await page.waitForTimeout(1_400)
    }
    finally {
      releaseAnswers()
    }

    for (let tries = 0; tries < 100 && !wasSent(EXPANDED_POST, since); tries++)
      await page.waitForTimeout(100)
    assert.ok(wasSent(EXPANDED_POST, since), "the expanded post reached the service")
    await page.waitForFunction(() => document.querySelectorAll("#post .jiandao-translated-content-wrapper").length === 1
      && !document.querySelector("#post .jiandao-spinner")
      && document.querySelector("#post .jiandao-translated-content-wrapper").textContent.startsWith("【译】"), undefined, { timeout: 20_000 })
    await page.waitForTimeout(1_000)
    assert.equal(service.translationRequests().slice(since).filter(messages => messages.at(-1).content.includes(EXPANDED_POST)).length, 1, "the expanded post was sent once")
    assert.equal(await translationsIn(page, "#post"), 1, "the post has one translation")

    await page.keyboard.press("Alt+E")
    await page.waitForFunction(() => !document.querySelector(".jiandao-translated-content-wrapper"), undefined, { timeout: 10_000 })
    assert.equal(await page.locator("#post").textContent(), EXPANDED_POST)
  })
}
