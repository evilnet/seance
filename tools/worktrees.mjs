#!/usr/bin/env node
// Lists this repository's worktrees with what each holds, and removes what is
// safe to remove. Dry run unless --yes; never touches the main checkout or the
// one it runs in, never a locked worktree (a mix: tools/mix.mjs abort <name>),
// never pushes or edits a remote.
//
//   tools/worktrees.mjs [list]
//       Every worktree: size, build output, uncommitted changes, commits
//       found nowhere else, and whether `remove` would take it.
//   tools/worktrees.mjs builds [--days <n>] [--yes]
//       Deletes the gitignored build output (BUILD_DIRS below) of every other
//       worktree, where nothing in it changed for n days (default 3). It all
//       comes back with the next build.
//   tools/worktrees.mjs remove [--yes] <path>...
//       Removes each worktree that has no uncommitted change, no untracked
//       file, and no commit that is not on a remote or on GitHub (a detached
//       mix's merges of pull requests count as on GitHub when every parent
//       is). A branch it had checked out stays.
//   tools/worktrees.mjs remove --all [--yes]
//       The same, for every worktree that qualifies.
//
// A worktree you made for one piece of work goes when that work is pushed:
// `git worktree remove <path>`, or this. A build's output in a worktree you
// keep goes with `make clean`.

import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO = "evilnet/seance";
// Relative to a worktree; each must be gitignored there, or it is left alone.
const BUILD_DIRS = [
	"shells/tauri/src-tauri/target",
	"shells/tauri/src-tauri/gen/apple/build",
	"shells/tauri/src-tauri/gen/android/app/build",
	"shells/tauri/src-tauri/gen/android/.gradle",
];

function die(message) {
	process.stderr.write(`worktrees: ${message}\n`);
	process.exit(1);
}

// git that may fail: {ok, out}
function git(args, cwd) {
	const r = spawnSync("git", args, {cwd, encoding: "utf8", maxBuffer: 64 << 20});
	return {ok: r.status === 0, out: `${r.stdout ?? ""}`.trim(), err: `${r.stderr ?? ""}`.trim()};
}

function mustGit(args, cwd) {
	const r = git(args, cwd);
	if (!r.ok) {
		die(`git ${args.join(" ")}: ${r.err}`);
	}
	return r.out;
}

const here = mustGit(["rev-parse", "--show-toplevel"]);

function worktrees() {
	const list = [];
	let cur = null;
	for (const line of mustGit(["worktree", "list", "--porcelain"]).split("\n")) {
		if (line.startsWith("worktree ")) {
			cur = {path: line.slice(9), locked: false, prunable: false};
			list.push(cur);
		} else if (line.startsWith("HEAD ")) {
			cur.head = line.slice(5);
		} else if (line.startsWith("branch ")) {
			cur.branch = line.slice(7).replace(/^refs\/heads\//, "");
		} else if (line.startsWith("locked")) {
			cur.locked = true;
		} else if (line.startsWith("prunable")) {
			cur.prunable = true;
		}
	}
	list.forEach((w, i) => {
		w.main = i === 0;
		w.current = path.resolve(w.path) === path.resolve(here);
	});
	return list;
}

function kib(p) {
	const r = spawnSync("du", ["-sk", p], {encoding: "utf8"});
	return Number(`${r.stdout ?? ""}`.split("\t")[0]) || 0;
}

function size(k) {
	return k >= 1024 * 1024 ? `${(k / 1024 / 1024).toFixed(1)}G` : `${Math.round(k / 1024)}M`;
}

function buildDirs(w) {
	return BUILD_DIRS.map((rel) => path.join(w.path, rel)).filter(
		(p) => fs.existsSync(p) && git(["check-ignore", "-q", p], w.path).ok
	);
}

// Newest mtime under dir, stopping early once one is newer than `since`.
function touchedSince(dir, since) {
	const stack = [dir];
	while (stack.length) {
		const d = stack.pop();
		let entries;
		try {
			if (fs.lstatSync(d).mtimeMs > since) {
				return true;
			}
			entries = fs.readdirSync(d, {withFileTypes: true});
		} catch {
			continue;
		}
		for (const e of entries) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				stack.push(p);
			} else {
				try {
					if (fs.lstatSync(p).mtimeMs > since) {
						return true;
					}
				} catch {
					// gone meanwhile
				}
			}
		}
	}
	return false;
}

const onGitHubCache = new Map();
function onGitHub(sha) {
	if (!onGitHubCache.has(sha)) {
		const r = spawnSync("gh", ["api", `repos/${REPO}/commits/${sha}`, "--jq", ".sha"], {
			encoding: "utf8",
		});
		onGitHubCache.set(sha, r.status === 0 && r.stdout.trim() === sha);
	}
	return onGitHubCache.get(sha);
}

// Commits reachable from the worktree's HEAD that no remote-tracking ref has.
// A merge whose parents are all safe is safe too (a mix's merges rebuild from
// their parents); any other commit must be on GitHub.
function unsafeCommits(w) {
	const out = git(
		["rev-list", "--parents", "--topo-order", "--reverse", "HEAD", "--not", "--remotes"],
		w.path
	);
	if (!out.ok) {
		return {error: out.err || "git rev-list failed"};
	}
	const lines = out.out.split("\n").filter(Boolean);
	if (lines.length > 200) {
		return {error: `${lines.length} commits on no remote; check by hand`};
	}
	const local = new Set(lines.map((l) => l.split(" ")[0]));
	const safe = new Set();
	const unsafe = [];
	for (const line of lines) {
		const [sha, ...parents] = line.split(" ");
		const parentsSafe = parents.every((p) => !local.has(p) || safe.has(p));
		if ((parents.length > 1 && parentsSafe) || onGitHub(sha)) {
			safe.add(sha);
		} else {
			unsafe.push(sha);
		}
	}
	return {unsafe};
}

