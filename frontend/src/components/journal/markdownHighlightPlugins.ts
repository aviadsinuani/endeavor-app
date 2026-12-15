import rehypeHighlight from "rehype-highlight";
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

const CURATED_LANGUAGES = {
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
};

export type LoadedHighlightPlugin = [
  typeof rehypeHighlight,
  {
    detect: boolean;
    ignoreMissing: boolean;
    languages: typeof CURATED_LANGUAGES;
  },
];

export function getHighlightPlugin(): LoadedHighlightPlugin {
  return [
    rehypeHighlight,
    {
      detect: true,
      ignoreMissing: true,
      languages: CURATED_LANGUAGES,
    },
  ];
}
