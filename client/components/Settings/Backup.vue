<template>
	<div class="settings-backup">
		<h2>{{ t("settings.general.backupHeading") }}</h2>
		<div class="card settings-list">
			<button
				type="button"
				class="settings-action"
				:disabled="busy"
				@click.prevent="download"
			>
				{{ t("settings.general.export") }}
			</button>
			<button
				type="button"
				class="settings-action"
				:disabled="busy"
				@click.prevent="pickFile"
			>
				{{ t("settings.general.import") }}
			</button>
			<label class="opt">
				<input v-model="includePasswords" v-switch type="checkbox" />
				{{ t("settings.general.includePasswords") }}
				<span
					class="tooltipped tooltipped-n tooltipped-no-delay"
					:aria-label="includePasswordsHelp"
				>
					<button class="extra-help" />
				</span>
			</label>
		</div>
		<input
			ref="fileInput"
			type="file"
			class="sr-only"
			:aria-label="fileAriaLabel"
			:accept="`${fileExtension},application/json`"
			@change="onFileChosen"
		/>
		<p class="settings-list-foot">{{ t("settings.general.backupIntro") }}</p>
		<p v-if="error" class="settings-backup-error" role="alert">{{ error }}</p>
	</div>
</template>

<style>
#settings .settings-backup p {
	color: var(--body-color-muted);
}

