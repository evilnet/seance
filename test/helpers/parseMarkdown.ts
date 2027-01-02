import {expect} from "chai";
import {growth} from "./growth";
import {applyMarkdown} from "../../client/js/helpers/ircmessageparser/parseMarkdown";
import parseStyle, {ParsedStyle} from "../../client/js/helpers/ircmessageparser/parseStyle";

// The Markdown flags a rendered fragment can carry.
const FLAGS: (keyof ParsedStyle)[] = [
	"bold",
	"italic",
	"underline",
	"strikethrough",
	"monospace",
	"codeBlock",
	"quote",
	"spoiler",
	"href",
	"lang",
	"file",
	"header",
	"list",
	"table",
	"cellPipe",
	"math",
	"mathBlock",
];

type Rendered = Record<string, unknown>;

// What the Markdown stage makes of `input`: the text with the markers removed,
// split into fragments, each carrying only the flags that are set. Reads like
// the spec's syntax table, and says nothing about offsets — where the tokenizer
// happens to put a fragment boundary is not behaviour.
function md(input: string): Rendered[] {
	const {fragments} = applyMarkdown(parseStyle(input));

	return fragments.map((fragment) => {
		const rendered: Rendered = {text: fragment.text};

		for (const flag of FLAGS) {
			if (fragment[flag]) {
				rendered[flag] = fragment[flag];
			}
		}

		return rendered;
	});
}

// The message as the user sees it, markers gone.
function plain(input: string): string {
	return applyMarkdown(parseStyle(input))
		.fragments.map((fragment) => fragment.text)
		.join("");
}

// The stretches nothing is interpreted inside, as text rather than as offsets.
function verbatimText(input: string): string[] {
	const {fragments, verbatim} = applyMarkdown(parseStyle(input));
	const text = fragments.map((fragment) => fragment.text).join("");

	return verbatim.map((range) => text.slice(range.start, range.end));
}

describe("markdown — bold", () => {
	it("renders **text** bold", () => {
		expect(md("a **b** c")).to.deep.equal([
			{text: "a "},
			{text: "b", bold: true},
			{text: " c"},
		]);
	});

	it("leaves an unmatched ** literal", () => {
		expect(md("**a")).to.deep.equal([{text: "**a"}]);
		expect(md("a**")).to.deep.equal([{text: "a**"}]);
	});
});

describe("markdown — italic", () => {
	it("renders *text* and _text_ italic", () => {
		expect(md("*a*")).to.deep.equal([{text: "a", italic: true}]);
		expect(md("_a_")).to.deep.equal([{text: "a", italic: true}]);
	});

	it("italicises asterisks inside words", () => {
		expect(md("un*believ*able")).to.deep.equal([
			{text: "un"},
			{text: "believ", italic: true},
			{text: "able"},
		]);
	});

	it("leaves underscores inside words alone", () => {
		expect(md("snake_case_name")).to.deep.equal([{text: "snake_case_name"}]);
		expect(md("foo__bar__baz")).to.deep.equal([{text: "foo__bar__baz"}]);
		// A letter outside the Basic Multilingual Plane, and a decomposed one
		expect(md("𝑥_y_")).to.deep.equal([{text: "𝑥_y_"}]);
		expect(md("é_y_")).to.deep.equal([{text: "é_y_"}]);
	});
});

describe("markdown — italic after a letter outside the BMP or with a combining mark", () => {
	it("reads the whole character before an underscore, so `_` stays intraword", () => {
		expect(md("𠀀_a_")).to.deep.equal([{text: "𠀀_a_"}]);
		expect(md("e\u0301_a_")).to.deep.equal([{text: "e\u0301_a_"}]);
		expect(md("x _a_")).to.deep.equal([{text: "x "}, {text: "a", italic: true}]);
	});
});

describe("markdown — underline and strikethrough", () => {
	it("renders __text__ underlined", () => {
		expect(md("__a__")).to.deep.equal([{text: "a", underline: true}]);
	});

	it("renders ~~text~~ struck through", () => {
		expect(md("~~a~~")).to.deep.equal([{text: "a", strikethrough: true}]);
	});

	it("needs both tildes", () => {
		expect(md("~a~")).to.deep.equal([{text: "~a~"}]);
	});
});

