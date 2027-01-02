/**
 * How many times longer `run` takes on input four times the size: about 4
 * when it is linear, 16 when quadratic. A ratio of CPU time, and the best
 * of several runs, so a busy machine does not change the answer.
 */
export function growth(run: (size: number) => void): number {
	const best = [Infinity, Infinity];

	for (let i = 0; i < 7; i++) {
		[8000, 32000].forEach((size, n) => {
			const start = process.cpuUsage();
			run(size);
			const {user, system} = process.cpuUsage(start);
			best[n] = Math.min(best[n], user + system);
		});
	}

	return best[1] / best[0];
}
