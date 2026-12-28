const normalize = (text) => text.normalize("NFKC").toLowerCase()

/** Unique words of a text; long bodies repeat many words. */
const words = (text) => [
	...new Set(text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)),
]
// Normalized text and word lists per index entry, reused across keystrokes.
const cache = new WeakMap()

/** Levenshtein distance, or limit + 1 once it is certain to exceed limit. */
function distance(a, b, limit) {
	if (Math.abs(a.length - b.length) > limit) return limit + 1
	let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
	for (let i = 1; i <= a.length; i++) {
		const current = [i]
		let best = i
		for (let j = 1; j <= b.length; j++) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
			)
			best = Math.min(best, current[j])
		}
		if (best > limit) return limit + 1
		previous = current
	}
	return previous[b.length]
}

/** Typos allowed per term: none for short terms, one from 4 characters, two from 8. */
const tolerance = (term) => (term.length >= 8 ? 2 : term.length >= 4 ? 1 : 0)

/** Whether a word list holds a near match, comparing against word prefixes too. */
function fuzzy(list, term) {
	const limit = tolerance(term)
	if (!limit) return false
	return list.some(
		(word) =>
			word.length >= term.length - limit &&
			(distance(term, word, limit) <= limit ||
				(word.length > term.length &&
					distance(term, word.slice(0, term.length), limit) <= limit))
	)
}

/** 12 when the term starts a word in the text, 1 when it only occurs inside one, else 0. */
function strength(text, term) {
	let at = text.indexOf(term)
	if (at < 0) return 0
	for (; at >= 0; at = text.indexOf(term, at + 1))
		if (!at || !/[\p{L}\p{N}]/u.test(text[at - 1])) return 12
	return 1
}

export function searchEntries(entries, query, scope = "all") {
	const terms = [
		...new Set(normalize(query).trim().split(/\s+/).filter(Boolean)),
	]
	if (!terms.length) return []
	const phrase = normalize(query).trim()
	// Typo matching in body text is the slow path; keep large indexes responsive.
	const fuzzyBody = entries.length <= 1500
	// ponytail: linear scan suits small docs sites; use a dedicated index when measured search latency warrants it.
	return entries
		.filter((entry) => scope === "all" || entry.scope === scope)
		.map((entry) => {
			let cached = cache.get(entry)
			if (!cached) {
				cached = {
					title: normalize(entry.title),
					heading: normalize(entry.heading),
					body: normalize(entry.text),
				}
				cache.set(entry, cached)
			}
			const { title, heading, body } = cached
			// An exact title leads every other match.
			let score = title.trim() === phrase ? 1e6 : 0
			for (const term of terms) {
				// Field weights total 11, so for each term any word start (12) outranks every
				// match inside a word, which in turn outranks typo-tolerant ones.
				let points =
					12 *
					(6 * strength(title, term) +
						4 * strength(heading, term) +
						strength(body, term))
				if (!points) {
					cached.words ??= {
						title: words(title),
						heading: words(heading),
						body: words(body),
					}
					const list = cached.words
					points =
						(fuzzy(list.title, term) ? 3 : 0) +
						(fuzzy(list.heading, term) ? 2 : 0) +
						(fuzzyBody && fuzzy(list.body, term) ? 0.5 : 0)
				}
				if (!points) return { ...entry, score: 0 }
				score += points
			}
			return { ...entry, score }
		})
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
}

/** Order results page by page, best page first, with at most perPage sections each. */
export function groupResults(matches, perPage = 3) {
	const pages = new Map()
	for (const match of matches) {
		const page = match.url.split("#")[0]
		if (!pages.has(page)) pages.set(page, [])
		const group = pages.get(page)
		if (group.length < perPage) group.push(match)
	}
	// A page's own entry leads its group so its sections read as children.
	return [...pages.values()].flatMap((group) => [
		...group.filter((entry) => !entry.heading),
		...group.filter((entry) => entry.heading),
	])
}