describe("markdown — spoiler", () => {
	it("renders ||text|| as a spoiler", () => {
		expect(md("||a||")).to.deep.equal([{text: "a", spoiler: true}]);
	});

	it("needs both bars", () => {
		expect(md("|a|")).to.deep.equal([{text: "|a|"}]);
	});
});

describe("markdown — inline code", () => {
	it("renders `text` monospace and interprets nothing inside it", () => {
		expect(md("`a`")).to.deep.equal([{text: "a", monospace: true}]);
		expect(md("`**x**`")).to.deep.equal([{text: "**x**", monospace: true}]);
	});

	it("reports the code as verbatim, so the finders skip it", () => {
		expect(verbatimText("a `#chan` b")).to.deep.equal(["#chan"]);
		expect(verbatimText("a #chan b")).to.deep.equal([]);
	});

	it("leaves empty or unmatched backticks literal", () => {
		expect(md("``")).to.deep.equal([{text: "``"}]);
		expect(md("a ` b")).to.deep.equal([{text: "a ` b"}]);
	});

	it("leaves a backtick ending a word literal, as in a nick", () => {
		const line = "d0nk`: Ender: reminder from d0nk` — you're a bot.";
		expect(md(line)).to.deep.equal([{text: line}]);
		expect(md("d0nk`: try `ls`")).to.deep.equal([
			{text: "d0nk`: try "},
			{text: "ls", monospace: true},
		]);
		expect(md("d0nk``: hi d0nk``")).to.deep.equal([{text: "d0nk``: hi d0nk``"}]);
		// Bold on the nick splits the fragments, but the word still ends at the backtick
		expect(md("\x02d0nk\x02`: hi d0nk`")).to.deep.equal([
			{text: "d0nk", bold: true},
			{text: "`: hi d0nk`"},
		]);
	});

	it("gives up code glued to the end of a word", () => {
		expect(md("foo`bar`")).to.deep.equal([{text: "foo`bar`"}]);
		// The span is not code, so what it holds is Markdown again
		expect(md("obj`__init__`")).to.deep.equal([
			{text: "obj`"},
			{text: "init", underline: true},
			{text: "`"},
		]);
		// A decomposed letter is a letter, as the composed one is
		expect(md("café`x`")).to.deep.equal([{text: "café`x`"}]);
		expect(md("café`x`")).to.deep.equal([{text: "café`x`"}]);
	});

	it("opens code glued to a letter of a script without spaces", () => {
		expect(md("请运行`npm install`命令")).to.deep.equal([
			{text: "请运行"},
			{text: "npm install", monospace: true},
			{text: "命令"},
		]);
		expect(md("まず`npm install`を実行してください")).to.deep.equal([
			{text: "まず"},
			{text: "npm install", monospace: true},
			{text: "を実行してください"},
		]);
		expect(md("スクリプト`ls`")).to.deep.equal([
			{text: "スクリプト"},
			{text: "ls", monospace: true},
		]);
		expect(md("명령`ls`을")).to.deep.equal([
			{text: "명령"},
			{text: "ls", monospace: true},
			{text: "을"},
		]);
		expect(md("สั่ง`ls`ก่อน")).to.deep.equal([
			{text: "สั่ง"},
			{text: "ls", monospace: true},
			{text: "ก่อน"},
		]);
		// Outside the Basic Multilingual Plane too
		expect(md("𠀀`x`")).to.deep.equal([{text: "𠀀"}, {text: "x", monospace: true}]);
	});

	it("opens code right after an emphasis marker", () => {
		expect(md("_see_`ls`")).to.deep.equal([
			{text: "see", italic: true},
			{text: "ls", monospace: true},
		]);
		expect(md("__x__`y`")).to.deep.equal([
			{text: "x", underline: true},
			{text: "y", monospace: true},
		]);
		expect(md("**x**`y`")).to.deep.equal([
			{text: "x", bold: true},
			{text: "y", monospace: true},
		]);
	});
});

