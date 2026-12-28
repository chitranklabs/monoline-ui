// @vitest-environment jsdom
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

const source = (
	await readFile(join(import.meta.dirname, "search.js"), "utf8")
).replaceAll("export function", "function")
const entries = [
	{
		title: "Home",
		heading: "",
		text: "Install packages safely",
		url: "/handbook/",
	},
	{
		title: "Install",
		heading: "Packages",
		text: "Use pnpm",
		url: "/handbook/install/#packages",
	},
]
function run() {
	return new Function(
		"document",
		`${source}; return { searchEntries, setupSearch }`
	)(document)
}
afterEach(() => {
	vi.unstubAllGlobals()
	document.body.replaceChildren()
	localStorage.clear()
})

it("ranks titles and headings, matches all terms, and handles empty/unicode queries", () => {
	const { searchEntries } = run()
	expect(searchEntries(entries, "INSTALL packages")[0].title).toBe("Install")
	expect(searchEntries(entries, "   ")).toEqual([])
	expect(searchEntries(entries, "missing")).toEqual([])
	expect(searchEntries(entries, "install missing")).toEqual([])
	expect(searchEntries(entries, "ｐｎｐｍ")).toHaveLength(1)
	expect(
		searchEntries(
			[
				{ ...entries[0], scope: "guide" },
				{ ...entries[1], scope: "api" },
			],
			"packages",
			"api"
		)
	).toHaveLength(1)
})

it("ranks an exact title, then word starts, then matches inside a word, then typos", () => {
	const { searchEntries } = run()
	const page = (title: string, text = "", heading = "") => ({
		title,
		heading,
		text,
		url: `/${title.toLowerCase().replaceAll(" ", "-")}/`,
	})
	const pages = [
		page("A reinstall guide", "", "Reinstall"),
		page("Installing plugins and install options", "Install", "Install"),
		page("Notes", "How to install"),
		page("Instal"),
		page("Uninstall", "Undo the install"),
		page("Install"),
	]
	expect(
		searchEntries(pages, "install").map(
			(entry: { title: string }) => entry.title
		)
	).toEqual([
		"Install",
		"Installing plugins and install options",
		"Uninstall",
		"Notes",
		"A reinstall guide",
		"Instal",
	])
	// Punctuation starts a word, so an option is found with or without its dashes.
	const options = [page("Reconfig"), page("Flags", "Pass --config <path>")]
	for (const query of ["config", "--config"])
		expect(searchEntries(options, query)[0].title).toBe("Flags")
})

it("closes on a press outside the dialog only, returning focus to where it was", () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({ ok: true, json: async () => entries })
	)
	const { dialog, input, trigger } = mount()
	document.body.insertAdjacentHTML("beforeend", '<a href="#x">Link</a>')
	const link = document.querySelector<HTMLAnchorElement>('a[href="#x"]')!
	vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
		left: 100,
		right: 300,
		top: 100,
		bottom: 300,
	} as DOMRect)
	const fire = (target: Element, type: string, at: number) =>
		target.dispatchEvent(
			new MouseEvent(type, { bubbles: true, clientX: at, clientY: at })
		)
	link.focus()
	trigger.click()
	expect(document.activeElement).toBe(input)
	// Inside a child, and on the dialog's own padding or border.
	for (const target of [input, dialog]) {
		fire(target, "pointerdown", 150)
		fire(target, "click", 150)
		expect(dialog.open).toBe(true)
	}
	// Selecting text and releasing outside reports a click on the dialog.
	fire(input, "pointerdown", 150)
	fire(dialog, "click", 50)
	expect(dialog.open).toBe(true)
	fire(dialog, "pointerdown", 50)
	fire(dialog, "click", 50)
	expect(dialog.open).toBe(false)
	expect(document.activeElement).toBe(link)
})

