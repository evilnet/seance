<template>
	<div>
		<!-- What stops notifications working comes first, as a banner. -->
		<div class="settings-banner">
			<div v-if="store.state.pushNotificationState === 'stale'" id="pushStale" class="error">
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.stale") }}
			</div>
			<div v-if="store.state.pushNotificationState === 'unsupported'" class="error">
				{{ t("settings.notifications.unsupported") }}
			</div>
			<div v-if="store.state.pushNotificationState === 'desktop-shell'" class="error">
				{{ t("settings.notifications.desktopShellNote") }}
			</div>
			<div v-if="store.state.pushNotificationState === 'not-installed'" class="error">
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.iosNotInstalled") }}
			</div>
			<div v-if="store.state.pushNotificationState === 'denied'" class="error">
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{
					androidShell
						? t("settings.notifications.pushDeniedAndroid")
						: t("settings.notifications.pushDenied")
				}}
			</div>
			<div v-if="store.state.pushNotificationState === 'server-unsupported'" class="error">
				{{ t("settings.notifications.serverUnsupported") }}
			</div>
			<div v-if="store.state.pushNotificationState === 'blocked'" class="error">
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.pushBlocked") }}
			</div>
			<!-- The shells notify through the OS (helpers/nativeAlerts.ts). -->
			<div
				v-if="!nativeShell && store.state.desktopNotificationState === 'unsupported'"
				class="error"
			>
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.browserUnsupported") }}
			</div>
			<div
				v-if="!nativeShell && store.state.desktopNotificationState === 'nohttps'"
				class="error"
			>
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.noHttps") }}
			</div>
			<!-- Push's denied note says this and more: say it once. -->
			<div
				v-if="
					!nativeShell &&
					store.state.desktopNotificationState === 'blocked' &&
					store.state.pushNotificationState !== 'denied'
				"
				class="error"
			>
				<strong>{{ t("settings.notifications.warning") }}</strong
				>:
				{{ t("settings.notifications.browserBlocked") }}
			</div>
		</div>
		<h2 id="label-notify-about">{{ t("settings.notifications.aboutHeading") }}</h2>
		<div class="card settings-list" role="group" aria-labelledby="label-notify-about">
			<label class="opt">
				<input
					:checked="!store.state.settings.notifyAllMessages"
					type="radio"
					name="notifyAbout"
					@change.stop="setNotifyAll(false)"
				/>
				{{ t("settings.notifications.aboutHighlights") }}
			</label>
			<label class="opt">
				<input
					:checked="store.state.settings.notifyAllMessages"
					type="radio"
					name="notifyAbout"
					@change.stop="setNotifyAll(true)"
				/>
				{{ t("settings.notifications.aboutEverything") }}
			</label>
		</div>
		<p class="settings-list-foot push-networks-hint">
			{{ t("settings.notifications.aboutNote", {appName}) }}
		</p>
		<div class="card settings-list notify-sound-list">
			<!-- The switch's label is laid out as contents, so the play
			     button can sit between its words and its switch. -->
			<div class="notification-sound">
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.notification"
						type="checkbox"
						name="notification"
					/>
					{{ t("settings.notifications.soundSwitch") }}
				</label>
				<button
					id="play"
					type="button"
					:aria-label="t('settings.notifications.playSound')"
					:title="t('settings.notifications.playSound')"
					@click.prevent="playNotification"
				/>
			</div>
			<div class="dnd-schedule" data-settings-choice="dnd-schedule">
				<label class="opt">
					<input
						v-switch
						type="checkbox"
						:checked="schedule.enabled"
						@change="update({enabled: ($event.target as HTMLInputElement).checked})"
					/>
					{{ t("dnd.scheduleToggle") }}
				</label>
				<!-- Its hours and days show only while the schedule is on. -->
				<fieldset v-if="schedule.enabled" class="dnd-schedule-fields">
					<!-- One sentence, "From [start] until [end]", cut around its two
					     fields (frameSegments): each label holds the words before
					     its field. -->
					<div class="dnd-times">
						<label
							>{{ windowParts[0] }}
							<input
								type="time"
								:aria-label="startLabel"
								:value="schedule.start"
								@change="setTime('start', $event)"
						/></label>
						<label
							>{{ windowParts[1] }}
							<input
								type="time"
								:aria-label="endLabel"
								:value="schedule.end"
								@change="setTime('end', $event)"
						/></label>
						<span v-if="windowParts[2].trim()">{{ windowParts[2] }}</span>
					</div>
					<div class="dnd-days" role="group" :aria-label="daysLabel">
						<label v-for="day in DAYS" :key="day">
							<input
								v-switch
								type="checkbox"
								:aria-label="weekdayName(day, 'long')"
								:checked="schedule.days.includes(day)"
								@change="toggleDay(day)"
							/>
							{{ weekdayName(day) }}
						</label>
					</div>
				</fieldset>
				<p v-if="schedule.enabled" class="dnd-schedule-hint">
					{{ t("dnd.scheduleNote") }}
				</p>
			</div>
		</div>

		<StayConnected />

		<h2>{{ t("settings.notifications.networksHeading") }}</h2>
		<div>
			<p v-if="networkRows.length === 0" class="push-networks-hint">
				{{ t("settings.notifications.noNetworks") }}
			</p>
			<div
				v-for="row in networkRows"
				:key="row.uuid"
				class="network-alerts"
				data-settings-choice="network-alerts"
			>
				<div class="network-alerts-name">{{ row.name }}</div>
				<div class="card settings-list">
					<label class="opt">
						<input
							v-switch
							type="checkbox"
							:checked="row.alerts"
							@change.stop="
								setAlerts(row.uuid, ($event.target as HTMLInputElement).checked)
							"
						/>
						{{ t("settings.notifications.alertsOpen", {appName}) }}
					</label>
					<label v-if="row.pushable" class="opt">
						<input
							v-switch
							type="checkbox"
							:checked="row.push"
							@change.stop="
								setPush(row.uuid, ($event.target as HTMLInputElement).checked)
							"
						/>
						{{ t("settings.notifications.pushClosed", {appName}) }}
					</label>
					<div v-if="row.pushable && row.push && row.stale" class="network-alerts-stale">
						<span>{{ t("form.pushStaleHint") }}</span>
						<button type="button" class="btn" @click.prevent="renew(row.uuid)">
							{{ t("form.pushRenew") }}
						</button>
					</div>
				</div>
				<PushDevices v-if="row.manage" :uuid="row.uuid" />
			</div>
			<p
				v-if="!desktopShell && store.state.settings.pushKeyChange !== 'ask'"
				class="push-networks-hint push-key-policy"
			>
				{{
					store.state.settings.pushKeyChange === "trust"
						? t("settings.notifications.keyPolicyTrust")
						: t("settings.notifications.keyPolicyIgnore")
				}}
				<button type="button" class="btn" @click.prevent="askOnKeyChange">
					{{ t("settings.notifications.keyPolicyAsk") }}
				</button>
			</p>
		</div>

		<template v-if="!store.state.serverConfiguration?.public">
			<h2 id="label-highlights">{{ t("settings.notifications.highlightsHeading") }}</h2>
			<div class="card settings-list">
				<div class="settings-field word-chips-field">
					<label for="highlights">{{ t("settings.notifications.highlights") }}</label>
					<WordChips name="highlights" input-id="highlights" :label="highlightsLabel" />
				</div>
				<div class="settings-field word-chips-field">
					<label for="highlightExceptions">{{
						t("settings.notifications.highlightExceptions")
					}}</label>
					<WordChips
						name="highlightExceptions"
						input-id="highlightExceptions"
						:label="highlightExceptionsLabel"
					/>
				</div>
			</div>
			<p class="settings-list-foot">{{ t("settings.notifications.wordsNote") }}</p>
		</template>

		<details v-if="!desktopShell" class="push-diagnostics" @toggle="onDiagnosticsToggle">
			<summary>{{ t("settings.notifications.diagnosticsHeading") }}</summary>
			<p class="push-networks-hint">{{ t("settings.notifications.diagnosticsHelp") }}</p>
			<div class="opt push-diagnostics-actions">
				<button id="pushSubscribeNow" @click.prevent="subscribeNow">
					{{ t("settings.notifications.subscribeNow") }}
				</button>
				<button id="pushDiagnosticsRefresh" @click.prevent="refreshDiagnostics">
					{{ t("settings.notifications.refreshDiagnostics") }}
				</button>
				<button id="pushDiagnosticsCopy" @click.prevent="copyDiagnostics">
					{{
						copied
							? t("settings.notifications.copied")
							: t("settings.notifications.copyDiagnostics")
					}}
				</button>
			</div>
			<pre id="pushDiagnostics" ref="report" class="push-diagnostics-report">{{
				diagnosticsText
			}}</pre>
		</details>
	</div>
