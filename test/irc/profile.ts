import {expect} from "chai";
import sinon from "sinon";
import {MessageType} from "../../shared/types/msg";
import type {WhoisData, WhoisProfileAnswer} from "../../shared/types/whois";
import {setup, register, type Harness} from "./support";

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}

/** The label of the last line sent. */
function lastLabel(h: Harness): string {
	return /^@label=(\S+) /.exec(h.transport.sent.at(-1) ?? "")?.[1] ?? "";
}

/** Answer the last line sent with a labeled batch around `lines`. */
function reply(h: Harness, ref: string, ...lines: string[]): void {
	h.transport.lines(
		`@label=${lastLabel(h)} :irc.test BATCH +${ref} labeled-response`,
		...lines.map((line) => `@batch=${ref} ${line}`),
		`:irc.test BATCH -${ref}`
	);
}

const BOB = [
	":irc.test 311 alice bob bobby example.net * :Bob Example",
	":irc.test 319 alice bob :@#seance #linux",
	":irc.test 312 alice bob hub.test :Test hub",
	":irc.test 301 alice bob :lunch",
	":irc.test 671 alice bob :is using a secure connection",
	":irc.test 330 alice bob bobacct :is logged in as",
	":irc.test 317 alice bob 180 1700000000 :seconds idle, signon time",
	":irc.test 318 alice bob :End of /WHOIS list.",
];

function welcomed(caps?: string): Harness {
	const h = setup();
	register(h, caps);
	h.dispatch.resetHistory();
	return h;
}

const profiles = (h: Harness) => h.payloads<WhoisProfileAnswer>("whois:profile");

