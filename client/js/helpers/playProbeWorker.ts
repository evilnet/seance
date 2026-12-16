// The worker behind helpers/playProbe.ts: reads a picture's file for its
// animation timing, off the page, so the page's own copy of the picture is
// left alone.

import {readPlay, type ProbeReply, type ProbeRequest} from "./playProbe";

const scope = self as unknown as {
	onmessage: ((event: MessageEvent<ProbeRequest>) => void) | null;
	postMessage(reply: ProbeReply): void;
};

scope.onmessage = (event) => {
	const {id, url} = event.data;

	void readPlay(url).then((timing) => scope.postMessage({id, timing}));
};
