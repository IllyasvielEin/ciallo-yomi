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
    insertFormulaCopies(translation, formulas)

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
})