describe("the user profile's quiet WHOIS", function () {
	it("reads a labeled WHOIS into whois:profile and prints nothing", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		await settle();
		expect(h.transport.sent.at(-1)).to.equal(`@label=${lastLabel(h)} WHOIS bob bob`);

		reply(h, "w", ...BOB);
		await settle();

		const [profile] = profiles(h);
		expect(profile.status).to.equal("online");
		expect(profile.nick).to.equal("bob");
		expect(profile.whois).to.include({
			nick: "bob",
			ident: "bobby",
			hostname: "example.net",
			real_name: "Bob Example",
			server: "hub.test",
			away: "lunch",
			secure: true,
			account: "bobacct",
			channels: "@#seance #linux",
			logonTime: 1700000000000,
		});
		expect(h.messages()).to.be.empty;
	});

	it("keeps what the WHOIS says they set on themselves (760)", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		await settle();
		reply(
			h,
			"w",
			...BOB.slice(0, -1),
			":irc.test 760 alice bob avatar * :https://img.example/{size}/bob.webp",
			":irc.test 760 alice bob Display-Name * :Bob the Builder",
			":irc.test 760 alice bob pronouns * :he/him",
			":irc.test 760 alice bob status * :Working from home",
			":irc.test 760 alice bob homepage * :https://bob.example/",
			BOB.at(-1)!
		);
		await settle();

		expect(profiles(h)[0].whois?.metadata).to.deep.equal({
			avatar: "https://img.example/{size}/bob.webp",
			displayName: "Bob the Builder",
			pronouns: "he/him",
			status: "Working from home",
			homepage: "https://bob.example/",
		});
	});

	it("asks WHOWAS when the nick is offline, and prints no error", async function () {
		const h = welcomed();
		h.client.requestProfile("carol");
		await settle();
		reply(
			h,
			"a",
			":irc.test 401 alice carol :No such nick",
			":irc.test 318 alice carol :End of /WHOIS list."
		);
		await settle();

		expect(h.transport.sent.at(-1)).to.equal(`@label=${lastLabel(h)} WHOWAS carol 1`);
		reply(
			h,
			"b",
			":irc.test 314 alice carol carol old.example * :Carol",
			":irc.test 312 alice carol hub.test :Mon Nov 23 09:14:00 2026",
			":irc.test 369 alice carol :End of WHOWAS"
		);
		await settle();

		const [profile] = profiles(h);
		expect(profile.status).to.equal("offline");
		expect(profile.whois).to.include({nick: "carol", hostname: "old.example", whowas: true});
		expect(h.messages()).to.be.empty;
	});

	it("joins a lookup under way, reuses a fresh answer, and asks again on Refresh", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		h.client.requestProfile("BOB");
		await settle();
		expect(h.transport.sent.filter((l) => l.includes("WHOIS"))).to.have.length(1);

		reply(h, "w", ...BOB);
		await settle();
		expect(profiles(h)).to.have.length(2);

		h.client.requestProfile("bob");
		await settle();
		expect(h.transport.sent.filter((l) => l.includes("WHOIS"))).to.have.length(1);
		expect(profiles(h)).to.have.length(3);

		h.client.requestProfile("bob", true);
		await settle();
		expect(h.transport.sent.filter((l) => l.includes("WHOIS"))).to.have.length(2);
	});

	it("says unavailable, sending nothing, without labeled-response", async function () {
		const h = welcomed("batch message-tags server-time");
		h.client.requestProfile("bob");
		await settle();
		expect(h.sent()).to.be.empty;
		expect(profiles(h).map((p) => p.status)).to.deep.equal(["unavailable"]);
	});

	it("keeps a batch that closes after the timeout out of the chat", async function () {
		const clock = sinon.useFakeTimers({toFake: ["setTimeout", "clearTimeout", "Date"]});

		try {
			const h = welcomed();
			h.client.requestProfile("bob");
			await settle();
			const label = lastLabel(h);
			clock.tick(30_001);
			await settle();
			expect(profiles(h).map((p) => p.status)).to.deep.equal(["unavailable"]);

			h.transport.lines(
				`@label=${label} :irc.test BATCH +late labeled-response`,
				...BOB.map((line) => `@batch=late ${line}`),
				":irc.test BATCH -late"
			);
			await settle();
			expect(h.messages()).to.be.empty;
		} finally {
			clock.restore();
		}
	});

	it("calls a 263 unavailable, not offline", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		await settle();
		reply(h, "t", ":irc.test 263 alice WHOIS :Server load is temporarily too heavy");
		await settle();
		expect(h.transport.sent.some((l) => l.includes("WHOWAS"))).to.equal(false);
		expect(profiles(h).map((p) => p.status)).to.deep.equal(["unavailable"]);
	});

	it("forgets a nick that changes hands, dropping a lookup under way", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		await settle();
		const label = lastLabel(h);
		h.transport.line(":bob!bobby@example.net NICK robert");
		expect(h.payloads("whois:profile:stale")).to.deep.include({
			network: h.client.uuid,
			nick: "bob",
		});

		h.transport.lines(
			`@label=${label} :irc.test BATCH +w labeled-response`,
			...BOB.map((line) => `@batch=w ${line}`),
			":irc.test BATCH -w"
		);
		await settle();
		expect(profiles(h)).to.be.empty;

		h.client.requestProfile("bob");
		await settle();
		expect(h.transport.sent.filter((l) => l.includes("WHOIS"))).to.have.length(2);
	});

	it("keeps the time of a reused answer", async function () {
		const h = welcomed();
		h.client.requestProfile("bob");
		await settle();
		reply(h, "w", ...BOB);
		await settle();
		h.client.requestProfile("bob");
		await settle();
		const [first, again] = profiles(h);
		expect(again.at).to.equal(first.at);
	});

	it("leaves a typed /whois printing as before", function () {
		const h = welcomed();
		h.transport.lines(
			":irc.test 311 alice bob bobby example.net * :Bob Example",
			":irc.test 318 alice bob :End of /WHOIS list."
		);
		expect(h.messages().map((msg) => msg.type)).to.include(MessageType.WHOIS);
		expect(profiles(h)).to.be.empty;
	});

	describe("a WHOIS in the chat", function () {
		const whoisOf = (h: Harness): WhoisData | undefined =>
			h.messages().filter((m) => m.type === MessageType.WHOIS)[0]?.whois as
				| WhoisData
				| undefined;

		it("shows the listed keys and prints none of the 760 lines", function () {
			const h = welcomed();
			h.transport.lines(
				...BOB.slice(0, -1),
				":irc.test 760 alice bob avatar * :https://img.example/bob.webp",
				":irc.test 760 alice bob status * :Out sailing",
				BOB.at(-1)!
			);

			expect(h.messages()).to.have.length(1);
			expect(whoisOf(h)?.metadata).to.deep.equal({
				avatar: "https://img.example/bob.webp",
				status: "Out sailing",
			});
		});

		it("drops private keys, keys it does not show, and values it would not use", function () {
			const h = welcomed();
			h.transport.lines(
				...BOB.slice(0, -1),
				// Our own state, on a WHOIS of ourselves.
				":irc.test 760 alice bob seance/sync private :abc",
				":irc.test 760 alice bob pronouns private :he/him",
				// The software a bot runs: not the server's word that it is one.
				":irc.test 760 alice bob bot * :PacketBot v1.2",
				":irc.test 760 alice bob color * :ff0000",
				":irc.test 760 alice bob made-up * :anything",
				":irc.test 760 alice bob homepage * :javascript:alert(1)",
				":irc.test 760 alice bob homepage * :https://a.example/ **Official** [x](https://evil)",
				":irc.test 760 alice bob avatar * :http://img.example/bob.svg",
				":irc.test 760 alice bob status * :",
				":irc.test 760 alice bob status * extra :Unrelated field",
				BOB.at(-1)!
			);

			expect(h.messages()).to.have.length(1);
			expect(whoisOf(h)).to.not.have.property("metadata");
			expect(whoisOf(h)).to.not.have.property("bot");
		});

		it("keeps a 760 naming another nick out of that nick's next WHOIS", function () {
			const h = welcomed();
			h.transport.lines(":irc.test 760 alice carol status * :stale");
			h.transport.lines(...BOB.slice(0, -1), BOB.at(-1)!);

			expect(h.messages()).to.have.length(1);
			expect(whoisOf(h)).to.not.have.property("metadata");
		});

		it("keeps a homepage as the one URL it is", function () {
			const h = welcomed();
			h.transport.lines(
				...BOB.slice(0, -1),
				":irc.test 760 alice bob homepage * :HTTPS://Bob.Example/docs.",
				BOB.at(-1)!
			);

			expect(whoisOf(h)?.metadata).to.deep.equal({homepage: "https://bob.example/docs."});
		});

		it("says nothing they set in a WHOWAS", function () {
			const h = welcomed();
			h.transport.lines(
				":irc.test 314 alice carol carol example.net * :Carol",
				":irc.test 760 alice carol status * :Out sailing",
				":irc.test 369 alice carol :End of WHOWAS"
			);

			expect(whoisOf(h)?.whowas).to.equal(true);
			expect(whoisOf(h)).to.not.have.property("metadata");
		});
	});
});