</template>

<script lang="ts">
import {computed, defineComponent, onMounted, onUnmounted, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import webpush from "../../js/webpush";
import dnd from "../../js/dnd";
import {DAYS, HHMM, weekdayName, type DndSchedule} from "../../js/helpers/dnd";
import {frameSegments, KEEP} from "../../js/i18n/core";
import {isAndroidShell, isDesktopShell} from "../../js/helpers/shell";
import {askNativeAlertPermission, nativeAlertsAvailable} from "../../js/helpers/nativeAlerts";
import {playNotificationSound} from "../../js/helpers/notificationSound";
import * as saved from "../../js/irc/saved-networks";
import PushDevices from "./PushDevices.vue";
import StayConnected from "./StayConnected.vue";
import WordChips from "./WordChips.vue";
import {themeTraceText} from "../../js/helpers/themeTrace";

export default defineComponent({
	name: "NotificationSettings",
	components: {PushDevices, StayConnected, WordChips},
	setup() {
		const store = useStore();
		const {t, locale} = useI18n();

		const highlightsLabel = computed(() => t("settings.notifications.highlights"));
		const highlightExceptionsLabel = computed(() =>
			t("settings.notifications.highlightExceptions")
		);
		// Two names on frameSegments on purpose: each half is a <label> around
		// its own time field, so the halves stay in "from … until …" order.
		const windowParts = computed(() =>
			frameSegments(t("dnd.scheduleWindow", {start: KEEP, end: KEEP}), ["start", "end"])
		);
		const startLabel = computed(() => t("dnd.scheduleStartAria"));
		const endLabel = computed(() => t("dnd.scheduleEndAria"));
		const daysLabel = computed(() => t("dnd.scheduleDaysAria"));

		// A weekday's name in the language shown (Intl, helpers/dnd.ts).
		const dayName = (day: number, width?: "short" | "long") => {
			void locale.value;

			return weekdayName(day, width);
		};

		// The do-not-disturb schedule (client/js/dnd.ts); every edit saves at once.
		const schedule = computed(() => dnd.state.schedule);
		const update = (patch: Partial<DndSchedule>) =>
			dnd.setSchedule({...dnd.state.schedule, ...patch});

		// A cleared time field reports "": keep the stored time and show it again.
		const setTime = (field: "start" | "end", event: Event) => {
			const input = event.target as HTMLInputElement;

			if (!HHMM.test(input.value)) {
				input.value = schedule.value[field];
				return;
			}

			update(field === "start" ? {start: input.value} : {end: input.value});
		};

		const toggleDay = (day: number) => {
			const days = schedule.value.days.includes(day)
				? schedule.value.days.filter((d) => d !== day)
				: [...schedule.value.days, day].sort((a, b) => a - b);
			update({days});
		};

		// Each saved network's two switches, the same flags its editor sets
		// (SavedNetwork.notifyEnabled, .pushEnabled). The list is read again
		// whenever it is written (saved-networks.ts onSavedNetworksChange).
		const savedTick = ref(0);
		let stopSaved: (() => void) | null = null;

		onMounted(() => {
			webpush.refresh();
			stopSaved = saved.onSavedNetworksChange(() => savedTick.value++);
		});

		onUnmounted(() => stopSaved?.());

		const desktopShell = isDesktopShell();
		const networkRows = computed(() => {
			void savedTick.value;
			return saved.list().map((net) => ({
				uuid: net.uuid,
				name: saved.displayName(net),
				alerts: saved.notifyEnabledOf(net),
				push: saved.pushEnabledOf(net),
				// The editor offers push only with an account to sign in to.
				pushable: !desktopShell && net.sasl === "plain",
				stale: webpush.networkPushInfo(net.uuid).stale,
				manage: webpush.networkPushInfo(net.uuid).manage,
			}));
		});

		const saveFlag = (
			uuid: string,
			patch: {notifyEnabled?: boolean; pushEnabled?: boolean}
		) => {
			const net = saved.get(uuid);

			if (!net) {
				return;
			}

			// Read before the save: the push side reacts to a change.
			const pushWas = saved.pushEnabledOf(net);
			webpush.onNetworkSaved(saved.save({...net, ...patch}), pushWas);
		};

		/** The switch is the user gesture: ask for the permission the first
		 * time alerts are switched on (NetworkForm.vue onNotifyToggle). */
		const setAlerts = (uuid: string, on: boolean) => {
			saveFlag(uuid, {notifyEnabled: on});

			if (!on) {
				return;
			}

			if (nativeAlertsAvailable()) {
				void askNativeAlertPermission();
			} else if (
				typeof Notification !== "undefined" &&
				Notification.permission === "default"
			) {
				void Notification.requestPermission().catch(() => undefined);
			}
		};

		const setPush = (uuid: string, on: boolean) => saveFlag(uuid, {pushEnabled: on});
		const renew = (uuid: string) => webpush.renew(uuid);
		const askOnKeyChange = () =>
			void store.dispatch("settings/update", {
				name: "pushKeyChange",
				value: "ask",
				sync: true,
			});
		const setNotifyAll = (value: boolean) =>
			void store.dispatch("settings/update", {name: "notifyAllMessages", value, sync: true});

		const playNotification = () => {
			void playNotificationSound().catch(() => undefined);
		};

		// Push diagnostics (webpush.ts `diagnostics`): built when the fold
		// opens and on Refresh; Subscribe now is the user gesture a
		// subscription may need, and the report then shows what came of it.
		const diagnosticsText = ref("");
		const report = ref<HTMLPreElement | null>(null);
		const copied = ref(false);

		const refreshDiagnostics = async () => {
			// The theme record rides along: this is the one report a tester
			// can copy and send (helpers/themeTrace.ts).
			diagnosticsText.value = `${await webpush.diagnostics()}\n\n${themeTraceText()}`;
		};

		const onDiagnosticsToggle = (event: Event) => {
			if ((event.target as HTMLDetailsElement).open) {
				void refreshDiagnostics();
			}
		};

		const subscribeNow = async () => {
			await webpush.subscribeConnected();
			await refreshDiagnostics();
		};

		const copyDiagnostics = async () => {
			await refreshDiagnostics();

			try {
				await navigator.clipboard.writeText(diagnosticsText.value);
				copied.value = true;
				setTimeout(() => {
					copied.value = false;
				}, 1500);
			} catch {
				// No clipboard access: select the text so the platform's own copy works.
				const pre = report.value;
				const selection = window.getSelection();

				if (pre && selection) {
					const range = document.createRange();
					range.selectNodeContents(pre);
					selection.removeAllRanges();
					selection.addRange(range);
				}
			}
		};

		return {
			store,
			t,
			highlightsLabel,
			highlightExceptionsLabel,
			androidShell: isAndroidShell(),
			desktopShell,
			networkRows,
			setAlerts,
			setPush,
			renew,
			askOnKeyChange,
			setNotifyAll,
			nativeShell: nativeAlertsAvailable(),
			playNotification,
			diagnosticsText,
			report,
			copied,
			refreshDiagnostics,
			onDiagnosticsToggle,
			subscribeNow,
			copyDiagnostics,
			// Sunday = 0, the day a window starts on (helpers/dnd.ts DndSchedule.days).
			DAYS,
			weekdayName: dayName,
			windowParts,
			startLabel,
			endLabel,
			daysLabel,
			appName: computed(() => store.state.branding.appName),
			schedule,
			update,
			setTime,
			toggleDay,
		};
	},
});
</script>
