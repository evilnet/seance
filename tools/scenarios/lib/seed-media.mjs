// Posts one picture into #seance from a second user: the seed-media.mjs script.
import {execFile} from "node:child_process";

export const seedMedia = () =>
	execFile(process.execPath, ["tools/scenarios/seed-media.mjs", "ws://127.0.0.1:8067/"]);