it("closes on the first Escape even when the search input has a query", () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({ ok: true, json: async () => entries })
	)
	const { dialog, input, trigger } = mount()
	trigger.click()
	input.value = "packages"
	const escape = new KeyboardEvent("keydown", {
		key: "Escape",
		bubbles: true,
		cancelable: true,
	})
	input.dispatchEvent(escape)
	expect(escape.defaultPrevented).toBe(true)
	expect(dialog.open).toBe(false)
	expect(document.activeElement).toBe(trigger)
})

function mount() {
	document.body.innerHTML =
		'<header></header><button class="search-trigger" hidden>Search</button><dialog class="search-dialog" data-index="/handbook/search-index.json"><button class="search-close">Close</button><input><button data-search-scope="all" aria-pressed="true">All</button><button data-search-scope="api" aria-pressed="false">API</button><p role="status"></p><ul></ul></dialog>'
	const dialog = document.querySelector("dialog")!
	dialog.showModal = () => {
		dialog.open = true
	}
	dialog.close = () => {
		dialog.open = false
		dialog.dispatchEvent(new Event("close"))
	}
	run().setupSearch()
	return {
		dialog,
		input: document.querySelector("input")!,
		trigger: document.querySelector<HTMLButtonElement>(".search-trigger")!,
	}
}

it("loads once on demand, renders text safely, supports arrows and restores focus", async () => {
	const fetcher = vi
		.fn()
		.mockResolvedValue({ ok: true, json: async () => entries })
	vi.stubGlobal("fetch", fetcher)
	const { dialog, input, trigger } = mount()
	expect(fetcher).not.toHaveBeenCalled()
	trigger.click()
	await vi.waitFor(() =>
		expect(document.querySelector('[role="status"]')!.textContent).toBe(
			"Type to search."
		)
	)
	input.value = "packages"
	input.dispatchEvent(new Event("input"))
	expect(dialog.querySelectorAll("a")).toHaveLength(2)
	input.dispatchEvent(
		new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
	)
	expect(document.activeElement).toBe(dialog.querySelector("a"))
	dialog.querySelector<HTMLButtonElement>(".search-close")!.click()
	expect(document.activeElement).toBe(trigger)
	trigger.click()
	expect(fetcher).toHaveBeenCalledTimes(1)
	input.value = "nothing"
	input.dispatchEvent(new Event("input"))
	expect(dialog.textContent).toContain("No results")
})

it("filters guide and API results and highlights the match safely", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({
			ok: true,
			json: async () => [
				{ ...entries[0], scope: "guide" },
				{ ...entries[1], scope: "api" },
			],
		})
	)
	const { dialog, input, trigger } = mount()
	input.value = "packages"
	trigger.click()
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(2)
	)
	dialog.querySelector<HTMLButtonElement>('[data-search-scope="api"]')!.click()
	expect(dialog.querySelectorAll("ul a")).toHaveLength(1)
	expect(dialog.querySelector("ul mark")?.textContent?.toLowerCase()).toBe(
		"packages"
	)
	expect(
		dialog
			.querySelector('[data-search-scope="api"]')
			?.getAttribute("aria-pressed")
	).toBe("true")
})

it("revisits recent queries with arrow keys", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({ ok: true, json: async () => entries })
	)
	const { dialog, input, trigger } = mount()
	trigger.click()
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(0)
	)
	input.value = "packages"
	input.dispatchEvent(new Event("input", { bubbles: true }))
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(2)
	)
	dialog
		.querySelector<HTMLAnchorElement>("ul a")!
		.addEventListener("click", (event) => event.preventDefault())
	dialog.querySelector<HTMLAnchorElement>("ul a")!.click()
	dialog.close()
	trigger.click()
	input.value = ""
	input.dispatchEvent(new Event("input", { bubbles: true }))
	input.focus()
	dialog.dispatchEvent(
		new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
	)
	expect(dialog.querySelector("ul button")).toBe(document.activeElement)
})

