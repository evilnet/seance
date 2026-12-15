<template>
	<span class="content">
		<p>
			<bdi><Username :user="{nick: message.whois.nick}" /></bdi>
			<!-- The phrase follows the nick: its space is ours to give (the
			     template compiler drops a leading whitespace-only text). -->
			<template v-if="message.whois.whowas"
				>{{ " " }}<span>{{ t("whois.offline") }}</span></template
			>
		</p>

		<!-- Their picture, when they have one (the WHOIS names it, a shared
		     channel or not): the profile opens from it, where the choices
		     about loading it are. -->
		<p v-if="avatar.kind !== 'none'" class="whois-avatar">
			<button
				type="button"
				:aria-label="t('whois.openProfile', {nick: message.whois.nick})"
				:title="t('whois.openProfile', {nick: message.whois.nick})"
				@click="openProfile"
			>
				<Avatar
					:uuid="network.uuid"
					:nick="message.whois.nick"
					:value="avatarValue"
					:account="avatarAccount"
					:self="self"
					size="card"
				/>
			</button>
		</p>

		<!-- Each dt/dd pair is wrapped in a div (valid in a dl) so the label
		     can be positioned into the empty gutter column, right-aligned
		     against the row separator like a nick (style.css `.whois`). -->
		<dl class="whois">
			<div v-if="message.whois.account">
				<dt>{{ t("whois.loggedAs") }}</dt>
				<dd>{{ message.whois.account }}</dd>
			</div>

			<div>
				<dt>{{ t("whois.hostmask") }}</dt>
				<dd class="hostmask">
					<ParsedMessage
						:network="network"
						:text="message.whois.ident + '@' + message.whois.hostname"
					/>
				</dd>
			</div>

			<div v-if="message.whois.actual_hostname">
				<dt>{{ t("whois.actualHost") }}</dt>
				<dd class="hostmask">
					<a
						:href="'https://ipinfo.io/' + message.whois.actual_ip"
						target="_blank"
						rel="noopener"
						>{{ message.whois.actual_ip }}</a
					>
					<i v-if="message.whois.actual_hostname != message.whois.actual_ip">
						({{ message.whois.actual_hostname }})</i
					>
				</dd>
			</div>

			<div v-if="message.whois.actual_username">
				<dt>{{ t("whois.actualUsername") }}</dt>
				<dd>{{ message.whois.actual_username }}</dd>
			</div>

			<div v-if="message.whois.real_name">
				<dt>{{ t("whois.realName") }}</dt>
				<dd><ParsedMessage :network="network" :text="message.whois.real_name" /></dd>
			</div>

			<div v-if="message.whois.registered_nick">
				<dt>{{ t("whois.registeredNick") }}</dt>
				<dd>{{ message.whois.registered_nick }}</dd>
			</div>

			<div v-if="message.whois.channels">
				<dt>{{ t("whois.channels") }}</dt>
				<dd><ParsedMessage :network="network" :text="message.whois.channels" /></dd>
			</div>

			<div v-if="message.whois.modes">
				<dt>{{ t("whois.modes") }}</dt>
				<dd>{{ message.whois.modes }}</dd>
			</div>

			<template v-if="message.whois.special">
				<div v-for="special in message.whois.special" :key="special">
					<dt>{{ t("whois.special") }}</dt>
					<dd>{{ special }}</dd>
				</div>
			</template>

			<div v-if="message.whois.operator">
				<dt>{{ t("whois.operator") }}</dt>
				<dd>{{ message.whois.operator }}</dd>
			</div>

			<div v-if="message.whois.marks && message.whois.marks.length">
				<dt>{{ t("whois.marks") }}</dt>
				<dd class="oper-chips">
					<span
						v-for="mark in message.whois.marks"
						:key="mark"
						class="oper-chip-static"
						>{{ mark }}</span
					>
				</dd>
			</div>

			<div v-if="message.whois.killListed">
				<dt>{{ t("whois.killListed") }}</dt>
				<dd>{{ message.whois.killListed }}</dd>
			</div>

			<div v-if="message.whois.helpop">
				<dt>{{ t("whois.helpop") }}</dt>
				<dd>{{ t("whois.yes") }}</dd>
			</div>

			<div v-if="message.whois.bot">
				<dt>{{ t("whois.bot") }}</dt>
				<dd>{{ t("whois.yes") }}</dd>
			</div>

			<!-- `*`: away with no message (draft/pre-away, handlers/whois.ts).
			     The pair keeps its value cell, or the label rides over the
			     next row. -->
			<div v-if="message.whois.away === '*'">
				<dt>{{ t("whois.awayLabel") }}</dt>
				<dd>
					<i class="whois-no-message">{{ t("whois.awayNoMessage") }}</i>
				</dd>
			</div>
			<div v-else-if="message.whois.away">
				<dt>{{ t("whois.awayLabel") }}</dt>
				<dd><ParsedMessage :network="network" :text="message.whois.away" /></dd>
			</div>

			<div v-if="message.whois.secure">
				<dt>{{ t("whois.secure") }}</dt>
				<dd>{{ t("whois.yes") }}</dd>
			</div>

			<template v-if="message.whois.certfps">
				<div v-for="certfp in message.whois.certfps" :key="certfp">
					<dt>{{ t("whois.cert") }}</dt>
					<dd>{{ certfp }}</dd>
				</div>
			</template>

			<div v-if="message.whois.websocket">
				<dt>{{ t("whois.websocket") }}</dt>
				<dd>{{ message.whois.websocket }}</dd>
			</div>

			<div v-if="message.whois.webirc">
				<dt>{{ t("whois.webirc") }}</dt>
				<dd>{{ message.whois.webirc }}</dd>
			</div>

			<div v-if="message.whois.bouncer">
				<dt>{{ t("whois.bouncer") }}</dt>
				<dd>{{ message.whois.bouncer }}</dd>
			</div>

			<div v-if="message.whois.server">
				<dt>{{ t("whois.connectedTo") }}</dt>
				<dd>
					{{ message.whois.server }} <i>({{ message.whois.server_info }})</i>
				</dd>
			</div>

			<div v-if="message.whois.logonTime">
				<dt>{{ t("whois.connectedAt") }}</dt>
				<dd>{{ fullTime(message.whois.logonTime) }}</dd>
			</div>

			<div v-if="message.whois.idle">
				<dt>{{ t("whois.idleSince") }}</dt>
				<dd>{{ fullTime(message.whois.idleTime) }}</dd>
			</div>
		</dl>

		<!-- What they say of themselves (draft/metadata-2), apart from what
		     the server says above. -->
		<template v-if="about">
			<p class="whois-set-by">{{ t("whois.setBy", {nick: message.whois.nick}) }}</p>
			<dl class="whois">
				<div v-if="about.displayName">
					<dt>{{ t("whois.displayName") }}</dt>
					<dd>
						<bdi>{{ about.displayName }}</bdi>
					</dd>
				</div>

				<div v-if="about.pronouns">
					<dt>{{ t("whois.pronouns") }}</dt>
					<dd>
						<bdi>{{ about.pronouns }}</bdi>
					</dd>
				</div>

				<div v-if="about.status">
					<dt>{{ t("whois.status") }}</dt>
					<dd><ParsedMessage :network="network" :text="about.status" /></dd>
				</div>

				<div v-if="about.homepage">
					<dt>{{ t("whois.homepage") }}</dt>
					<dd><ParsedMessage :network="network" :text="about.homepage" /></dd>
				</div>
			</dl>
		</template>
		<p v-if="canCheck && !message.whois.whowas" class="whois-oper-actions">
			<button type="button" class="btn btn-small" @click="check">
				{{ checkParts[0] }}<bdi>{{ message.whois.nick }}</bdi
				>{{ checkParts[1] }}
			</button>
		</p>
	</span>
