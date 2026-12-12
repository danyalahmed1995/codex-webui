import type { Root, RootContent, Element } from "hast";

export interface MarkdownFragments {
  settled: string[];
  tail: string;
}

/** Keep long, settled sections memoizable. Only cut at a confirmed top-level
 * blank-line boundary, never inside fenced code, lists, or display math.
 * Reference definitions and raw HTML need one shared Markdown document.
 * The final answer is always rendered by the canonical, unsplit renderer. */
export function splitStreamingMarkdown(text: string, minChunk = 900): MarkdownFragments {
  const settled: string[] = [];
  if (text.length < minChunk * 2 || /^\s{0,3}\[[^\]\n]+\]:/m.test(text) ||
      /<!--|<\/?(?:pre|div|table|script|style|details|section|blockquote)\b/i.test(text) ||
      /\\\[|\\begin\{/.test(text) || /^\s*\$\$[^\n]*\S/m.test(text)) return { settled, tail: text };
  let start = 0;
  let offset = 0;
  let afterBlank = false;
  let fence: { char: string; length: number } | null = null;
  let math = false;
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  for (const raw of lines) {
    const lineStart = offset;
    offset += raw.length;
    const line = raw.replace(/\r?\n$/, "");
    const trimmed = line.trim();
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      afterBlank = false;
      continue;
    }
    if (math) {
      if (/^\s*\$\$\s*$/.test(line)) math = false;
      afterBlank = false;
      continue;
    }
    if (!trimmed) { afterBlank = true; continue; }
    // Wait for a complete next line. A partial list marker, reference, or
    // delimiter may still change its meaning as more tokens arrive.
    const completeLine = raw.endsWith("\n");
    const independent = /^\S/.test(line) &&
      !/^(?:[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)|>|\||\[|={2,}\s*$|-{2,}\s*$)/.test(line);
    if (afterBlank && completeLine && independent && lineStart - start >= minChunk) {
      settled.push(text.slice(start, lineStart));
      start = lineStart;
    }
    afterBlank = false;
    const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (open) fence = { char: open[1][0], length: open[1].length };
    if (/^\s*\$\$\s*$/.test(line)) math = true;
  }
  return { settled, tail: text.slice(start) };
}

type Parent = { children: RootContent[] };
type Tail = { parent: Parent; index: number; node: RootContent };
const ATOMIC = new Set(["img", "hr", "br", "input", "math", "svg"]);
const HIDDEN = new Set(["script", "style", "annotation", "annotation-xml"]);

function findTail(parent: Parent): Tail | null {
  for (let index = parent.children.length - 1; index >= 0; index--) {
    const node = parent.children[index];
    if (node.type === "text" && node.value.trim()) return { parent, index, node };
    if (node.type !== "element" || HIDDEN.has(node.tagName) || node.properties.ariaHidden === "true") continue;
    const classes = Array.isArray(node.properties.className) ? node.properties.className : [];
    // Do not insert markers inside KaTeX's accessibility or layout trees.
    if (ATOMIC.has(node.tagName) || classes.includes("katex") || classes.includes("katex-display")) {
      return { parent, index, node };
    }
    const nested = findTail(node);
    if (nested) return nested;
  }
  return null;
}

function caret(): Element {
  return { type: "element", tagName: "span", properties: { className: ["stream-caret"], ariaHidden: "true" }, children: [] };
}

let segmenter: Intl.Segmenter | undefined;

/** Find only the final few graphemes, not every character in a large code block. */
function suffixStart(text: string, count: number): number {
  let end = text.length;
  if (typeof Intl.Segmenter === "function") {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const segments = segmenter.segment(text);
    for (let i = 0; i < count && end > 0; i++) end = segments.containing(end - 1)?.index ?? 0;
    return end;
  }
  for (let i = 0; i < count && end > 0; i++) {
    end--;
    const unit = text.charCodeAt(end);
    if (unit >= 0xdc00 && unit <= 0xdfff && end > 0) {
      const previous = text.charCodeAt(end - 1);
      if (previous >= 0xd800 && previous <= 0xdbff) end--;
    }
  }
  return end;
}

/** A rehype transform: insert a zero-width inline caret at the actual last
 * rendered glyph (including formatted text, list items, table cells or code).
 * Only a tiny, newly-arrived suffix gets an opacity-only reveal animation. */
export function rehypeStreamingTail(options: { revealChars: number; revision: number }) {
  return (tree: Root) => {
    const tail = findTail(tree);
    if (!tail) {
      tree.children.push({ type: "element", tagName: "p", properties: {}, children: [caret()] });
      return;
    }
    const { parent, index, node } = tail;
    if (node.type !== "text") {
      parent.children.splice(index + 1, 0, caret());
      return;
    }
    // Markdown often inserts trailing newlines into code blocks. Preserve
    // them verbatim but place the caret beside the last visible character.
    const end = node.value.trimEnd();
    const whitespace = node.value.slice(end.length);
    const replacement: RootContent[] = [];
    if (options.revealChars > 0) {
      const cut = suffixStart(end, Math.min(options.revealChars, 32));
      const prefix = end.slice(0, cut);
      const suffix = end.slice(cut);
      if (prefix) replacement.push({ type: "text", value: prefix });
      if (suffix) replacement.push({
        type: "element", tagName: "span",
        properties: { className: ["stream-reveal"], "data-stream-revision": options.revision },
        children: [{ type: "text", value: suffix }],
      });
    } else replacement.push({ type: "text", value: end });
    replacement.push(caret());
    if (whitespace) replacement.push({ type: "text", value: whitespace });
    parent.children.splice(index, 1, ...replacement);
  };
}
