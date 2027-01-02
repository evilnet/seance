<template>
	<div
		:id="'msg-' + message.id"
		:class="[
			'msg',
			{
				self: message.self,
				highlight: (message.highlight && store.state.settings.highlightMessages) || focused,
				pending: message.pending,
				'previous-source': isPreviousSource,
				'has-actions': canAct,
				'actions-open': actionsOpen,
				translated,
				'select-armed': actionsOpen && selectArmed,
			},
		]"
		:data-type="serverNotice ? undefined : message.type"
		:data-command="message.command"
		:data-from="message.from && message.from.nick"
		:data-live="live"
		@touchstart.passive="onTouchStart"
		@touchmove.passive="onTouchMove"
		@touchend="onTouchEnd"
		@touchcancel="onTouchEnd"
		@contextmenu="onContextMenu"
		@click="onClick"
	>
		<span
			aria-hidden="true"
			:aria-label="messageTimeLocale"
			class="time tooltipped tooltipped-e"
			>{{ `${messageTime}&#32;` }}
		</span>
		<template v-if="message.type === 'unhandled'">
			<span class="from">[{{ message.command }}]</span>
			<!-- One interpolation, single-space joined: the content is
			     `white-space: pre-wrap` (server-formatted /map, /stats…), so
			     any decorative space here would render. -->
			<span class="content">{{ message.params!.join(" ") }}</span>
		</template>
		<template v-else-if="noticeInfo">
			<!-- A server notice or WALLOPS and its badge (Oper/NoticeBadge.vue).
			     Where the look keeps a sender column, the badge stands there,
			     before the separator; Messenger and Workspace have none, so it
			     follows the words, which then start where every other server
			     line's do. -->
			<span v-if="!badgeFollows" class="from"
				><NoticeBadge :info="noticeInfo" :type="noticeType" :network="network"
			/></span>
			<component :is="messageComponent" :network="network" :message="message"
				><NoticeBadge
					v-if="badgeFollows"
					:info="noticeInfo"
					:type="noticeType"
					:network="network"
			/></component>
		</template>
		<template v-else-if="isAction()">
			<span class="from"><span class="only-copy" aria-hidden="true">***&nbsp;</span></span>
			<component :is="messageComponent" :network="network" :message="message" />
		</template>
		<template v-else-if="message.type === 'action'">
			<!-- An action is a user's line too: their avatar stands in the row's
			     `.from`, beside the action's icon (the nick is in the text),
			     outside the text's clip, so a layout can hang it into the gutter
			     as it does a message's. A click on it opens the user card. The
			     action's mask then follows it (`.action-mark`, style.css), so the
			     avatar stands first, in line with a message's. -->
			<span class="from"
				><Avatar
					v-if="showAvatar"
					:uuid="network.uuid"
					:nick="message.from!.nick!"
					:account="message.fromAccount"
					:self="message.self"
					@click="openAvatarCard"
				/><span v-if="showAvatar" class="action-mark" aria-hidden="true" /><span
					class="only-copy"
					>*&nbsp;</span
				></span
			>
			<span class="content" dir="auto">
				<button
					v-if="message.replyTo"
					type="button"
					ref="quoteButton"
					class="msg-reply-quote"
					:class="{unknown: !quote}"
					:aria-label="quoteLabel"
					:title="quote ? quotePlain : undefined"
					@click="jumpToParent"
				>
					<ReplyElbow class="msg-reply-arrow" />
					<template v-if="quote"
						><span class="msg-reply-nick">{{ quote.nick }}</span
						>&#32;<span class="msg-reply-text"><QuotePreview :text="quote.text" /></span
					></template>
					<span v-else class="msg-reply-text">{{ t("message.replyUnknown") }}</span>
				</button>
				<StatusmsgMarker :group="message.statusmsgGroup" />
				<Username
					:user="message.from!"
					:network="network"
					:channel="channel"
					dir="auto"
				/>&#32;<TranslationFlip
					v-if="hasTranslationEntry"
					:message="message"
					@click="onFlipClick"
				/><button
					v-if="message.redacted && !revealed"
					type="button"
					class="msg-redacted"
					:aria-label="redactedRevealLabel"
					@click="revealed = true"
				>
					{{ redactedLabel }}</button
				><span
					v-else-if="message.redacted"
					class="msg-redacted-revealed"
					:title="redactedHideTitle"
					@click="hideRevealed"
					><ParsedMessage :message="message" />
					<span class="msg-redacted-note">{{ redactedLabel }}</span></span
				><span
					v-else-if="flippable"
					class="msg-flippable"
					:class="{'msg-translated': !!replaced}"
					:lang="replaced ? replaced.to : undefined"
					@click="onFlipClick"
					><ParsedMessage
						:message="message"
						:text="replaced ? replaced.text : undefined" /></span
				><ParsedMessage v-else :message="message" />
				<span
					v-if="message.editOf || message.editedAt"
					class="msg-edited"
					:title="editedTitle"
					>{{ t("message.editedBadge") }}</span
				>
				<span
					v-if="message.machineTranslated && !message.redacted"
					class="msg-machine-translated"
					:title="machineTranslatedTitle"
					>{{ t("message.machineTranslatedBadge") }}</span
				>
				<TranslationLine
					v-if="hasTranslationEntry && channel && (!message.redacted || revealed)"
					:message="message"
					:channel="channel"
					:network="network"
				/>
				<!-- A deleted message hides its previews with its text: the
				placeholder would otherwise sit above the very image it deleted.
				Revealing the text brings them back. -->
				<template v-if="!message.redacted || revealed">
					<LinkPreview
						v-for="preview in message.previews"
						:key="preview.link"
						:keep-scroll-position="keepScrollPosition!"
						:link="preview"
						:channel="channel!"
					/>
				</template>
				<MessageReactions :message="message" :channel="channel" :network="network" />
			</span>
		</template>
		<template v-else>
			<span v-if="message.type === 'message'" class="from">
				<template v-if="message.from && message.from.nick">
					<span class="only-copy" aria-hidden="true">&lt;</span>
					<Username
						:user="message.from!"
						:network="network"
						:channel="channel"
						:avatar-uuid="showAvatar ? network.uuid : undefined"
						:avatar-account="message.fromAccount"
						:avatar-self="message.self"
					/>
					<span class="only-copy" aria-hidden="true">&gt;&nbsp;</span>
				</template>
			</span>
			<span v-else-if="message.type === 'plugin'" class="from">
				<template v-if="message.from && message.from.nick">
					<span class="only-copy" aria-hidden="true">[</span>
					{{ message.from.nick }}
					<span class="only-copy" aria-hidden="true">]&nbsp;</span>
				</template>
			</span>
			<span v-else class="from">
				<template v-if="message.from && message.from.nick && !serverNotice">
					<span class="only-copy" aria-hidden="true">-</span>
					<!-- A notice's sender is labelled (style.css draws data-label before it). -->
					<Username
						:user="message.from!"
						:network="network"
						:channel="channel"
						:data-label="message.type === 'notice' ? noticeLabel : undefined"
						:avatar-uuid="showAvatar ? network.uuid : undefined"
						:avatar-account="message.fromAccount"
						:avatar-self="message.self"
					/>
					<span class="only-copy" aria-hidden="true">-&nbsp;</span>
				</template>
			</span>
			<span class="content" dir="auto">
				<span
					v-if="message.showInActive"
					:aria-label="shownInActiveLabel"
					class="msg-shown-in-active tooltipped tooltipped-e"
					><span></span
				></span>
				<button
					v-if="message.replyTo"
					type="button"
					ref="quoteButton"
					class="msg-reply-quote"
					:class="{unknown: !quote}"
					:aria-label="quoteLabel"
					:title="quote ? quotePlain : undefined"
					@click="jumpToParent"
				>
					<ReplyElbow class="msg-reply-arrow" />
					<template v-if="quote"
						><span class="msg-reply-nick">{{ quote.nick }}</span
						>&#32;<span class="msg-reply-text"><QuotePreview :text="quote.text" /></span
					></template>
					<span v-else class="msg-reply-text">{{ t("message.replyUnknown") }}</span>
				</button>
				<StatusmsgMarker :group="message.statusmsgGroup" />
				<TranslationFlip
					v-if="hasTranslationEntry"
					:message="message"
					@click="onFlipClick"
				/>
				<button
					v-if="message.redacted && !revealed"
					type="button"
					class="msg-redacted"
					:aria-label="redactedRevealLabel"
					@click="revealed = true"
				>
					{{ redactedLabel }}</button
				><span
					v-else-if="message.redacted"
					class="msg-redacted-revealed"
					:title="redactedHideTitle"
					@click="hideRevealed"
					><ParsedMessage :network="network" :message="message" />
					<span class="msg-redacted-note">{{ redactedLabel }}</span></span
				><span
					v-else-if="flippable"
					class="msg-flippable"
					:class="{'msg-translated': !!replaced}"
					:lang="replaced ? replaced.to : undefined"
					@click="onFlipClick"
					><ParsedMessage
						:network="network"
						:message="message"
						:text="replaced ? replaced.text : undefined" /></span
				><ParsedMessage v-else :network="network" :message="message" />
				<ServerOrigin v-if="serverOrigin" :server="serverOrigin" />
				<span
					v-if="message.editOf || message.editedAt"
					class="msg-edited"
					:title="editedTitle"
					>{{ t("message.editedBadge") }}</span
				>
				<span
					v-if="message.machineTranslated && !message.redacted"
					class="msg-machine-translated"
					:title="machineTranslatedTitle"
					>{{ t("message.machineTranslatedBadge") }}</span
				>
				<TranslationLine
					v-if="hasTranslationEntry && channel && (!message.redacted || revealed)"
					:message="message"
					:channel="channel"
					:network="network"
				/>
				<!-- A deleted message hides its previews with its text: the
				placeholder would otherwise sit above the very image it deleted.
				Revealing the text brings them back. -->
				<template v-if="!message.redacted || revealed">
					<LinkPreview
						v-for="preview in message.previews"
						:key="preview.link"
						:keep-scroll-position="keepScrollPosition!"
						:link="preview"
						:channel="channel!"
					/>
				</template>
				<MessageReactions :message="message" :channel="channel" :network="network" />
			</span>
		</template>
		<MessageActions
			v-if="canAct && channel"
			:message="message"
			:channel="channel"
			:network="network"
			@done="onActionDone"
		/>
	</div>
