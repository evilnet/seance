<template>
	<div v-if="link.shown" ref="container" class="preview" dir="ltr">
		<div
			ref="content"
			:class="[
				'toggle-content',
				'toggle-type-' + link.type,
				{'media-revealed': revealed && link.sourceLoaded},
			]"
		>
			<!-- The veil: what stands in for the media until the reader asks
			for it. It has a fixed height so scrollback does not jump, and it
			doubles as the loading and error state once revealed. -->
			<div
				v-if="!revealed || !link.sourceLoaded"
				:class="['media-veil', {loading: revealed, failed}]"
			>
				<button
					type="button"
					class="media-veil-main"
					:aria-label="veilLabel"
					:disabled="revealed"
					@click="reveal"
				>
					<span class="media-veil-icon" :data-kind="link.type" aria-hidden="true"></span>
					<span class="media-veil-text">
						<span class="media-veil-title">{{ veilTitle }}</span>
						<span class="media-veil-hint">{{ veilHint }}</span>
					</span>
				</button>
				<button
					v-if="hasScopes"
					type="button"
					class="media-veil-trust"
					:title="trustTitle"
					aria-haspopup="menu"
					@click="openTrustMenu"
				>
					{{
						trustedKinds.length > 0
							? t("link.trustButtonShown")
							: t("link.trustButtonShow")
					}}
					<span class="media-veil-caret" aria-hidden="true"></span>
				</button>
			</div>
			<!-- Hover is the whole message row's (`rowHovered`), and the
			frame's as well, not the image's: the preview's tools float over
			the image, and pointing at them must not stop it. -->
			<div
				v-if="revealed"
				v-show="link.sourceLoaded"
				class="media-frame"
				@mouseenter="hovered = true"
				@mouseleave="hovered = false"
			>
				<template v-if="link.type === 'image'">
					<!-- A button, not a link: a link-redirecting extension (Open in
					Firefox and the like) catches clicks on <a href> before the
					page's handler can cancel them, so a link here opened the image
					elsewhere instead of the viewer. The ↗ tool is the link out. -->
					<button
						type="button"
						class="toggle-thumbnail"
						:data-url="link.link"
						:aria-label="viewAria"
						@click="onThumbnailClick"
					>
						<!-- An animation plays once, then this still of it stands in
						until the pointer is over it (or it is the newest message):
						see `shouldPlay`. Drawing a cross-origin image taints the
						canvas, which only forbids reading it back; it shows. -->
						<canvas
							v-show="frozen"
							ref="still"
							class="media-still"
							aria-hidden="true"
						/>
						<!-- No loading="lazy" here: v-show hides the element until it
						has loaded, and a lazy image with no box never becomes
						eligible to load, so @load would never fire. -->
						<img
							v-show="link.sourceLoaded && !frozen"
							ref="image"
							:src="link.thumb"
							decoding="async"
							alt=""
							@load="onPreviewReady"
							@error="onPreviewError"
							@abort="onPreviewError"
						/>
					</button>
				</template>
				<!-- Shown on `loadedmetadata`, not `canplay`: iOS Safari does not
				fire `canplay` for `preload="metadata"` until playback starts, so a
				video gated on it never appeared there.
				Media elements with <source> children fire `error` on the
				last <source>, not on themselves, hence the listener on both. -->
				<template v-else-if="link.type === 'video'">
					<video
						v-show="link.sourceLoaded"
						preload="metadata"
						controls
						playsinline
						@loadedmetadata="onPreviewReady"
						@error="onPreviewError"
					>
						<source :src="link.media" :type="link.mediaType" @error="onPreviewError" />
					</video>
				</template>
				<template v-else-if="link.type === 'audio'">
					<audio
						v-show="link.sourceLoaded"
						controls
						preload="metadata"
						@loadedmetadata="onPreviewReady"
						@error="onPreviewError"
					>
						<source :src="link.media" :type="link.mediaType" @error="onPreviewError" />
					</audio>
				</template>
				<div class="media-tools" role="group" :aria-label="previewActionsAria">
					<button
						type="button"
						class="media-tool media-tool-hide"
						:title="hideAria"
						:aria-label="hideAria"
						@click="hide"
					></button>
					<button
						v-if="hasScopes"
						type="button"
						:class="[
							'media-tool',
							'media-tool-trust',
							{active: trustedKinds.length > 0},
						]"
						:title="trustTitle"
						:aria-label="trustTitle"
						aria-haspopup="menu"
						@click="openTrustMenu"
					></button>
					<a
						class="media-tool media-tool-open"
						:href="link.link"
						target="_blank"
						rel="noopener"
						:title="openAria"
						:aria-label="openAria"
					></a>
				</div>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
