import {expect} from "chai";
import {
	forgetOperPrefs,
	getNote,
	getOperPrefs,
	OPER_PREFS_KEY,
	routeFor,
	setNote,
	setSnomaskPref,
	setTemporaryRoute,
	sweepTemporaryRoutes,
	temporaryRouteFor,
	useOperPrefsBackend,
} from "../../client/js/irc/operprefs";

describe("oper preferences storage (irc/operprefs.ts)", function () {
	const UUID = "net-1";
	let data: Map<string, string>;
	let sets: number;

	beforeEach(function () {
		data = new Map();
		sets = 0;
		useOperPrefsBackend({
			get: (k) => data.get(k) ?? null,
			set(k, v) {
				sets++;
				data.set(k, v);
			},
		});
	});

	afterEach(function () {
		useOperPrefsBackend(null);
	});

	const stored = (): Record<string, unknown> =>
		JSON.parse(data.get(OPER_PREFS_KEY) ?? "null") as Record<string, unknown>;
	const store = (value: unknown): void => void data.set(OPER_PREFS_KEY, JSON.stringify(value));

	describe("routes", function () {
		it("a lapsed temporary route puts back its recorded route, whatever routes holds", function () {
			store({
				[UUID]: {
					routes: {a: "network"},
					temporary: {
						a: {route: "active", until: 10, revert: "off"},
						b: {route: "off", until: 10},
					},
				},
			});
			expect(routeFor(UUID, "a", "active", 20)).to.equal("off");
			expect(getOperPrefs(UUID)).to.deep.equal({
				routes: {a: "off"},
				temporary: {b: {route: "off", until: 10}},
			});
			sweepTemporaryRoutes(UUID, 20);
			expect(getOperPrefs(UUID)).to.deep.equal({routes: {a: "off"}});
		});

		it("reports a temporary route only while it is in force", function () {
			setTemporaryRoute(UUID, "a", "active", 1000);
			expect(temporaryRouteFor(UUID, "a", 999)?.route).to.equal("active");
			expect(temporaryRouteFor(UUID, "a", 1000)).to.equal(undefined);
			expect(temporaryRouteFor(UUID, "b", 0)).to.equal(undefined);
		});
	});

	it("keeps and clears the snomask", function () {
		setSnomaskPref(UUID, 7);
		expect(getOperPrefs(UUID).snomask).to.equal(7);
		setSnomaskPref(UUID, undefined);
		expect(stored()).to.deep.equal({});
	});

	it("trims a note, and a blank one drops it", function () {
		setNote(UUID, "#Chan", "  watch them  ");
		expect(getNote(UUID, "#chan")).to.equal("watch them");
		setNote(UUID, "#chan", "   ");
		expect(getNote(UUID, "#chan")).to.equal("");
		expect(getOperPrefs(UUID)).not.to.have.property("notes");
		expect(stored()).to.deep.equal({});
	});

	it("forgetting a network drops its prefs only, and writes nothing for one it never had", function () {
		setSnomaskPref("a", 7);
		setSnomaskPref("b", 7);
		const before = sets;
		forgetOperPrefs("none");
		expect(sets).to.equal(before);
		forgetOperPrefs("a");
		expect(stored()).to.deep.equal({b: {snomask: 7}});
	});
});
