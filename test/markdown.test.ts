import { type Browser, type Page, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type ExtractResult,
  buildExtractScript,
  htmlToMarkdown,
  renderMarkdown,
} from "../src/markdown";

const PARAGRAPH =
  "Readability needs a decent amount of prose to score a node. ";
const ARTICLE_PAGE = `<!doctype html><html><head><title>Site | Post</title>
<style>body{color:red}</style><script>window.x = 1</script></head><body>
<nav><a href="/home">Home</a> <a href="/about">About</a> <a href="/blog">Blog</a></nav>
<div class="cookie-banner">We use cookies. <button>Accept</button></div>
<article><h1>The Real Post</h1>
<p>${PARAGRAPH.repeat(8)}<a href="/linked">relative link</a></p>
<p>${PARAGRAPH.repeat(8)}</p>
<table><tr><th>Name</th><th>Value</th></tr><tr><td>a</td><td>1</td></tr></table>
</article>
<footer>Copyright footer text</footer>
</body></html>`;
const LISTING_ITEMS = Array.from(
  { length: 40 },
  (_, i) =>
    `<li><a href="/post-${i}"><h3>Headline number ${i} about something</h3></a><time>Dec ${i}</time></li>`,
).join("");
const LISTING_PAGE = `<!doctype html><html><head><title>News</title></head><body>
<section class="hero"><p>${PARAGRAPH.repeat(4)}</p></section>
<ul class="cards">${LISTING_ITEMS}</ul></body></html>`;
const TINY_PAGE = `<!doctype html><html><head><title>Tiny</title></head><body>
<div id="box"><h2>Box</h2><a href="/rel">go</a></div><p>outside</p></body></html>`;

describe("htmlToMarkdown", () => {
  it("converts headings, lists, links and tables to GFM", () => {
    const md = htmlToMarkdown(
      `<h2>Title</h2><ul><li>one</li><li>two</li></ul><a href="https://x.test/">x</a>
       <table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>`,
    );
    expect(md).toContain("## Title");
    expect(md).toMatch(/^-\s+one$/m);
    expect(md).toContain("[x](https://x.test/)");
    expect(md).toContain("| A | B |");
  });

  it("drops scripts, styles and svg", () => {
    const md = htmlToMarkdown(
      "<p>keep</p><script>evil()</script><style>.a{}</style><svg><text>svg</text></svg>",
    );
    expect(md).toBe("keep");
  });

  it("replaces data-URI images with their alt text", () => {
    const md = htmlToMarkdown(
      `<img src="data:image/png;base64,AAAA" alt="logo"><img src="data:image/png;base64,BBBB">`,
    );
    expect(md).toBe("[image: logo]");
    expect(md).not.toContain("base64");
  });

  it("reduces images to alt text by default", () => {
    expect(htmlToMarkdown(`<img src="https://x.test/a.png" alt="a">`)).toBe(
      "[image: a]",
    );
  });

  it("keeps image links with images: true, but never data URIs", () => {
    const md = htmlToMarkdown(
      `<img src="https://x.test/a.png" alt="a"><img src="data:image/png;base64,AAAA" alt="b">`,
      { images: true },
    );
    expect(md).toBe("![a](https://x.test/a.png)[image: b]");
  });

  it("drops links with no text", () => {
    expect(htmlToMarkdown(`<p><a href="/x"> <svg></svg> </a>text</p>`)).toBe(
      "text",
    );
  });

  it("collapses runs of blank lines", () => {
    expect(htmlToMarkdown("<p>a</p><div></div><div></div><p>b</p>")).toBe(
      "a\n\nb",
    );
  });
});

describe("renderMarkdown", () => {
  it("adds a title, source and byline header", () => {
    const md = renderMarkdown({
      ok: true,
      mode: "readability",
      url: "https://x.test/post",
      title: "Post",
      byline: "Jane",
      html: "<p>body</p>",
    });
    expect(md).toBe(
      "# Post\n\nSource: https://x.test/post\nBy: Jane\n\nbody\n",
    );
  });

  it("falls back to the URL when there is no title", () => {
    const md = renderMarkdown({ ok: true, url: "https://x.test/", html: "" });
    expect(md.startsWith("# https://x.test/\n")).toBe(true);
  });
});

describe("buildExtractScript in a real page", { timeout: 60_000 }, () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
    await page.route("https://site.test/**", (route) => {
      const url = route.request().url();
      const body = url.includes("tiny")
        ? TINY_PAGE
        : url.includes("news")
          ? LISTING_PAGE
          : ARTICLE_PAGE;
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": "script-src 'none'" },
        body,
      });
    });
  });

  afterAll(async () => {
    await browser?.close();
  });

  async function extract(url: string, opts = {}): Promise<ExtractResult> {
    await page.goto(url);
    return (await page.evaluate(buildExtractScript(opts))) as ExtractResult;
  }

  it("extracts the article and drops nav, banner and footer despite a strict CSP", async () => {
    const result = await extract("https://site.test/post");
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("readability");
    const md = renderMarkdown(result);
    expect(md).toContain("Readability needs");
    expect(md).toContain("(https://site.test/linked)");
    expect(md).toContain("| Name | Value |");
    expect(md).not.toContain("cookies");
    expect(md).not.toContain("Copyright footer");
    expect(md).not.toContain("About");
  });

  it("leaves the live page untouched", async () => {
    await extract("https://site.test/post");
    expect(await page.locator("nav").count()).toBe(1);
    expect(await page.locator("footer").count()).toBe(1);
  });

  it("scopes to a selector with absolute links", async () => {
    const result = await extract("https://site.test/tiny", {
      selector: "#box",
    });
    expect(result.mode).toBe("selector");
    const md = renderMarkdown(result);
    expect(md).toContain("## Box");
    expect(md).toContain("[go](https://site.test/rel)");
    expect(md).not.toContain("outside");
  });

  it("reports a missing selector", async () => {
    const result = await extract("https://site.test/tiny", {
      selector: "#nope",
    });
    expect(result).toEqual({ ok: false, error: "selector not found: #nope" });
  });

  it("converts the whole body with --full", async () => {
    const result = await extract("https://site.test/post", { full: true });
    expect(result.mode).toBe("full");
    expect(renderMarkdown(result)).toContain("Copyright footer");
  });

  it("falls back to the full body when Readability keeps too little of a listing page", async () => {
    const result = await extract("https://site.test/news");
    expect(result.mode).toBe("full");
    const md = renderMarkdown(result);
    expect(md).toContain("Headline number 0");
    expect(md).toContain("Headline number 39");
  });

  it("keeps all content of a short page", async () => {
    const md = renderMarkdown(await extract("https://site.test/tiny"));
    expect(md).toContain("## Box");
    expect(md).toContain("outside");
  });
});
