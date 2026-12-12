import fs from "node:fs";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

export type ExtractMode = "readability" | "selector" | "full";

export interface ExtractOptions {
  selector?: string;
  full?: boolean;
}

export interface ExtractResult {
  ok: boolean;
  error?: string;
  mode?: ExtractMode;
  url?: string;
  title?: string;
  byline?: string | null;
  html?: string;
}

const NOISE_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "IFRAME",
  "SVG",
  "CANVAS",
  "LINK",
  "META",
]);

/**
 * Readability keeps ~90% of the visible text on real articles and under 10%
 * on listing pages it misreads (measured on Wikipedia, GitHub, HN, Python docs,
 * a blog post and a news index). Below this share, convert the full body.
 */
export const MIN_ARTICLE_TEXT_SHARE = 0.3;

export interface MarkdownOptions {
  images?: boolean;
}

let readabilitySource: string | undefined;

function loadReadabilitySource(): string {
  if (readabilitySource === undefined) {
    const file = require.resolve("@mozilla/readability/Readability.js");
    readabilitySource = fs.readFileSync(file, "utf8");
  }
  return readabilitySource;
}

/**
 * Builds a self-contained script for page.evaluate(). It runs over CDP, so a
 * page's Content-Security-Policy does not block it. Readability works on a
 * clone of the document, leaving the live page untouched.
 */
export function buildExtractScript(
  opts: ExtractOptions,
  source: string = loadReadabilitySource(),
): string {
  const options = JSON.stringify({
    selector: opts.selector ?? null,
    full: Boolean(opts.full),
    minShare: MIN_ARTICLE_TEXT_SHARE,
  });
  return `(() => {
  const module = undefined;
  ${source}
  const opts = ${options};
  const base = { url: location.href, title: document.title };
  const absolutize = (root) => {
    for (const a of root.querySelectorAll("a[href]")) a.setAttribute("href", a.href);
    for (const img of root.querySelectorAll("img[src]")) img.setAttribute("src", img.src);
    return root;
  };
  if (opts.selector) {
    const el = document.querySelector(opts.selector);
    if (!el) return { ok: false, error: "selector not found: " + opts.selector };
    return { ok: true, mode: "selector", ...base, html: absolutize(el.cloneNode(true)).outerHTML };
  }
  if (!opts.full) {
    const article = new Readability(document.cloneNode(true)).parse();
    const articleText = article && article.content ? article.textContent.trim().length : 0;
    const bodyText = document.body ? document.body.innerText.trim().length : 0;
    if (articleText > 0 && articleText >= bodyText * opts.minShare) {
      return {
        ok: true,
        mode: "readability",
        ...base,
        title: article.title || base.title,
        byline: article.byline,
        html: article.content,
      };
    }
  }
  const body = document.body ? document.body.cloneNode(true) : document.documentElement.cloneNode(true);
  return { ok: true, mode: "full", ...base, html: absolutize(body).outerHTML };
})()`;
}

function createTurndown(opts: MarkdownOptions): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "_",
  });
  td.use(gfm);
  td.remove((node) => NOISE_TAGS.has(node.nodeName.toUpperCase()));
  // Image URLs are long and rarely needed to read a page; data URIs can be
  // megabytes of base64. Keep only the alt text unless images are asked for.
  td.addRule("imagesAsAltText", {
    filter: (node) =>
      node.nodeName === "IMG" &&
      (!opts.images || (node.getAttribute("src") ?? "").startsWith("data:")),
    replacement: (_content, node) => {
      const alt = (node as HTMLElement).getAttribute("alt");
      return alt ? `[image: ${alt}]` : "";
    },
  });
  // Icon-only links (logos, social buttons) would render as "[](url)".
  td.addRule("dropEmptyLinks", {
    filter: (node) =>
      node.nodeName === "A" &&
      !(node.textContent ?? "").trim() &&
      !node.querySelector("img"),
    replacement: () => "",
  });
  return td;
}

export function htmlToMarkdown(
  html: string,
  opts: MarkdownOptions = {},
): string {
  return createTurndown(opts)
    .turndown(html)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function renderMarkdown(
  extract: ExtractResult,
  opts: MarkdownOptions = {},
): string {
  const body = htmlToMarkdown(extract.html ?? "", opts);
  const header = [`# ${extract.title || extract.url || "Untitled"}`, ""];
  const meta = [`Source: ${extract.url ?? ""}`];
  if (extract.byline) meta.push(`By: ${extract.byline}`);
  return `${[...header, ...meta, "", body].join("\n").trim()}\n`;
}