export function setupSearch(root = document) {
	const dialog = root.querySelector(".search-dialog")
	const trigger = root.querySelector(".search-trigger")
	if (!dialog || !trigger || typeof dialog.showModal !== "function") return
	trigger.hidden = false
	const shortcut = trigger.querySelector("kbd")
	if (
		shortcut &&
		!/Mac|iPhone|iPad/.test(
			globalThis.navigator?.userAgentData?.platform ??
				globalThis.navigator?.platform ??
				""
		)
	)
		shortcut.textContent = "Ctrl K"
	const input = dialog.querySelector("input")
	const status = dialog.querySelector('[role="status"]')
	const results = dialog.querySelector("ul")
	const scopeButtons = [...dialog.querySelectorAll("[data-search-scope]")]
	let scope = "all"
	let entries
	let loading
	let opener
	const recentKey = `monoline:recent-searches:${dialog.dataset.index}`
	function recent() {
		try {
			const value = JSON.parse(localStorage.getItem(recentKey) || "[]")
			return Array.isArray(value)
				? value.filter((item) => typeof item === "string").slice(0, 5)
				: []
		} catch {
			return []
		}
	}
	function remember(query) {
		try {
			localStorage.setItem(
				recentKey,
				JSON.stringify(
					[query, ...recent().filter((item) => item !== query)].slice(0, 5)
				)
			)
		} catch {
			/* Storage may be disabled. */
		}
	}
	function buildIndexMap(text) {
		if (!/[^\x20-\x7E\t\r\n]/.test(text)) {
			return (start, end) => [start, end]
		}
		const map = []
		for (let i = 1; i <= text.length; i++) {
			const norm = normalize(text.slice(0, i))
			while (map.length < norm.length) {
				map.push(i)
			}
			if (norm.length > 0) {
				map[norm.length - 1] = i
			}
		}
		return (normStart, normEnd) => [
			normStart === 0 ? 0 : (map[normStart - 1] ?? 0),
			map[normEnd - 1] ?? text.length,
		]
	}
	function highlight(container, value, query) {
		const terms = [
			...new Set(normalize(query).trim().split(/\s+/).filter(Boolean)),
		]
		if (!terms.length) return container.append(value)
		const normalized = normalize(value)
		const toOrig = buildIndexMap(value)
		let normCursor = 0
		let origCursor = 0
		while (normCursor < normalized.length) {
			let matchPos = normalized.length
			let matchLen = 0
			for (const term of terms) {
				const found = normalized.indexOf(term, normCursor)
				if (found >= 0 && found < matchPos) {
					matchPos = found
					matchLen = term.length
				}
			}
			if (!matchLen) break
			const [origStart, origEnd] = toOrig(matchPos, matchPos + matchLen)
			if (origStart > origCursor) {
				container.append(value.slice(origCursor, origStart))
			}
			if (origEnd > origStart) {
				const mark = root.createElement("mark")
				mark.textContent = value.slice(Math.max(origCursor, origStart), origEnd)
				container.append(mark)
				origCursor = Math.max(origCursor, origEnd)
			}
			normCursor = matchPos + matchLen
		}
		if (origCursor < value.length) {
			container.append(value.slice(origCursor))
		}
	}
	function render() {
		results.replaceChildren()
		if (!entries) return
		const matches = groupResults(searchEntries(entries, input.value, scope))
		status.textContent = !input.value.trim()
			? recent().length
				? "Recent searches."
				: "Type to search."
			: matches.length
				? `${matches.length} results${matches.length > 20 ? "; showing the first 20" : ""}.`
				: "No results. Try a different term."
		if (!input.value.trim())
			for (const query of recent()) {
				const item = root.createElement("li")
				const button = root.createElement("button")
				button.type = "button"
				button.textContent = query
				button.addEventListener("click", () => {
					input.value = query
					render()
					input.focus()
				})
				item.append(button)
				results.append(item)
			}
		let previousPage
		for (const entry of matches.slice(0, 20)) {
			const item = root.createElement("li")
			const link = root.createElement("a")
			link.href = entry.url
			const page = entry.url.split("#")[0]
			// Sections of the same page follow it without repeating the page title.
			if (page === previousPage) item.className = "search-subresult"
			previousPage = page
			if (entry.heading && !item.className) {
				const context = root.createElement("span")
				context.className = "search-context"
				highlight(context, entry.title, input.value)
				link.append(context)
			}
			const title = root.createElement("span")
			title.className = "search-title"
			highlight(title, entry.heading || entry.title, input.value)
			link.append(title)
			const snippet = root.createElement("p")
			const term = normalize(input.value).trim().split(/\s+/)[0]
			const start = Math.max(0, normalize(entry.text).indexOf(term) - 45)
			highlight(
				snippet,
				(start ? "…" : "") +
					entry.text.slice(start, start + 180) +
					(entry.text.length > start + 180 ? "…" : ""),
				input.value
			)
			link.addEventListener("click", () => remember(input.value.trim()))
			link.append(snippet)
			item.append(link)
			results.append(item)
		}
	}
	trigger.addEventListener("click", async () => {
		if (dialog.open) return
		root.querySelector(".nav-dialog[open]")?.close()
		opener = root.activeElement
		dialog.showModal()
		input.focus()
		if (entries) return render()
		status.textContent = "Loading search…"
		try {
			loading ??= fetch(dialog.dataset.index).then(async (response) => {
				if (!response.ok) throw new Error("Search unavailable")
				const data = await response.json()
				if (
					!Array.isArray(data) ||
					data.some(
						(entry) =>
							!entry ||
							!["title", "heading", "text", "url"].every(
								(key) => typeof entry[key] === "string"
							) ||
							(entry.scope !== undefined &&
								!["guide", "api"].includes(entry.scope)) ||
							!entry.url.startsWith("/") ||
							entry.url.startsWith("//") ||
							entry.url.includes("\\") ||
							[...entry.url].some((character) => character.charCodeAt(0) <= 32)
					)
				)
					throw new Error("Invalid search index")
				return data
			})
			entries = await loading
			render()
		} catch {
			loading = undefined
			status.textContent =
				"Search could not load. Close and reopen to retry, or use the navigation."
		}
	})
	root.addEventListener("keydown", (event) => {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
			event.preventDefault()
			trigger.click()
		}
	})
	dialog
		.querySelector(".search-close")
		.addEventListener("click", () => dialog.close())
	dialog.addEventListener("close", () =>
		(opener && opener !== root.body ? opener : trigger).focus({
			preventScroll: true,
		})
	)
	// A backdrop press targets the dialog itself, as do its border and gaps, so compare
	// positions. Both press and release must be outside: text selections may end there.
	const isOutside = (event) => {
		if (event.target !== dialog) return false
		const { left, right, top, bottom } = dialog.getBoundingClientRect()
		const { clientX: x, clientY: y } = event
		return x < left || x > right || y < top || y > bottom
	}
	let pressedOutside = false
	dialog.addEventListener("pointerdown", (event) => {
		pressedOutside = isOutside(event)
	})
	dialog.addEventListener("click", (event) => {
		if (pressedOutside && isOutside(event)) dialog.close()
	})
	results.addEventListener("click", (event) => {
		if (event.target.closest("a")) dialog.close()
	})
	input.addEventListener("input", render)
	for (const button of scopeButtons)
		button.addEventListener("click", () => {
			scope = button.dataset.searchScope
			for (const choice of scopeButtons)
				choice.setAttribute("aria-pressed", String(choice === button))
			render()
		})
	dialog.addEventListener("keydown", (event) => {
		// Native search inputs otherwise consume Escape to clear their value first.
		if (event.key === "Escape") {
			event.preventDefault()
			dialog.close()
			return
		}
		if (event.key === "Enter" && root.activeElement === input) {
			const first = results.querySelector("a")
			if (first) {
				event.preventDefault()
				first.click()
			}
			return
		}
		if (!["ArrowDown", "ArrowUp"].includes(event.key)) return
		const targets = [input, ...results.querySelectorAll("a, button")]
		const index = targets.indexOf(root.activeElement)
		if (index < 0) return
		event.preventDefault()
		targets[
			(index + (event.key === "ArrowDown" ? 1 : targets.length - 1)) %
				targets.length
		].focus()
	})
}
