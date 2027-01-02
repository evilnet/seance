/** Local midnight of the day `value` falls on, or of the one `shift` days later. */
export function startOfDay(value: string | number | Date, shift = 0): Date {
	const date = new Date(value);

	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + shift);
}

export function sameDay(a: string | number | Date, b: string | number | Date): boolean {
	return startOfDay(a).getTime() === startOfDay(b).getTime();
}

/** The local day as `YYYY-MM-DD`. */
export function isoDay(date: Date): string {
	return [
		date.getFullYear(),
		String(date.getMonth() + 1).padStart(2, "0"),
		String(date.getDate()).padStart(2, "0"),
	].join("-");
}