describe("markdown — inline code with longer runs", () => {
	it("renders ``text`` and keeps a backtick inside it", () => {
		expect(md("``a `b` c``")).to.deep.equal([{text: "a `b` c", monospace: true}]);
	});

	it("takes a run literally when nothing of the same length closes it", () => {
		// As CommonMark: the unmatched `` is literal, and the lone `b` pair
		// behind it still makes its own span
		expect(md("``a `b`")).to.deep.equal([{text: "``a "}, {text: "b", monospace: true}]);
	});

	it("needs something between the delimiters", () => {
		expect(md("````")).to.deep.equal([{text: "````"}]);
		expect(md("`` ``")).to.deep.equal([{text: " ", monospace: true}]);
	});

	it("still reports the span as verbatim", () => {
		expect(verbatimText("a ``#chan`` b")).to.deep.equal(["#chan"]);
	});
});

describe("markdown — code block", () => {
	it("renders a single-line ```block```", () => {
		expect(md("```code```")).to.deep.equal([{text: "code", codeBlock: true}]);
	});

	it("keeps the language tag and drops the newlines around the fences", () => {
		expect(md("before\n```js\nlet x = 1;\n```\nafter")).to.deep.equal([
			{text: "before"},
			{text: "let x = 1;", codeBlock: true, lang: "js"},
			{text: "after"},
		]);
	});

	it("lower-cases the tag and accepts the `+`/`-` in one", () => {
		expect(md("```C++\ncode```")).to.deep.equal([{text: "code", codeBlock: true, lang: "c++"}]);
	});

	it("carries no tag when the fence line holds none", () => {
		expect(md("```\nlet x = 1;\n```")).to.deep.equal([{text: "let x = 1;", codeBlock: true}]);
	});

	it("carries no tag on a single-line block: the tag needs the newline", () => {
		expect(md("```js let x = 1;```")).to.deep.equal([{text: "js let x = 1;", codeBlock: true}]);
	});

	it("reports the block as verbatim", () => {
		expect(verbatimText("```code```")).to.deep.equal(["code"]);
	});

	it("leaves an unclosed fence literal", () => {
		expect(md("```nope")).to.deep.equal([{text: "```nope"}]);
	});

	it("lets a longer fence hold a shorter one", () => {
		expect(md("````\ncode with ``` inside\n````")).to.deep.equal([
			{text: "code with ``` inside", codeBlock: true},
		]);
	});

	it("closes a long fence only at a run as long or longer", () => {
		expect(md("````\na\n```\n````")).to.deep.equal([{text: "a\n```", codeBlock: true}]);
	});

	it("keeps two fences written back to back as two blocks", () => {
		const {fragments} = applyMarkdown(parseStyle("```\na\n```\n```\nb\n```"));

		expect(fragments.map((fragment) => fragment.text)).to.deep.equal(["a", "b"]);
		expect(fragments[0].codeId).to.be.a("number");
		expect(fragments[0].codeId).to.not.equal(fragments[1].codeId);
	});

	it("keeps one block's pieces under one id", () => {
		const {fragments} = applyMarkdown(parseStyle("```\na \x02b\x02\n```"));

		expect(fragments).to.have.length(2);
		expect(fragments[0].codeId).to.be.a("number");
		expect(fragments[1].codeId).to.equal(fragments[0].codeId);
	});

	it("carries the file a `lang:file` tag named", () => {
		expect(md("```js:index.ts\nlet x = 1;\n```")).to.deep.equal([
			{text: "let x = 1;", codeBlock: true, lang: "js", file: "index.ts"},
		]);
		expect(md("```:notes.txt\ntext\n```")).to.deep.equal([
			{text: "text", codeBlock: true, file: "notes.txt"},
		]);
	});

	it("makes no code block inside a table row", () => {
		expect(md("| a |\n| - |\n| ``` |")).to.deep.equal([{text: "a\n```", table: "l"}]);
	});
});

