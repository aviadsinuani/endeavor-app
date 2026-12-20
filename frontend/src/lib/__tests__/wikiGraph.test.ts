import { describe, expect, it } from "vitest";
import {
  buildWikiVaultGraph,
  extractWikiLinks,
  normalizeHexColor,
} from "../wikiGraph";
import type { CachedWikiFile } from "../wikiDb";

describe("wikiGraph", () => {
  it("normalizes 3-digit and 6-digit hex colors and rejects invalid CSS strings", () => {
    expect(normalizeHexColor("#ABC", "#000000")).toBe("#aabbcc");
    expect(normalizeHexColor("  #E63946 ", "#000000")).toBe("#e63946");
    expect(normalizeHexColor("rebeccapurple", "#c8a96e")).toBe("#c8a96e");
    expect(normalizeHexColor("rgb(1,2,3)", "#c8a96e")).toBe("#c8a96e");
    expect(normalizeHexColor(undefined, "#c8a96e")).toBe("#c8a96e");
  });

  it("extracts [[wikilinks]] with aliases and headings while ignoring code blocks and [[TOC]]", () => {
    const md = [
      "[[TOC]]",
      "[[*TOC*]]",
      "See [[Endeavor App|Endeavor]] and [[Architecture#Storage|Storage]] on [[2026-12-20]].",
      "Inline code `[[IgnoredInline]]` should not count.",
      "```md",
      "[[IgnoredFence]]",
      "```",
    ].join("\n");

    expect(extractWikiLinks(md)).toEqual([
      "Endeavor App",
      "Architecture",
      "2026-12-20",
    ]);
  });

  it("builds backlinks, journal date nodes, custom vault.json archetypes, and Hebrew/English alias resolution", () => {
    const files: CachedWikiFile[] = [
      {
        path: "wiki/vault.json",
        sha: "sha-cfg",
        content: JSON.stringify({
          version: 1,
          title: "Test Vault",
          archetypes: {
            recipe: {
              label: "Recipe",
              glyph: "flame",
              color: "#f90",
            },
          },
          folders: {
            recipes: {
              label: "Recipes",
              defaultType: "recipe",
              color: "#ff9900",
            },
          },
        }),
        fetchedAt: "2026-12-20T00:00:00Z",
      },
      {
        path: "wiki/projects/endeavor.md",
        sha: "sha-1",
        content: [
          "---",
          "type: project",
          'title: "Endeavor"',
          'aliases: ["פרויקט Endeavor", "Endeavor PWA"]',
          'sources: ["2026-12-19"]',
          "---",
          "# Endeavor",
          "Built while cooking [[Shakshuka]].",
        ].join("\n"),
        fetchedAt: "2026-12-20T00:00:00Z",
      },
      {
        path: "wiki/recipes/shakshuka.md",
        sha: "sha-2",
        content: [
          "---",
          "type: recipe",
          "title: Shakshuka",
          "---",
          "Favorite meal during [[פרויקט Endeavor]] sprints on [[2026-12-20]].",
        ].join("\n"),
        fetchedAt: "2026-12-20T00:00:00Z",
      },
    ];

    const graph = buildWikiVaultGraph(files);

    expect(graph.pages).toHaveLength(2);
    const shakshuka = graph.pageById.get("recipes/shakshuka");
    expect(shakshuka?.archetype).toBe("recipe");
    expect(shakshuka?.archetypeLabel).toBe("Recipe");
    expect(shakshuka?.color).toBe("#ff9900"); // normalized from "#f90"
    expect(shakshuka?.isCustomArchetype).toBe(true);

    // Case-insensitive & Hebrew alias resolution
    expect(graph.resolveTarget("endeavor pwa")).toEqual({
      kind: "page",
      pageId: "projects/endeavor",
    });
    expect(graph.resolveTarget("פרויקט Endeavor")).toEqual({
      kind: "page",
      pageId: "projects/endeavor",
    });
    expect(graph.resolveTarget("2026-12-20")).toEqual({
      kind: "journal",
      date: "2026-12-20",
    });

    // Backlinks: shakshuka links to endeavor via Hebrew alias, endeavor links to shakshuka
    expect(graph.backlinks.get("projects/endeavor")?.map((p) => p.id)).toEqual([
      "recipes/shakshuka",
    ]);
    expect(graph.backlinks.get("recipes/shakshuka")?.map((p) => p.id)).toEqual([
      "projects/endeavor",
    ]);

    // Journal date nodes created for both source citation and body wikilink
    expect(graph.nodeById.get("journal:2026-12-19")?.isJournalDate).toBe(true);
    expect(graph.nodeById.get("journal:2026-12-20")?.isJournalDate).toBe(true);
  });
});