</template>

<script lang="ts">
import {computed, defineComponent, onMounted, onUnmounted, PropType, ref, watch} from "vue";
import {LIVE_HOLD_MS, liveRows, type LiveKind} from "../js/liveRows";

import Username from "./Username.vue";
import Avatar from "./Avatar.vue";
import LinkPreview from "./LinkPreview.vue";
import ParsedMessage from "./ParsedMessage.vue";
import MessageTypes from "./MessageTypes";
import StatusmsgMarker from "./StatusmsgMarker.vue";
import MessageActions from "./MessageActions.vue";
import MessageReactions from "./MessageReactions.vue";
import TranslationFlip from "./TranslationFlip.vue";
import TranslationLine from "./TranslationLine.vue";
import QuotePreview from "./QuotePreview.vue";
import ReplyElbow from "./ReplyElbow.vue";
import NoticeBadge from "./Oper/NoticeBadge.vue";
import ServerOrigin from "./Oper/ServerOrigin.vue";
import type {SnoticeInfo} from "../../shared/types/oper";
import {replyQuote} from "../js/helpers/messageUpdates";
import {readingLanguage, showOriginal} from "../js/translate/reader";
import {languageName} from "../js/translate/languages";
import socket from "../js/socket";
import eventbus from "../js/eventbus";
import {quoteLayout, toPlainText} from "../js/helpers/ircmessageparser/layout";
import {MessageType} from "../../shared/types/msg";
import {ChanType} from "../../shared/types/chan";

