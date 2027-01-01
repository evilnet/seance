<template>
	<div
		id="upload-preview-overlay"
		class="screen-overlay dialog-overlay"
		:class="{opened: request !== null}"
		:data-escape-close="request !== null ? 'upload-preview' : null"
		@transitionend.self="onOverlayShown"
	>
		<div
			v-if="request !== null"
			id="upload-preview"
			class="dialog"
			role="dialog"
			aria-modal="true"
			aria-labelledby="upload-preview-title"
		>
			<div class="dialog-body">
				<div id="upload-preview-title" class="dialog-title">{{ title }}</div>
				<p class="upload-preview-hint">
					{{ t("upload.confirmHint") }}
				</p>
				<ul class="upload-preview-list">
					<li
						v-for="item in items"
						:key="item.key"
						:class="['upload-preview-item', 'kind-' + item.kind]"
						:data-plan="item.plan"
					>
						<div class="upload-preview-media">
							<img
								v-if="item.kind === 'image' && item.url"
								:src="item.url"
								alt=""
								decoding="async"
								@load="onImageLoad(item, $event)"
								@error="onImageError(item)"
							/>
							<video
								v-else-if="item.kind === 'video' && item.url"
								:src="item.url"
								muted
								controls
								playsinline
								preload="metadata"
								@error="item.kind = 'file'"
							></video>
							<audio
								v-else-if="item.kind === 'audio' && item.url"
								:src="item.url"
								controls
								preload="metadata"
								@error="item.kind = 'file'"
							></audio>
							<span v-else class="upload-preview-badge" aria-hidden="true">
								{{ extensionOf(item.file) }}
							</span>
						</div>
						<div class="upload-preview-meta">
							<span class="upload-preview-name" :title="item.file.name">
								{{ item.file.name }}
							</span>
							<span class="upload-preview-details"
								><bdi>{{ details(item) }}</bdi></span
							>
							<span
								v-if="noteFor(item)"
								:class="['upload-preview-note', 'plan-' + item.plan]"
							>
								{{ noteFor(item) }}
							</span>
						</div>
						<button
							type="button"
							class="upload-preview-remove"
							:aria-label="removeLabel(item.file.name)"
							:title="removeTitle"
							@click="remove(item)"
						>
							✕
						</button>
					</li>
				</ul>
			</div>
			<div class="dialog-actions">
				<button type="button" class="btn btn-cancel" @click="close(false)">
					{{ t("upload.cancel") }}
				</button>
				<button
					id="upload-preview-confirm"
					ref="confirmButton"
					type="button"
					class="btn btn-confirm"
					@click="close(true)"
				>
					{{ confirmText }}
				</button>
			</div>
		</div>
	</div>
</template>

<style>
#upload-preview {
	width: min(40rem, 100%);
}

#upload-preview .upload-preview-hint {
	margin: 0 0 0.75rem;
	color: var(--body-color-muted);
}

/* One card, a row for each file. */
#upload-preview .upload-preview-list {
	list-style: none;
	margin: 0;
	padding: 0;
	border: 1px solid color-mix(in oklab, var(--body-color) 11%, transparent);
	border-radius: 0.75rem;
	overflow: hidden;
}

#upload-preview .upload-preview-item {
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	gap: 0.75rem;
	align-items: center;
	padding: 0.5rem 0.25rem 0.5rem 0.75rem;
	background: color-mix(in oklab, var(--body-color) 4%, transparent);
}

[dir="rtl"] #upload-preview .upload-preview-item {
	padding: 0.5rem 0.75rem 0.5rem 0.25rem;
}

#upload-preview .upload-preview-item + .upload-preview-item {
	border-top: 1px solid color-mix(in oklab, var(--body-color) 11%, transparent);
}

/* A file with nothing to show is a small tile; a picture, a video or a sound
   is what the question is about, so it keeps a real preview. */
#upload-preview .upload-preview-media {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 2.75rem;
	min-height: 2.75rem;
	border-radius: 0.5rem;
	overflow: hidden;
	background: color-mix(in oklab, var(--body-color) 9%, transparent);
}

#upload-preview .upload-preview-item:not(.kind-file) .upload-preview-media {
	width: 12.5rem;
	max-height: 15rem;
}

#upload-preview .upload-preview-media img,
#upload-preview .upload-preview-media video {
	display: block;
	max-width: 100%;
	max-height: 15rem;
	object-fit: contain;
}