describe("markdown — quote-everything-after", () => {
	it("quotes the rest of the message for `>>> `", () => {
		expect(md(">>> a\nb\nc")).to.deep.equal([{text: "a\nb\nc", quote: true}]);
	});

	it("strips the `> ` markers of lines inside it", () => {
		expect(md(">>> a\n> b")).to.deep.equal([{text: "a\nb", quote: true}]);
	});

	it("takes `>>>` only at the very start", () => {
		expect(md("a\n>>> b")).to.deep.equal([{text: "a\n>>> b"}]);
		expect(md(">>>b")).to.deep.equal([{text: ">>>b"}]);
	});

	it("still nests lists and styles inside the quote", () => {
		expect(md(">>> a\n- b")).to.deep.equal([
			{text: "a\n", quote: true},
			{text: "b", quote: true, list: "ul"},
		]);
	});
});

describe("markdown — lists", () => {
	it("renders `- ` lines as one unordered list", () => {
		expect(md("- a\n- b")).to.deep.equal([{text: "a\nb", list: "ul"}]);
	});

	it("renders `1. ` lines as an ordered list starting at the first number", () => {
		expect(md("3. a\n4. b")).to.deep.equal([{text: "a\nb", list: "ol:3"}]);
		expect(md("1. a\n2. b")).to.deep.equal([{text: "a\nb", list: "ol:1"}]);
	});

	it("starts an ordered list at any digit, 0 and 9 included", () => {
		expect(md("0. x")).to.deep.equal([{text: "x", list: "ol:0"}]);
		expect(md("9. x")).to.deep.equal([{text: "x", list: "ol:9"}]);
	});

	it("reads the markers inside an item", () => {
		expect(md("- **b**")).to.deep.equal([{text: "b", list: "ul", bold: true}]);
	});

	it("ends the list at a line that is not an item", () => {
		expect(md("- a\nb")).to.deep.equal([{text: "a", list: "ul"}, {text: "b"}]);
		expect(md("- a\n\n- b")).to.deep.equal([
			{text: "a", list: "ul"},
			{text: "\n"},
			{text: "b", list: "ul"},
		]);
	});

	it("keeps unordered and ordered lists apart", () => {
		expect(md("- a\n1. b")).to.deep.equal([
			{text: "a", list: "ul"},
			{text: "b", list: "ol:1"},
		]);
	});

	it("only makes a list of a marker at the start of a line", () => {
		expect(md("a - b")).to.deep.equal([{text: "a - b"}]);
		expect(md("-5 degrees")).to.deep.equal([{text: "-5 degrees"}]);
		expect(md("1.points")).to.deep.equal([{text: "1.points"}]);
		expect(md("- ")).to.deep.equal([{text: "- "}]);
	});

	it("takes a backslash-escaped dash literally", () => {
		expect(md("\\- not a list")).to.deep.equal([{text: "- not a list"}]);
	});

	it("makes no list inside a quote or a code block", () => {
		expect(md("> - a")).to.deep.equal([{text: "- a", quote: true}]);
		expect(md("```\n- a\n```")).to.deep.equal([{text: "- a", codeBlock: true}]);
	});
});