import type {ClientChan, ClientMessage, ClientNetwork} from "../js/types";
import {useStore} from "../js/store";
import {messageLayoutShown} from "../js/settings";
import {isTouchInput} from "../js/helpers/inputModality";
import {formatDateTime, formatTime} from "../js/i18n/dates";
import {useI18n} from "../js/i18n";
import {selectionActive} from "../js/helpers/touchSelection";
import {nudge} from "../js/helpers/haptics";
import {revealMessage} from "../js/helpers/jumpToMessage";
import {watchInView} from "../js/helpers/inView";
import {setReadHold} from "../js/helpers/readHold";

/**
 * The id of the one message showing its long-press-opened action toolbar.
 * Shared by every Message so opening one closes the last; ids are unique
 * across networks (js/irc/ids.ts), so no channel scope is needed.
 */
const openActions = ref<number | null>(null);

/**
 * Whether the open message's text is selectable yet (`select-armed` in the
 * template, the coarse-pointer rule in style.css). Not until the press that
 * opened the toolbar has ended: the flip happens at the same 500 ms as the
 * platform's own long-press detector, and on a finger still held down that
 * detector, a beat later, would find the text selectable and start a
 * selection off the very press that opened the toolbar. Armed on the
 * opening press's touchend, cleared whenever the toolbar moves or closes.
 */