#upload-preview .upload-preview-media audio {
	width: 100%;
}

#upload-preview .upload-preview-badge {
	max-width: 100%;
	overflow: hidden;
	color: var(--body-color-muted);
	font-weight: 600;
	font-size: 0.75rem;
}

#upload-preview .upload-preview-meta {
	display: flex;
	flex-direction: column;
	gap: 0.125rem;
	min-width: 0;
}

/* Whole, over as many lines as it takes: its end is the extension. */
#upload-preview .upload-preview-name {
	font-weight: 600;
	overflow-wrap: anywhere;
}

#upload-preview .upload-preview-details,
#upload-preview .upload-preview-note {
	font-size: 0.875rem;
	color: var(--body-color-muted);
}

#upload-preview .upload-preview-remove {
	width: 2.75rem;
	height: 2.75rem;
	padding: 0;
	border: 0;
	border-radius: 0.5rem;
	background: transparent;
	color: var(--body-color-muted);
	font-size: 1rem;
	cursor: pointer;
}

#upload-preview .upload-preview-remove:is(:hover, :focus-visible) {
	background: color-mix(in oklab, var(--body-color) 9%, transparent);
	color: var(--body-color);
}

/* The biggest text sizes on a phone: the name needs the tile's room. */
@container viewport (max-width: 16rem) {
	#upload-preview .kind-file .upload-preview-media {
		display: none;
	}

	#upload-preview .upload-preview-item.kind-file {
		grid-template-columns: minmax(0, 1fr) auto;
	}
}

@media (max-width: 480px) {
	#upload-preview .upload-preview-item:not(.kind-file) {
		grid-template-columns: minmax(0, 1fr) auto;
	}

	#upload-preview .upload-preview-item:not(.kind-file) .upload-preview-media {
		grid-column: 1 / -1;
		width: auto;
		margin-inline-end: 0.5rem;
		max-height: 12.5rem;
	}
}
</style>

<script lang="ts">
import {defineComponent, nextTick, onMounted, onUnmounted, computed, ref} from "vue";
import eventbus from "../js/eventbus";
import {useI18n} from "../js/i18n";
import {useStore} from "../js/store";
import friendlysize from "../js/helpers/friendlysize";
import {hasVirtualKeyboard} from "../js/helpers/device";
import {MetadataPlan, UploadConfirmRequest, metadataPlan} from "../js/upload";

// The "is this really the file you meant?" step of a file upload. Every way
// of starting one (a drop, a paste, the paperclip) goes through
// `Uploader.triggerUpload`, whose host emits `upload:confirm` with the files
// that passed the size and type checks; this dialog shows them — an image
// straight from an object URL (so an animated one animates), a muted video,
// an audio control, or a badge with the extension — lets the user drop any of
// them, and answers with the ones to send. An empty answer cancels the lot.
//
// A photo the canvas can re-encode always loses its location and camera
// details, with no switch: nobody wants them on the filehost. An image the
// canvas would not touch says why in a note of its own (an animation is sent
// whole).

type PreviewKind = "image" | "video" | "audio" | "file";

interface PreviewItem {
	key: number;
	file: File;
	kind: PreviewKind;
	/** Object URL for the media element; `null` for a plain file. */
	url: string | null;
	width: number;
	height: number;
	/** Filled in asynchronously; `null` until known. */
	plan: MetadataPlan | null;
}

const noteForPlan = (
	t: (key: string, vars?: Record<string, unknown>) => string,
	plan: MetadataPlan
): string =>
	({
		// Every photo the canvas can redraw loses its location and camera
		// details without a word: nobody wants them on the filehost.
		strip: "",
		animated: t("upload.noteAnimated"),
		unsupported: t("upload.noteUnsupported"),
		"not-image": "",
	}[plan]);

function kindOf(file: File): PreviewKind {
	const type = file.type.toLowerCase();

	if (type.startsWith("image/")) {
		return "image";
	}

	if (type.startsWith("video/")) {
		return "video";
	}

	if (type.startsWith("audio/")) {
		return "audio";
	}

	return "file";
}

