/**
 * What the Following page (components/Windows/Following.vue) weaves together:
 * channels, and people wherever they talk on their network. Kept on this
 * device in `thelounge.follows`, one JSON array in the order followed.
 *
 * Free of store and DOM imports so it runs under mocha; tests swap the
 * storage with {@link useStorageBackend}.
 */

import {shallowRef, type Ref} from "vue";
import storage from "./localStorage";
import {namesEqual, type CaseMapping} from "./irc/casemap";
import type {StorageBackend} from "./favorites";

export const FOLLOWS_KEY = "thelounge.follows";

export interface Follow {
	/** The network's uuid (saved-networks.ts). */
	network: string;
	/** The channel or nick, as it was when followed. */
	name: string;
	type: "channel" | "person";
	/** The person's account then, which outlives a nick change. */
	account?: string;
}

let backend: StorageBackend = storage;

export function parseFollows(raw: string | null): Follow[] {
	let parsed: unknown;

	try {
		parsed = JSON.parse(raw ?? "[]");
	} catch {
		return [];
	}

	if (!Array.isArray(parsed)) {
		return [];
	}

	return (parsed as Partial<Follow>[]).flatMap((f) =>
		f &&
		typeof f.network === "string" &&
		typeof f.name === "string" &&
		(f.type === "channel" || f.type === "person")
			? [
					{
						network: f.network,
						name: f.name,
						type: f.type,
						...(typeof f.account === "string" ? {account: f.account} : {}),
					},
			  ]
			: []
	);
}

const state = shallowRef<readonly Follow[]>(parseFollows(backend.get(FOLLOWS_KEY)));

/** Everything followed; replaced, never mutated, on a change. */
export const follows: Readonly<Ref<readonly Follow[]>> = state;

export function reloadFollows(): void {
	state.value = parseFollows(backend.get(FOLLOWS_KEY));
}

/** Swap the storage (tests); `null` restores localStorage. */
export function useStorageBackend(next: StorageBackend | null): void {
	backend = next ?? storage;
	reloadFollows();
}

function write(next: readonly Follow[]): void {
	if (next.length === 0) {
		backend.remove(FOLLOWS_KEY);
	} else {
		backend.set(FOLLOWS_KEY, JSON.stringify(next));
	}

	state.value = next;
}

/** The follow of a channel, or of a person by nick or account. */
export function findFollow(
	{network, name, type, account}: Follow,
	mapping?: CaseMapping
): Follow | undefined {
	return state.value.find(
		(f) =>
			f.network === network &&
			f.type === type &&
			(f.account && account ? f.account === account : namesEqual(f.name, name, mapping))
	);
}

export function addFollow(follow: Follow, mapping?: CaseMapping): void {
	if (!findFollow(follow, mapping)) {
		write([...state.value, follow]);
	}
}

export function removeFollow(follow: Follow): void {
	write(state.value.filter((f) => f !== follow));
}

/** A network removed: what was followed there goes with it. */
export function forgetNetworkFollows(network: string): void {
	write(state.value.filter((f) => f.network !== network));
}

// Another tab changed it. Not under mocha, which has no window.
if (typeof window !== "undefined") {
	window.addEventListener("storage", (ev: StorageEvent) => {
		if (ev.key === FOLLOWS_KEY || ev.key === null) {
			reloadFollows();
		}
	});
}
