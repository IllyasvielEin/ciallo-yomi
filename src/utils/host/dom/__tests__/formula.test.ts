// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { insertFormulaCopies, outerHTMLWithFormulaPlaceholders, withoutFormulaPlaceholders } from "../formula"
import { extractTextContent, walkAndLabelElement } from "../traversal"

afterEach(() => {
  document.body.replaceChildren()
})

const LATEXML = `<p id="para">Let <math id="S2.m1" class="ltx_Math" alttext="d" display="inline"><semantics><mi>d</mi><annotation encoding="application/x-tex">d</annotation></semantics></math> denote the embedding dimension and <math id="S2.m2" class="ltx_Math" alttext="n_{h}" display="inline"><semantics><msub><mi>n</mi><mi>h</mi></msub><annotation encoding="application/x-tex">n_{h}</annotation></semantics></math> the number of heads.</p>`
const KATEX = `<p id="para">The loss <span class="katex"><span class="katex-mathml"><math><mi>L</mi></math></span><span class="katex-html" aria-hidden="true"><span class="mord mathnormal">L</span></span></span> goes down.</p>`
const MATHJAX2 = `<p id="para">The value <span class="MathJax_Preview" style="display:none">x^2</span><span class="MathJax" id="MathJax-Element-1-Frame"><nobr><span class="math"><span class="mi">x</span><span class="mn">2</span></span></nobr></span><script type="math/tex" id="MathJax-Element-1">x^2</script> grows.</p>`

describe("formula placeholders", () => {
  it.each([
    ["LaTeXML", LATEXML, "Let ⟦0⟧ denote the embedding dimension and ⟦1⟧ the number of heads.", 2],
    ["KaTeX", KATEX, "The loss ⟦0⟧ goes down.", 1],
    ["MathJax 2", MATHJAX2, "The value ⟦0⟧ grows.", 1],
  ])("puts a placeholder for each visible %s formula in the text", (_, html, text, count) => {
    document.body.innerHTML = html
    const paragraph = document.querySelector<HTMLElement>("#para")!
    const formulas: Element[] = []
    expect(extractTextContent(paragraph, DEFAULT_CONFIG, "main", formulas)).toBe(text)
    expect(formulas).toHaveLength(count)
    // Without a list, formulas give no text.
    expect(extractTextContent(paragraph, DEFAULT_CONFIG, "main").replace(/\s+/g, " ")).toBe(withoutFormulaPlaceholders(text).replace(/\s+/g, " "))
  })

  it("walks the paragraph without labelling anything inside a formula", () => {
    document.body.innerHTML = KATEX + LATEXML.replace("id=\"para\"", "id=\"second\"")
    const before = [...document.querySelectorAll(".katex, math")].map(formula => formula.outerHTML)
    walkAndLabelElement(document.body, "walk", DEFAULT_CONFIG, "main")
    expect(document.querySelector("#para")?.hasAttribute("data-jiandao-paragraph")).toBe(true)
    expect(document.querySelectorAll(".katex [data-jiandao-walked], .katex[data-jiandao-walked], math [data-jiandao-walked], math[data-jiandao-walked]")).toHaveLength(0)
    expect([...document.querySelectorAll(".katex, math")].map(formula => formula.outerHTML)).toEqual(before)
  })

  it("serializes HTML with placeholders and leaves the page untouched", () => {
    document.body.innerHTML = `<p><em id="em">with <span class="katex"><span class="katex-html">x</span></span> inside</em></p>`
    const em = document.querySelector("#em")!
    const before = em.outerHTML
    const formulas: Element[] = []
    expect(outerHTMLWithFormulaPlaceholders(em, formulas)).toBe(`<em id="em">with ⟦0⟧ inside</em>`)
    expect(formulas).toEqual([document.querySelector(".katex")])
    expect(em.outerHTML).toBe(before)
  })

  it("shows a copy of each formula in place of its placeholder, without the formula's ids", () => {
    document.body.innerHTML = LATEXML
    const formulas = [...document.querySelectorAll("math")]
    const before = formulas.map(formula => formula.outerHTML)
    const translation = document.createElement("span")
    translation.innerHTML = "令 ⟦0⟧ 表示嵌入维度，⟦ 1 ⟧ 表示头数。⟦7⟧"
    expect(insertFormulaCopies(translation, formulas)).toBe(true)

    const copies = translation.querySelectorAll("math")
    expect(copies).toHaveLength(2)
    expect(copies[0].getAttribute("alttext")).toBe("d")
    expect(copies[1].getAttribute("alttext")).toBe("n_{h}")
    expect(translation.querySelector("[id]")).toBeNull()
    expect(translation.textContent).not.toContain("⟦")
    expect(translation.textContent).toContain("表示头数。")
    // The formulas in the page stay where they were, unchanged.
    expect(formulas.map(formula => formula.outerHTML)).toEqual(before)
    expect(formulas.every(formula => formula.closest("#para"))).toBe(true)
  })

  it.each([
    ["a missing placeholder", "测量值在允许范围内。"],
    ["a placeholder of no formula", "请检查数值 ⟦9⟧。"],
  ])("tells when the translation lost a formula through %s", (_, text) => {
    document.body.innerHTML = LATEXML
    const translation = document.createElement("span")
    translation.innerHTML = text.replace("。", " ⟦1⟧。")
    expect(insertFormulaCopies(translation, [...document.querySelectorAll("math")])).toBe(false)
  })

  it("keeps a MathJax SVG copy drawing its own glyphs once the formula leaves the page", () => {
    document.body.innerHTML = `<p id="para">Sum <mjx-container class="MathJax" jax="SVG"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 -750 900 750"><defs><path id="MJX-1-TEX-I-1D465" d="M0 0L400 0L400 400Z"></path><clipPath id="MJX-1-clip"><rect width="900" height="750"></rect></clipPath></defs><g clip-path="url(#MJX-1-clip)"><use data-c="1D465" xlink:href="#MJX-1-TEX-I-1D465"></use><use href="#MJX-1-TEX-I-1D465"></use><use xlink:href="#MJX-SVG-global-cache-glyph"></use></g></svg></mjx-container> grows.</p>`
    const formula = document.querySelector("mjx-container")!
    const before = formula.outerHTML
    const translation = document.createElement("span")
    translation.innerHTML = "⟦0⟧ 之和 ⟦0⟧"
    expect(insertFormulaCopies(translation, [formula])).toBe(true)
    formula.remove()

    const [first, second] = translation.querySelectorAll("mjx-container")
    const glyph = first.querySelector("path")!
    const clip = first.querySelector("clipPath")!
    expect(glyph.id).toMatch(/^MJX-1-TEX-I-1D465-ciallo-copy-\d+$/)
    const uses = first.querySelectorAll("use")
    expect(uses[0].getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe(`#${glyph.id}`)
    expect(uses[1].getAttribute("href")).toBe(`#${glyph.id}`)
    expect(first.querySelector("g")!.getAttribute("clip-path")).toBe(`url(#${clip.id})`)
    // A reference to an id outside the formula, such as the global font cache, stays.
    expect(uses[2].getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#MJX-SVG-global-cache-glyph")
    // Each copy has ids of its own, none of them the page's.
    expect(second.querySelector("path")!.id).not.toBe(glyph.id)
    expect(formula.outerHTML).toBe(before)
  })
})