export default defineComponent({
	name: "UploadPreview",
	setup() {
		const store = useStore();
		const {t, tCount} = useI18n();
		const request = ref<UploadConfirmRequest | null>(null);
		const items = ref<PreviewItem[]>([]);
		const confirmButton = ref<HTMLButtonElement>();
		let nextKey = 1;

		// The dialog's title and confirmation button, reactive to the file count.
		const titleText = computed(() =>
			items.value.length > 1 ? t("upload.confirmTitleMany") : t("upload.confirmTitleOne")
		);
		const confirmText = computed(() =>
			items.value.length > 1
				? tCount("upload.confirmCount", items.value.length)
				: t("upload.confirmOne")
		);
		const removeLabel = (name: string) => t("upload.removeOne", {name});
		const removeTitle = computed(() => t("upload.removeTitle"));

		const revoke = (item: PreviewItem) => {
			if (item.url) {
				URL.revokeObjectURL(item.url);
				item.url = null;
			}
		};

		const close = (confirmed: boolean) => {
			const current = request.value;

			if (!current) {
				return;
			}

			const files = confirmed ? items.value.map((item) => item.file) : [];

			items.value.forEach(revoke);
			items.value = [];
			request.value = null;

			current.resolve(files);

			// Back to the message input, where the URL is about to land —
			// unless that would pop a touch device's on-screen keyboard.
			if (!hasVirtualKeyboard()) {
				document.getElementById("input")?.focus();
			}
		};

		/**
		 * Focus the Upload button so Enter confirms. The overlay fades in with
		 * a `visibility` transition, and a hidden element cannot take focus,
		 * so this runs both right after the render (browsers without the
		 * transition) and when the fade has ended.
		 */
		const focusConfirm = () => {
			if (request.value) {
				confirmButton.value?.focus();
			}
		};

		const onOverlayShown = (event: TransitionEvent) => {
			if (event.propertyName === "opacity") {
				focusConfirm();
			}
		};

		const open = (incoming: UploadConfirmRequest) => {
			// The uploader serialises requests, so a second one cannot arrive
			// while this is open; if it ever did, answering the first with
			// nothing is the safe outcome.
			if (request.value) {
				close(false);
			}

			incoming.claimed = true;
			request.value = incoming;

			items.value = incoming.files.map((file) => {
				const kind = kindOf(file);

				return {
					key: nextKey++,
					file,
					kind,
					url: kind === "file" ? null : URL.createObjectURL(file),
					width: 0,
					height: 0,
					plan: null,
				};
			});

			// Through the reactive array, not the objects above: a write to a
			// raw object never re-renders, and the plan lands after the fact.
			for (const item of items.value) {
				void metadataPlan(item.file).then((plan) => {
					item.plan ??= plan;
				});
			}

			void nextTick(focusConfirm);
		};

		const remove = (item: PreviewItem) => {
			revoke(item);
			items.value = items.value.filter((other) => other !== item);

			if (items.value.length === 0) {
				close(false);
			}
		};

		const onImageLoad = (item: PreviewItem, event: Event) => {
			const img = event.target as HTMLImageElement;
			item.width = img.naturalWidth;
			item.height = img.naturalHeight;
		};

		/** What this browser cannot show it cannot redraw either (a HEIC in Chrome). */
		const onImageError = (item: PreviewItem) => {
			item.kind = "file";
			item.plan = "unsupported";
		};

		const extensionOf = (file: File) => {
			const dot = file.name.lastIndexOf(".");
			const extension = dot > 0 ? file.name.slice(dot + 1) : "";

			return (extension || file.type.split("/")[1] || "file").toUpperCase().slice(0, 6);
		};

		const details = (item: PreviewItem) => {
			const parts = [friendlysize(item.file.size)];

			if (item.width && item.height) {
				parts.push(`${item.width}×${item.height}`);
			}

			if (item.file.type) {
				parts.push(item.file.type);
			}

			return parts.join(" · ");
		};

		const noteFor = (item: PreviewItem) => (item.plan ? noteForPlan(t, item.plan) : "");

		const onEscape = (layer: string | null) => {
			if (layer === "upload-preview") {
				close(false);
			}
		};

		onMounted(() => {
			eventbus.on("upload:confirm", open);
			eventbus.on("escapekey", onEscape);
		});

		onUnmounted(() => {
			eventbus.off("upload:confirm", open);
			eventbus.off("escapekey", onEscape);
			close(false);
		});

		return {
			request,
			items,
			title: titleText,
			confirmText,
			removeLabel,
			removeTitle,
			confirmButton,
			close,
			remove,
			onOverlayShown,
			onImageLoad,
			onImageError,
			extensionOf,
			details,
			noteFor,
			t,
		};
	},
});
</script>
