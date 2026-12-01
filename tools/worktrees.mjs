#!/usr/bin/env node
// Lists this repository's worktrees with what each holds, and removes what is
// safe to remove. Dry run unless --yes. Never touches the main checkout, the
// one it runs in, or a locked worktree (a mix: tools/mix.mjs abort <name>),
// and never pushes or edits a remote. When in doubt it keeps, and says why.
//
//   tools/worktrees.mjs [list]
//       Every worktree: size, build output, and what keeps it, if anything.
//   tools/worktrees.mjs builds [--days <n>] [--yes]
//       Deletes the gitignored build output (BUILD_DIRS below) of every other
//       unlocked linked worktree, where nothing in it changed for n days
//       (default 3). It all comes back with the next build.
//   tools/worktrees.mjs remove [--yes] <path>...
//   tools/worktrees.mjs remove --all [--yes]
//       Removes each worktree (or every one) that holds nothing to lose:
//       - no uncommitted change and no untracked file;
//       - no ignored file other than DISPOSABLE and BUILD_DIRS below (so
//         local.mk, .claude/settings.local.json, notes under tmp/ keep it);
//       - no other worktree or repository inside it;
//       - every commit its HEAD and HEAD's reflog reach is on GitHub
//         (evilnet/seance or a fork of it), checked with gh. A local
//         remote-tracking ref is not enough: it can outlive the branch.
//
// `git worktree remove` on its own deletes ignored files without asking;
// prefer `remove` here. A kept worktree's build output goes with `make clean`.

import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO = "evilnet/seance";
// Relative to a worktree; each must be a real directory (no symlink on the
// way), gitignored and holding no tracked file there, or it is left alone.
const BUILD_DIRS = [
	"shells/tauri/src-tauri/target",
	"shells/tauri/src-tauri/gen/apple/build",
	"shells/tauri/src-tauri/gen/android/app/build",
	"shells/tauri/src-tauri/gen/android/.gradle",
];
// Ignored paths that a removal may take: installs and build output.
const DISPOSABLE = [
	"node_modules/",
	"shells/tauri/node_modules/",
	"public/",
	"test/public/",
	"dist/",
	"coverage/",
	"test-results/",
	"playwright-report/",
	".DS_Store",
	...BUILD_DIRS.map((d) => `${d}/`),
];
const GH_TIMEOUT_MS = 20000;
const MAX_TIPS = 50;

function die(message) {
	process.stderr.write(`worktrees: ${message}\n`);
	process.exit(1);
}

// git that may fail. Only the final newline is stripped: paths may end in
// spaces.
function git(args, cwd) {
	const r = spawnSync("git", args, {cwd, encoding: "utf8", maxBuffer: 64 << 20});
	return {
		ok: r.status === 0,
		out: `${r.stdout ?? ""}`.replace(/\n$/, ""),
		err: `${r.stderr ?? ""}`.trim(),
	};
}

function mustGit(args, cwd) {
	const r = git(args, cwd);
	if (!r.ok) {
		die(`git ${args.join(" ")}: ${r.err}`);
	}
	return r.out;
}

function real(p) {
	try {
		return fs.realpathSync(p);
	} catch {
		return path.resolve(p);
	}
}

const here = real(mustGit(["rev-parse", "--show-toplevel"]));

