import { createLowlight } from "lowlight";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const lowlight = createLowlight({
  javascript,
  typescript,
  python,
  bash,
  json,
  css,
  xml,
  sql,
  yaml,
  markdown,
  diff,
  plaintext,
});

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function extractText(node: HastNode): string {
  if (node.type === "text" && typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) {
    return node.children.map(extractText).join("");
  }
  return "";
}

function normalizeClassList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  return [];
}

/**
 * Lightweight curated rehype syntax-highlighting plugin backed directly by
 * `lowlight`'s `createLowlight(...)` (12 languages instead of all 37 in
 * `rehype-highlight` / `lowlight/common`), preserving `.hljs` classes.
 */
function rehypeCuratedHighlight() {
  return (tree: HastNode) => {
    const walk = (node: HastNode, parentTag?: string) => {
      if (
        node.type === "element" &&
        node.tagName === "code" &&
        parentTag === "pre"
      ) {
        const classes = normalizeClassList(node.properties?.className);
        const lowerClasses = classes.map((c) => c.toLowerCase());
        const langClass = classes.find((c) =>
          c.toLowerCase().startsWith("language-")
        );
        const lang = langClass
          ? langClass.slice("language-".length).trim().toLowerCase() || null
          : null;

        if (
          lowerClasses.includes("nohighlight") ||
          lowerClasses.includes("no-highlight") ||
          lang === "nohighlight" ||
          lang === "no-highlight"
        ) {
          return;
        }

        const rawCode = extractText(node);
        if (rawCode) {
          if (!classes.includes("hljs")) classes.push("hljs");
          node.properties = { ...(node.properties ?? {}), className: classes };
          try {
            if (lang !== null) {
              if (lowlight.registered(lang)) {
                const highlighted = lowlight.highlight(lang, rawCode);
                node.children = highlighted.children as unknown as HastNode[];
              }
            } else {
              const highlighted = lowlight.highlightAuto(rawCode);
              node.children = highlighted.children as unknown as HastNode[];
            }
          } catch {
            // Keep unhighlighted plain code if language highlighting fails
          }
        }
        return;
      }

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          walk(child, node.tagName);
        }
      }
    };

    walk(tree);
  };
}

export type LoadedHighlightPlugin = typeof rehypeCuratedHighlight;

export function getHighlightPlugin(): LoadedHighlightPlugin {
  return rehypeCuratedHighlight;
}
