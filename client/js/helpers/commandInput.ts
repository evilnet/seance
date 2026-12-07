/**
 * A command typed with spaces in front of its slash is still that command.
 *
 * A phone's keyboard leaves a space at the start of the box easily (after an
 * autocorrection, a swipe, a deleted word), and ` /join #seance` then went
 * to the channel as text for everyone to read: with `/msg NickServ identify`
 * that is a password. So the spaces and tabs in front of a command's slash
 * are dropped wherever input is read: the IRC layer (`irc/commands`), the
 * composer's own commands and aliases, the translation gate and the typing
 * reporter all ask here, so that none of them can disagree about what a
 * command is.
 *
 * Only at the very start of the text, and only before a single slash:
 *
 * - a later line of a paste is content, and an indented `/* … *\/` or
 *   `/usr/bin` there must not become a command sent to the server;
 * - `//` is the escape for text that begins with a slash, so ` //shrug` is
 *   text and is left exactly as typed;
 * - a line break is not indentation: it decides how the input is split
 *   into lines, which is not this function's business.
 */
const INDENTED_COMMAND = /^[ \t ]+(?=\/(?!\/))/;

export function unindentCommand(text: string): string {
	return text.replace(INDENTED_COMMAND, "");
}

/** Whether `text` is a command: a single leading slash, indented or not. */
export function isCommandInput(text: string): boolean {
	const line = unindentCommand(text);

	return line.charAt(0) === "/" && line.charAt(1) !== "/";
}
