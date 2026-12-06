// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest"
import { getSiteContentRule, isExcludedByScope } from "../content-scope"

afterEach(() => {
  document.body.replaceChildren()
})

describe("content scope", () => {
  it("excludes generic chrome and form widgets in main scope", () => {
    document.body.innerHTML = `
      <header data-skip>Page header</header>
      <nav data-skip>Nav</nav>
      <aside data-skip>Sidebar</aside>
      <footer data-skip>Footer</footer>
      <form data-skip>Form</form>
      <menu data-skip>Menu</menu>
      <dialog data-skip>Dialog</dialog>
      <div data-skip role="navigation">Landmark</div>
      <div data-skip role="combobox">Picker</div>
      <div data-skip aria-autocomplete="list">Autocomplete</div>
      <main><article><header id="heading">Article header</header></article></main>`

    for (const excluded of document.querySelectorAll<HTMLElement>("[data-skip]")) {
      expect(isExcludedByScope(excluded, "main", null), excluded.outerHTML).toBe(true)
      expect(isExcludedByScope(excluded, "full", null), excluded.outerHTML).toBe(false)
    }
    expect(isExcludedByScope(document.querySelector<HTMLElement>("#heading")!, "main", null)).toBe(false)
  })

  it("keeps site exclusions in full scope and checks the hostname boundary", () => {
    const rule = getSiteContentRule("Mobile.X.COM")
    expect(rule).toBe(getSiteContentRule("twitter.com"))
    expect(rule).not.toBeNull()
    expect(getSiteContentRule("unrelated-x.com")).toBeNull()

    document.body.innerHTML = "<div role=\"group\">Actions</div><p>Outside the site includes</p>"
    expect(isExcludedByScope(document.querySelector("div")!, "full", rule)).toBe(true)
    expect(isExcludedByScope(document.querySelector("p")!, "full", rule)).toBe(false)
    expect(isExcludedByScope(document.querySelector("p")!, "main", rule)).toBe(true)
  })
})