it("reports fetch and unsafe-index errors and retries on reopening", async () => {
	const fetcher = vi
		.fn()
		.mockRejectedValueOnce(new Error("Offline"))
		.mockResolvedValueOnce({
			ok: true,
			json: async () => [{ ...entries[0], url: "//evil.example" }],
		})
		.mockResolvedValue({
			ok: true,
			json: async () => [
				{ ...entries[0], text: "<img src=x onerror=alert(1)>" },
			],
		})
	vi.stubGlobal("fetch", fetcher)
	const { dialog, input, trigger } = mount()
	for (let index = 0; index < 2; index++) {
		trigger.click()
		await vi.waitFor(() =>
			expect(dialog.textContent).toContain("Search could not load")
		)
		dialog.close()
	}
	trigger.click()
	await vi.waitFor(() => expect(dialog.textContent).toContain("Type to search"))
	input.value = "img"
	input.dispatchEvent(new Event("input"))
	expect(dialog.querySelector("img")).toBeNull()
	expect(dialog.querySelector("a")!.textContent).toContain("<img")
})

it("preserves correct highlighting offsets with Unicode ligatures and combining marks", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({
			ok: true,
			json: async () => [
				{
					title: "ﬃ setup",
					heading: "",
					text: "e\u0301 deployment",
					url: "/unicode/",
				},
			],
		})
	)
	const { dialog, input, trigger } = mount()
	trigger.click()
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(0)
	)

	input.value = "setup"
	input.dispatchEvent(new Event("input", { bubbles: true }))
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(1)
	)
	const mark = dialog.querySelector("ul a mark")
	expect(mark?.textContent).toBe("setup")

	input.value = "deployment"
	input.dispatchEvent(new Event("input", { bubbles: true }))
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(1)
	)
	const textMark = dialog.querySelector("ul p mark")
	expect(textMark?.textContent).toBe("deployment")
})

it("opens the first result when Enter is pressed in the search input", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({ ok: true, json: async () => entries })
	)
	const { dialog, input, trigger } = mount()
	trigger.click()
	input.value = "packages"
	input.dispatchEvent(new Event("input", { bubbles: true }))
	await vi.waitFor(() =>
		expect(dialog.querySelectorAll("ul a")).toHaveLength(2)
	)
	const opened = vi.fn((event: Event) => event.preventDefault())
	dialog
		.querySelector<HTMLAnchorElement>("ul a")!
		.addEventListener("click", opened)
	input.focus()
	dialog.dispatchEvent(
		new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
	)
	expect(opened).toHaveBeenCalledOnce()
	expect(dialog.open).toBe(false)
})

it("tolerates typos after exact matches and groups sections by page", () => {
	type Entry = { url: string }
	const { searchEntries, groupResults } = new Function(
		"document",
		`${source}; return { searchEntries, groupResults }`
	)(document) as {
		searchEntries: (entries: Entry[], query: string) => Entry[]
		groupResults: (entries: Entry[]) => Entry[]
	}
	const pages = [
		{
			title: "Deployment",
			heading: "",
			text: "Publish output",
			url: "/deploy/",
		},
		{
			title: "Deployment",
			heading: "Vercel",
			text: "Host on Vercel",
			url: "/deploy/#vercel",
		},
		{
			title: "Deployment",
			heading: "Netlify",
			text: "Host on Netlify",
			url: "/deploy/#netlify",
		},
		{
			title: "Deployment",
			heading: "Pages",
			text: "Host on Pages",
			url: "/deploy/#pages",
		},
		{
			title: "Search",
			heading: "",
			text: "Deployment notes for search",
			url: "/search/",
		},
	]
	const typo = searchEntries(pages, "deplyment")
	expect(typo.map((entry) => entry.url)).toContain("/deploy/")
	expect(searchEntries(pages, "deployment")[0].url).toBe("/deploy/")
	// Short terms stay exact so two-letter queries don't match everything.
	expect(searchEntries(pages, "zz")).toEqual([])
	expect(searchEntries(pages, "vercell").map((entry) => entry.url)).toEqual([
		"/deploy/#vercel",
	])
	const grouped = groupResults(searchEntries(pages, "host deployment"))
	expect(grouped.map((entry) => entry.url.split("#")[0])).toEqual([
		"/deploy/",
		"/deploy/",
		"/deploy/",
	])
})
