import {
	copyFile,
	lstat,
	mkdir,
	readFile,
	readdir,
	realpath,
	rename,
	rm,
	rmdir,
	unlink,
	writeFile,
} from "node:fs/promises"
import { hostname } from "node:os"
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
} from "node:path"

import { isAssetName } from "./assets.ts"
import type { MonolineDocsConfig } from "./config.ts"

const manifest = ".monoline-generated.json"

async function canonicalPath(path: string): Promise<string> {
	try {
		return await realpath(path)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
		return join(await canonicalPath(dirname(path)), basename(path))
	}
}

const inside = (parent: string, child: string) => {
	const path = relative(parent, child)
	return path === "" || (!path.startsWith("..") && !isAbsolute(path))
}

export async function resolveOutput(
	config: MonolineDocsConfig
): Promise<string> {
	const content = await realpath(
		resolve(config.contentDirectory ?? "./content")
	)
	const output = await canonicalPath(resolve(config.outDirectory ?? "./dist"))
	if (inside(content, output) || inside(output, content))
		throw new Error("Content and output directories must not overlap")
	for (const mount of config.contentMounts ?? []) {
		const directory = await realpath(resolve(mount.directory))
		if (inside(directory, output) || inside(output, directory))
			throw new Error("Mounted content and output directories must not overlap")
	}
	if (config.assetsDirectory) {
		const assets = await realpath(resolve(config.assetsDirectory))
		if (inside(assets, output) || inside(output, assets))
			throw new Error("Assets and output directories must not overlap")
	}
	if (config.openapi) {
		const source = await realpath(resolve(config.openapi.file))
		if (inside(output, source))
			throw new Error("OpenAPI source must not be inside the output directory")
	}
	return output
}

function safeName(name: unknown): name is string {
	if (
		typeof name === "string" &&
		!isAbsolute(name) &&
		!name.includes("\\") &&
		name
			.split("/")
			.every(
				(part) =>
					part !== "." && part !== ".." && /^[\p{L}\p{N}_.@-]+$/u.test(part)
			)
	)
		return (
			isAssetName(name) ||
			/^(?:[\p{L}\p{N}_-]+\/)*index\.html$/u.test(name) ||
			/^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+\.html$/u.test(name) ||
			/^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+\.md$/u.test(name) ||
			/^(?:404\.html|docs\.css|theme\.js|client\.js|search\.js|search-index\.json|sitemap\.xml|robots\.txt)$/.test(
				name
			) ||
			/^(?:llms\.txt|llms-full\.txt)$/.test(name) ||
			/^_astro\/[\p{L}\p{N}_.@/-]+$/u.test(name)
		)
	return false
}

/** Replace only files recorded by Monoline Docs; unrelated output is refused. */
export async function publishFiles(
	output: string,
	files: Map<string, string | Uint8Array>
): Promise<void> {
	if ([...files.keys()].some((name) => !safeName(name)))
		throw new Error("Invalid generated output path")
	output = await canonicalPath(resolve(output))
	const firstCreated = await mkdir(output, { recursive: true })
	const lock = join(output, ".monoline-promotion")
	await acquireLock(output, lock)
	let retainRecovery = false
	let failed = false
	let promotionError: unknown
	try {
		await promoteFiles(output, files, lock, () => {
			retainRecovery = true
		})
	} catch (error) {
		failed = true
		promotionError = error
	}
	if (retainRecovery) await writeOwner(lock, { retained: true }).catch(() => {})
	else {
		try {
			await rm(lock, { recursive: true })
			if (failed && firstCreated) {
				let directory = output
				while (true) {
					await rmdir(directory)
					if (directory === firstCreated) break
					directory = dirname(directory)
				}
			}
		} catch (error) {
			if (failed)
				throw new AggregateError(
					[promotionError, error],
					`Output was preserved but cleanup failed at ${lock}. Inspect before retrying.`,
					{ cause: error }
				)
			// The manifest committed successfully: callers must adopt the new site.
			process.emitWarning(
				new Error(
					`Output promotion succeeded, but cleanup failed at ${lock}. Inspect before retrying.`,
					{ cause: error }
				)
			)
		}
	}
	if (failed) throw promotionError
}

const lockOwner = "owner.json"
// A live promotion takes seconds; a lock older than this has no running owner.
const ownerlessLockAge = 60_000
const maximumLockAge = 60 * 60_000

async function writeOwner(
	lock: string,
	extra: { retained?: boolean } = {}
): Promise<void> {
	await writeFile(
		join(lock, lockOwner),
		JSON.stringify({
			pid: process.pid,
			host: hostname(),
			startedAt: Date.now(),
			...extra,
		})
	)
}