#settings .settings-backup .settings-backup-error {
	padding: 0.5em 0.75em;
	border-radius: 0.25em;
	color: var(--error-fg, #a94442);
	background-color: var(--error-bg, #f2dede);
}
</style>

<script lang="ts">
// Settings → Tools: back up and restore the settings
// (helpers/settingsBackup.ts).
import {computed, defineComponent, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import eventbus from "../../js/eventbus";
import {currentPlatform} from "../../js/helpers/platformDefaults";
import {createState} from "../../js/settings";
import {
	applyBackup,
	BackupFormatError,
	BackupStorageError,
	BackupFormatErrorCode,
	collectBackup,
	decodeBackup,
	encodeBackup,
	FILE_EXTENSION,
	fileName,
	hasPasswords,
	MAX_BACKUP_BYTES,
	networkCount,
	SettingsBackup,
} from "../../js/helpers/settingsBackup";

export default defineComponent({
	name: "SettingsBackup",
	setup() {
		const store = useStore();
		const {t, tCount, locale} = useI18n();
		const appName = computed(() => store.state.branding.appName);
		const includePasswordsHelp = computed(() => t("settings.general.includePasswordsHelp"));
		const fileAriaLabel = computed(() => t("settings.general.fileAria"));

		// Settings backup (helpers/settingsBackup.ts). The download is a
		// gzipped JSON file; a restore replaces every covered localStorage
		// entry and reloads, which is how every module re-reads its storage.
		const includePasswords = ref(false);
		const busy = ref(false);
		const error = ref("");
		const fileInput = ref<HTMLInputElement>();

		const download = async () => {
			error.value = "";
			busy.value = true;

			try {
				const backup = collectBackup({
					includePasswords: includePasswords.value,
					settings: {...store.state.settings},
					app: appName.value,
					platform: currentPlatform(),
				});
				const bytes = await encodeBackup(backup);
				const blob = new Blob([bytes as BlobPart], {type: "application/octet-stream"});
				const url = URL.createObjectURL(blob);
				const link = document.createElement("a");
				link.href = url;
				link.download = fileName(appName.value);
				document.body.appendChild(link);
				link.click();
				link.remove();
				// Revoke after the click has had its turn at the URL.
				setTimeout(() => URL.revokeObjectURL(url), 10_000);
			} catch (e) {
				error.value = t("settings.general.exportFailed");
			} finally {
				busy.value = false;
			}
		};

		const pickFile = () => {
			error.value = "";
			fileInput.value?.click();
		};

		/** The day the file was made, in the reader's language — or "" when
		 * the envelope carries no usable date (it is optional, and a hand-made
		 * file can hold anything). */
		const exportedOn = (backup: SettingsBackup): string => {
			if (!backup.exportedAt) {
				return "";
			}

			const when = new Date(backup.exportedAt);

			if (Number.isNaN(when.getTime())) {
				return "";
			}

			return new Intl.DateTimeFormat(locale.value, {dateStyle: "long"}).format(when);
		};

		const describe = (backup: SettingsBackup, name: string) => {
			const networks = networkCount(backup);
			const parts = [
				t("settings.general.backupPartSettings"),
				tCount("settings.general.backupNetworks", networks),
				t("settings.general.backupMutes"),
			];
			// Two whole sentences the dialog may add after the frame's: what
			// the file carries that the reader should know about, and when it
			// was made. The warning went missing when the dialog was
			// localized (the variable was kept and its use was not), and the
			// date sentence went with it. The separating space belongs here,
			// not to the copy: every catalog is a whole sentence of its own.
			// `.trim()` guards a translation that padded itself anyway.
			const sentences = [
				t("settings.general.backupFrame", {parts: parts.join(", "), file: name}),
			];

			if (hasPasswords(backup)) {
				sentences.push(t("settings.general.backupPasswords"));
			}

			const exported = exportedOn(backup);

			if (exported) {
				sentences.push(t("settings.general.backupExported", {date: exported}));
			}

			return sentences.map((sentence) => sentence.trim()).join(" ");
		};

		const restore = (backup: SettingsBackup, name: string) => {
			eventbus.emit(
				"confirm-dialog",
				{
					title: t("settings.general.importTitle"),
					text: describe(backup, name),
					button: t("settings.general.importButton"),
				},
				(confirmed: boolean) => {
					if (!confirmed) {
						return;
					}

					// Nothing runs between the write and the reload, so no
					// in-memory state can overwrite the file's entries.
					// Measured against this deploy's defaults, as the
					// migration does (store-settings.ts `migrate`).
					try {
						applyBackup(backup, currentPlatform(), {
							...createState(),
							theme: store.state.serverConfiguration?.defaultTheme,
						});
					} catch (e) {
						// A full device: nothing was changed (settingsBackup.ts).
						error.value =
							e instanceof BackupStorageError
								? t("settings.general.importNoRoom")
								: t("settings.general.importFailed");
						return;
					}

					window.location.reload();
				}
			);
		};

		/** The reader-visible wording for a refused backup file: the Vue-free
		 * module carries stable codes, this is where they become copy. */
		const importErrorText = (code: BackupFormatErrorCode): string => {
			switch (code) {
				case "newer-version":
					return t("settings.general.importNewer");
				case "damaged":
					return t("settings.general.importDamaged");
				case "no-decompression":
					return t("settings.general.importNoDecompression");
				case "too-large":
					// No settings file comes near the cap: one that does is read
					// no further, as any file that cannot be read.
					return t("settings.general.importFailed");
				default:
					return t("settings.general.importNotSettings");
			}
		};

		const onFileChosen = async (event: Event) => {
			const input = event.target as HTMLInputElement;
			const file = input.files?.[0];
			input.value = ""; // so choosing the same file again fires change

			if (!file) {
				return;
			}

			busy.value = true;

			try {
				// Before it is read into memory (decodeBackup checks again, and
				// caps what a gzipped file inflates to).
				if (file.size > MAX_BACKUP_BYTES) {
					throw new BackupFormatError("too-large");
				}

				const backup = await decodeBackup(new Uint8Array(await file.arrayBuffer()));
				restore(backup, file.name);
			} catch (e) {
				error.value =
					e instanceof BackupFormatError
						? importErrorText(e.code)
						: t("settings.general.importFailed");
			} finally {
				busy.value = false;
			}
		};

		return {
			t,
			includePasswordsHelp,
			fileAriaLabel,
			includePasswords,
			busy,
			error,
			fileInput,
			fileExtension: FILE_EXTENSION,
			download,
			pickFile,
			onFileChosen,
		};
	},
});
</script>