const selectArmed = ref(false);

watch(openActions, () => {
	selectArmed.value = false;
});

/** How long a finger has to stay down before the toolbar opens. Android's own
 * long press is 500 ms too, so the gesture feels like the platform's. */
const LONG_PRESS_MS = 500;

/** A finger that travels further than this is scrolling, not pressing. */
const LONG_PRESS_SLOP_PX = 10;

/**
 * Cancels the long press pending on whichever message it began on. A second
 * finger's touchstart goes to the row under that finger, usually another
 * message, so that row cannot reach the press through its own state.
 */
let cancelPendingPress: (() => void) | null = null;

/**
 * Where a press is the element's own, never the toolbar's: a link's long
 * press is its preview or its native menu, a button's (a nick) its own.
 */
const OWN_PRESS = "a, button, [role='button'], .msg-actions, .reaction-picker";

// The moment a selection exists in the scrollback the toolbar stands down:
// the selection was made from it (a second long press on the open message)
// and now covers the text it floated over. Selectability survives the close
// through `.chat.selection-live` (helpers/touchSelection.ts).
watch(selectionActive, (live) => {
	if (live) {
		openActions.value = null;
	}
});

export default defineComponent({
	name: "Message",
	components: {
		Avatar,
		...MessageTypes,
		ParsedMessage,
		LinkPreview,
		Username,
		StatusmsgMarker,
		MessageActions,
		MessageReactions,
		TranslationFlip,
		TranslationLine,
		QuotePreview,
		ReplyElbow,
		NoticeBadge,
		ServerOrigin,
	},
	props: {
		message: {type: Object as PropType<ClientMessage>, required: true},
		channel: {type: Object as PropType<ClientChan>, required: false},
		network: {type: Object as PropType<ClientNetwork>, required: true},
		keepScrollPosition: Function as PropType<() => void>,
		isPreviousSource: Boolean,
		focused: Boolean,
		/** A row of the open conversation's list, which may claim a live note (liveRows.ts). */
		inChat: Boolean,
	},
	setup(props) {
		const store = useStore();

		// A user's line gets their avatar (Avatar.vue hides it where the
		// network has avatars off); a server's notice does not.
		const showAvatar = computed(
			() => !!props.message.from?.nick && !props.message.from.nick.includes(".")
		);

		// An action's avatar (in its `.from`; a message's is inside the nick,
		// Username.vue): a click opens the user card, as there.
		const openAvatarCard = (event: MouseEvent) => {
			event.preventDefault();
			eventbus.emit("contextmenu:user", {
				card: true,
				event,
				user: props.message.from,
				network: props.network,
				channel: props.channel,
			});
		};

		// Taken once, as the row mounts: a row mounted again later (another
		// conversation and back, a past view closed) is not new. The attribute
		// then stays for LIVE_HOLD_MS, a fixed time an arrival animation has to
		// finish in, so turning Reduce Motion off or loading a stylesheet later
		// finds no old row to animate.
		const live = ref<LiveKind | undefined>(
			(props.inChat && liveRows.take(props.message.id)) || undefined
		);
		let liveTimer: number | undefined;

		onMounted(() => {
			if (live.value) {
				liveTimer = window.setTimeout(() => {
					live.value = undefined;
				}, LIVE_HOLD_MS);
			}
		});
		const {t, locale} = useI18n();

		// On a touch device the toolbar opens on a long press, as it does in
		// every native chat client, and a tap anywhere puts it away. The
		// message text is not selectable there (style.css, the coarse-pointer
		// rule on `.msg.has-actions`), so the platform's own long press — a
		// text selection — does not race this one; the toolbar's Copy text
		// stands in for it.
		// Pointer devices keep hovering. Presses that start on a link, a
		// button or a nick are theirs: a link long press is its preview, a
		// nick tap is a whois.
		const actionsOpen = computed(() => openActions.value === props.message.id);

		// Hover action bar: only for real chat lines we can address by msgid,
		// and only while the network is connected. A row without one (the
		// topic, a mode change, a notice) gets no long press of ours and stays
		// selectable on touch: its first long press is the platform's.
		const canAct = computed(
			() =>
				(props.message.type === MessageType.MESSAGE ||
					props.message.type === MessageType.ACTION) &&
				!!props.message.msgid &&
				!props.message.redacted &&
				props.network.status.connected
		);

		let pressTimer: ReturnType<typeof setTimeout> | undefined;
		let pressStart: {x: number; y: number} | null = null;
		let swallowClick = false;

		const cancelPress = () => {
			if (pressTimer !== undefined) {
				clearTimeout(pressTimer);
				pressTimer = undefined;
			}

			pressStart = null;

			if (cancelPendingPress === cancelPress) {
				cancelPendingPress = null;
			}
		};

		const onTouchStart = (e: TouchEvent) => {
			// A second finger (a pinch) is no long press: the one pending
			// on the first finger stands down, wherever it began.
			if (e.touches.length !== 1) {
				cancelPendingPress?.();
				return;
			}

			// A finger, on any device: a touchscreen laptop's trackpad has
			// the hover toolbar (helpers/inputModality.ts), its screen this.
			if (!canAct.value) {
				return;
			}

			// A new gesture: a long press whose click never came (Android fires
			// contextmenu instead) must not eat this one's.
			swallowClick = false;

			// A press on the message whose toolbar is already open — or
			// anywhere while a selection is live — is the platform's: the
			// text is selectable there (style.css), so its own long press
			// selects, with its handles. Ours stands down. (After the
			// swallowClick reset: a cleared flag is also what tells
			// onContextMenu this is a fresh press, not the opening one.)
			if (selectionActive.value || openActions.value === props.message.id) {
				return;
			}

			const target = e.target as HTMLElement | null;

			if (target?.closest(OWN_PRESS)) {
				return;
			}

			const touch = e.touches[0];
			pressStart = {x: touch.clientX, y: touch.clientY};
			cancelPendingPress = cancelPress;
			pressTimer = setTimeout(() => {
				pressTimer = undefined;
				pressStart = null;
				cancelPendingPress = null;
				swallowClick = true;
				openActions.value = props.message.id;

				// A nudge says the press was taken (helpers/haptics.ts).
				nudge();
			}, LONG_PRESS_MS);
		};

		const onTouchMove = (e: TouchEvent) => {
			if (!pressStart) {
				return;
			}

			// Another finger joined, on this row or another (a pinch).
			if (e.touches.length !== 1) {
				cancelPress();
				return;
			}

			const touch = e.touches[0];

			if (
				Math.abs(touch.clientX - pressStart.x) > LONG_PRESS_SLOP_PX ||
				Math.abs(touch.clientY - pressStart.y) > LONG_PRESS_SLOP_PX
			) {
				cancelPress();
			}
		};

		const onTouchEnd = () => {
			cancelPress();

			// The press on the open message is over: from here a long press
			// is the platform's, so now the text may turn selectable.
			if (openActions.value === props.message.id) {
				selectArmed.value = true;
			}
		};

		// The browser's own long-press menu (Android) would open over ours —
		// except when the long press was the platform's: a live selection's
		// menu, or a fresh press on the message whose toolbar is already
		// open. `swallowClick` still set means this very press is the one
		// that opened the toolbar, and that race stays prevented.
		const onContextMenu = (e: MouseEvent) => {
			if (!isTouchInput() || !canAct.value) {
				return;
			}

			if (selectionActive.value || (actionsOpen.value && !swallowClick)) {
				return;
			}

			// A long press on a link or a button was never ours (onTouchStart
			// leaves it alone): its native menu, to open or copy the link, stays.
			if ((e.target as HTMLElement | null)?.closest(OWN_PRESS)) {
				return;
			}

			e.preventDefault();
		};

		// A tap on the row while a toolbar is open (this row's or another's)
		// closes it; the tap that ends the long press itself is not that tap.
		const onClick = (e: MouseEvent) => {
			if (!isTouchInput()) {
				return;
			}

			if (swallowClick) {
				swallowClick = false;
				e.preventDefault();
				e.stopPropagation();
				return;
			}

			if ((e.target as HTMLElement | null)?.closest(".msg-actions, .reaction-picker")) {
				return;
			}

			if (openActions.value !== null) {
				openActions.value = null;
			}
		};

		// An action taken from the toolbar is the end of it on a touch device
		// (a pointer's toolbar is hover, and goes with the pointer).
		const onActionDone = () => {
			if (actionsOpen.value) {
				openActions.value = null;
			}
		};

		// A tap outside the scrollback (the header, the input) closes it too.
		const closeFromOutside = (e: Event) => {
			const target = e.target as HTMLElement | null;

			if (!target?.closest(".msg.actions-open, .reaction-picker")) {
				openActions.value = null;
			}
		};

		watch(actionsOpen, (open) => {
			if (open) {
				document.addEventListener("click", closeFromOutside, true);
			} else {
				document.removeEventListener("click", closeFromOutside, true);
			}
		});

		onUnmounted(() => {
			window.clearTimeout(liveTimer);
			cancelPress();
			document.removeEventListener("click", closeFromOutside, true);

			if (actionsOpen.value) {
				openActions.value = null;
			}
		});

		// The clock and the tooltip both follow the use12hClock setting; the
		// tooltip always spells the seconds (the cell shows only what fits
		// its fixed column) and adds the date. locale.value is read so a
		// language change re-renders what Intl rendered.
		const messageTime = computed(() => {
			void locale.value;
			return formatTime(
				props.message.time.getTime(),
				store.state.settings.showSeconds,
				store.state.settings.use12hClock
			);
		});

		const messageTimeLocale = computed(() => {
			void locale.value;
			return formatDateTime(props.message.time, store.state.settings.use12hClock);
		});

		// The sender's client machine-translated the line (irc/langtag.ts):
		// said on the line itself, so nobody takes the engine's phrasing for
		// the sender's own. Named in the reader's language.
		const machineTranslatedTitle = computed(() =>
			props.message.language
				? t("message.machineTranslated", {
						language: languageName(props.message.language, readingLanguage()),
				  })
				: ""
		);

		// An edit keeps its original's time (msg:edit); when it was made is editedAt.
		const editedTitle = computed(() => {
			return props.message.editedAt
				? t("message.editedAt", {
						time: formatDateTime(
							props.message.editedAt,
							store.state.settings.use12hClock
						),
				  })
				: t("message.edited");
		});

		const messageComponent = computed(() => {
			return "message-" + (props.message.type || "invalid"); // TODO: force existence of type in sharedmsg
		});

		// Every row of every channel is a Message, and almost none has a
		// translation entry: the row mounts no TranslationLine until it has
		// one (each of its states, the skipped chip included, is an entry).
		const hasTranslationEntry = computed(() => !!store.state.translations[props.message.id]);

		// A finished, shown translation stands in the original's place
		// (docs/resources/translation.md § Reading a channel); a tap on the
		// text, or on the marker before it (TranslationFlip.vue, which says
		// which is showing), swaps the original back and the translation in
		// again.
		// Pending, failed, dropped or hidden translations leave the original
		// as it is.
		const doneEntry = computed(() => {
			const entry = store.state.translations[props.message.id];

			return entry && entry.status === "done" && entry.text ? entry : null;
		});
		const replaced = computed(() =>
			doneEntry.value && !doneEntry.value.hidden ? doneEntry.value : null
		);
		const flippable = computed(() => doneEntry.value !== null);

		// Not a tap on something in the text (a link, a nick, a channel, a
		// spoiler), not the end of a selection or a long press, and not the
		// tap that closes an open toolbar.
		const onFlipClick = (e: MouseEvent) => {
			const entry = doneEntry.value;
			const target = e.target as HTMLElement | null;

			if (
				!entry ||
				swallowClick ||
				selectionActive.value ||
				openActions.value !== null ||
				target?.closest("a, button, input, [role='button'], .user, .inline-channel")
			) {
				return;
			}

			const selection = window.getSelection();

			if (selection && !selection.isCollapsed && selection.toString().trim() !== "") {
				return;
			}

			showOriginal(props.message.id, !entry.hidden);
		};
		const translated = computed(() => replaced.value !== null);

		// A server notice's or WALLOPS's badge (the row's `.from`); a line
		// that came without its classification gets the family's plain one.
		const noticeType = computed(() =>
			props.message.type === MessageType.WALLOPS ? "wallops" : "snotice"
		);
		const noticeInfo = computed<SnoticeInfo | undefined>(() => {
			switch (props.message.type) {
				case MessageType.WALLOPS:
					return (
						props.message.snotice ?? {kind: "wallops", category: "WALLOPS", fields: {}}
					);
				case MessageType.SNOTICE:
					return (
						props.message.snotice ?? {kind: "unknown", category: "OTHER", fields: {}}
					);
				default:
					return undefined;
			}
		});

		const badgeFollows = computed(
			() => messageLayoutShown.value === "bubbles" || messageLayoutShown.value === "workspace"
		);

		// A NOTICE a server sent is the server talking, not a person: the row
		// is drawn as its other lines are (the user counts, the mask), which
		// have no type, and not as a message with a sender. A nick has no dot.
		const serverNotice = computed(
			() =>
				props.message.type === MessageType.NOTICE &&
				!!props.message.from?.nick?.includes(".")
		);

		// Which server, where the window does not say it: in the network's own
		// window only another server than ours (`origin`, handlers/privmsg.ts).
		const serverOrigin = computed(() => {
			if (!serverNotice.value) {
				return undefined;
			}

			return props.channel?.type === ChanType.LOBBY
				? props.message.origin
				: props.message.from?.nick;
		});

		const isAction = () => {
			if (!props.message.type) {
				return false;
			}

			return typeof MessageTypes["message-" + props.message.type] !== "undefined";
		};

		// --- replies, reactions, deletion, edits (bus-contract §1.4) ---

		// Parent of a reply, resolved from the loaded messages by msgid.
		const quote = computed(() => {
			if (!props.message.replyTo || !props.channel) {
				return undefined;
			}

			return (
				replyQuote(props.channel.past?.rows ?? [], props.message.replyTo) ??
				replyQuote(props.channel.messages, props.message.replyTo) ??
				props.channel.replyParents?.[props.message.replyTo]
			);
		});

		const quoteButton = ref<HTMLElement | null>(null);
		const quoteOnScreen = ref(false);

		// Only a quote with nothing to show needs watching, and only one on
		// screen is worth a command: a buffer can hold dozens of them.
		watch(
			() => (quote.value ? null : quoteButton.value),
			(button, _, onCleanup) => {
				if (!button) {
					return;
				}

				// In view within the chat's scroller, told without an IntersectionObserver
				// (helpers/inView.ts).
				const seen = watchInView(
					button,
					(inView) => {
						quoteOnScreen.value = inView;
					},
					button.closest(".chat")
				);
				onCleanup(() => seen.disconnect());
			},
			{flush: "post", immediate: true}
		);

		// It asks the server for its parent; the IRC layer asks once a
		// connection, so a new socket gets another try.
		watch(
			() => !quote.value && props.network.status.connected && quoteOnScreen.value,
			(wanted) => {
				if (wanted && props.message.replyTo && props.channel) {
					socket.emit("reply:parent", {
						chan: props.channel.id,
						msgid: props.message.replyTo,
					});
				}
			}
		);

		// The quote as plain text (tooltip, screen readers), cut like the
		// rendered one
		const quotePlain = computed(() =>
			quote.value
				? toPlainText(
						quoteLayout(quote.value.text, 80, {markdown: store.state.settings.markdown})
				  )
				: ""
		);

		const quoteLabel = computed(() =>
			quote.value
				? t("message.replyingTo", {nick: quote.value.nick, text: quotePlain.value})
				: t("message.replyMissing")
		);

		// Loaded, the list goes to it; otherwise a past view opens around it.
		const jumpToParent = () => {
			const msgid = props.message.replyTo;
			const el = quote.value?.id ? document.getElementById("msg-" + quote.value.id) : null;

			if (el) {
				revealMessage(el);
			} else if (msgid && props.channel && !props.network.status.connected) {
				store.commit("currentUserVisibleError", t("message.connectToLoad"));
			} else if (msgid && props.channel) {
				setReadHold(props.channel, true);
				store.commit("jumpTarget", {chanId: props.channel.id, msgid});
			}
		};

		// Deleted messages keep their text; the placeholder toggles it.
		const revealed = ref(false);

		const redactedLabel = computed(() => {
			const r = props.message.redacted;

			if (!r) {
				return "";
			}

			return r.reason
				? t("message.deletedWithReason", {nick: r.by, reason: r.reason})
				: t("message.deleted", {nick: r.by});
		});

		// Labels of the deletion placeholder and its reveal state.
		const redactedRevealLabel = computed(() => t("message.redactedReveal"));
		const redactedHideTitle = computed(() => t("message.redactedHide"));
		const shownInActiveLabel = computed(() => t("message.shownInActive"));
		const noticeLabel = computed(() => t("message.noticeFrom"));

		const hideRevealed = (e: MouseEvent) => {
			// Let links inside the revealed text keep working.
			if ((e.target as HTMLElement | null)?.closest("a")) {
				return;
			}

			revealed.value = false;
		};

		return {
			badgeFollows,
			serverNotice,
			serverOrigin,
			showAvatar,
			openAvatarCard,
			live,
			quoteButton,
			store,
			actionsOpen,
			onActionDone,
			selectArmed,
			onTouchStart,
			onTouchMove,
			onTouchEnd,
			onContextMenu,
			onClick,
			messageTime,
			messageTimeLocale,
			editedTitle,
			machineTranslatedTitle,
			messageComponent,
			isAction,
			noticeInfo,
			noticeType,
			quote,
			quotePlain,
			quoteLabel,
			jumpToParent,
			t,
			revealed,
			redactedLabel,
			redactedRevealLabel,
			redactedHideTitle,
			shownInActiveLabel,
			noticeLabel,
			hideRevealed,
			canAct,
			translated,
			replaced,
			flippable,
			onFlipClick,
			hasTranslationEntry,
		};
	},
});
</script>