function running(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM"
	}
}

type LockState =
	| { stale: true }
	| { stale: false; reason: "running" | "retained"; detail: string }

async function inspectLock(lock: string): Promise<LockState> {
	let owner: unknown
	try {
		owner = JSON.parse(await readFile(join(lock, lockOwner), "utf8"))
	} catch {
		owner = undefined
	}
	if (
		owner &&
		typeof owner === "object" &&
		typeof (owner as { pid?: unknown }).pid === "number" &&
		typeof (owner as { startedAt?: unknown }).startedAt === "number"
	) {
		const { pid, host, startedAt, retained } = owner as {
			pid: number
			host?: unknown
			startedAt: number
			retained?: unknown
		}
		if (retained === true)
			return { stale: false, reason: "retained", detail: "" }
		if (host === hostname() && !running(pid)) return { stale: true }
		if (Date.now() - startedAt > maximumLockAge) return { stale: true }
		return {
			stale: false,
			reason: "running",
			detail: ` by process ${pid}${typeof host === "string" ? ` on ${host}` : ""} since ${new Date(startedAt).toISOString()}`,
		}
	}
	// Locks written before owners were recorded, or by a build killed right after creating one.
	const { mtimeMs } = await lstat(lock)
	if (Date.now() - mtimeMs > ownerlessLockAge) return { stale: true }
	return { stale: false, reason: "running", detail: "" }
}

async function acquireLock(output: string, lock: string): Promise<void> {
	for (let attempt = 0; ; attempt += 1) {
		try {
			await mkdir(lock)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
			const state = await inspectLock(lock).catch(
				(failure: NodeJS.ErrnoException): LockState => {
					if (failure.code === "ENOENT") return { stale: true }
					throw failure
				}
			)
			if (state.stale && attempt < 3) {
				await recoverStaleLock(output, lock)
				continue
			}
			if (!state.stale && state.reason === "retained")
				throw new Error(
					`Output promotion is locked: ${lock}. A previous build could not roll back and kept recovery files there; inspect them, restore any listed in recovery.json, then remove the lock.`,
					{ cause: error }
				)
			throw new Error(
				`Output promotion is locked${state.stale ? "" : state.detail}: ${lock}. Another build is running; wait for it to finish.`,
				{ cause: error }
			)
		}
		try {
			await writeOwner(lock)
		} catch (error) {
			await rm(lock, { recursive: true, force: true })
			throw error
		}
		return
	}
}

function validRecoveryEntry(
	entry: unknown
): entry is { name: string; backup: string | null } {
	if (!entry || typeof entry !== "object") return false
	const { name, backup } = entry as { name?: unknown; backup?: unknown }
	return (
		(name === manifest || safeName(name)) &&
		(backup === null ||
			(typeof backup === "string" && /^old-\d+$/.test(basename(backup))))
	)
}

/** Restore the last-good output from a lock whose build died mid-promotion, then remove it. */
async function recoverStaleLock(output: string, lock: string): Promise<void> {
	// Claiming by rename keeps concurrent builds from recovering the same lock twice.
	const claimed = `${lock}-recovering-${process.pid}-${Date.now()}`
	try {
		await rename(lock, claimed)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return
		throw error
	}
	try {
		let recovery: unknown
		try {
			recovery = JSON.parse(
				await readFile(join(claimed, "recovery.json"), "utf8")
			)
		} catch {
			// Without a complete recovery record, promotion never started changing output.
			recovery = undefined
		}
		if (recovery !== undefined) {
			const { output: recorded, files } = recovery as {
				output?: unknown
				files?: unknown
			}
			if (
				recorded !== output ||
				!Array.isArray(files) ||
				!files.every(validRecoveryEntry)
			)
				throw new Error("Invalid recovery record")
			for (const { name, backup } of files) {
				const target = join(output, name)
				const segments = name.split("/")
				for (let length = 1; length <= segments.length; length += 1) {
					const stat = await lstat(
						join(output, ...segments.slice(0, length))
					).catch((failure: NodeJS.ErrnoException) => {
						if (failure.code === "ENOENT") return undefined
						throw failure
					})
					if (stat?.isSymbolicLink())
						throw new Error(
							`Refusing to recover through a symbolic link: ${target}`
						)
				}
				if (backup) {
					await mkdir(dirname(target), { recursive: true })
					await copyFile(join(claimed, basename(backup)), target)
				} else
					await unlink(target).catch((failure: NodeJS.ErrnoException) => {
						if (failure.code !== "ENOENT") throw failure
					})
			}
		}
	} catch (error) {
		// Put the evidence back where the next build will refuse to proceed past it.
		await writeOwner(claimed, { retained: true }).catch(() => {})
		await rename(claimed, lock).catch(() => {})
		throw new Error(
			`Output promotion is locked: ${lock}. Recovering an interrupted build failed; inspect the retained recovery files before removing the lock.`,
			{ cause: error }
		)
	}
	await rm(claimed, { recursive: true, force: true })
}

