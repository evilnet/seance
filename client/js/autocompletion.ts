import constants from "./constants";

import Mousetrap from "mousetrap";
import {Textcomplete, StrategyProps} from "@textcomplete/core";
import {TextareaEditor} from "@textcomplete/textarea";

import fuzzy from "fuzzy";

import {matchColorCodes} from "./helpers/colorMatch";
import {fuzzyHtml} from "./helpers/fuzzyHtml";
import {aliasNames} from "./helpers/aliases";
import {brandingT} from "./branding";
import {scriptManager} from "./irc/scripting/manager";
import {store} from "./store";
import {ChanType} from "../../shared/types/chan";

export default enableAutocomplete;

/** The dropdown's class: the themes style it, and a press on it keeps the composer's focus. */
const MENU_CLASS = "textcomplete-menu";

/** The colour names a translator sees, resolved through the one
 * override-aware chain. Every key is a literal (the pot ↔ call-site scanner
 * only sees direct calls); the pair list in constants.ts stays the wire
 * truth, matched against the English name and the translation alike. */
const colorName = (code: string, en: string): string => {
	switch (code) {
		case "00":
			return brandingT("irc.colorWhite");
		case "01":
			return brandingT("irc.colorBlack");
		case "02":
			return brandingT("irc.colorBlue");
		case "03":
			return brandingT("irc.colorGreen");
		case "04":
			return brandingT("irc.colorRed");
		case "05":
			return brandingT("irc.colorBrown");
		case "06":
			return brandingT("irc.colorMagenta");
		case "07":
			return brandingT("irc.colorOrange");
		case "08":
			return brandingT("irc.colorYellow");
		case "09":
			return brandingT("irc.colorLightGreen");
		case "10":
			return brandingT("irc.colorCyan");
		case "11":
			return brandingT("irc.colorLightCyan");
		case "12":
			return brandingT("irc.colorLightBlue");
		case "13":
			return brandingT("irc.colorPink");
		case "14":
			return brandingT("irc.colorGrey");
		case "15":
			return brandingT("irc.colorLightGrey");
		default:
			return en;
	}
};

const nicksStrategy: StrategyProps = {
	id: "nicks",
	match: /(^|\s)(@([a-zA-Z_[\]\\^{}|`@][a-zA-Z0-9_[\]\\^{}|`-]*)?)$/,
	search(term: string, callback: (matches: string[] | string[][]) => void) {
		term = term.slice(1);

		if (term[0] === "@") {
			// TODO: type
			callback(completeNicks(term.slice(1), true).map((val) => ["@" + val[0], "@" + val[1]]));
		} else {
			callback(completeNicks(term, true));
		}
	},
	template([string]: [string, string]) {
		return string;
	},
	replace([, original]: [string, string]) {
		return "$1" + replaceNick(original);
	},
	index: 2,
};