describe("markdown — pipe tables", () => {
	it("renders a table without its separator row", () => {
		expect(md("| a | b |\n| --- | --- |\n| 1 | 2 |")).to.deep.equal([
			{text: "a|b\n1|2", table: "ll"},
		]);
	});

	it("makes outer pipes and their padding optional", () => {
		expect(md("a | b\n--- | ---")).to.deep.equal([{text: "a|b", table: "ll"}]);
	});

	it("carries each column's alignment", () => {
		expect(md("| a | b | c | d |\n| :--- | ---: | :---: | --- |")).to.deep.equal([
			{text: "a|b|c|d", table: "lrcl"},
		]);
	});

	it("keeps the pipes of the rows as cell boundaries", () => {
		expect(plain("| a | b |\n| - | - |\n| 1 | 2 |")).to.equal("a|b\n1|2");
	});

	it("reads the markers and links inside a cell", () => {
		// The newline that separates the rows is part of the table's text, so
		// the header row here carries it
		expect(md("| x |\n| --- |\n| **b** |")).to.deep.equal([
			{text: "x\n", table: "l"},
			{text: "b", table: "l", bold: true},
		]);
	});

	it("needs a separator row of dashes, and as many cells as the header", () => {
		expect(md("a | b\nc | d")).to.deep.equal([{text: "a | b\nc | d"}]);
		// Not a table, and `- | - | -` is a `- ` list line, as on GitHub
		expect(md("a | b\n- | - | -")).to.deep.equal([
			{text: "a | b\n"},
			{text: "| - | -", list: "ul"},
		]);
		expect(md("a | b\n---")).to.deep.equal([{text: "a | b\n---"}]);
	});

	it("leaves a list, header or quote marker in a table's first cell as text", () => {
		for (const marker of ["1.", "-", "#", ">"]) {
			expect(md(`${marker} a | b\n--- | ---`), marker).to.deep.equal([
				{text: `${marker} a|b`, table: "ll"},
			]);
		}
	});

	it("reads the line after a table as markup again", () => {
		expect(md("x\n1. a | b\n--- | ---\n2. c")).to.deep.equal([
			{text: "x\n"},
			{text: "1. a|b", table: "ll"},
			{text: "c", list: "ol:2"},
		]);
	});

	it("takes no table inside a code fence", () => {
		expect(md("```\n| a |\n| - |\n```")).to.deep.equal([
			{text: "| a |\n| - |", codeBlock: true},
		]);
	});

	it("makes no table of a spoiler's bars", () => {
		expect(md("||a||")).to.deep.equal([{text: "a", spoiler: true}]);
	});

	// GFM: `\|` in a row is a pipe the cell holds, a code span's included,
	// and it no longer splits the cell (nor keeps a header row from counting)
	it("keeps an escaped pipe in its cell, as a pipe", () => {
		expect(md("| a | b |\n| - | - |\n| 1 \\| y | 2 |")).to.deep.equal([
			{text: "a|b\n1 ", table: "ll"},
			{text: "|", table: "ll", cellPipe: true},
			{text: " y|2", table: "ll"},
		]);
		expect(md("| a \\| x | b |\n| - | - |")).to.deep.equal([
			{text: "a ", table: "ll"},
			{text: "|", table: "ll", cellPipe: true},
			{text: " x|b", table: "ll"},
		]);
		expect(md("| a |\n| - |\n| `1 \\| y` |")).to.deep.equal([
			{text: "a\n", table: "l"},
			{text: "1 ", table: "l", monospace: true},
			{text: "|", table: "l", monospace: true, cellPipe: true},
			{text: " y", table: "l", monospace: true},
		]);
	});

	it("still splits at a pipe after an escaped backslash", () => {
		expect(md("| a | b |\n| - | - |\n| 1 \\\\| 2 |")).to.deep.equal([
			{text: "a|b\n1 \\|2", table: "ll"},
		]);
	});
});

describe("markdown — math", () => {
	it("renders ``$`…`$`` inline, carrying the TeX", () => {
		expect(md("$`E=mc^2`$ done")).to.deep.equal([
			{text: "E=mc^2", math: "E=mc^2"},
			{text: " done"},
		]);
	});

	it("leaves an empty `$$$$` display block as text", () => {
		expect(md("$$$$")).to.deep.equal([{text: "$$$$"}]);
		expect(md("$$\n$$")).to.deep.equal([{text: "$$\n$$"}]);
	});

	it("renders `$$…$$` display, dropping the newlines around it", () => {
		expect(md("before\n$$\nx = y\n$$\nafter")).to.deep.equal([
			{text: "before"},
			{text: "x = y", mathBlock: "x = y"},
			{text: "after"},
		]);
	});

	it("reports the TeX as verbatim, so the finders skip it", () => {
		expect(verbatimText("$`#chan`$")).to.deep.equal(["#chan"]);
	});

	it("leaves money alone", () => {
		expect(md("$5 and 50 cents")).to.deep.equal([{text: "$5 and 50 cents"}]);
		expect(md("costs $$")).to.deep.equal([{text: "costs $$"}]);
	});

	it("leaves an unclosed span literal", () => {
		expect(md("$`x")).to.deep.equal([{text: "$`x"}]);
		expect(md("$$\nx")).to.deep.equal([{text: "$$\nx"}]);
	});

	it("takes a backslash-escaped dollar literally", () => {
		expect(md("\\$5")).to.deep.equal([{text: "$5"}]);
	});

	it("keeps two identical spans apart", () => {
		const fragments = md("$`a`$$`a`$");

		expect(fragments).to.have.lengthOf(2);
	});
});

