# @chitrank2050/monoline-docs

## 0.4.1

### Patch Changes

- 2096856: Keep short inline code, such as a command-line option name, on one line instead of splitting it after a hyphen on narrow screens. Longer names and commands still wrap.
- 2096856: Close the search dialog when a reader clicks or taps outside it, and return focus to the element that had it before search opened.
- 2096856: Rank search results by how well they match: an exact page title first, then matches at the start of a word, then matches inside a word, so searching for "install" no longer lists an uninstall page above the install page.
- 2096856: Mark the section being read in "On this page" after Back or Forward instead of keeping the last clicked entry highlighted.

## 0.4.0

### Minor Changes

- 9a60489: Make generated OpenAPI operation pages easier to scan. Each operation shows its HTTP method as a coloured badge with the path under the title, parameters render as one table instead of a heading per parameter, request and response bodies list their top-level fields in a table, and response status codes no longer fill the table of contents. Search now tolerates small typos and groups results by page.
- c95b904: Polish the reading experience. Markdown code fences accept `title="file"`, `{1,3-5}` line highlights and `showLineNumbers`; line numbers are now opt-in everywhere (`lineNumbers` on CodeBlock). Section tabs share the header row on wide screens, the reading column is centered between the sidebar and table of contents, and page actions move to a quiet row under the description with a new View as Markdown link. Enter in search opens the first result, the shortcut hint shows Ctrl K outside Apple platforms, the sidebar reveals the current page on first load, breadcrumbs start at the active section, and the packaged stylesheet is minified.

### Patch Changes

- 09d61b5: Prerender documentation pages on hover in browsers with speculation rules and prefetch them elsewhere, so sidebar clicks open without a visible reload, and start wide reference pages at the same left edge as guide pages.
- 7fedb18: Load search code when a reader first reaches for search instead of on every page, cutting per-page JavaScript from about 5.9 KB to 3.6 KB gzip.
- 346b1ad: Update Astro, MDX, React integration, js-yaml and markdown-it to patched releases that fix published security advisories.
- 6b0ecc8: Keep the remembered sidebar scroll position only while the current page's link stays in view; otherwise scroll the sidebar to reveal it, so returning to the home page no longer leaves the sidebar scrolled past it.
- 6c60820: List the current page's sections under it in the sidebar while the side table of contents is hidden, highlight the section being read, and raise sidebar link contrast so inactive pages no longer look disabled.
- 7852879: Recover automatically from an output lock left by a build that was killed mid-promotion: the next build restores the last-good files and continues instead of failing until the lock is deleted by hand.
- 6a549bf: Give page titles and descriptions a stronger type scale, keep the reading column at one position across pages, list API operations in a method/path table on the overview, and fade scrolling section tabs on narrow screens.

## 0.3.0

### Minor Changes

- 6fd6ec4: Add optional author and publisher identities and descriptive social-image text to native SEO configuration. Emit authored page modification dates in sitemaps while preserving indexing exclusions and neutral consumer defaults.

## 0.2.0

### Minor Changes

- 642a179: Publish additional local documentation directories with `contentMounts`, preserving their source files while sharing navigation, search, exports and preview watching. Reject conflicting routes and output overlap, and avoid duplicate matching title headings in mounted pages.

## 0.1.4

### Patch Changes

- a4b2642: Include the page name in structured data and document configuring SEO, social sharing, sitemap generation and staging indexation. Update the bundled authoring skill with publishing and SEO verification guidance.

## 0.1.3

### Patch Changes

- 3124ea4: Add website structured data linked to documentation pages and complete social title, description and site-name metadata. Identify documentation homepages as web pages rather than articles.

## 0.1.2

### Patch Changes

- 2845162: Skip initial anchor lookup when the page URL has no fragment, avoiding Firefox's empty element ID warning while preserving heading alignment.

## 0.1.1

### Patch Changes

- 5bda098: Update installation guides and the authoring skill for the published npm package, fix the npm README skill link and component guidance, add documentation discovery keywords, and preserve configuration and preview API details in the consumer guides. Use source-relative guide links so README readers can navigate on GitHub as well as the generated site.

## 0.1.0

### Minor Changes

- e9eb04b: Release the first Monoline Docs package with Markdown and MDX builds, static
  search, accessible themes and navigation, authoring components, React islands,
  clean URL support, safe starter initialization, local OpenAPI reference generation,
  Markdown page exports that preserve code examples and document structure,
  `llms.txt` and `llms-full.txt` indexes, and a maintained Monoline Docs authoring
  skill for AI agents. Includes validated appearance controls, root/subpath deployment
  templates, installed-package YAML editor completion, and URL migration guidance.
  Builds stage and validate output before promotion, preserving last-good output and
  unrelated files. npm is the first release target; JSR is not supported.
