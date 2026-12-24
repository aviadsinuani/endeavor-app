import { describe, expect, it } from "vitest";
import {
  extractHeadings,
  hasFencedCodeBlocks,
  hasMathDelimiters,
  normalizeLatexMath,
  parseCalloutMarker,
  remarkObsidianCallouts,
  splitSpecialBlocks,
  type MdastNode,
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

  it("parses Obsidian callout markers with default and custom titles while ignoring regular quotes", () => {
    expect(parseCalloutMarker("[!librarian]\nBackground context")).toEqual({
      kind: "librarian",
      title: "Librarian Annotation",
      restText: "Background context",
    });

    expect(
      parseCalloutMarker("[!LIBRARIAN]+ External Reference\nDetails here")
    ).toEqual({
      kind: "librarian",
      title: "External Reference",
      restText: "Details here",
    });

    expect(
      parseCalloutMarker("[!warning] Contradiction / Evolution\nOld vs new")
    ).toEqual({
      kind: "warning",
      title: "Contradiction / Evolution",
      restText: "Old vs new",
    });

    expect(parseCalloutMarker("[!note]")).toEqual({
      kind: "note",
      title: "Note",
      restText: "",
    });
    expect(parseCalloutMarker("[!tip] Helpful Tip")).toEqual({
      kind: "tip",
      title: "Helpful Tip",
      restText: "",
    });
    expect(parseCalloutMarker("[!info] Hebrew הערה")).toEqual({
      kind: "info",
      title: "Hebrew הערה",
      restText: "",
    });

    expect(parseCalloutMarker("Just a normal quote")).toBeNull();
    expect(parseCalloutMarker("[!unknown] Unsupported")).toBeNull();
  });

  it("transforms callout blockquotes via remarkObsidianCallouts without altering normal blockquotes", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "blockquote",
          children: [
            {
              type: "paragraph",
              children: [
                {
                  type: "text",
                  value: "[!librarian] Librarian Annotation\nContext about ",
                },
                {
                  type: "strong",
                  children: [{ type: "text", value: "FastAPI" }],
                },
              ],
            },
          ],
        },
        {
          type: "blockquote",
          children: [
            {
              type: "paragraph",
              children: [{ type: "text", value: "[!warning] Contradiction" }],
            },
            {
              type: "paragraph",
              children: [{ type: "text", value: "Two dated perspectives." }],
            },
          ],
        },
        {
          type: "blockquote",
          children: [
            {
              type: "paragraph",
              children: [{ type: "text", value: "Ordinary quote." }],
            },
          ],
        },
      ],
    };

    remarkObsidianCallouts()(tree);

    const [librarianNode, warningNode, regularNode] = tree.children!;
    expect(librarianNode.data?.hProperties).toEqual({
      "data-callout": "librarian",
      "data-callout-title": "Librarian Annotation",
    });
    expect(librarianNode.children?.[0]?.children?.[0]).toEqual({
      type: "text",
      value: "Context about ",
    });

    expect(warningNode.data?.hProperties).toEqual({
      "data-callout": "warning",
      "data-callout-title": "Contradiction",
    });
    expect(warningNode.children).toHaveLength(1);
    expect(warningNode.children?.[0]?.children?.[0]?.value).toBe(
      "Two dated perspectives."
    );

    expect(regularNode.data).toBeUndefined();
    expect(regularNode.children?.[0]?.children?.[0]?.value).toBe(
      "Ordinary quote."
    );
  });

  it("collects inline-formatted custom callout titles on line 1 without leaking into the body", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "blockquote",
          children: [
            {
              type: "paragraph",
              children: [
                { type: "text", value: "[!librarian] About " },
                { type: "inlineCode", value: "React" },
                { type: "text", value: " & " },
                {
                  type: "strong",
                  children: [{ type: "text", value: "Vite" }],
                },
                { type: "text", value: "\nBody details stay here." },
              ],
            },
          ],
        },
        {
          type: "blockquote",
          children: [
            {
              type: "paragraph",
              children: [
                { type: "text", value: "[!note] See " },
                { type: "inlineCode", value: "SCHEMA.md" },
                { type: "break" },
                { type: "text", value: "After hard break." },
              ],
            },
          ],
        },
      ],
    };

    remarkObsidianCallouts()(tree);

    const [firstCallout, secondCallout] = tree.children!;
    expect(firstCallout.data?.hProperties).toEqual({
      "data-callout": "librarian",
      "data-callout-title": "About React & Vite",
    });
    expect(firstCallout.children).toHaveLength(1);
    expect(firstCallout.children?.[0]?.children).toEqual([
      { type: "text", value: "Body details stay here." },
    ]);

    expect(secondCallout.data?.hProperties).toEqual({
      "data-callout": "note",
      "data-callout-title": "See SCHEMA.md",
    });
    expect(secondCallout.children?.[0]?.children).toEqual([
      { type: "text", value: "After hard break." },
    ]);
  });
});