describe("markdown — quote", () => {
	it("renders a `> ` line as a quote without its marker", () => {
		expect(md("> hi *there*")).to.deep.equal([
			{text: "hi ", quote: true},
			{text: "there", italic: true, quote: true},
		]);
	});

	it("merges consecutive quote lines and ends the block at the blank line", () => {
		expect(md("> a\n> b\nc")).to.deep.equal([{text: "a\nb", quote: true}, {text: "c"}]);
	});

	it("merges consecutive quote lines when the first one holds inline markup", () => {
		// Regression: the newline joining the lines used to escape the block
		expect(md("> a *b*\n> c")).to.deep.equal([
			{text: "a ", quote: true},
			{text: "b", italic: true, quote: true},
			{text: "\nc", quote: true},
		]);
	});

	it("only quotes a `> ` at the start of a line", () => {
		expect(md("a > b")).to.deep.equal([{text: "a > b"}]);
		expect(md(">b")).to.deep.equal([{text: ">b"}]);
	});
});

describe("markdown — header", () => {
	it("renders a `# ` line as a header without its marker", () => {
		expect(md("# Title")).to.deep.equal([{text: "Title", header: 1}]);
	});

	it("still reads the markers inside a header", () => {
		expect(md("### a **b**")).to.deep.equal([
			{text: "a ", header: 3},
			{text: "b", header: 3, bold: true},
		]);
	});

	it("takes one to six hashes and no more", () => {
		expect(md("###### h")).to.deep.equal([{text: "h", header: 6}]);
		expect(md("####### h")).to.deep.equal([{text: "####### h"}]);
	});

	it("drops the line feeds around a header unless a blank line stands there", () => {
		expect(md("x\n# h\ny")).to.deep.equal([{text: "x"}, {text: "h", header: 1}, {text: "y"}]);
		expect(md("x\n\n# h\ny")).to.deep.equal([
			{text: "x\n\n"},
			{text: "h", header: 1},
			{text: "y"},
		]);
	});

	it("joins consecutive headers of one level and keeps different levels apart", () => {
		expect(md("# a\n# b")).to.deep.equal([{text: "a\nb", header: 1}]);
		expect(md("# a\n## b")).to.deep.equal([
			{text: "a", header: 1},
			{text: "b", header: 2},
		]);
	});

	it("needs the space and something after it", () => {
		expect(md("#chan")).to.deep.equal([{text: "#chan"}]);
		expect(md("# ")).to.deep.equal([{text: "# "}]);
	});

	it("takes a backslash-escaped hash literally", () => {
		expect(md("\\# x")).to.deep.equal([{text: "# x"}]);
	});

	it("only makes a header of a `# ` at the start of a line", () => {
		expect(md("a # b")).to.deep.equal([{text: "a # b"}]);
	});

	it("drops the newlines the header line sits between", () => {
		expect(md("line\n## H\nrest")).to.deep.equal([
			{text: "line"},
			{text: "H", header: 2},
			{text: "rest"},
		]);
	});

	it("keeps consecutive headers of one level in one block", () => {
		expect(md("# A\n# B")).to.deep.equal([{text: "A\nB", header: 1}]);
	});

	it("keeps headers of different levels apart", () => {
		expect(md("# A\n## B")).to.deep.equal([
			{text: "A", header: 1},
			{text: "B", header: 2},
		]);
	});

	it("keeps a blank line the user typed between two headers", () => {
		expect(md("# A\n\n# B")).to.deep.equal([
			{text: "A", header: 1},
			{text: "\n"},
			{text: "B", header: 1},
		]);
	});

	it("nests a header inside a quote", () => {
		expect(md("> # q")).to.deep.equal([{text: "q", quote: true, header: 1}]);
		expect(md("> # a\n> # b")).to.deep.equal([{text: "a\nb", quote: true, header: 1}]);
	});

	it("makes no header of a hash inside code", () => {
		expect(md("```\n# not\n```")).to.deep.equal([{text: "# not", codeBlock: true}]);
		expect(md("`# not`")).to.deep.equal([{text: "# not", monospace: true}]);
	});
});

