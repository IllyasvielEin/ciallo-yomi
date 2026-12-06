// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  BLOCK_CONTENT_CLASS,
  INLINE_CONTENT_CLASS,
  NOTRANSLATE_CLASS,
} from "@/utils/constants/dom-labels"

import {
  isDontWalkIntoAndDontTranslateAsChildElement,
  isDontWalkIntoButTranslateAsChildElement,
  isFormulaElement,
  isShallowBlockHTMLElement,
  isShallowInlineHTMLElement,
  isTranslatedContentNode,
} from "../filter"

describe("isTranslatedContentNode", () => {
  it("should return true for block translated content", () => {
    const element = document.createElement("span")
    element.className = BLOCK_CONTENT_CLASS
    expect(isTranslatedContentNode(element)).toBe(true)
  })

  it("should return true for inline translated content", () => {
    const element = document.createElement("span")
    element.className = INLINE_CONTENT_CLASS
    expect(isTranslatedContentNode(element)).toBe(true)
  })

  it("should return false for non-translated content", () => {
    const element = document.createElement("div")
    element.className = "some-other-class"
    expect(isTranslatedContentNode(element)).toBe(false)
  })

  it("should return false for text nodes", () => {
    const textNode = document.createTextNode("text")
    expect(isTranslatedContentNode(textNode)).toBe(false)
  })

  it("should return true for elements with both classes", () => {
    const element = document.createElement("span")
    element.className = `${BLOCK_CONTENT_CLASS} ${INLINE_CONTENT_CLASS}`
    expect(isTranslatedContentNode(element)).toBe(true)
  })
})

describe("isDontWalkIntoButTranslateAsChildElement", () => {
  it("should return true for notranslate class", () => {
    const element = document.createElement("span")
    element.classList.add(NOTRANSLATE_CLASS)
    expect(isDontWalkIntoButTranslateAsChildElement(element)).toBe(true)
  })

  it("should return true for CODE tag", () => {
    const element = document.createElement("code")
    expect(isDontWalkIntoButTranslateAsChildElement(element)).toBe(true)
  })

  it("should return false for sr-only class", () => {
    const element = document.createElement("span")
    element.classList.add("sr-only")
    expect(isDontWalkIntoButTranslateAsChildElement(element)).toBe(false)
  })

  it("should return false for visually-hidden class", () => {
    const element = document.createElement("span")
    element.classList.add("visually-hidden")
    expect(isDontWalkIntoButTranslateAsChildElement(element)).toBe(false)
  })

  it("should return false for regular elements", () => {
    const element = document.createElement("div")
    expect(isDontWalkIntoButTranslateAsChildElement(element)).toBe(false)
  })
})

describe("inline/block display detection", () => {
  it("should treat ruby as inline", () => {
    const ruby = document.createElement("ruby")
    ruby.textContent = "大阪"

    expect(isShallowInlineHTMLElement(ruby)).toBe(true)
    expect(isShallowBlockHTMLElement(ruby)).toBe(false)
  })

  it("should not treat block ruby as inline", () => {
    const element = document.createElement("div")
    element.textContent = "大阪"
    element.style.display = "block ruby"

    expect(window.getComputedStyle(element).display).toBe("block ruby")
    expect(isShallowInlineHTMLElement(element)).toBe(false)
    expect(isShallowBlockHTMLElement(element)).toBe(true)
  })
})