// NUL-delimited, so no path can be misread.
function worktrees() {
	const list = [];
	for (const record of mustGit(["worktree", "list", "--porcelain", "-z"]).split("\0\0")) {
		const w = {locked: false, prunable: false};
		for (const field of record.split("\0")) {
			if (field.startsWith("worktree ")) {
				w.path = field.slice(9);
			} else if (field.startsWith("HEAD ")) {
				w.head = field.slice(5);
			} else if (field.startsWith("branch ")) {
				w.branch = field.slice(7).replace(/^refs\/heads\//, "");
			} else if (field === "locked" || field.startsWith("locked ")) {
				w.locked = true;
			} else if (field === "prunable" || field.startsWith("prunable ")) {
				w.prunable = true;
			}
		}
		if (w.path) {
			list.push(w);
		}
	}
	list.forEach((w, i) => {
		w.main = i === 0;
		w.current = real(w.path) === here;
	});
	return list;
}

function kib(p) {
	const r = spawnSync("du", ["-sk", p], {encoding: "utf8"});
	const n = Number(`${r.stdout ?? ""}`.split("\t")[0]);
	return Number.isFinite(n) && r.stdout ? n : null;
}

function size(k) {
	if (k === null) {
		return "?";
	}
	return k >= 1024 * 1024 ? `${(k / 1024 / 1024).toFixed(1)}G` : `${Math.round(k / 1024)}M`;
}

function buildDirs(w) {
	const root = real(w.path);
	return BUILD_DIRS.filter((rel) => {
		const p = path.join(w.path, rel);
		try {
			if (!fs.lstatSync(p).isDirectory() || real(p) !== path.join(root, rel)) {
				return false;
			}
		} catch {
			return false;
		}
		const tracked = git(["ls-files", "--", rel], w.path);
		return (
			git(["check-ignore", "-q", rel], w.path).ok &&
			tracked.ok &&
			!tracked.out &&
			!holdsRepo(p)
		);
	}).map((rel) => path.join(w.path, rel));
}

// A repository or worktree (a .git file or directory) anywhere under dir; a
// failed search counts as one.
function holdsRepo(dir) {
	const r = spawnSync("find", [dir, "-name", ".git", "-print", "-quit"], {encoding: "utf8"});
	return r.status !== 0 || `${r.stdout ?? ""}`.trim() !== "";
}

// True if anything under dir changed since `since`, or if any of it could not
// be read (an incomplete scan proves nothing).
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
			return true;
		}
		for (const e of entries) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				stack.push(p);
				continue;
			}
			try {
				if (fs.lstatSync(p).mtimeMs > since) {
					return true;
				}
			} catch {
				return true;
			}
		}
	}
	return false;
}

let ghWorks = null;
const onGitHubCache = new Map();
function onGitHub(sha) {
	if (ghWorks === null) {
		ghWorks =
			spawnSync("gh", ["auth", "status"], {encoding: "utf8", timeout: GH_TIMEOUT_MS})
				.status === 0;
	}
	if (!ghWorks) {
		return false;
	}
	if (!onGitHubCache.has(sha)) {
		const r = spawnSync("gh", ["api", `repos/${REPO}/commits/${sha}`, "--jq", ".sha"], {
			encoding: "utf8",
			timeout: GH_TIMEOUT_MS,
		});
		onGitHubCache.set(sha, r.status === 0 && r.stdout.trim() === sha);
	}
	return onGitHubCache.get(sha);
}

// Every commit HEAD and its reflog reach must be on GitHub. A commit there
// brings its ancestors, so only the independent tips are looked up.
function lostCommits(w) {
	const reflog = git(["log", "-g", "--format=%H", "HEAD"], w.path);
	if (
		!reflog.ok &&
		!/does not have any commits|your current branch .* does not have/i.test(reflog.err)
	) {
		return `cannot read HEAD's reflog: ${reflog.err.split("\n")[0]}`;
	}
	const tips = new Set([w.head, ...(reflog.ok ? reflog.out.split("\n") : [])].filter(Boolean));
	const independent = git(["merge-base", "--independent", ...tips], w.path);
	if (!independent.ok) {
		return `cannot read its commits: ${independent.err.split("\n")[0]}`;
	}
	const list = independent.out.split("\n").filter(Boolean);
	if (list.length > MAX_TIPS) {
		return `${list.length} separate lines of history in HEAD's reflog; check by hand`;
	}
	const missing = list.filter((sha) => !onGitHub(sha));
	if (!missing.length) {
		return "";
	}
	if (!ghWorks) {
		return "gh is unavailable, so its commits cannot be checked against GitHub";
	}
	return `${missing.length} commit line(s) not on GitHub: ${missing
		.slice(0, 3)
		.map((s) => s.slice(0, 9))
		.join(" ")}`;
}

function isDisposable(rel) {
	return DISPOSABLE.some((d) =>
		d.endsWith("/") ? rel === d || rel.startsWith(d) : rel === d || rel.endsWith(`/${d}`)
	);
}

