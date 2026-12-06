// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest"
import { classWords, isMetadataText } from "../content-noise"
import { isExcludedByScope } from "../content-scope"

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const PROSE = "This paragraph is part of the article that the reader came to the page for, and it reads as a full sentence with several clauses."

function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector)
  if (!found)
    throw new Error(`no element for ${selector}`)
  return found
}

function expectSkippedInMainOnly(selector: string) {
  expect(isExcludedByScope(element(selector), "main", null), selector).toBe(true)
  expect(isExcludedByScope(element(selector), "full", null), selector).toBe(false)
}

function expectKept(selector: string) {
  expect(isExcludedByScope(element(selector), "main", null), selector).toBe(false)
}

/** Gives `selector` a layout box of `width` pixels, as a browser would. */
function layOut(selector: string, width: number) {
  vi.spyOn(element(selector), "getBoundingClientRect").mockReturnValue({ width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)
}

describe("class words", () => {
  it("splits class names and ids at dashes, underscores and camelCase humps", () => {
    document.body.innerHTML = `<div id="mw-panel-toc" class="Layout-sidebar ds-announcement-text upper-deck__text sidebarSection__oqw6Y8"></div>`
    expect([...classWords(element("div"))]).toEqual(expect.arrayContaining(["layout", "sidebar", "announcement", "deck", "section", "toc"]))
  })

  it("ignores layout utility classes such as align-baseline", () => {
    document.body.innerHTML = `<table><tr class="ltx_equation ltx_align_baseline items-baseline"></tr></table>`
    expect(classWords(element("tr")).has("baseline")).toBe(false)
  })
})

describe("metadata text", () => {
  it.each([
    "Asked 12 years, 5 months ago",
    "Viewed 1.9m times",
    "July 2023",
    "Oct 2024",
    "12 Dec 2024",
    "Updated: Oct 12, 2024",
    "168 points by weeha 4 hours ago | 30 comments",
    "168 points by weeha 4 hours ago | hide | past | 30 comments",
    "12 Branches",
    "alice · 3f9c2ab · 3 days ago",
    "2024年10月12日",
  ])("treats %j as metadata", (text) => {
    expect(isMetadataText(text)).toBe(true)
  })

  it.each([
    "OpenSSH adds support for composite ML-DSA 87 / ECDSA p384 (github.com/openssh)",
    "Llama 3 released 2 days ago",
    "The State of AI, Oct 2024",
    "Tokyo was the first city in Asia to host the Summer Olympics in 1964.",
    "On September 7, 2013, the IOC selected Tokyo to host the 2020 Summer Olympics.",
    "Ask Question",
    "Show HN: I built a database in 3 weeks",
    "東京都は日本の首都である。",
    "Try again today.",
    "Lessons from July 2023",
  ])("keeps %j", (text) => {
    expect(isMetadataText(text)).toBe(false)
  })
})

describe("main scope noise on site slices", () => {
  it("skips a Stack Overflow button link and the short blocks outside role=main, and keeps the question title", () => {
    document.body.innerHTML = `
      <div id="content">
        <div id="question-header">
          <h1 id="title"><a href="/q/1">Why is processing a sorted array faster than processing an unsorted array?</a></h1>
          <div class="ml12 aside-cta"><a id="ask" href="/questions/ask" class="ws-nowrap s-btn s-btn__filled">Ask Question</a></div>
        </div>
        <div id="stats" class="d-flex fw-wrap"><div class="flex--item"><span>Asked</span> <time datetime="2012-06-27">12 years, 5 months ago</time></div></div>
        <div id="mainbar" role="main"><div class="s-prose"><p id="question">${PROSE} ${PROSE}</p><p>${PROSE} ${PROSE}</p></div></div>
      </div>`
    expectSkippedInMainOnly("#ask")
    expectSkippedInMainOnly("#stats")
    expectKept("#question-header")
    expectKept("#title")
    expectKept("#question")
  })

  it("skips the Hacker News top bar and subtext and keeps every story title, long or short", () => {
    document.body.innerHTML = `
      <table id="hnmain"><tr><td><table id="topbar"><tr><td><span class="pagetop"><b class="hnname"><a href="news">Hacker News</a></b><a href="newest">new</a> | <a href="front">past</a> | <a href="newcomments">comments</a> | <a href="ask">ask</a> | <a href="show">show</a> | <a href="jobs">jobs</a> | <a href="submit">submit</a></span></td><td><span class="pagetop"><a href="login">login</a></span></td></tr></table></td></tr>
      <tr><td><table id="stories">
        <tr class="athing submission" id="long"><td class="title"><span class="rank">1.</span></td><td class="votelinks"><a href="vote"><div class="votearrow"></div></a></td><td class="title"><span class="titleline"><a href="https://example.com">OpenSSH adds support for composite ML-DSA 87 / ECDSA p384</a><span class="sitebit comhead"> (<a href="from"><span class="sitestr">github.com/openssh</span></a>)</span></span></td></tr>
        <tr><td colspan="2"></td><td class="subtext" id="subtext"><span class="subline"><span class="score">168 points</span> by <a href="user">weeha</a> <span class="age"><a href="item">4 hours ago</a></span> | <a href="item">30&nbsp;comments</a></span></td></tr>
        <tr class="athing submission" id="short"><td class="title"><span class="rank">2.</span></td><td class="votelinks"><a href="vote"><div class="votearrow"></div></a></td><td class="title"><span class="titleline"><a href="https://owls.example">Owls in Towels</a><span class="sitebit comhead"> (<a href="from"><span class="sitestr">owls.org</span></a>)</span></span></td></tr>
      </table></td></tr></table>`
    expectSkippedInMainOnly("#topbar")
    expectSkippedInMainOnly("#subtext")
    expectKept("#hnmain")
    expectKept("#stories")
    expectKept("#long")
    expectKept("#long .titleline")
    expectKept("#short")
    expectKept("#short .titleline")
  })

  it("skips the MDN Baseline indicator and keeps the heading and prose", () => {
    document.body.innerHTML = `
      <main id="content"><div class="layout__header"><h1>Document: querySelector() method</h1>
        <details class="baseline-indicator high"><summary><div class="status-title">Baseline</div><div class="pill">Widely available</div></summary>
          <div class="extra"><p>This feature is well established and works across many devices and browser versions. It’s been available across browsers since July 2015.</p></div></details></div>
        <div class="section-content"><p id="intro">${PROSE}</p><pre><code>document.querySelector(".a")</code></pre></div></main>`
    expectSkippedInMainOnly(".baseline-indicator")
    expectKept(".layout__header")
    expectKept("h1")
    expectKept("#intro")
  })

  it("skips the GitHub About sidebar and branch button links and keeps the README", () => {
    document.body.innerHTML = `
      <main><div class="Layout"><div class="Layout-main">
        <div class="file-navigation"><a id="branches" class="Button--secondary Button" href="/branches"><strong>12</strong> Branches</a></div>
        <article class="markdown-body"><h1>WXT</h1><p id="readme">${PROSE}</p><pre><code>npx wxt@latest init</code></pre></article></div>
        <div class="Layout-sidebar"><div class="BorderGrid"><h2>About</h2><p>⚡ Next-gen Web Extension Framework</p><a class="topic-tag" href="/t/hmr">hmr</a></div></div>
      </div></main>`
    expectSkippedInMainOnly(".Layout-sidebar")
    expectSkippedInMainOnly("#branches")
    expectKept(".Layout")
    expectKept(".Layout-main")
    expectKept("#readme")
  })

  it("skips the Wikipedia infobox and keeps a paragraph with many links", () => {
    document.body.innerHTML = `
      <main id="content"><div class="mw-parser-output">
        <table class="infobox ib-settlement vcard"><tr><th scope="row" class="infobox-label">Country</th><td class="infobox-data"><a href="/Japan">Japan</a></td></tr></table>
        <p id="lead"><a href="/a">Tokyo</a>, officially the <a href="/b">Tokyo Metropolis</a>, is the <a href="/c">capital</a> and <a href="/d">most populous city</a> of <a href="/e">Japan</a>. The population of the city proper is about fourteen million.</p>
      </div></main>`
    expectSkippedInMainOnly(".infobox")
    expectKept("#lead")
    expectKept(".mw-parser-output")
  })

  it("skips the arXiv announcement bar and keeps the abstract", () => {
    document.body.innerHTML = `
      <div id="announcement-banner" class="ds-announcement"><span class="ds-announcement-text">arXiv is now an independent nonprofit!</span></div>
      <div class="ltx_page_main"><article class="ltx_document"><h1 class="ltx_title">DeepSeek-V3 Technical Report</h1><div class="ltx_abstract"><p id="abstract">${PROSE}</p></div></article></div>`
    expectSkippedInMainOnly("#announcement-banner")
    expectKept(".ltx_page_main")
    expectKept("#abstract")
  })

  it("skips the Ars Technica eyebrow and byline and keeps the headline and deck sentence", () => {
    document.body.innerHTML = `
      <article><header><div class="upper-deck"><span class="upper-deck__text">Policy</span></div>
        <h1>A long headline about regulators and the companies they regulate</h1>
        <p class="dek">Regulators want more answers from the companies, and the companies have said little about it so far in public.</p>
        <div class="byline"><a href="/author">Jane Doe</a> – <time>Dec 5, 2024 4:30 pm</time></div></header>
        <div class="post-content"><p>${PROSE}</p></div></article>`
    expectSkippedInMainOnly(".upper-deck")
    expectSkippedInMainOnly(".upper-deck__text")
    expectSkippedInMainOnly(".byline")
    expectKept("header")
    expectKept("h1")
    expectKept(".dek")
  })
})

describe("main scope noise keeps the article", () => {
  it("keeps a box with an auxiliary name that holds prose paragraphs", () => {
    document.body.innerHTML = `<div class="page-meta-wrapper"><p>${PROSE}</p><p>${PROSE}</p><p>${PROSE}</p></div>`
    expectKept(".page-meta-wrapper")
  })

  it("keeps an auxiliary span inside a prose paragraph", () => {
    document.body.innerHTML = `<p>${PROSE} <span class="meta">aside</span> and more.</p>`
    expectKept(".meta")
  })

  it("keeps a button-styled link inside a paragraph", () => {
    document.body.innerHTML = `<p>${PROSE} <a class="btn" href="/x">download it</a>.</p>`
    expectKept(".btn")
  })

  it("keeps a short heading inside and outside a dominant main", () => {
    document.body.innerHTML = `<h1 id="outside">Intro</h1><main><h1 id="inside">Intro</h1><p>${PROSE} ${PROSE} ${PROSE} ${PROSE}</p></main>`
    expectKept("#outside")
    expectKept("#inside")
  })

  it("keeps blocks outside a main that does not hold the article", () => {
    document.body.innerHTML = `<main><p>Short teaser.</p></main><div id="article"><div id="note">A short note.</div><p>${PROSE} ${PROSE} ${PROSE} ${PROSE}</p></div>`
    expectKept("#note")
  })

  it("keeps a long block outside a dominant main", () => {
    document.body.innerHTML = `<main><p>${PROSE} ${PROSE} ${PROSE} ${PROSE}</p></main><div id="comment"><div>${PROSE} ${PROSE}</div></div>`
    expectKept("#comment")
  })

  it("keeps the main table and its cells on a page made of tables and line breaks", () => {
    document.body.innerHTML = `<table id="page"><tr><td id="nav"><img src="nav.gif"></td><td id="body" width="435"><font>July 2023<br><br>${PROSE}<br><br>${PROSE}</font></td></tr></table>`
    expectKept("#page")
    expectKept("#body")
    expectKept("font")
  })

  it("keeps a list of article title links", () => {
    document.body.innerHTML = `<ul id="see-also"><li><a href="/1">History of computing hardware</a></li><li><a href="/2">Timeline of programming languages</a></li><li><a href="/3">List of pioneers in computer science</a></li></ul>`
    expectKept("#see-also")
  })
})

describe("table label cells", () => {
  const TABLE = `<table><tr><th id="key" scope="row">Area</th><td id="value">2,194 km²</td><td id="sentence">The area includes the islands far to the south of the city in the Pacific Ocean.</td></tr></table>`

  it("skips row headers of key-value tables without layout", () => {
    document.body.innerHTML = TABLE
    expectSkippedInMainOnly("#key")
    expectKept("#value")
  })

  it("skips short cells of a narrow column and keeps wide ones and sentences", () => {
    document.body.innerHTML = TABLE
    layOut("#value", 120)
    layOut("#sentence", 120)
    expectSkippedInMainOnly("#value")
    expectKept("#sentence")
  })

  it("keeps a short cell of a wide column", () => {
    document.body.innerHTML = TABLE
    layOut("#value", 480)
    expectKept("#value")
  })

  it.each([
    ["a thead", `<thead><tr><th id="head">Status</th><th>Meaning</th></tr></thead>`],
    ["column headers", `<tr><th id="head" scope="col">Status</th><th scope="col">Meaning</th></tr>`],
  ])("keeps the narrow cells of a data table with %s", (_, header) => {
    document.body.innerHTML = `<table><caption>Review states</caption>${header}<tbody><tr><td id="state">Pending</td><td id="meaning">Awaiting review</td></tr></tbody></table>`
    for (const selector of ["#head", "#state", "#meaning"])
      layOut(selector, 77)
    expectKept("#head")
    expectKept("#state")
    expectKept("#meaning")
  })
})

describe("dominant main", () => {
  it("does not measure the page's paragraphs when no main can hold the article", () => {
    document.body.innerHTML = `<article><p id="para">${PROSE}</p><div id="box">Short box</div></article>`
    const scan = vi.spyOn(document.body, "querySelectorAll")
    expectKept("#box")
    expect(scan).not.toHaveBeenCalled()
  })
})
