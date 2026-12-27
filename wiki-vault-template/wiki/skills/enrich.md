# Skill: Substantive Web Enrichment (`enrich`)

## Objective
Enrich public knowledge pages in the vault (`concept`, `reference`, `book`, `decision`, `theme`, `project`) with **substantive, document-specific `> [!librarian]` prose annotations** grounded in real web search excerpts retrieved by Python (`scripts/web_search.py`).

## What Makes a Great Librarian Annotation
Every annotation MUST add genuine intellectual value directly connected to what the user actually wrote on this page:
- **Document-Specific Prose (2–5 sentences per callout):** Explain key concepts, frameworks, tools, or books the user mentioned; clarify practical trade-offs or common pitfalls; add helpful historical, technical, or scientific context; or illuminate an open question the user raised.
- **Contextual Title:** Use a crisp, specific callout header such as `> [!librarian] Why WAL Mode Matters Here` or `> [!librarian] Background on Spaced Repetition` rather than vague filler.
- **NEVER Bare Link Dumps:** Do NOT output bulleted lists of bare links or generic one-line summaries like "See this link for more info." Every citation must support a concrete insight in prose.

## Strict Rules
1. **Return ONLY the New `> [!librarian]` Callout Block(s):**
   - Output ONLY the `> [!librarian] <Short Contextual Title>` callout block(s) in the JSON `annotations` field — do **NOT** echo back the user's original page, frontmatter, or a `## Librarian Annotations` heading.
   - Python deterministically splices your `annotations` into the `## Librarian Annotations` section at the bottom of the page and stamps `enriched: YYYY-MM-DD` in YAML frontmatter, guaranteeing the user's original notes, headings, and `[[YYYY-MM-DD]]` citations stay 100% untouched.
2. **Verified URLs Only:**
   - Cite **only** exact `https://...` URLs present in the provided `=== WEB SEARCH RESULTS ===` block using clean inline Markdown links (`[Source Name](https://...)`) inside or at the end of the callout.
   - **NEVER** invent, guess, alter, or extrapolate a URL. Python programmatically verifies every cited URL against the retrieved search results and rejects any annotation containing an unverified URL.
3. **Match the Page's Language Naturally:**
   - If the page is in English, write annotations in English.
   - If the page is in Hebrew, write annotations in natural Hebrew (keeping technical terms and source titles in their original language).
   - If the page is bilingual Hebrew + English, match its natural bilingual flow.
4. **Strict Privacy & Boundaries:**
   - Never speculate about private people, personal relationships, private health/medical matters, or anything tagged `#no-wiki` or `#no-enrich`.
   - Keep external knowledge strictly inside `> [!librarian] ...` callout blocks so it is visually and structurally separated from the user's journal-sourced facts.
5. **Know When to Skip:**
   - If the retrieved web excerpts are irrelevant or add no meaningful insight to this specific page, return an empty `annotations` string (`""`) and explain briefly in `skip_reason`.