describe("markdown — masked links", () => {
	it("renders [text](url) with the url behind the text", () => {
		expect(md("[site](https://example.com/a)")).to.deep.equal([
			{text: "site", href: "https://example.com/a"},
		]);
	});

	it("accepts web+ircs: links", () => {
		expect(md("[c](web+ircs://irc.example.org/#chan)")).to.deep.equal([
			{text: "c", href: "web+ircs://irc.example.org/#chan"},
		]);
	});

	it("accepts web+irc: links", () => {
		expect(md("[c](web+irc://irc.example.org/#chan)")).to.deep.equal([
			{text: "c", href: "web+irc://irc.example.org/#chan"},
		]);
	});

	it("allows one level of balanced parentheses in the url", () => {
		expect(md("[wiki](https://en.wikipedia.org/wiki/Foo_(bar))")).to.deep.equal([
			{text: "wiki", href: "https://en.wikipedia.org/wiki/Foo_(bar)"},
		]);
	});

	it("matches the scheme case-insensitively", () => {
		expect(md("[x](HTTPS://e.test)")).to.deep.equal([{text: "x", href: "HTTPS://e.test"}]);
	});

	it("interprets markup in the link text", () => {
		expect(md("[**b**](https://e.com)")).to.deep.equal([
			{text: "b", bold: true, href: "https://e.com"},
		]);
	});

	it("rejects other schemes and malformed syntax", () => {
		expect(md("[x](javascript:alert(1))")).to.deep.equal([{text: "[x](javascript:alert(1))"}]);
		expect(md("[x](ftp://e.com)")).to.deep.equal([{text: "[x](ftp://e.com)"}]);
		expect(md("[x] (https://e.com)")).to.deep.equal([{text: "[x] (https://e.com)"}]);
	});

	it("keeps the url tail opaque when a later url is opaque too", () => {
		expect(md("[a](https://x/*) b* https://y.com")).to.deep.equal([
			{text: "a", href: "https://x/*"},
			{text: " b* https://y.com"},
		]);
	});
});

describe("markdown — escapes", () => {
	it("takes a backslash-escaped marker literally", () => {
		expect(md("\\*not italic\\*")).to.deep.equal([{text: "*not italic*"}]);
		expect(md("\\\\")).to.deep.equal([{text: "\\"}]);
	});

	it("leaves a backslash before an ordinary character alone", () => {
		expect(md("a\\b")).to.deep.equal([{text: "a\\b"}]);
	});

	it("keeps a backslash at the end of the text", () => {
		// Regression: the trailing backslash used to swallow itself
		expect(md("a\\")).to.deep.equal([{text: "a\\"}]);
		expect(md("C:\\")).to.deep.equal([{text: "C:\\"}]);
	});

	it("keeps a backslash that sits between two symbols: that is art, not an escape", () => {
		// The shrug is what everyone else on the channel sees; the marker it
		// touches still opens nothing
		expect(md("¯\\_(ツ)_/¯")).to.deep.equal([{text: "¯\\_(ツ)_/¯"}]);
		expect(md("(\\_/)")).to.deep.equal([{text: "(\\_/)"}]);
		// The kept marker is no delimiter: the emphasis around it still pairs
		expect(md("*a (\\*) b*")).to.deep.equal([{text: "a (\\*) b", italic: true}]);
	});

	it("still escapes a marker that touches a word, another marker or the end", () => {
		expect(md("snake\\_case")).to.deep.equal([{text: "snake_case"}]);
		expect(md("\\_\\_init\\_\\_")).to.deep.equal([{text: "__init__"}]);
		expect(md("\\*\\*not bold\\*\\*")).to.deep.equal([{text: "**not bold**"}]);
		expect(md("(\\*")).to.deep.equal([{text: "(*"}]);
		// A doubled backslash is one backslash wherever it sits
		expect(md("(\\\\)")).to.deep.equal([{text: "(\\)"}]);
	});
});

