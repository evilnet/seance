import {expect} from "chai";
import {
	DETECT_MIN_LENGTH,
	INHERITED,
	LINE_MIN,
	LanguagePrior,
	PRIOR_WINDOW,
	detectLanguage,
	detectionSkip,
	scriptLanguage,
	setIdentifier,
	SENDER_OVERRULE_MIN,
	sourceFor,
	withSenderLanguage,
} from "../../client/js/translate/detect";

/** fastText's ranking of every line asked, shorthand. */
const says = (...fast: [string, number][]) =>
	setIdentifier(() => Promise.resolve(fast.map(([lang, p]) => ({lang, p}))));

describe("translate/detect", () => {
	afterEach(() => setIdentifier(null));

	describe("scriptLanguage", () => {
		it("places the scripts only one supported language writes", () => {
			expect(scriptLanguage("谢谢")).to.equal("zh");
			expect(scriptLanguage("ありがとう")).to.equal("ja");
			expect(scriptLanguage("誰か直し方を知っていますか")).to.equal("ja");
			expect(scriptLanguage("고마워")).to.equal("ko");
			expect(scriptLanguage("ขอบคุณ")).to.equal("th");
			expect(scriptLanguage("תודה")).to.equal("he");
			expect(scriptLanguage("ευχαριστώ")).to.equal("el");
		});

		it("leaves Latin, Cyrillic and Arabic to the identifiers", () => {
			expect(scriptLanguage("thanks")).to.equal(null);
			expect(scriptLanguage("спасибо")).to.equal(null);
			expect(scriptLanguage("شكرا")).to.equal(null);
			expect(scriptLanguage("1234 :)")).to.equal(null);
		});

		it("settles a line only when most of its letters are in the script", () => {
			expect(scriptLanguage("the variable λ is unset")).to.equal(null);
			expect(scriptLanguage("see 東京 on the map")).to.equal(null);
			expect(scriptLanguage("ok ありがとう")).to.equal("ja");
			expect(scriptLanguage("Seanceのバグを直した")).to.equal("ja");
		});
	});

	describe("detectionSkip", () => {
		it("skips a line in the reading language and one nobody placed", () => {
			expect(detectionSkip({lang: "en", confidence: 0.9, candidates: []}, "en")).to.equal(
				"same"
			);
			expect(detectionSkip({lang: null, confidence: 0, candidates: ["pl"]}, "en")).to.equal(
				"unsure"
			);
			expect(detectionSkip({lang: "fr", confidence: 0.9, candidates: []}, "en")).to.equal(
				null
			);
		});

		it("skips a line in a language the user also reads, as the reading language", () => {
			const es = {lang: "es", confidence: 0.9, candidates: []};

			expect(detectionSkip(es, "en", ["es", "pt"])).to.equal("same");
			expect(detectionSkip(es, "en", ["pt"])).to.equal(null);
			// An unplaced line is unsure whatever the list says.
			expect(
				detectionSkip({lang: null, confidence: 0, candidates: ["es"]}, "en", ["es"])
			).to.equal("unsure");
		});
	});

	describe("withSenderLanguage (+draft/language)", () => {
		it("places a line the detector could not, as the sender's language", () => {
			const unplaced = {lang: null, confidence: 0, candidates: ["nl", "en"]};

			expect(withSenderLanguage(unplaced, "en")).to.deep.equal({
				lang: "en",
				confidence: INHERITED,
				candidates: ["en", "nl"],
			});
		});

		it("takes a weak verdict for another language as the sender's", () => {
			const weak = {lang: "nl", confidence: 0.5, candidates: ["nl", "de", "en"]};

			expect(withSenderLanguage(weak, "en")).to.deep.equal({
				lang: "en",
				confidence: INHERITED,
				candidates: ["en", "nl", "de"],
			});
		});

		it("keeps an agreeing verdict as it is", () => {
			const agrees = {lang: "es", confidence: 0.8, candidates: ["es", "pt"]};

			expect(withSenderLanguage(agrees, "es")).to.deep.equal(agrees);
		});

		it("loses to a verdict close to certain, and stays on the menu", () => {
			const sure = {
				lang: "ru",
				confidence: SENDER_OVERRULE_MIN,
				candidates: ["ru", "uk", "bg"],
			};
			const script = {lang: "zh", confidence: 1, candidates: ["zh"]};

			expect(withSenderLanguage(sure, "en")).to.deep.equal({
				lang: "ru",
				confidence: SENDER_OVERRULE_MIN,
				candidates: ["ru", "en", "uk"],
			});
			expect(withSenderLanguage(script, "en").lang).to.equal("zh");
		});

		it("changes nothing without a supported sender language", () => {
			const any = {lang: "fr", confidence: 0.4, candidates: ["fr"]};

			expect(withSenderLanguage(any, undefined)).to.equal(any);
			expect(withSenderLanguage(any, "tlh")).to.equal(any);
		});

		it("makes a tagged line in the reader's language a skip, not a polish", () => {
			const tagged = withSenderLanguage({lang: null, confidence: 0, candidates: []}, "en");

			expect(detectionSkip(tagged, "en")).to.equal("same");
			expect(detectionSkip(tagged, "de")).to.equal(null);
		});
	});

	describe("sourceFor", () => {
		const fr = {lang: "fr", confidence: 0.4, candidates: []};
		const none = {lang: null, confidence: 0, candidates: []};

		it("names the detected source", () => {
			expect(sourceFor(fr, null, "en")).to.deep.equal({
				source: "fr",
				unsure: false,
				routeHint: "fr",
			});
		});

		it("lets a chosen source win, even the reading language", () => {
			expect(sourceFor(fr, "es", "en", "de")).to.deep.equal({
				source: "es",
				unsure: false,
				routeHint: "es",
			});
			expect(sourceFor(fr, "en", "en").source).to.equal("en");
		});

		it("marks a line nobody placed unsure", () => {
			expect(sourceFor(none, null, "en", "fr")).to.deep.equal({
				source: null,
				unsure: true,
				routeHint: null,
			});
		});

		it("names no source for a line in the reading language, routing by the prior", () => {
			expect(
				sourceFor({lang: "en", confidence: 0.9, candidates: []}, null, "en", "de")
			).to.deep.equal({source: null, unsure: false, routeHint: "de"});
		});
	});

	it("learns a channel's dominant language over a window", () => {
		const prior = new LanguagePrior();

		expect(prior.top()).to.equal(null);
		prior.note("de");
		prior.note("fr");
		prior.note("fr");
		expect(prior.top()).to.equal("fr");

		for (let i = 0; i < PRIOR_WINDOW; i++) {
			prior.note("de");
		}

		expect(prior.of()).to.have.length(PRIOR_WINDOW);
		expect(prior.of()).to.not.include("fr");
	});

	describe("detectLanguage", () => {
		const long = "Guten Morgen zusammen";

		it("places a line by its script without asking the identifier", async () => {
			let asked = 0;
			setIdentifier(() => {
				asked++;
				return Promise.resolve([]);
			});

			expect(await detectLanguage("谢谢")).to.deep.equal({
				lang: "zh",
				confidence: 1,
				candidates: ["zh"],
			});
			expect(asked).to.equal(0);
		});

		it("places a line fastText is sure of, and no other", async () => {
			says(["de", LINE_MIN], ["xx", 0.2], ["nl", 0.1]);
			expect(await detectLanguage(long)).to.deep.equal({
				lang: "de",
				confidence: LINE_MIN,
				candidates: ["de", "nl"],
			});

			says(["de", LINE_MIN - 0.01], ["nl", 0.1]);
			expect(await detectLanguage(long)).to.deep.equal({
				lang: null,
				confidence: 0,
				candidates: ["de", "nl"],
			});
		});

		it("gives a line it cannot place its speaker's language", async () => {
			const prior = new LanguagePrior();

			says(["pl", 0.9]);
			await detectLanguage("nie wiem co z tym zrobić", prior, "ola");
			says(["en", 0.3], ["pl", 0.2]);

			expect(await detectLanguage("no tak", prior, "ola")).to.deep.equal({
				lang: "pl",
				confidence: INHERITED,
				candidates: ["pl", "en"],
			});
		});

		it("goes by the channel for a speaker not yet heard, and by the speaker after", async () => {
			const prior = new LanguagePrior();

			says(["pl", 0.9]);
			await detectLanguage("nie wiem co z tym zrobić", prior, "ola");
			says(["en", 0.3]);
			expect((await detectLanguage("ok", prior, "bob")).lang).to.equal("pl");

			says(["en", 0.9]);
			await detectLanguage("I know what to do tho", prior, "bob");
			says(["en", 0.3]);
			expect((await detectLanguage("ok", prior, "bob")).lang).to.equal("en");
			expect((await detectLanguage("ok", prior, "ola")).lang).to.equal("pl");
		});

		it("names no language where the speaker's lines are split", async () => {
			const prior = new LanguagePrior();

			prior.note("pl", "ola");
			prior.note("en", "ola");
			says(["de", 0.3]);

			expect((await detectLanguage("ok", prior, "ola")).lang).to.equal(null);
		});

		it("takes a short line in a language new to the speaker as the speaker's", async () => {
			const prior = new LanguagePrior();

			prior.note("en", "bob");
			says(["es", 0.95]);

			// "sus" is Spanish to fastText.
			expect((await detectLanguage("sus", prior, "bob")).lang).to.equal("en");
			// A long line is what it says, and so is a language heard before.
			expect((await detectLanguage("no sé qué hacer con esto", prior, "bob")).lang).to.equal(
				"es"
			);
			expect((await detectLanguage("vale", prior, "bob")).lang).to.equal("es");
			// A script is never outvoted.
			expect((await detectLanguage("谢谢", prior, "bob")).lang).to.equal("zh");
		});

		it("is taught a speaker's language over what was heard", async () => {
			const prior = new LanguagePrior();

			prior.note("pt", "ana");
			prior.note("pt", "ana");
			prior.teach("ana", "es");
			says(["pt", 0.4]);

			expect((await detectLanguage("hola", prior, "ana")).lang).to.equal("es");

			// One line of something else does not undo it.
			prior.note("pt", "ana");
			expect((await detectLanguage("hola", prior, "ana")).lang).to.equal("es");
		});

		it("says what a speaker placed two lines in, and learns nothing from an overruled line", async () => {
			const prior = new LanguagePrior();

			prior.note("en", "bob");
			prior.note("de", "bob");
			prior.note("en", "bob");
			expect(prior.wrote("bob")).to.deep.equal(["en"]);
			expect(prior.wrote("ola")).to.deep.equal([]);

			// Spanish to fastText, English to its speaker: not a Spanish line of theirs.
			says(["es", 0.95]);
			expect((await detectLanguage("sus sus sus sus", prior, "bob")).lang).to.equal("en");
			expect(prior.of("bob")).to.not.include("es");
		});

		it("teaches the prior only what a line long enough says by itself", async () => {
			const prior = new LanguagePrior();

			says(["de", 0.9]);
			await detectLanguage("ja", prior, "uwe");
			expect("ja".length).to.be.below(DETECT_MIN_LENGTH);
			expect(prior.top()).to.equal(null);

			says(["pl", 0.4]);
			await detectLanguage("I know what to do tho", prior, "uwe");
			expect(prior.top()).to.equal(null);

			says(["de", 0.9]);
			await detectLanguage(long, prior, "uwe");
			// Read again, it is still one line.
			await detectLanguage(long, prior, "uwe");
			expect(prior.of("uwe")).to.deep.equal(["de"]);
			expect(prior.top()).to.equal("de");
		});
	});
});
