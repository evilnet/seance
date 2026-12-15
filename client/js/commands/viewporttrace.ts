import {writeClipboard} from "../clipboard";
import {viewportTrace} from "../helpers/viewport";

// `/viewporttrace` — put the viewport readings of the last few minutes on the
// clipboard as JSON, for a report of a keyboard or sizing bug on a phone
// (helpers/viewport.ts keeps them; nothing is sent anywhere).
export function input(): boolean {
	void writeClipboard(JSON.stringify(viewportTrace()));
	return true;
}