describe("markdown — nesting and malformed markers", () => {
	it("nests ***bold italic***", () => {
		expect(md("***a***")).to.deep.equal([{text: "a", bold: true, italic: true}]);
	});

	it("nests italic inside bold", () => {
		expect(md("**bold *and italic* text**")).to.deep.equal([
			{text: "bold ", bold: true},
			{text: "and italic", bold: true, italic: true},
			{text: " text", bold: true},
		]);
	});

	it("needs a non-space next to the markers", () => {
		expect(md("** a **")).to.deep.equal([{text: "** a **"}]);
		expect(md("2 * 3 * 4")).to.deep.equal([{text: "2 * 3 * 4"}]);
	});

	it("merges neighbouring spans that end up identical", () => {
		expect(md("**a****b**")).to.deep.equal([{text: "ab", bold: true}]);
	});
});

describe("markdown — urls are opaque", () => {
	it("never reads markers inside a url", () => {
		expect(md("see https://example.com/a_b_c_d ok")).to.deep.equal([
			{text: "see https://example.com/a_b_c_d ok"},
		]);
	});

	it("still styles markup wrapped around a url", () => {
		// linkify-it swallows the trailing "**" into the url; the tokenizer
		// trims it back off so the bold span closes
		expect(md("**https://example.com/x**")).to.deep.equal([
			{text: "https://example.com/x", bold: true},
		]);
	});
});

describe("markdown — composition", () => {
	it("composes with IRC control codes", () => {
		expect(md("\x02x *y*\x02 z")).to.deep.equal([
			{text: "x ", bold: true},
			{text: "y", bold: true, italic: true},
			{text: " z"},
		]);
	});

	it("splits a styled fragment around a marker", () => {
		expect(md("\x1dab `c` d\x1d")).to.deep.equal([
			{text: "ab ", italic: true},
			{text: "c", italic: true, monospace: true},
			{text: " d", italic: true},
		]);
	});

	// `verbatim` is not a style key, so an IRC monospace run and the inline code
	// next to it are one fragment and render as one `.irc-monospace` pill. The
	// run ends in "." because a backtick right after a word opens nothing.
	it("merges an IRC monospace run into the inline code beside it", () => {
		expect(md("\x11a.\x11`b`")).to.deep.equal([{text: "a.b", monospace: true}]);
		// Ending in a letter, the run ends a word and the backticks stay
		expect(md("\x11a\x11`b`")).to.deep.equal([{text: "a", monospace: true}, {text: "`b`"}]);
	});

	it("carries every wrap flag at once", () => {
		expect(md("[t](https://e.com) ||s||")).to.deep.equal([
			{text: "t", href: "https://e.com"},
			{text: " "},
			{text: "s", spoiler: true},
		]);
		expect(md("> q\n```c```")).to.deep.equal([
			{text: "q", quote: true},
			{text: "c", codeBlock: true},
		]);
	});

	it("leaves plain text and its fragments untouched", () => {
		const input = parseStyle("plain");

		expect(applyMarkdown(input).fragments).to.equal(input);
		expect(applyMarkdown(input).verbatim).to.deep.equal([]);
	});

	it("handles empty input", () => {
		expect(applyMarkdown([]).fragments).to.deep.equal([]);
	});
});

// A message can run to `draft/multiline`'s 16 KB, and anyone can send one
// built to be slow: each of these took 200–360ms before the scan went linear.
describe("markdown — cost of a hostile 16 KB message", () => {
	const shapes: [string, (size: number) => string][] = [
		["code spans", (n) => "`a".repeat(n / 2)],
		["emphasis markers", (n) => "*_".repeat(n / 2)],
		["a 4000-column table", (n) => "|a".repeat(n / 4) + "\n" + "|-".repeat(n / 4)],
		["colours between markers", (n) => "\x0304a\x0305 **b** ".repeat(n / 13)],
	];

	for (const [name, text] of shapes) {
		it(`stays fast on ${name}`, () => {
			expect(growth((size) => applyMarkdown(parseStyle(text(size))))).to.be.below(12);
		});
	}
});