async function promoteFiles(
	output: string,
	files: Map<string, string | Uint8Array>,
	lock: string,
	retainRecovery: () => void
): Promise<void> {
	let previousFiles: string[] = []
	try {
		const entries = (await readdir(output)).filter(
			(name) => name !== ".monoline-promotion"
		)
		if (entries.length && !entries.includes(manifest))
			throw new Error("Output directory is not managed by Monoline Docs")
		if (entries.includes(manifest)) {
			const previous: unknown = JSON.parse(
				await readFile(join(output, manifest), "utf8")
			)
			if (!Array.isArray(previous) || previous.some((name) => !safeName(name)))
				throw new Error("Invalid generated-file manifest")
			previousFiles = previous
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
	}
	for (const name of new Set([...files.keys(), ...previousFiles, manifest])) {
		const segments = name.split("/")
		for (let length = 1; length <= segments.length; length += 1) {
			const target = join(output, ...segments.slice(0, length))
			try {
				const stat = await lstat(target)
				if (stat.isSymbolicLink())
					throw new Error(
						`Refusing generated path through a symbolic link: ${target}`
					)
				if (length === segments.length ? !stat.isFile() : !stat.isDirectory())
					throw new Error(`Invalid generated path type: ${target}`)
				if (
					length === segments.length &&
					files.has(name) &&
					!previousFiles.includes(name)
				)
					throw new Error(
						`Refusing to overwrite an untracked output file: ${target}`
					)
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
			}
		}
	}
	const next = new Map(files)
	next.set(manifest, JSON.stringify([...files.keys()]))
	const names = [...new Set([...next.keys(), ...previousFiles])]
	const backups = new Map<string, string | undefined>()
	const staged = new Map<string, string>()
	// Snapshot and prepare all bytes on the destination filesystem before mutation.
	for (const [index, name] of names.entries()) {
		const backup = join(lock, `old-${index}`)
		try {
			await copyFile(join(output, name), backup)
			backups.set(name, backup)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
			backups.set(name, undefined)
		}
		if (next.has(name)) {
			const file = join(lock, `new-${index}`)
			await writeFile(file, next.get(name)!)
			staged.set(name, file)
		}
	}
	await writeFile(
		join(lock, "recovery.json"),
		JSON.stringify({
			output,
			files: names.map((name) => ({ name, backup: backups.get(name) ?? null })),
		})
	)
	const changed: string[] = []
	const createdDirectories: string[] = []
	async function ensureDirectory(directory: string): Promise<void> {
		try {
			await mkdir(directory)
			createdDirectories.push(directory)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				await ensureDirectory(dirname(directory))
				await ensureDirectory(directory)
			} else if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
		}
	}
	try {
		for (const name of names.filter((name) => name !== manifest)) {
			if (next.has(name)) {
				await ensureDirectory(dirname(join(output, name)))
				changed.push(name)
				await rename(staged.get(name)!, join(output, name))
			} else if (backups.get(name)) {
				changed.push(name)
				await unlink(join(output, name))
			}
		}
		await ensureDirectory(output)
		changed.push(manifest)
		await rename(staged.get(manifest)!, join(output, manifest))
	} catch (error) {
		const recoveryErrors: unknown[] = []
		for (const name of changed.reverse()) {
			try {
				const backup = backups.get(name)
				if (backup) await rename(backup, join(output, name))
				else
					await unlink(join(output, name)).catch(
						(failure: NodeJS.ErrnoException) => {
							if (failure.code !== "ENOENT") throw failure
						}
					)
			} catch (failure) {
				recoveryErrors.push(failure)
			}
		}
		for (const directory of createdDirectories.reverse()) {
			try {
				await rmdir(directory)
			} catch (failure) {
				recoveryErrors.push(failure)
			}
		}
		if (recoveryErrors.length) {
			retainRecovery()
			throw new AggregateError(
				[error, ...recoveryErrors],
				`Output promotion and recovery failed. Recovery files retained at ${lock}; do not deploy this output.`,
				{ cause: error }
			)
		}
		throw error
	}
}
