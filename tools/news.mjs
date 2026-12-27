#!/usr/bin/env node
// What was merged into develop since you last asked, and which open pull
// requests wait for a merge. For reading other people's merges afterwards;
// the /news skill (.claude/skills/news/SKILL.md) presents its output.
//
//   tools/news.mjs new
//       Merges since your last `new` run (the first run: since the latest
//       release), then records this run. The only command that records.
//   tools/news.mjs again [<n>]
//       The nth last recorded run again (1 = the last one).
//   tools/news.mjs since <vX.Y.Z | YYYY-MM-DD>
//       Merges since a release's commit or a local date.
//   tools/news.mjs log
//       The recorded runs, the last one first, numbered for `again`.
//   tools/news.mjs show <pr>
//       One pull request's files by area with the line each one's diff starts
//       at in tmp/news-<pr>.diff, which this writes.
//
// The record is one line per `new` run, `<UTC time>  <PR numbers>`, in a
// secret gist of your own GitHub account (file RECORD_FILE below), so it
// follows you to every machine. NEWS_RECORD=<path> keeps it in a local file
// instead. Nothing else is written to GitHub.
//
// Exit 3: the report printed but the run could not be recorded.

import {execFile} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

const REPO = "evilnet/seance";
const BASE = "develop";
const RECORD_FILE = "seance-news.txt";
const PREVIEW = "https://evilnet.github.io/seance/pr";
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Paths where a mistake costs the most. The first match names the flag.
const FLAGGED_PATHS = [
	// Pages builds previews and releases on the production origin; the app
	// workflows hold the signing keys.
	["ci", /^\.github\//],
	// What gets installed, and which install scripts may run.
	["deps", /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.node-version)$/],
	["build", /^(vite[^/]*\.config\.mts|Makefile|tools\/pages-site\.mjs)$/],
	// Passwords, tokens, certificates and what the client will send them to.
	[
		"credentials",
		/^client\/js\/(auth|certificatePrompt)\.ts$|^client\/js\/irc\/(sasl|saslTrust|authtoken|sts|saved-networks|known-networks|bottrust)\.ts$/,
	],
	// The connect path: fake lag, the 10 s cutoff, registration order.
	["connect", /^client\/js\/irc\/(transport|shellSocket|caps|catchup|fakelag)\.ts$/],
	// What is kept on the device. A changed shape without a migration loses it.
	[
		"stored-data",
		/^client\/js\/(idb|localStorage)\.ts$|^client\/js\/irc\/(conversationStore|persistence)\.ts$/,
	],
	// The encrypted settings file on the network's filehost.
	["sync", /^client\/js\/sync\//],
	// A broken service worker stays on every device that has it.
	["service-worker", /^client\/service-worker\.js$|^client\/js\/(push\/|webpush\.ts$|pwa\.ts$)/],
	// User scripts run here.
	["scripting", /^client\/js\/irc\/scripting\//],
	// Other people's text and links, turned into markup and requests.
	[
		"untrusted-content",
		/^client\/js\/helpers\/(linkSafety|openLink|mediaTrust|fuzzyHtml)\.ts$|^client\/js\/helpers\/ircmessageparser\/|^client\/js\/upload\.ts$/,
	],
	// What the native shell lets the page do.
	[
		"shell",
		/^shells\/tauri\/src-tauri\/(capabilities\/|tauri[^/]*\.conf\.json$|Cargo\.(toml|lock)$|Info\.[^/]*\.plist$)/,
	],
	// Every deploy's defaults, and the page's own head.
	["deploy-config", /^client\/(config\.json|index\.html|manifest\.webmanifest)$/],
];

// What `pnpm test` cannot see (CLAUDE.md § Rules), and what does check it.
const BROWSER_ONLY = /^client\/(components|css|themes)\/|^client\/js\/(store|store-settings)\.ts$/;
const SCENARIO = /^tools\/scenarios\/|^test\/e2e\//;

// In a diff, counted but not worth reading.
const GENERATED =
	/^(pnpm-lock\.yaml|client\/locales\/[^/]+\.json|client\/js\/i18n\/call-sites\.ts|client\/js\/helpers\/(emoji-catalog|fullnamemap)\.json)$|(^|\/)Cargo\.lock$|^shells\/tauri\/src-tauri\/gen\//;

// `show` groups by the first match.
const AREAS = [
	[
		"CI and build",
		/^\.github\/|^(package\.json|pnpm-[^/]+\.yaml|Makefile|\.[^/]+|[^/]*config[^/]*|tsconfig[^/]*)$/,
	],
	["Tests", /^test\//],
	["Browser scenarios", /^tools\/scenarios\//],
	["Docs", /^docs\/|\.md$/],
	["Locales", /^client\/locales\//],
	["IRC layer", /^client\/js\/irc\//],
	["Components", /^client\/components\//],
	["Styles and themes", /^client\/(css|themes)\//],
	[
		"Store and bus",
		/^client\/js\/(store[^/]*|socket|eventbus)\.ts$|^client\/js\/socket-events\//,
	],
	["Translation", /^client\/js\/translate\//],
	["Settings sync", /^client\/js\/sync\//],
	[
		"Push and service worker",
		/^client\/service-worker\.js$|^client\/js\/(push\/|webpush\.ts$|push-[^/]+\.ts$)/,
	],
	["Client, other", /^client\//],
	["Shared", /^shared\//],
	["Shell", /^shells\//],
	["Tools", /^tools\//],
	["Other", /./],
];

const run = promisify(execFile);
const MAX = 256 * 1024 * 1024;

async function gh(...args) {
	const {stdout} = await run("gh", args, {maxBuffer: MAX});
	return stdout;
}

async function graphql(query, vars = {}) {
	const args = ["api", "graphql", "-f", `query=${query}`];

	for (const [k, v] of Object.entries(vars)) {
		if (v !== undefined && v !== null) {
			args.push("-f", `${k}=${v}`);
		}
	}

	return JSON.parse(await gh(...args)).data;
}

const PR_FIELDS = `
	number title url bodyText isDraft isCrossRepository authorAssociation
	createdAt mergedAt additions deletions changedFiles mergeable
	author { login } mergedBy { login }
	mergeCommit { oid }
	labels(first: 20) { nodes { name } }
	latestOpinionatedReviews(first: 20) { nodes { state author { login } } }
	commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
	files(first: 100) { nodes { path additions deletions } }`;

const [OWNER, NAME] = REPO.split("/");

async function searchPRs(q) {
	const out = [];
	let after;

	do {
		const data = await graphql(
			`query($q: String!, $after: String) {
				search(query: $q, type: ISSUE, first: 40, after: $after) {
					pageInfo { hasNextPage endCursor }
					nodes { ... on PullRequest { ${PR_FIELDS} } }
				}
			}`,
			{q, after}
		);
		out.push(...data.search.nodes.filter((n) => n && n.number));
		after = data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : undefined;
	} while (after);

	return out;
}

async function prsByNumber(numbers) {
	const out = [];

	for (let i = 0; i < numbers.length; i += 30) {
		const part = numbers.slice(i, i + 30);
		const data = await graphql(
			`{ repository(owner: "${OWNER}", name: "${NAME}") {
				${part.map((n) => `p${n}: pullRequest(number: ${n}) { ${PR_FIELDS} }`).join("\n")}
			} }`
		);
		out.push(...Object.values(data.repository).filter(Boolean));
	}

	return out;
}

// The GraphQL list stops at 100 files; a flag must not depend on that.
async function allFiles(pr) {
	if (pr.changedFiles <= pr.files.nodes.length) {
		return pr.files.nodes;
	}

	const tsv = await gh(
		"api",
		"--paginate",
		`repos/${REPO}/pulls/${pr.number}/files?per_page=100`,
		"-q",
		".[] | [.filename, .additions, .deletions] | @tsv"
	);

	return tsv
		.split("\n")
		.filter(Boolean)
		.map((l) => {
			const [p, a, d] = l.split("\t");
			return {path: p, additions: Number(a), deletions: Number(d)};
		});
}

async function mergedSince(date) {
	const prs = await searchPRs(
		`repo:${REPO} is:pr is:merged base:${BASE} merged:>=${date.toISOString().slice(0, 19)}Z`
	);

	return prs.filter((p) => new Date(p.mergedAt) > date);
}

function openPRs() {
	return searchPRs(`repo:${REPO} is:pr is:open draft:false`);
}

async function latestRelease() {
	const r = JSON.parse(await gh("release", "view", "-R", REPO, "--json", "tagName"));
	return r.tagName;
}

// The time of the commit a tag names: everything merged after it is not in
// that release.
async function tagDate(tag) {
	const d = await gh(
		"api",
		`repos/${REPO}/commits/${encodeURIComponent(tag)}`,
		"-q",
		".commit.committer.date"
	);
	return new Date(d.trim());
}

// ---- the record -----------------------------------------------------------

const localRecord = process.env.NEWS_RECORD;

async function findGist() {
	const id = await gh(
		"api",
		"--paginate",
		"gists?per_page=100",
		"-q",
		`.[] | select(.files["${RECORD_FILE}"]) | .id`
	);
	return id.split("\n").filter(Boolean)[0];
}

async function readRecord() {
	let text = "";
	let gist;

	if (localRecord) {
		text = fs.existsSync(localRecord) ? fs.readFileSync(localRecord, "utf8") : "";
	} else {
		gist = await findGist();

		if (gist) {
			text = await gh("api", `gists/${gist}`, "-q", `.files["${RECORD_FILE}"].content`);
		}
	}

	const runs = text
		.split("\n")
		.map((l) => l.trim().split(/\s+/))
		.filter((w) => w[0] && !Number.isNaN(Date.parse(w[0])))
		.map(([time, ...prs]) => ({
			time: new Date(time),
			prs: prs.map(Number).filter(Number.isInteger),
		}));

	return {runs, text, gist};
}

async function writeRecord(record, time, numbers) {
	const line = `${time.toISOString().slice(0, 19)}Z  ${numbers.join(" ") || "-"}\n`;
	const text = record.text && !record.text.endsWith("\n") ? record.text + "\n" : record.text;
	const content = text + line;

	if (localRecord) {
		fs.writeFileSync(localRecord, content);
		return;
	}

	const body = {files: {[RECORD_FILE]: {content}}};
	const args = record.gist
		? ["api", "-X", "PATCH", `gists/${record.gist}`, "--input", "-"]
		: ["api", "-X", "POST", "gists", "--input", "-"];

	if (!record.gist) {
		body.public = false;
		body.description = `When I last read ${REPO}'s merges (tools/news.mjs)`;
	}

	const child = run("gh", args, {maxBuffer: MAX});
	child.child.stdin.end(JSON.stringify(body));
	await child;
}

// ---- the report -----------------------------------------------------------

const login = (who) => (who && who.login) || "ghost";
const size = (p) =>
	`+${p.additions} -${p.deletions}, ${p.changedFiles} file${p.changedFiles === 1 ? "" : "s"}`;

function age(from) {
	const h = (Date.now() - new Date(from)) / 3600e3;
	return h < 1 ? "under an hour" : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
}

function when(d) {
	return new Date(d).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function flagsOf(pr, files) {
	const flags = new Map();
	const bot = /^dependabot/.test(login(pr.author));

	for (const f of files) {
		const hit = FLAGGED_PATHS.find(([, re]) => re.test(f.path));

		// Dependabot's own bumps say what they are in the title.
		if (hit && !(bot && hit[0] === "deps")) {
			flags.set(hit[0], [...(flags.get(hit[0]) || []), f.path]);
		}
	}

	return flags;
}

function summary(pr) {
	const text = pr.bodyText.replace(/\s+/g, " ").trim();
	return text.length > 600 ? text.slice(0, 600) + " ..." : text || "(no description)";
}

async function describe(pr, {open = false, brief = false} = {}) {
	const lines = [`#${pr.number}  ${pr.title}`];
	const who = [`author: ${login(pr.author)}`];

	if (!TRUSTED.has(pr.authorAssociation) && !/^dependabot/.test(login(pr.author))) {
		who.push(`OUTSIDE CONTRIBUTOR (${pr.authorAssociation.toLowerCase()})`);
	}

	if (open) {
		who.push(`open ${age(pr.createdAt)}`);
	} else {
		who.push(`merged by ${login(pr.mergedBy)} ${when(pr.mergedAt)}`);
	}

	who.push(size(pr));
	lines.push(`    ${who.join(" | ")}`);

	if (brief) {
		return lines.join("\n");
	}

	const approvals = pr.latestOpinionatedReviews.nodes
		.filter((r) => r.state === "APPROVED")
		.map((r) => login(r.author));
	const wantsChanges = pr.latestOpinionatedReviews.nodes
		.filter((r) => r.state === "CHANGES_REQUESTED")
		.map((r) => login(r.author));

	if (open) {
		const ci = pr.commits.nodes[0]?.commit.statusCheckRollup?.state;
		const state = [
			`CI: ${ci ? ci.toLowerCase() : "no checks"}`,
			`approvals: ${approvals.join(", ") || "none"}`,
		];

		if (wantsChanges.length) {
			state.push(`changes requested: ${wantsChanges.join(", ")}`);
		}

		if (pr.mergeable === "CONFLICTING") {
			state.push("CONFLICTS with " + BASE);
		}

		lines.push(`    ${state.join(" | ")}`);
		lines.push(
			TRUSTED.has(pr.authorAssociation)
				? `    preview: ${PREVIEW}${pr.number}/`
				: `    preview: none (outside contributor; never label it \`preview\`)`
		);
	} else if (approvals.length) {
		lines.push(`    approved by: ${approvals.join(", ")}`);
	}

	const files = await allFiles(pr);

	for (const [flag, paths] of flagsOf(pr, files)) {
		lines.push(`    FLAGGED ${flag}: ${paths.join(", ")}`);
	}

	const ui = files.filter((f) => BROWSER_ONLY.test(f.path));

	if (ui.length) {
		const scenarios = files.filter((f) => SCENARIO.test(f.path)).map((f) => f.path);
		lines.push(
			`    browser-only: ${ui.length} file${
				ui.length === 1 ? "" : "s"
			} the suite cannot check; scenario in this PR: ${
				scenarios.length
					? scenarios.slice(0, 3).join(", ") +
					  (scenarios.length > 3 ? ` and ${scenarios.length - 3} more` : "")
					: "NONE"
			}`
		);
	}

	lines.push(`    ${pr.url}`);
	lines.push(`    summary: ${summary(pr)}`);
	return lines.join("\n");
}

async function section(title, prs, opts) {
	console.log(`\n== ${title} (${prs.length}) ==`);

	if (!prs.length) {
		console.log("none");
		return;
	}

	// Flagged first, then the newest.
	const rows = await Promise.all(
		prs.map(async (pr) => ({
			pr,
			text: await describe(pr, opts),
		}))
	);
	const flagged = (r) => (r.text.includes("\n    FLAGGED ") ? 0 : 1);
	rows.sort(
		(a, b) =>
			flagged(a) - flagged(b) ||
			new Date(b.pr.mergedAt || b.pr.createdAt) - new Date(a.pr.mergedAt || a.pr.createdAt)
	);
	console.log(rows.map((r) => r.text).join(opts?.brief ? "\n" : "\n\n"));
}

async function report(me, merged, heading) {
	const open = await openPRs();
	const release = await latestRelease();
	const unreleased = (
		await graphql(
			`
				query ($q: String!) {
					search(query: $q, type: ISSUE) {
						issueCount
					}
				}
			`,
			{
				q: `repo:${REPO} is:pr is:merged base:${BASE} merged:>${(await tagDate(release))
					.toISOString()
					.slice(0, 19)}Z`,
			}
		)
	).search.issueCount;

	console.log(`${REPO} ${BASE}, for ${me}: ${heading}`);
	console.log(
		`latest release ${release}; ${unreleased} merged pull requests on ${BASE} are not in a release`
	);

	const theirs = open.filter((p) => login(p.author) !== me);
	const mine = open.filter((p) => login(p.author) === me);
	await section("Open, not draft, by someone else: waiting for a merge", theirs, {open: true});
	await section("Open, not draft, yours", mine, {open: true, brief: true});

	const byOthers = merged.filter((p) => login(p.mergedBy) !== me);
	const self = byOthers.filter((p) => login(p.author) === login(p.mergedBy));
	const forOther = byOthers.filter((p) => login(p.author) !== login(p.mergedBy));
	const byMe = merged.filter((p) => login(p.mergedBy) === me);
	await section("Merged by someone else, their own PR: nobody else read it first", self);
	await section("Merged by someone else, for another author", forOther);
	await section("Merged by you", byMe, {brief: true});
}

async function whoami() {
	return (await gh("api", "user", "-q", ".login")).trim();
}

// ---- show -----------------------------------------------------------------

async function diffOf(pr) {
	try {
		return await gh("pr", "diff", String(pr.number), "-R", REPO);
	} catch {
		// GitHub refuses a diff past 300 files or 20000 lines; git has no limit.
		const git = (...args) => run("git", ["-C", ROOT, ...args], {maxBuffer: MAX});

		if (pr.mergeCommit) {
			await git("fetch", "--quiet", `https://github.com/${REPO}.git`, pr.mergeCommit.oid);
			return (await git("diff", `${pr.mergeCommit.oid}^1`, pr.mergeCommit.oid)).stdout;
		}

		await git("fetch", "--quiet", `https://github.com/${REPO}.git`, BASE);
		const base = (await git("rev-parse", "FETCH_HEAD")).stdout.trim();
		await git("fetch", "--quiet", `https://github.com/${REPO}.git`, `pull/${pr.number}/head`);
		return (await git("diff", `${base}...FETCH_HEAD`)).stdout;
	}
}

async function show(number) {
	const [pr] = await prsByNumber([number]);

	if (!pr) {
		throw new Error(`no pull request #${number} in ${REPO}`);
	}

	const diff = await diffOf(pr);
	const out = path.join(ROOT, "tmp", `news-${number}.diff`);
	fs.mkdirSync(path.dirname(out), {recursive: true});
	fs.writeFileSync(out, diff);

	const start = new Map();
	diff.split("\n").forEach((line, i) => {
		const m = /^diff --git a\/.* b\/(.*)$/.exec(line);

		if (m) {
			start.set(m[1], i + 1);
		}
	});

	const files = await allFiles(pr);
	const flags = flagsOf(pr, files);
	console.log(await describe(pr, {open: !pr.mergedAt}));
	console.log(`\ndiff: tmp/news-${number}.diff (${diff.split("\n").length} lines)`);
	console.log(`files tab: ${pr.url}/files`);

	for (const [area] of AREAS) {
		const mine = files.filter((f) => AREAS.find(([, r]) => r.test(f.path))[0] === area);

		if (!mine.length) {
			continue;
		}

		mine.sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions));
		const add = mine.reduce((n, f) => n + f.additions, 0);
		const del = mine.reduce((n, f) => n + f.deletions, 0);
		console.log(
			`\n-- ${area}: ${mine.length} file${mine.length === 1 ? "" : "s"}, +${add} -${del} --`
		);

		for (const f of mine) {
			const notes = [];

			if (GENERATED.test(f.path)) {
				notes.push("generated");
			}

			for (const [flag, paths] of flags) {
				if (paths.includes(f.path)) {
					notes.push(`FLAGGED ${flag}`);
				}
			}

			const at = start.has(f.path) ? `line ${start.get(f.path)}` : "not in the diff";
			console.log(
				`  ${`+${f.additions} -${f.deletions}`.padEnd(12)} ${f.path}  [${at}]${
					notes.length ? "  " + notes.join(", ") : ""
				}`
			);
		}
	}
}

// ---- main -----------------------------------------------------------------

async function main() {
	const [cmd = "new", arg] = process.argv.slice(2);

	if (cmd === "show") {
		const n = Number(String(arg).replace(/^#/, ""));

		if (!Number.isInteger(n)) {
			throw new Error("usage: tools/news.mjs show <pr-number>");
		}

		return show(n);
	}

	if (cmd === "log") {
		const {runs} = await readRecord();

		if (!runs.length) {
			console.log("no recorded run yet");
		}

		runs.reverse().forEach((r, i) => {
			console.log(
				`${String(i + 1).padStart(3)}  ${when(r.time)}  ${
					r.prs.length ? r.prs.map((n) => "#" + n).join(" ") : "nothing new"
				}`
			);
		});
		return;
	}

	if (cmd === "since") {
		let date;
		let label;

		if (/^v\d/.test(arg || "")) {
			date = await tagDate(arg);
			label = `merged since release ${arg}`;
		} else if (/^\d{4}-\d{2}-\d{2}$/.test(arg || "")) {
			const [y, m, d] = arg.split("-").map(Number);
			date = new Date(y, m - 1, d);
			label = `merged since ${arg}`;
		} else {
			throw new Error("usage: tools/news.mjs since <vX.Y.Z | YYYY-MM-DD>");
		}

		return report(await whoami(), await mergedSince(date), `${label} (not recorded)`);
	}

	if (cmd === "again") {
		const {runs} = await readRecord();
		const n = arg === undefined ? 1 : Number(arg);
		const picked = runs[runs.length - n];

		if (!Number.isInteger(n) || n < 1 || !picked) {
			throw new Error(`no such run; ${runs.length} recorded (tools/news.mjs log)`);
		}

		return report(
			await whoami(),
			await prsByNumber(picked.prs),
			`the run of ${when(picked.time)} again (not recorded; open PRs are as of now)`
		);
	}

	if (cmd !== "new") {
		throw new Error(
			"usage: tools/news.mjs [new | again [<n>] | since <vX.Y.Z|YYYY-MM-DD> | log | show <pr>]"
		);
	}

	// Taken before the queries, so a merge that lands during them is in the
	// next run and never in neither.
	const now = new Date();
	const me = await whoami();
	let record;
	let since;
	let label;

	try {
		record = await readRecord();
	} catch (e) {
		record = null;
		console.error(`could not read the record: ${e.message.trim()}`);
	}

	if (record && record.runs.length) {
		since = record.runs[record.runs.length - 1].time;
		label = `merged since your last run, ${when(since)}`;
	} else {
		const tag = await latestRelease();
		since = await tagDate(tag);
		label = `${record ? "first run" : "record unreadable"}: merged since release ${tag}`;
	}

	const merged = (await mergedSince(since)).filter((p) => new Date(p.mergedAt) <= now);
	await report(me, merged, label);

	try {
		if (!record) {
			throw new Error("the record could not be read");
		}

		await writeRecord(
			record,
			now,
			merged.map((p) => p.number).sort((a, b) => a - b)
		);
	} catch (e) {
		console.error(
			`\nNOT RECORDED: ${e.message.trim()}\nThe next \`new\` run shows these pull requests again.`
		);
		process.exitCode = 3;
	}
}

main().catch((e) => {
	console.error(String(e.stderr || e.message || e).trim());
	process.exitCode = 1;
});