const chanStrategy: StrategyProps = {
	id: "chans",
	match: /(^|\s)((?:#|\+|&|![A-Z0-9]{5})(?:[^\s]+)?)$/,
	search(term: string, callback: (matches: string[][]) => void) {
		callback(completeChans(term));
	},
	template([string]: [string, string]) {
		return string;
	},
	replace([, original]: [string, string]) {
		return "$1" + original;
	},
	index: 2,
};

const commandStrategy: StrategyProps = {
	id: "commands",
	// Spaces before the slash are part of the match, so picking a command
	// replaces them too (helpers/commandInput.ts).
	match: /^[ \t\u00a0]*\/(\w*)$/,
	search(term: string, callback: (matches: string[][]) => void) {
		callback(completeCommands("/" + term));
	},
	template([string]: [string, string]) {
		return string;
	},
	replace([, original]: [string, string]) {
		return original;
	},
	index: 1,
};

const foregroundColorStrategy: StrategyProps = {
	id: "foreground-colors",
	match: /\x03(\d{0,2}|[A-Za-z ]{0,10})$/,
	search(term: string, callback: (matches: string[][]) => void) {
		callback(matchColorCodes(term, constants.colorCodeMap, colorName));
	},
	template(value: string[]) {
		return `<span class="irc-fg${parseInt(value[0], 10)}">${value[1]}</span>`;
	},
	replace(value: string) {
		return "\x03" + value[0];
	},
	index: 1,
};

const backgroundColorStrategy: StrategyProps = {
	id: "background-colors",
	match: /\x03(\d{2}),(\d{0,2}|[A-Za-z ]{0,10})$/,
	search(term: string, callback: (matchingColorCodes: string[][]) => void, match: string[]) {
		const matchingColorCodes = matchColorCodes(term, constants.colorCodeMap, colorName).map(
			(pair) => pair.concat(match[1])
		); // Needed to pass fg color to `template`...

		callback(matchingColorCodes);
	},
	template(value: string[]) {
		return `<span class="irc-fg${parseInt(value[2], 10)} irc-bg irc-bg${parseInt(
			value[0],
			10
		)}">${value[1]}</span>`;
	},
	replace(value: string[]) {
		return "\x03$1," + value[0];
	},
	index: 2,
};

function enableAutocomplete(input: HTMLTextAreaElement) {
	let tabCount = 0;
	let lastMatch = "";
	let currentMatches: string[] | string[][] = [];

	input.addEventListener("input", (e) => {
		if (e instanceof CustomEvent && e.detail === "autocomplete") {
			return;
		}

		tabCount = 0;
		currentMatches = [];
		lastMatch = "";
	});

	Mousetrap(input).bind(
		"tab",
		(e) => {
			if (store.state.isAutoCompleting) {
				return;
			}

			e.preventDefault();

			const text = input.value;
			// Where the text being replaced ends. Later presses cycle through
			// what the last one put before the caret, so it is the caret.
			let replaceEnd = input.selectionStart;

			if (tabCount === 0) {
				lastMatch = text.substring(0, input.selectionStart).split(/\s/).pop() || "";

				if (lastMatch.length === 0) {
					return;
				}

				currentMatches = completeNicks(lastMatch, false);

				if (currentMatches.length === 0) {
					return;
				}

				// The first press completes what is before the caret and
				// replaces the whole word around it: at `ali|cex`, `alice`
				// takes the place of `alicex`, not of `ali` alone. `$` always
				// matches, so this is never -1.
				replaceEnd += text.substring(input.selectionStart).search(/\s|$/);
			}

			const position = input.selectionStart - lastMatch.length;
			const newMatch = replaceNick(
				// TODO: type this properly
				String(currentMatches[tabCount % currentMatches.length]),
				position
			);
			const remainder = text.substring(replaceEnd);

			input.value = text.substr(0, position) + newMatch + remainder;

			input.selectionStart -= remainder.length;
			input.selectionEnd = input.selectionStart;

			// Propagate change to Vue model
			input.dispatchEvent(
				new CustomEvent("input", {
					detail: "autocomplete",
				})
			);

			lastMatch = newMatch;
			tabCount++;
		},
		"keydown"
	);

	// No emoji strategy: `:name` opens the full emoji picker instead
	// (ChatInput.vue, helpers/emojiTrigger.ts).
	const strategies = [
		nicksStrategy,
		chanStrategy,
		commandStrategy,
		foregroundColorStrategy,
		backgroundColorStrategy,
	];

	const editor = new TextareaEditor(input);
	const textcomplete = new Textcomplete(editor, strategies, {
		dropdown: {
			className: MENU_CLASS,
			placement: "top",
		},
	});

	textcomplete.on("show", () => {
		store.commit("isAutoCompleting", true);
	});

	textcomplete.on("hidden", () => {
		store.commit("isAutoCompleting", false);
	});

	// A press on the menu leaves the focus in the composer, as the send
	// button's does. Taken, it dropped a phone's keyboard, and the composer's
	// blur closes the menu (ChatInput.vue), which emptied it before the tap
	// or click landed: an entry could only be picked with Tab or Enter. The
	// menu is the library's, appended to <body>, so it is found by its class.
	const keepFocus = (event: MouseEvent) => {
		if (event.target instanceof Element && event.target.closest(`.${MENU_CLASS}`)) {
			event.preventDefault();
		}
	};

	document.addEventListener("mousedown", keepFocus);

	return {
		hide() {
			textcomplete.hide();
		},
		destroy() {
			document.removeEventListener("mousedown", keepFocus);
			textcomplete.destroy();
			store.commit("isAutoCompleting", false);
		},
	};
}

function replaceNick(original: string, position = 1) {
	// If no postfix specified, return autocompleted nick as-is
	if (!store.state.settings.nickPostfix) {
		return original;
	}

	// If there is whitespace in the input already, append space to nick
	if (position > 0 && /\s/.test(store.state.activeChannel?.channel.pendingMessage || "")) {
		return original + " ";
	}

	// If nick is first in the input, append specified postfix
	return original + store.state.settings.nickPostfix;
}

function fuzzyGrep(term: string, array: string[]) {
	return fuzzyHtml(term, array, (item) => item).map((el) => [el.string, el.original]);
}

function rawNicks() {
	if (!store.state.activeChannel) {
		return [];
	}

	if (store.state.activeChannel.channel.users.length > 0) {
		const users = store.state.activeChannel.channel.users.slice();

		return users.sort((a, b) => b.lastMessage - a.lastMessage).map((u) => u.nick);
	}

	const me = store.state.activeChannel.network.nick;
	const otherUser = store.state.activeChannel.channel.name;

	// If this is a query, add their name to autocomplete
	if (me !== otherUser && store.state.activeChannel.channel.type === ChanType.QUERY) {
		return [otherUser, me];
	}

	// Return our own name by default for anything that isn't a channel or query
	return [me];
}

function completeNicks(word: string, isFuzzy: boolean) {
	const users = rawNicks();
	word = word.toLowerCase();

	if (isFuzzy) {
		return fuzzyGrep(word, users);
	}

	return users.filter((w) => !w.toLowerCase().indexOf(word));
}

function getCommands() {
	let cmds = constants.commands.slice();

	for (const name of aliasNames().concat(scriptManager.getCommandNames())) {
		const cmd = `/${name}`;

		if (!cmds.includes(cmd)) {
			cmds.push(cmd);
		}
	}

	cmds.sort();

	if (!store.state.settings.searchEnabled) {
		cmds = cmds.filter((c) => c !== "/search");
	}

	return cmds;
}

function completeCommands(word: string) {
	const commands = getCommands();
	return fuzzyGrep(word, commands);
}

function completeChans(word: string) {
	const words: string[] = [];

	if (store.state.activeChannel) {
		for (const channel of store.state.activeChannel.network.channels) {
			// Push all channels that start with the same CHANTYPE
			if (channel.type === ChanType.CHANNEL && channel.name[0] === word[0]) {
				words.push(channel.name);
			}
		}
	}

	return fuzzyGrep(word, words);
}