import {computed, defineComponent, inject, nextTick, onUnmounted, PropType, ref, watch} from "vue";
import {onBeforeRouteUpdate} from "vue-router";
import {useI18n} from "../js/i18n";
import {useStore} from "../js/store";
import eventbus from "../js/eventbus";
import type {ClientChan, ClientLinkPreview} from "../js/types";
import {
	isPreviewRevealed,
	mediaFileName,
	mediaHost,
	trustedScopesOf,
} from "../js/helpers/mediaTrust";
import {mediaScopesOf, mediaTrustMenu} from "../js/helpers/mediaTrustMenu";
import {imageCache} from "../js/helpers/imageCache";
import {FALLBACK_PLAY_MS, probePlay} from "../js/helpers/playProbe";
import {onSystemAccessibility, systemAccessibility} from "../js/helpers/systemAccessibility";
import {imageViewerKey} from "./App.vue";

/** Extensions an image preview may animate in: GIF and WebP usually do, PNG (APNG) and AVIF rarely. */
const ANIMATABLE = /\.(gif|webp|png|apng|avif)$/i;
const USUALLY_ANIMATED = /\.(gif|webp)$/i;
/** Bounds on a measured play: a 0-frame oddity, a 10-minute GIF. */
const MIN_PLAY_MS = 1000;
const MAX_PLAY_MS = 60000;