function inspect(w, all) {
	const info = {...w, kib: null, buildKib: 0, reasons: []};
	if (w.prunable || !fs.existsSync(w.path)) {
		info.reasons.push("its folder is missing (see git worktree prune)");
		return info;
	}
	info.kib = kib(w.path);
	info.builds = buildDirs(w);
	info.buildKib = info.builds.reduce((n, p) => n + (kib(p) ?? 0), 0);
	if (w.main) {
		info.reasons.push("main checkout");
	}
	if (w.current) {
		info.reasons.push("this checkout");
	}
	if (w.locked) {
		info.reasons.push("locked (a mix: tools/mix.mjs abort)");
	}
	if (info.reasons.length) {
		return info;
	}
	const root = real(w.path);
	const nested = all.filter((o) => o !== w && real(o.path).startsWith(`${root}${path.sep}`));
	if (nested.length) {
		info.reasons.push(`holds other worktrees: ${nested.map((o) => o.path).join(", ")}`);
	}
	const status = git(
		["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none"],
		w.path
	);
	if (!status.ok) {
		info.reasons.push(`git status fails: ${status.err.split("\n")[0]}`);
		return info;
	}
	const dirty = status.out.split("\n").filter(Boolean);
	if (dirty.length) {
		info.reasons.push(`${dirty.length} uncommitted or untracked`);
	}
	// Edits under assume-unchanged or skip-worktree do not show in status.
	const flagged = git(["ls-files", "-v"], w.path);
	if (!flagged.ok) {
		info.reasons.push("cannot read its index");
	} else if (flagged.out.split("\n").some((l) => /^([a-z]|S) /.test(l))) {
		info.reasons.push("files marked assume-unchanged or skip-worktree");
	}
	const ignored = git(["ls-files", "-o", "-i", "--exclude-standard", "--directory"], w.path);
	const listed = ignored.ok ? ignored.out.split("\n").filter(Boolean) : null;
	if (listed === null) {
		info.reasons.push("cannot list its ignored files");
	} else {
		const kept = listed.filter((p) => !isDisposable(p));
		if (kept.length) {
			info.reasons.push(
				`ignored files a removal would delete: ${kept.slice(0, 4).join(" ")}`
			);
		}
		const repos = listed.filter((p) => isDisposable(p) && holdsRepo(path.join(w.path, p)));
		if (repos.length) {
			info.reasons.push(`a repository inside ${repos.slice(0, 2).join(" ")}`);
		}
	}
	const lost = lostCommits(w);
	if (lost) {
		info.reasons.push(lost);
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
			opts.paths.push(real(a));
		}
	}
	return opts;
}

function cmdList() {
	const all = worktrees();
	for (const w of all) {
		const i = inspect(w, all);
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
		if (w.main || w.current || w.locked || w.prunable || !fs.existsSync(w.path)) {
			continue;
		}
		for (const dir of buildDirs(w)) {
			if (touchedSince(dir, since)) {
				process.stdout.write(`skip   ${dir} (changed in the last ${opts.days} days)\n`);
				continue;
			}
			const k = kib(dir) ?? 0;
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
					all.find((w) => real(w.path) === p) ??
					die(`${p} is not a worktree of this repository`)
		  );
	let total = 0;
	let failed = 0;
	for (const w of chosen) {
		const i = inspect(w, all);
		if (i.reasons.length) {
			if (!opts.all || !(w.main || w.current)) {
				process.stdout.write(`keep   ${i.path}: ${i.reasons.join("; ")}\n`);
			}
			continue;
		}
		if (opts.yes) {
			// Something may have committed or written there during the checks:
			// check it all again (GitHub answers are cached, so this is quick).
			const again = inspect(
				{...w, head: git(["rev-parse", "HEAD"], w.path).out},
				worktrees()
			);
			if (again.head !== w.head || again.reasons.length) {
				process.stdout.write(`keep   ${i.path}: it changed while being checked\n`);
				continue;
			}
			const r = git(["worktree", "remove", w.path]);
			if (!r.ok) {
				failed++;
				process.stdout.write(`failed ${i.path}: ${r.err.split("\n")[0]}\n`);
				continue;
			}
		}
		total += i.kib ?? 0;
		process.stdout.write(
			`${opts.yes ? "removed" : "would remove"} ${size(i.kib).padStart(6)} ${i.path} (HEAD ${
				i.head
			})\n`
		);
	}
	process.stdout.write(
		`${opts.yes ? "freed" : "would free"} about ${size(total)}${
			opts.yes ? "" : " (--yes to remove)"
		}\n`
	);
	process.exitCode = failed ? 1 : 0;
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
