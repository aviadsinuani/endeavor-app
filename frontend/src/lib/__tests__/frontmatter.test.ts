import { describe, expect, it } from "vitest";
import {
  parseInlineYamlArray,
  parseYamlFrontmatter,
  unquoteYamlValue,
} from "../frontmatter";

describe("frontmatter helpers", () => {
  it("unquotes JSON-quoted, single-quoted, and unquoted YAML values", () => {
    expect(unquoteYamlValue('"Hello \\"world\\""')).toBe('Hello "world"');
    expect(unquoteYamlValue("'It''s fine'")).toBe("It's fine");
    expect(unquoteYamlValue("  plain value  ")).toBe("plain value");
  });

  it("parses inline JSON arrays containing commas as well as unquoted legacy arrays", () => {
    expect(parseInlineYamlArray('["alpha, beta", "gamma"]')).toEqual([
      "alpha, beta",
      "gamma",
    ]);
    expect(parseInlineYamlArray("[foo, bar, 'baz']")).toEqual([
      "foo",
      "bar",
      "baz",
    ]);
  });

  it("returns null meta when there is no frontmatter block", () => {
    const res = parseYamlFrontmatter("# Just a heading\n\nBody text");
    expect(res.meta).toBeNull();
    expect(res.body).toBe("# Just a heading\n\nBody text");
  });

  it("parses journal and wiki fields including inline & block lists and CRLF line endings", () => {
    const md = [
      "---",
      'title: "Project: Endeavor"',
      "type: Project",
      "date: 2026-12-20",
      "updated: 2026-12-20T10:00:00Z",
      "bookmarked: true",
      'tags: ["productivity, pwa", "lotm"]',
      "aliases:",
      '  - "המיזם"',
      "  - Endeavor App",
      "sources:",
      "  - 2026-12-18",
      "  - 2026-12-19",
      'logged_activity: ["task:12", "cal:evt-1"]',
      "custom_field: Extra Value",
      "---",
      "",
      "# Heading",
      "Body line.",
    ].join("\r\n");

    const { meta, body } = parseYamlFrontmatter(md);
    expect(meta).not.toBeNull();
    expect(meta?.title).toBe("Project: Endeavor");
    expect(meta?.type).toBe("project");
    expect(meta?.date).toBe("2026-12-20");
    expect(meta?.updated).toBe("2026-12-20T10:00:00Z");
    expect(meta?.bookmarked).toBe(true);
    expect(meta?.tags).toEqual(["productivity, pwa", "lotm"]);
    expect(meta?.aliases).toEqual(["המיזם", "Endeavor App"]);
    expect(meta?.sources).toEqual(["2026-12-18", "2026-12-19"]);
    expect(meta?.loggedActivity).toEqual(["task:12", "cal:evt-1"]);
    expect(meta?.extra).toEqual([{ key: "custom_field", value: "Extra Value" }]);
    expect(body).toBe("# Heading\nBody line.");
  });
});