</template>

<script lang="ts">
import {computed, defineComponent, PropType} from "vue";
import {accountFor, viewFor} from "../../js/avatars/view";
import eventbus from "../../js/eventbus";
import {namesEqual} from "../../js/irc/casemap";
import socket from "../../js/socket";
import {useStore} from "../../js/store";
import {hasPriv, isOperOn} from "../../js/helpers/operMenu";
import {formatDateTime} from "../../js/i18n/dates";
import {ClientNetwork, ClientMessage} from "../../js/types";
import Avatar from "../Avatar.vue";
import ParsedMessage from "../ParsedMessage.vue";
import Username from "../Username.vue";
import {useI18n} from "../../js/i18n";
import {frameSegments, KEEP} from "../../js/i18n/core";

export default defineComponent({
	name: "MessageTypeWhois",
	components: {
		Avatar,
		ParsedMessage,
		Username,
	},
	props: {
		network: {
			type: Object as PropType<ClientNetwork>,
			required: true,
		},
		message: {
			type: Object as PropType<ClientMessage>,
			required: true,
		},
	},
	setup(props) {
		const {t} = useI18n();
		const store = useStore();

		// An oper with CHECK gets the full picture one click away.
		const canCheck = computed(() => isOperOn(props.network) && hasPriv(props.network, "CHECK"));

		// "Check <nick>", cut around the nick.
		const checkParts = computed(() =>
			frameSegments(t("whois.checkNick", {nick: KEEP}), ["nick"])
		);

		const self = computed(() =>
			namesEqual(
				String(props.message.whois.nick),
				props.network.nick,
				props.network.serverOptions.CASEMAPPING
			)
		);

		// The reply's own picture; without one (a server that lists no
		// metadata in a WHOIS) what the registry knows of the nick. A WHOWAS
		// is about someone gone: the nick may be another's by now.
		const subject = computed(() => {
			const whois = props.message.whois;
			const base = {uuid: props.network.uuid, nick: String(whois.nick)};

			return {
				...base,
				value: whois.metadata?.avatar,
				// The account the picture is trusted under wherever else it
				// is drawn; the reply's for someone the registry does not hold.
				account: accountFor(base) ?? whois.account,
				self: self.value,
			};
		});
		const avatar = computed(() =>
			props.message.whois.whowas ? ({kind: "none"} as const) : viewFor(store, subject.value)
		);

		const about = computed(() => {
			const {avatar: _picture, ...rest} = props.message.whois.metadata ?? {};
			return Object.keys(rest).length ? rest : null;
		});

		const openProfile = (event: MouseEvent) => {
			eventbus.emit("contextmenu:user", {
				card: true,
				event,
				user: {nick: String(props.message.whois.nick), modes: []},
				network: props.network,
			});
		};

		const check = () => {
			const target = store.state.activeChannel?.channel.id ?? props.network.channels[0].id;
			socket.emit("input", {target, text: `/check ${String(props.message.whois.nick)}`});
		};

		return {
			t,
			fullTime: (date: number | Date) => formatDateTime(date),
			self,
			avatar,
			avatarValue: computed(() => subject.value.value),
			avatarAccount: computed(() => subject.value.account ?? undefined),
			about,
			openProfile,
			canCheck,
			check,
			checkParts,
		};
	},
});
</script>