function inspect(w) {
	const info = {...w, kib: 0, buildKib: 0, dirty: [], reasons: []};
	if (w.prunable || !fs.existsSync(w.path)) {
		info.reasons.push("missing (git worktree prune)");
		return info;
	}
	info.kib = kib(w.path);
	info.builds = buildDirs(w);
	info.buildKib = info.builds.reduce((n, p) => n + kib(p), 0);
	const status = git(["status", "--porcelain"], w.path);
	if (!status.ok) {
		info.reasons.push(`git status fails: ${status.err.split("\n")[0]}`);
		return info;
	}
	info.dirty = status.out.split("\n").filter(Boolean);
	if (w.main) {
		info.reasons.push("main checkout");
	}
	if (w.current) {
		info.reasons.push("this checkout");
	}
	if (w.locked) {
		info.reasons.push("locked (a mix: tools/mix.mjs abort)");
	}
	if (info.dirty.length) {
		info.reasons.push(`${info.dirty.length} uncommitted or untracked`);
	}
	if (!w.branch) {
		const c = unsafeCommits(w);
		if (c.error) {
			info.reasons.push(c.error);
		} else if (c.unsafe.length) {
			info.reasons.push(
				`${c.unsafe.length} commit(s) found nowhere else: ${c.unsafe
					.slice(0, 3)
					.map((s) => s.slice(0, 9))
					.join(" ")}`
			);
		}
	}
	return info;
}

function flags(args) {
	const opts = {yes: false, all: false, days: 3, paths: []};
	while (args.length) {
		const a = args.shift();
		if (a === "--yes") {
			opts.yes = true;
		} else if (a === "--all") {
			opts.all = true;
		} else if (a === "--days") {
			opts.days = Number(args.shift());
			if (!Number.isFinite(opts.days) || opts.days < 0) {
				die("--days needs a number");
			}
		} else if (a.startsWith("--")) {
			die(`unknown option ${a}`);
		} else {
			opts.paths.push(path.resolve(a));
		}
	}
	return opts;
}

function cmdList() {
	for (const w of worktrees()) {
		const i = inspect(w);
		const where = i.branch ? `branch ${i.branch}` : `detached ${(i.head ?? "").slice(0, 9)}`;
		const verdict = i.reasons.length ? `keep: ${i.reasons.join("; ")}` : "removable";
		process.stdout.write(
			`${size(i.kib).padStart(6)} ${i.path}\n       ${where}; build output ${size(
				i.buildKib
			)}; ${verdict}\n`
		);
	}
}

function cmdBuilds(args) {
	const opts = flags(args);
	const since = Date.now() - opts.days * 24 * 3600 * 1000;
	let total = 0;
	for (const w of worktrees()) {
		if (w.current || w.prunable || !fs.existsSync(w.path)) {
			continue;
		}
		for (const dir of buildDirs(w)) {
			if (touchedSince(dir, since)) {
				process.stdout.write(`skip   ${dir} (changed in the last ${opts.days} days)\n`);
				continue;
			}
			const k = kib(dir);
			total += k;
			if (opts.yes) {
				fs.rmSync(dir, {recursive: true, force: true});
			}
			process.stdout.write(`${opts.yes ? "rm" : "would rm"} ${size(k).padStart(6)} ${dir}\n`);
		}
	}
	process.stdout.write(
		`${opts.yes ? "freed" : "would free"} about ${size(total)}${
			opts.yes ? "" : " (--yes to delete)"
		}\n`
	);
}

function cmdRemove(args) {
	const opts = flags(args);
	if (!opts.all && !opts.paths.length) {
		die("remove needs worktree paths, or --all");
	}
	const all = worktrees();
	const chosen = opts.all
		? all
		: opts.paths.map(
				(p) =>
					all.find((w) => path.resolve(w.path) === p) ??
					die(`${p} is not a worktree of this repository`)
		  );
	let total = 0;
	for (const w of chosen) {
		const i = inspect(w);
		if (i.reasons.length) {
			if (!opts.all || !(w.main || w.current)) {
				process.stdout.write(`keep   ${i.path}: ${i.reasons.join("; ")}\n`);
			}
			continue;
		}
		total += i.kib;
		if (opts.yes) {
			// The checks above make --force unnecessary; without it git refuses
			// anything that changed since.
			mustGit(["worktree", "remove", i.path]);
		}
		process.stdout.write(
			`${opts.yes ? "removed" : "would remove"} ${size(i.kib).padStart(6)} ${i.path} (HEAD ${
				i.head
			})\n`
		);
	}
	if (opts.yes) {
		git(["worktree", "prune"]);
	}
	process.stdout.write(
		`${opts.yes ? "freed" : "would free"} about ${size(total)}${
			opts.yes ? "" : " (--yes to remove)"
		}\n`
	);
}

const commands = {list: cmdList, builds: cmdBuilds, remove: cmdRemove};
const [command = "list", ...rest] = process.argv.slice(2);
if (!commands[command]) {
	die(
		`usage: tools/worktrees.mjs ${Object.keys(commands).join(
			"|"
		)} ... (see the top of tools/worktrees.mjs)`
	);
}
commands[command](rest);
