/**
 * Whose push service an endpoint belongs to: all that is known of a device
 * somewhere else, since a subscription carries no name of its own.
 *
 * Vue-free so mocha covers it (test/helpers/pushService.ts).
 */

/** Product names, the same in every language. */
const SERVICES: ReadonlyArray<[domain: string, name: string]> = [
	["push.apple.com", "Apple (Safari, iPhone, iPad)"],
	["fcm.googleapis.com", "Google (Chrome, Android)"],
	["push.services.mozilla.com", "Mozilla (Firefox)"],
	["notify.windows.com", "Microsoft (Edge)"],
];

/** The service's name, its host when it is none we know, "" when there is no telling. */
export function pushServiceName(endpoint: string | undefined): string {
	let host: string;

	try {
		host = new URL(endpoint ?? "").hostname;
	} catch {
		return "";
	}

	const known = SERVICES.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
	return known ? known[1] : host;
}
