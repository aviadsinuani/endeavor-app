import { describe, expect, it } from "vitest";
import {
  extractHeadings,
  hasFencedCodeBlocks,
  hasMathDelimiters,
  normalizeLatexMath,
  splitSpecialBlocks,
} from "../markdownPreprocess";

describe("markdownPreprocess", () => {
  it("detects math delimiters while ignoring prices and fenced/inline code", () => {
    expect(hasMathDelimiters("This costs $50 today.")).toBe(false);
    expect(hasMathDelimiters("Inline `$x + y$` code is not math.")).toBe(false);
    expect(
      hasMathDelimiters("```bash\necho $HOME $USER\n```")
    ).toBe(false);
    expect(hasMathDelimiters("Euler: $e^{i\\pi} + 1 = 0$")).toBe(true);
    expect(hasMathDelimiters("Inline \\(a^2 + b^2 = c^2\\)")).toBe(true);
    expect(hasMathDelimiters("$$\n\\int_0^1 x dx\n$$")).toBe(true);
  });

  it("detects fenced code blocks with backticks or tildes", () => {
    expect(hasFencedCodeBlocks("Plain prose with `inline` code.")).toBe(false);
    expect(hasFencedCodeBlocks("```ts\nconst x = 1;\n```")).toBe(true);
    expect(hasFencedCodeBlocks("~~~\nplain fence\n~~~")).toBe(true);
  });

  it("normalizes \\(...\\) and \\[...\\] LaTeX blocks outside code spans/fences", () => {
    const input = [
      "Formula \\(x + 1\\) and code `\\(literal\\)`.",
      "\\[",
      "y = mx + b",
      "\\]",
      "```latex",
      "\\(untouched\\)",
      "```",
    ].join("\n");

    const out = normalizeLatexMath(input);
    expect(out).toContain("Formula $x + 1$ and code `\\(literal\\)`.");
    expect(out).toContain("$$\ny = mx + b\n$$");
    expect(out).toContain("```latex\n\\(untouched\\)\n```");
  });

  it("extracts H2/H3 TOC headings with GitHub-compatible slugs while skipping fences", () => {
    const md = [
      "# Page Title",
      "## **Overview**",
      "### Details & `Code`",
      "```md",
      "## Not a Heading",
      "```",
      "## Overview",
    ].join("\n");

    expect(extractHeadings(md)).toEqual([
      { level: 2, text: "Overview", slug: "overview" },
      { level: 3, text: "Details & Code", slug: "details--code" },
      { level: 2, text: "Overview", slug: "overview-1" },
    ]);
  });

  it("splits [[TOC]] and <details><summary> blocks safely outside code fences", () => {
    const md = [
      "Intro",
      "[[TOC]]",
      "<details>",
      "<summary>Spoiler Notes</summary>",
      "Hidden body line",
      "</details>",
      "```html",
      "<details><summary>Raw code</summary></details>",
      "```",
    ].join("\n");

    const segments = splitSpecialBlocks(md);
    expect(segments).toEqual([
      { type: "markdown", body: "Intro" },
      { type: "toc" },
      { type: "details", summary: "Spoiler Notes", body: "Hidden body line" },
      {
        type: "markdown",
        body: "```html\n<details><summary>Raw code</summary></details>\n```",
      },
    ]);
  });
});
