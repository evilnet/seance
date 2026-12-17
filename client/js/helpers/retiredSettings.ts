/**
 * Settings this app had and took away, by name: the one list every way a
 * setting arrives reads (docs/projects/settings-sync.md § Settings taken
 * away). The store already ignores a stored key it does not know and drops
 * it at its next write; sync is the one place a removed setting would
 * otherwise linger, as an entry an older build wrote and every newer one
 * keeps as received (sync/entries.ts writes a removal marker instead).
 *
 * A name stays here for good: a device that has not synced for months, or a
 * backup restored from an old file, can bring it back at any time.
 *
 * No store and no DOM (test/sync/entries.ts).
 */
export const RETIRED_SETTINGS: readonly string[] = [
	// TheLounge's: the server set it on the user once their last client
	// left. Seance has no server to do that.
	"awayMessage",
	// TheLounge's "Advanced settings" switch and its link previews switch,
	// which nothing read any more.
	"advanced",
	"links",
	// No switch since the history search became always available.
	"searchEnabled",
	// "Remove location and camera details" on uploads: always on now.
	"uploadCanvas",
];

export const isRetiredSetting = (name: string): boolean => RETIRED_SETTINGS.includes(name);