describe("isDontWalkIntoAndDontTranslateAsChildElement", () => {
  it("should return true for sr-only class", () => {
    const element = document.createElement("span")
    element.classList.add("sr-only")
    expect(isDontWalkIntoAndDontTranslateAsChildElement(element)).toBe(true)
  })

  it("should return true for visually-hidden class", () => {
    const element = document.createElement("span")
    element.classList.add("visually-hidden")
    expect(isDontWalkIntoAndDontTranslateAsChildElement(element)).toBe(true)
  })

  it("should return true for aria-hidden=\"true\"", () => {
    const element = document.createElement("div")
    element.setAttribute("aria-hidden", "true")
    expect(isDontWalkIntoAndDontTranslateAsChildElement(element)).toBe(true)
  })

  it("should return true for SCRIPT tag", () => {
    const element = document.createElement("script")
    expect(isDontWalkIntoAndDontTranslateAsChildElement(element)).toBe(true)
  })

  it("should return false for regular elements", () => {
    const element = document.createElement("div")
    expect(isDontWalkIntoAndDontTranslateAsChildElement(element)).toBe(false)
  })

  describe("page chrome", () => {
    // "full" translates the page chrome too; "main" skips it, except a header inside the content.
    function mount(html: string): HTMLElement {
      document.body.innerHTML = html
      return document.querySelector("[data-target]") as HTMLElement
    }

    afterEach(() => {
      document.body.innerHTML = ""
    })

    it.each(["header", "footer", "nav"])("keeps a top-level <%s> in the full scope even when the page has an <article>", (tag) => {
      const element = mount(`<${tag} data-target></${tag}><article><p>Body</p></article>`)
      expect(isDontWalkIntoAndDontTranslateAsChildElement(element, "full", null)).toBe(false)
      expect(isDontWalkIntoAndDontTranslateAsChildElement(element, "main", null)).toBe(true)
    })

    it("keeps a <header> inside the content container in the main scope", () => {
      expect(isDontWalkIntoAndDontTranslateAsChildElement(mount(`<article><header data-target></header></article>`), "main", null)).toBe(false)
      expect(isDontWalkIntoAndDontTranslateAsChildElement(mount(`<main><div><header data-target></header></div></main>`), "main", null)).toBe(false)
    })
  })

  describe("visually hidden text", () => {
    function mount(html: string): HTMLElement {
      document.body.innerHTML = html
      return document.querySelector("[data-target]") as HTMLElement
    }

    afterEach(() => {
      document.body.innerHTML = ""
    })

    it.each([
      // jsdom cannot parse rect(0 0 0 0); the browser test covers that form.
      ["a zero clip", "position:absolute;clip:rect(0px, 0px, 0px, 0px)"],
      ["a one-pixel clip with commas", "position:absolute;clip:rect(1px, 1px, 1px, 1px)"],
      ["a 50% inset clip path", "clip-path:inset(50%)"],
      ["a one-pixel box that hides its overflow", "position:absolute;width:1px;height:1px;overflow:hidden"],
    ])("skips text hidden with %s in every scope", (_, style) => {
      const element = mount(`<span data-target style="${style}">Upvote</span>`)
      for (const scope of ["full", "main", null] as const)
        expect(isDontWalkIntoAndDontTranslateAsChildElement(element, scope, null)).toBe(true)
    })

    it.each([
      `<faceplate-screen-reader-content data-target>Go to comments</faceplate-screen-reader-content>`,
      `<span data-target class="screen-reader-text">Skip to content</span>`,
    ])("skips screen reader elements without a style sheet: %s", (html) => {
      expect(isDontWalkIntoAndDontTranslateAsChildElement(mount(html), "full", null)).toBe(true)
    })

    it.each([
      ["a clip without absolute position", "clip:rect(0 0 0 0)"],
      ["a one-pixel width alone", "width:1px;overflow:hidden"],
      ["a collapsed height alone", "height:0;overflow:hidden"],
    ])("walks text with %s", (_, style) => {
      expect(isDontWalkIntoAndDontTranslateAsChildElement(mount(`<div data-target style="${style}">Text</div>`), "full", null)).toBe(false)
    })
  })

  describe("formulas", () => {
    afterEach(() => {
      document.body.innerHTML = ""
    })

    it.each([
      `<math class="ltx_Math" alttext="d"><semantics><mi>d</mi></semantics></math>`,
      `<span class="katex"><span class="katex-mathml"></span><span class="katex-html" aria-hidden="true">x</span></span>`,
      `<span class="katex-display"><span class="katex">x</span></span>`,
      `<mjx-container class="MathJax" jax="CHTML"><mjx-math></mjx-math></mjx-container>`,
      `<span class="MathJax" id="MathJax-Element-1-Frame"><span class="math">x</span></span>`,
      `<table class="ltx_equation ltx_eqn_table"><tbody><tr><td>x</td></tr></tbody></table>`,
    ])("never walks a formula, in any scope, without reading its style: %s", (html) => {
      document.body.innerHTML = html
      const formula = document.body.firstElementChild as HTMLElement
      const getComputedStyle = vi.spyOn(window, "getComputedStyle")
      expect(isFormulaElement(formula)).toBe(true)
      for (const scope of ["full", "main", null] as const)
        expect(isDontWalkIntoAndDontTranslateAsChildElement(formula, scope, null)).toBe(true)
      // jsdom cannot compute the style of a MathML element; a browser can, but need not.
      expect(getComputedStyle).not.toHaveBeenCalled()
      getComputedStyle.mockRestore()
    })
  })
})
