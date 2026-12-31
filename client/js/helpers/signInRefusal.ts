/**
 * A sign-in the server did not take, kept for the sign-in panel
 * (Windows/Connect.vue) to say so: on a deploy that is one network's own
 * client (`features.signIn`), a refused login sends the user back to the
 * panel instead of to the lobby of a network that never came up
 * (socket-events/network.ts `network:aborted`). Held in memory and read
 * once, by the panel that mounts next or by the one already open (a second
 * try from the panel never leaves it), which watches
 * {@link pendingSignInRefusal}.
 */
import {shallowRef} from "vue";
import type {SaslFailure} from "../../../shared/types/socket-events";

export interface SignInRefusal {
	/** The saved network the login was for: the panel fills in its account. */
	network: string;
	cause: SaslFailure;
	/** The server's words, or ours, for why. */
	reason: string;
}

/** The refusal no panel has shown yet. */
export const pendingSignInRefusal = shallowRef<SignInRefusal | undefined>();

export function noteSignInRefusal(refusal: SignInRefusal): void {
	pendingSignInRefusal.value = refusal;
}

/** The refusal to show, once; undefined when the panel opened for another reason. */
export function takeSignInRefusal(): SignInRefusal | undefined {
	const refusal = pendingSignInRefusal.value;
	pendingSignInRefusal.value = undefined;
	return refusal;
}

/**
 * Whether the login service was what failed, rather than the login: no
 * `sasl` on offer (nefarious2 withdraws it while its services are split
 * away) or a server that could not check.
 */
export function signInServiceDown(cause: SaslFailure): boolean {
	return cause === "unavailable" || cause === "server";
}