function pathOf(url: string): string {
	try {
		return new URL(url).pathname;
	} catch {
		return url.split(/[?#]/)[0];
	}
}

// Renders one preview built by `client/js/helpers/mediaPreview.ts`. Only
// direct media (image/video/audio) is supported: there is no server to fetch
// page metadata, so the old "link" (title/description/favicon), "loading" and
// "error" preview types no longer exist. The CSS classes (`preview`,
// `toggle-content`, `toggle-type-*`, `toggle-thumbnail`) are unchanged so
// themes keep working.
//
// Media is click-to-reveal by default (`mediaReveal` setting): nothing is
// fetched from the media host until the reader chooses to see it, once for
// this preview or always for its host, its channel or its sender's account
// (`helpers/mediaTrust.ts`, menu in `helpers/mediaTrustMenu.ts`). Revealed
// media carries a small toolbar to hide it again or change that trust.

export default defineComponent({
	name: "LinkPreview",
	props: {
		link: {
			type: Object as PropType<ClientLinkPreview>,
			required: true,
		},
		keepScrollPosition: {
			type: Function as PropType<() => void>,
			required: true,
		},
		channel: {type: Object as PropType<ClientChan>, required: true},
	},
	setup(props) {
		const store = useStore();
		const {t} = useI18n();
		const previewActionsAria = computed(() => t("link.previewActions"));
		const hideAria = computed(() => t("link.hide"));
		const openAria = computed(() => t("link.openNewTab"));
		const viewAria = computed(() => t("link.viewImage"));
		const imageViewer = inject(imageViewerKey);

		onBeforeRouteUpdate(() => {
			// cancel the navigation if the user is trying to close the image viewer
			if (imageViewer?.value?.link) {
				imageViewer.value.closeViewer();
				return false;
			}
		});

		const content = ref<HTMLDivElement | null>(null);
		const container = ref<HTMLDivElement | null>(null);
		const failed = ref(false);

		const host = computed(() => mediaHost(props.link.link));
		const fileName = computed(() => mediaFileName(props.link.link));
		const hasScopes = computed(() => mediaScopesOf(props.link).length > 0);
		const trustedKinds = computed(() => trustedScopesOf(props.link));
		const revealed = computed(() =>
			isPreviewRevealed(props.link, store.state.settings.mediaReveal === "always")
		);

		// The media kind as a word for the veil's sentences; unknown types
		// fall back to the generic "media".
		const kind = computed(() => {
			switch (props.link.type) {
				case "image":
					return t("link.kindImage");
				case "video":
					return t("link.kindVideo");
				case "audio":
					return t("link.kindAudio");
				default:
					return t("link.kindMedia");
			}
		});
		const veilTitle = computed(() => {
			if (failed.value) {
				return t("link.cannotLoad", {kind: kind.value});
			}

			if (revealed.value) {
				return t("link.loadingKind", {kind: kind.value});
			}

			const noun = kind.value.charAt(0).toUpperCase() + kind.value.slice(1);
			return host.value ? t("link.fromHost", {Kind: noun, host: host.value}) : noun;
		});
		const veilHint = computed(() => {
			if (failed.value) {
				return t("link.tryAgain");
			}

			if (revealed.value) {
				return fileName.value;
			}

			// One phrase with the file name in it, not a translated tail glued
			// to a runtime value: where the separator goes is the language's
			// business, and the old suffix key lost its leading space in every
			// filled catalog, which ran the two together.
			return fileName.value
				? t("link.clickToShowFile", {file: fileName.value})
				: t("link.clickToShow");
		});
		const veilLabel = computed(() =>
			host.value
				? t("link.showKindFromHost", {kind: kind.value, host: host.value})
				: t("link.showKind", {kind: kind.value})
		);
		const trustTitle = computed(() => {
			const shown = mediaScopesOf(props.link)
				.filter((s) => trustedKinds.value.includes(s.kind))
				.map((s) => s.label);

			return shown.length > 0
				? t("link.trustTitleShown", {scopes: shown.join(", ")})
				: t("link.trustTitleEmpty");
		});

		// ---- An animation plays once, then holds still ----------------
		// It plays on while the pointer is over its message — anywhere on
		// the row, the text and the nick included, not only the image — and
		// keeps looping while its message is the newest in the conversation;
		// the image viewer always animates. With reduced motion asked for, it
		// only ever plays under the pointer.
		const image = ref<HTMLImageElement | null>(null);
		const still = ref<HTMLCanvasElement | null>(null);
		const hovered = ref(false);
		// The row is Message.vue's; listening on it here keeps a hover from
		// re-rendering the row. The preview's root comes and goes with
		// `link.shown`, so the listeners follow the element.
		const rowHovered = ref(false);
		let row: HTMLElement | null = null;
		const onRowEnter = () => {
			rowHovered.value = true;
		};
		const onRowLeave = () => {
			rowHovered.value = false;
		};
		const unbindRow = () => {
			row?.removeEventListener("mouseenter", onRowEnter);
			row?.removeEventListener("mouseleave", onRowLeave);
			row = null;
			rowHovered.value = false;
		};
		watch(
			container,
			(el) => {
				unbindRow();
				row = el?.closest<HTMLElement>(".msg") ?? null;

				if (row) {
					row.addEventListener("mouseenter", onRowEnter);
					row.addEventListener("mouseleave", onRowLeave);
					rowHovered.value = row.matches(":hover");
				}
			},
			{flush: "post"}
		);
		/** This mount has shown its media: `onPreviewReady` ran. */
		let ready = false;
		let unmounted = false;
		/** The file animates (or is presumed to): it has a still to hold. */
		const animates = ref(false);
		const playedOnce = ref(false);
		const frozen = ref(false);
		let playTimer: ReturnType<typeof setTimeout> | null = null;
		// The system's Reduce Motion, live (helpers/systemAccessibility.ts).
		const reducedMotion = ref(systemAccessibility().reduceMotion);
		const stopFollowingMotion = onSystemAccessibility((state) => {
			reducedMotion.value = state.reduceMotion;
		});

		const isNewest = computed(() => {
			const rows = props.channel.past?.rows ?? props.channel.messages;
			const last = rows[rows.length - 1];
			return last?.previews?.some((p) => p.link === props.link.link) ?? false;
		});
		const shouldPlay = computed(
			() =>
				!animates.value ||
				hovered.value ||
				rowHovered.value ||
				(!reducedMotion.value && (isNewest.value || !playedOnce.value))
		);

		/** Hold the frame on screen now, in the box the image has. */
		const freeze = () => {
			const img = image.value;
			const canvas = still.value;

			if (!img || !canvas || frozen.value || !props.link.sourceLoaded) {
				return;
			}

			const box = img.getBoundingClientRect();

			if (box.width === 0 || box.height === 0) {
				return;
			}

			const scale = window.devicePixelRatio || 1;
			canvas.width = Math.round(box.width * scale);
			canvas.height = Math.round(box.height * scale);
			// Height follows from the width attributes' ratio (style.css).
			canvas.style.width = `${box.width}px`;
			canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
			frozen.value = true;
		};

		watch(shouldPlay, (play) => {
			if (play) {
				frozen.value = false;
			} else {
				freeze();
			}
		});

		const clearPlay = () => {
			if (playTimer !== null) {
				clearTimeout(playTimer);
				playTimer = null;
			}
		};

		/** The image is on screen: learn whether it animates and for how long one play is. */
		const watchPlayback = async () => {
			clearPlay();
			animates.value = false;
			playedOnce.value = false;
			frozen.value = false;

			if (props.link.type !== "image") {
				return;
			}

			// Hold on to the picture past this row's unmount, or opening
			// another conversation and coming back downloads it again
			// (helpers/imageCache.ts).
			const url = props.link.thumb;
			const path = pathOf(url);
			const size = image.value && {
				naturalWidth: image.value.naturalWidth,
				naturalHeight: image.value.naturalHeight,
			};
			// Not for a row gone or hidden while the file was read: its line
			// may have been trimmed meanwhile, and nothing would forget it.
			const keep = () => {
				if (size && !failed.value && ready && !unmounted && revealed.value) {
					imageCache.keep(url, size);
				}
			};

			if (!ANIMATABLE.test(path)) {
				keep();
				return;
			}

			// Reduced motion: hold the first frame from the start, not from
			// whenever the file has been read.
			if (reducedMotion.value && USUALLY_ANIMATED.test(path)) {
				animates.value = true;
				await nextTick();
				freeze();
			}

			// Read once per picture: a return to this conversation finds the
			// timing beside the kept picture, also when the read failed,
			// which a host without CORS always does. The picture is kept
			// after the read, not before: where the read is the page's own
			// (helpers/playProbe.ts) it takes the picture out of the
			// browser's memory, and a copy made before it is lost with it.
			const started = Date.now();
			const known = imageCache.playOf(url);
			const probed = known ? known.timing : await probePlay(url);

			keep();

			if (!known) {
				imageCache.setPlay(url, probed);
			}

			if (probed === null) {
				animates.value = false; // a still after all
				return;
			}

			const playMs =
				probed === undefined && USUALLY_ANIMATED.test(path) ? FALLBACK_PLAY_MS : probed;

			if (!props.link.sourceLoaded || playMs === null || playMs === undefined) {
				animates.value = false;
				return;
			}

			animates.value = true;
			const left =
				Math.min(MAX_PLAY_MS, Math.max(MIN_PLAY_MS, playMs)) - (Date.now() - started);
			playTimer = setTimeout(() => {
				playTimer = null;
				playedOnce.value = true;
			}, Math.max(0, left));

			// Reduced motion: hold the first frame from the start.
			if (!shouldPlay.value) {
				await nextTick();
				freeze();
			}
		};

		const onPreviewReady = () => {
			// Shown already, from a picture the page kept (below): its load
			// event still comes.
			if (ready) {
				return;
			}

			ready = true;
			failed.value = false;
			props.link.sourceLoaded = true;

			props.keepScrollPosition();

			if (props.link.type === "image") {
				void watchPlayback();
			}
		};

		// A picture the page kept is complete the moment its <img> exists:
		// the row is built with it showing, never with "Loading image…" in
		// its place until the load event arrives.
		if (props.link.type === "image" && revealed.value && imageCache.has(props.link.thumb)) {
			props.link.sourceLoaded = true;
		}

		watch(
			image,
			(el) => {
				// The media went with the row mounted (collapsed, its scope no
				// longer trusted): what was shown and held starts over with
				// the element that comes back.
				if (!el) {
					if (ready) {
						ready = false;
						clearPlay();
						frozen.value = false;
					}

					return;
				}

				if (ready) {
					return;
				}

				if (el.complete && el.naturalWidth > 0) {
					onPreviewReady();
				} else if (props.link.sourceLoaded) {
					// The browser let it go all the same: load it as new.
					props.link.sourceLoaded = false;
					imageCache.forget(props.link.thumb);
				}
			},
			{flush: "post"}
		);

		const onPreviewError = () => {
			ready = false;
			// The browser could not load or decode the media: fall back to the
			// veil in its error state (the link itself is still in the text)
			// and stop a trusted scope from retrying on every re-render.
			props.link.sourceLoaded = false;
			props.link.revealed = false;
			failed.value = true;

			if (props.link.type === "image") {
				imageCache.forget(props.link.thumb);
			}
		};

		const reveal = () => {
			failed.value = false;
			props.link.revealed = true;
		};

		const hide = () => {
			ready = false;

			if (props.link.type === "image") {
				imageCache.forget(props.link.thumb);
			}

			clearPlay();
			animates.value = false;
			frozen.value = false;
			props.link.revealed = false;
			props.link.sourceLoaded = false;
			props.keepScrollPosition();
		};

		const onTrustChange = (_kind: string, trusted: boolean) => {
			if (trusted) {
				// Trusting from a hidden preview means "and show this one too".
				if (props.link.revealed === false) {
					failed.value = false;
					props.link.revealed = undefined;
				}
			} else if (revealed.value && props.link.revealed !== true) {
				// Whatever is on screen stays on screen: the reader already saw
				// it, and this is about what happens next time.
				props.link.revealed = true;
			}
		};

		const openTrustMenu = (event: MouseEvent) => {
			const items = mediaTrustMenu(props.link, onTrustChange);

			if (items.length === 0) {
				return;
			}

			// The context menu positions itself at the pointer; a keyboard
			// activation has no pointer, so anchor it under the button.
			let at = event;

			if (event.clientX === 0 && event.clientY === 0) {
				const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
				at = new MouseEvent("click", {
					clientX: rect.left,
					clientY: rect.bottom,
					bubbles: false,
				});
			}

			eventbus.emit("contextmenu:items", {event: at, items});
		};

		const onThumbnailClick = () => {
			if (!imageViewer?.value) {
				return;
			}

			imageViewer.value.channel = props.channel;
			imageViewer.value.link = props.link;
		};

		const updateShownState = () => {
			// User has manually toggled the preview, do not apply default
			if (props.link.shown !== null && props.link.shown !== undefined) {
				return;
			}

			props.link.shown = store.state.settings.media;
		};

		updateShownState();

		watch(
			() => props.link.type,
			() => {
				updateShownState();
			}
		);

		onUnmounted(() => {
			unmounted = true;
			stopFollowingMotion();
			clearPlay();
			unbindRow();
			// Let this preview go through load/loadedmetadata events again,
			// Otherwise the browser can cause a resize on video elements
			props.link.sourceLoaded = false;
		});

		return {
			t,
			previewActionsAria,
			hideAria,
			openAria,
			viewAria,
			content,
			container,
			failed,
			host,
			hasScopes,
			trustedKinds,
			revealed,
			veilTitle,
			veilHint,
			veilLabel,
			trustTitle,
			onPreviewReady,
			onPreviewError,
			image,
			still,
			hovered,
			frozen,
			reveal,
			hide,
			openTrustMenu,
			onThumbnailClick,
		};
	},
});
</script>
