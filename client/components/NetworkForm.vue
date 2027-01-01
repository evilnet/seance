<template>
	<div
		id="connect"
		:class="['window', 'form-cards', {'network-form-embedded': embedded}]"
		:role="embedded ? undefined : 'tabpanel'"
		:aria-label="ariaEditLabel"
	>
		<div v-if="!embedded" class="header" :data-tauri-drag-region="dragRegion">
			<SidebarToggle />
		</div>
		<form
			ref="formEl"
			:class="{container: !embedded}"
			method="post"
			action=""
			@submit.prevent="onSubmit"
		>
			<h1 class="title">
				<input v-model="defaults.uuid" type="hidden" name="uuid" />
				{{ t("form.editTitle", {name: displayName(defaults)}) }}
			</h1>

			<!--
				Only what `ConnectOptions` (client/js/irc/types.ts) and the saved
				network store support is offered. Dropped from TheLounge's form:
				"only allow trusted certificates", SOCKS proxy,
				username / real name / leave message, SASL EXTERNAL (client
				certificates) and the STS lock — none of them apply to a browser
				WebSocket connection, or they wait on later phases (STS: D.6).
			-->
			<div v-if="status" class="form-group">
				<div class="connect-row connect-status">
					<label>{{ t("form.status") }}</label>
					<div class="input-wrap">
						<span :class="['connection-status', statusClass]">{{ statusText }}</span>
						<button
							v-if="handleAction"
							type="button"
							class="btn btn-small connection-action"
							@click="onAction"
						>
							{{ actionLabel }}
						</button>
					</div>
				</div>
			</div>

			<h2>{{ t("form.networkSettings") }}</h2>
			<div class="form-group">
				<div class="connect-row">
					<label for="connect:name">{{ t("form.name") }}</label>
					<input
						id="connect:name"
						v-model.trim="defaults.name"
						dir="auto"
						class="input"
						name="name"
						maxlength="100"
						:placeholder="namePlaceholder"
					/>
				</div>
				<div class="connect-row">
					<label for="connect:host">{{ t("form.server") }}</label>
					<div class="input-wrap">
						<input
							id="connect:host"
							v-model.trim="defaults.host"
							dir="auto"
							class="input"
							name="host"
							:aria-label="serverAddressLabel"
							autocapitalize="off"
							:autocorrect.attr="'off'"
							spellcheck="false"
							maxlength="255"
							required
						/>
						<span id="connect:portseparator">:</span>
						<input
							id="connect:port"
							v-model.number="defaults.port"
							dir="auto"
							class="input"
							type="number"
							min="1"
							max="65535"
							name="port"
							:aria-label="serverPortLabel"
							required
						/>
					</div>
				</div>
				<div v-if="canUseTcp" class="connect-row">
					<label for="connect:transport">{{ t("connect.connection") }}</label>
					<div class="input-wrap">
						<select
							id="connect:transport"
							v-model="connection"
							class="input"
							name="transport"
						>
							<option value="websocket">
								{{ t("connect.connection.websocket") }}
							</option>
							<option value="tcp">{{ t("connect.connection.tcp") }}</option>
						</select>
					</div>
				</div>
				<label class="opt">
					<input v-model="defaults.tls" v-switch type="checkbox" name="tls" />
					{{ t("form.useTls") }}
				</label>
				<label class="opt">
					<input
						v-model="defaults.autoconnect"
						v-switch
						type="checkbox"
						name="autoconnect"
					/>
					{{ t("form.autoconnect") }}
				</label>
				<div
					v-if="connection === 'tcp' && (defaults.trustedCertificates ?? []).length > 0"
					class="connect-row"
				>
					<label>{{ t("form.trustedCertificates") }}</label>
					<div class="input-wrap">
						<ul class="trusted-certificates">
							<li v-for="fp in defaults.trustedCertificates" :key="fp">
								<!-- A break opportunity after each colon: the fingerprint
							wraps between bytes, never inside one. -->
								<code dir="ltr"
									><template
										v-for="(pair, i) in formatFingerprint(fp).split(':')"
										:key="i"
										>{{ i > 0 ? ":" : "" }}<wbr v-if="i > 0" />{{
											pair
										}}</template
									></code
								>
								<button
									type="button"
									class="trusted-certificate-remove"
									:title="t('form.trustedCertificates.remove')"
									:aria-label="t('form.trustedCertificates.remove')"
									@click="forgetCertificate(fp)"
								/>
							</li>
						</ul>
						<p class="connect-note">{{ t("form.trustedCertificates.help") }}</p>
					</div>
				</div>
			</div>
			<div
				v-if="status ? status.connected || status.connecting : defaults.connected"
				class="settings-hint connect-apply-note"
			>
				{{ t("form.applyNote") }}
			</div>

			<h2>{{ t("form.userPreferences") }}</h2>
			<div class="form-group">
				<div class="connect-row">
					<label for="connect:nick">{{ t("form.nick") }}</label>
					<input
						id="connect:nick"
						v-model.trim="defaults.nick"
						dir="auto"
						class="input nick"
						name="nick"
						pattern="[^\s:!@]+"
						autocapitalize="off"
						:autocorrect.attr="'off'"
						spellcheck="false"
						maxlength="100"
						required
					/>
				</div>
				<div class="connect-row">
					<label for="connect:channels">{{ t("form.channels") }}</label>
					<input
						id="connect:channels"
						v-model.trim="defaults.join"
						dir="auto"
						class="input"
						name="join"
						:placeholder="channelsPlaceholder"
						autocapitalize="off"
						:autocorrect.attr="'off'"
						spellcheck="false"
					/>
				</div>
				<div class="connect-row">
					<label for="connect:commands">
						{{ t("form.commands") }}
						<span
							class="tooltipped tooltipped-n tooltipped-no-delay"
							:aria-label="commandsHelp"
						>
							<button class="extra-help" type="button" />
						</span>
					</label>
					<textarea
						id="connect:commands"
						ref="commandsInput"
						v-model="commandsText"
						dir="auto"
						autocomplete="off"
						class="input"
						name="commands"
						@input="resizeCommandsInput"
					/>
				</div>

				<div class="connect-row">
					<label for="connect:presenceMode">{{ t("form.presence") }}</label>
					<div class="input-wrap">
						<!-- The dot menu's four words; what each means is the hint. -->
						<select
							id="connect:presenceMode"
							v-model="presenceMode"
							class="input"
							name="presenceMode"
							aria-describedby="connect-presence-hint"
						>
							<option value="global">{{ t("presence.mode.global") }}</option>
							<option value="online">{{ t("presence.mode.online") }}</option>
							<option value="auto">{{ t("presence.mode.auto") }}</option>
							<option value="away">{{ t("presence.mode.away") }}</option>
							<option value="dnd">{{ t("presence.mode.dnd") }}</option>
						</select>
					</div>
				</div>
			</div>
			<div id="connect-presence-hint" class="presence-mode-hint">
				{{ presenceHint }}
			</div>

			<h2 id="label-auth">{{ t("form.authentication") }}</h2>
			<div class="form-group" role="group" aria-labelledby="label-auth">
				<label class="opt">
					<input v-model="defaults.sasl" type="radio" name="sasl" value="" />
					{{ t("form.noAuth") }}
				</label>
				<label class="opt">
					<input v-model="defaults.sasl" type="radio" name="sasl" value="plain" />
					{{ t("form.saslPlain") }}
				</label>
				<label v-if="oauthOffered" class="opt">
					<input v-model="defaults.sasl" type="radio" name="sasl" value="oauthbearer" />
					{{ t("form.saslOAuth") }}
				</label>

				<div v-if="defaults.sasl === 'oauthbearer'" class="connect-row">
					<label></label>
					<div class="input-wrap">
						<p v-if="oauthAccount" class="oauth-status">
							{{ t("form.oauthSignedIn", {account: oauthAccount}) }}
						</p>
						<template v-else>
							<p class="oauth-status">{{ t("form.oauthSignedOut") }}</p>
							<button
								v-if="oauthOffered"
								type="button"
								class="btn"
								:disabled="oauthBusy"
								@click="onOAuthSignIn"
							>
								{{ t("connect.passkeySubmit") }}
							</button>
						</template>
					</div>
				</div>

				<template v-if="defaults.sasl === 'plain'">
					<div class="connect-row">
						<label for="connect:saslAccount">{{ t("form.account") }}</label>
						<input
							id="connect:saslAccount"
							v-model.trim="defaults.saslAccount"
							dir="auto"
							class="input"
							name="saslAccount"
							maxlength="100"
							autocomplete="username"
							autocapitalize="off"
							:autocorrect.attr="'off'"
							spellcheck="false"
							required
						/>
					</div>
					<div class="connect-row">
						<label for="connect:saslPassword">{{ t("form.password") }}</label>
						<RevealPassword
							v-slot:default="slotProps"
							class="input-wrap password-container"
						>
							<input
								id="connect:saslPassword"
								v-model="defaults.saslPassword"
								dir="auto"
								class="input"
								:type="slotProps.isVisible ? 'text' : 'password'"
								name="saslPassword"
								maxlength="300"
								autocomplete="current-password"
								:placeholder="accountChanged ? undefined : passwordPlaceholder"
								:required="accountChanged"
							/>
						</RevealPassword>
					</div>
				</template>

				<!-- PASS before registration: bouncers without client SASL (ZNC). -->
				<label class="opt">
					<input
						v-model="defaults.hasServerPassword"
						v-switch
						type="checkbox"
						name="hasServerPassword"
					/>
					{{ t("form.serverPasswordToggle") }}
					<span
						class="tooltipped tooltipped-n tooltipped-no-delay"
						:aria-label="serverPasswordHelp"
					>
						<button class="extra-help" type="button" />
					</span>
				</label>
				<div v-if="defaults.hasServerPassword" class="connect-row">
					<label for="connect:serverPassword">{{ t("form.serverPassword") }}</label>
					<RevealPassword
						v-slot:default="slotProps"
						class="input-wrap password-container"
					>
						<input
							id="connect:serverPassword"
							v-model="defaults.serverPassword"
							dir="auto"
							class="input"
							:type="slotProps.isVisible ? 'text' : 'password'"
							name="serverPassword"
							maxlength="300"
							autocomplete="off"
							:placeholder="serverPasswordWasSet ? passwordPlaceholder : undefined"
						/>
					</RevealPassword>
				</div>
				<label v-if="defaults.sasl === 'plain' || defaults.hasServerPassword" class="opt">
					<input
						v-model="defaults.rememberPassword"
						v-switch
						type="checkbox"
						name="rememberPassword"
					/>
					{{ t("form.rememberPassword") }}
				</label>
			</div>

			<h2>{{ t("settings.tabs.notifications") }}</h2>
			<div class="form-group">
				<label class="opt">
					<input
						v-model="defaults.notifyEnabled"
						v-switch
						type="checkbox"
						name="notifyEnabled"
						@change="onNotifyToggle"
					/>
					{{ t("settings.notifications.alertsOpen", {appName}) }}
					<span
						class="tooltipped tooltipped-n tooltipped-no-delay"
						:aria-label="browserNotificationsHelp"
					>
						<button class="extra-help" type="button" />
					</span>
				</label>
				<template v-if="defaults.sasl === 'plain'">
					<!-- A desktop shell takes no push (webpush.ts pushBackend). -->
					<label v-if="!desktopShell" class="opt">
						<input
							v-model="defaults.pushEnabled"
							v-switch
							type="checkbox"
							name="pushEnabled"
						/>
						{{ t("settings.notifications.pushClosed", {appName}) }}
						<span
							class="tooltipped tooltipped-n tooltipped-no-delay"
							:aria-label="pushHelp"
						>
							<button class="extra-help" type="button" />
						</span>
					</label>
					<div
						v-if="!desktopShell && defaults.pushEnabled && pushInfo.stale"
						id="pushStaleRow"
						class="connect-row"
					>
						<label></label>
						<div class="input-wrap">
							<div class="push-stale-hint">
								{{ t("form.pushStaleHint") }}
							</div>
							<button
								id="pushRenew"
								type="button"
								class="btn"
								@click.prevent="renewPush"
							>
								{{ t("form.pushRenew") }}
							</button>
						</div>
					</div>
				</template>
			</div>

			<!--
				Services support (docs/projects/oper-tools.md): shown once this
				network is connected and opered. The package's conventional names
				are prefilled when picked (empty fields only), and the bots are
				WHOISed as the fields change so the oper sees they are there.
			-->
			<template v-if="showServices">
				<h2 id="label-services">{{ t("form.servicesHeading") }}</h2>
				<div class="form-group">
					<div class="connect-row">
						<label for="connect:servicesPackage">{{ t("form.servicesPackage") }}</label>
						<select
							id="connect:servicesPackage"
							v-model="servicesPackage"
							class="input"
							name="servicesPackage"
							@change="onServicesPackage"
						>
							<option value="">{{ t("form.servicesNone") }}</option>
							<option v-for="p in SERVICES_PROFILES" :key="p.id" :value="p.id">
								{{ p.name }}
							</option>
						</select>
					</div>
					<template v-if="servicesPackage">
						<div v-for="role in serviceRoleFields" :key="role.id" class="connect-row">
							<label :for="'connect:services-' + role.id">{{ role.label }}</label>
							<input
								:id="'connect:services-' + role.id"
								v-model.trim="serviceBots[role.id]"
								class="input"
								:name="'services-' + role.id"
								:placeholder="role.placeholder"
								autocapitalize="off"
								:autocorrect.attr="'off'"
								spellcheck="false"
								maxlength="100"
							/>
						</div>
						<div class="connect-row">
							<label></label>
							<div class="input-wrap services-notes">
								<p class="services-help">
									{{ t("form.servicesHelp", {package: servicesName}) }}
								</p>
								<p
									:class="[
										'services-check',
										{ok: checkOk, pending: checkPending},
									]"
									role="status"
									aria-live="polite"
								>
									{{ checkText }}
								</p>
							</div>
						</div>
					</template>
				</div>
			</template>

			<!-- What a screen adds of its own, last before Save (NetworkEdit.vue: settings sync). -->
			<slot name="extra" />

			<!-- Pinned to the bottom of the pane while the form scrolls under it,
			     so Save is in view wherever the change was made. -->
			<div class="network-form-save">
				<button type="submit" class="btn" :disabled="disabled ? true : false">
					{{ t("form.save") }}
				</button>
			</div>
		</form>
	</div>
</template>

<style>
.trusted-certificates {
	list-style: none;
	margin: 0;
	padding: 0;
}

.trusted-certificates li {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	margin-block-end: 0.5rem;
}

/* The fingerprint wraps at its colons (the <wbr>s in the template), so its
 * narrowest is one byte and it never pushes the form wider. */
.trusted-certificates code {
	flex: 1;
	font-size: 0.75rem;
}

/* An icon button, like the alias rows' (Settings/Aliases.vue). It is not a
 * `.btn`: `#connect .btn` (style.css) is full width with a top margin. */
.trusted-certificate-remove {
	flex: none;
	width: 2rem;
	height: 2rem;
	padding: 0;
	border: 0;
	border-radius: 0.25rem;
	background: none;
	color: var(--body-color-muted);
	cursor: pointer;
}

.trusted-certificate-remove::before {
	font: normal normal normal 1rem/1 FontAwesome;
	content: "\f1f8"; /* https://fontawesome.com/icons/trash */
}

.trusted-certificate-remove:hover,
.trusted-certificate-remove:focus-visible {
	color: #e74c3c;
}

.presence-mode-hint {
	margin-block-start: 0.25rem;
	font-size: 0.8125rem;
	color: var(--body-color-muted);
}

.push-stale-hint {
	margin-bottom: 8px;
	font-size: 90%;
	opacity: 0.85;
}

/* The auth radios stack one per line at full width. `#connect .connect-row`
 * (style.css) is `display: flex` at the same specificity, and `#connect label`
 * is 25% wide, so plain `.connect-auth` rules lose or tie depending on bundle
 * order - chain the classes to win outright. */
#connect .connect-row.connect-auth {
	display: block;
	margin-bottom: 10px;
}

#connect.network-form-embedded {
	display: block;
	height: auto;
	overflow: visible;
	background: transparent;
	border-radius: 0;
	box-shadow: none;
}

#connect.network-form-embedded h1 {
	font-size: 1.75rem;
}

#connect .connect-row.connect-auth .opt {
	display: block;
	width: 100%;
}

#connect .connect-row.connect-auth input {
	margin: 0.15em 0.5em 0 0;
}

/* The cards, for this form and the Connect screen's (`.form-cards`,
 * Windows/Connect.vue): each section is one
 * grouped list, as a phone's own settings are: a card whose rows are
 * divided by hairlines, a field's name at the start of its row and the
 * field itself, unboxed, filling the rest; a switch or a choice is a row
 * of the same list. A line about a section sits under its card. */
#viewport #connect.form-cards .form-group {
	margin-block: 0.5rem 0.75rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
}

/* No overflow clip on the card, or a ? button's help laid over its row
 * would be cut off at the card's edge: the end rows round their own
 * corners instead, for a picked choice's tint. */
#viewport #connect.form-cards .form-group.form-group > :first-child {
	border-start-start-radius: calc(0.75rem - 1px);
	border-start-end-radius: calc(0.75rem - 1px);
}

#viewport #connect.form-cards .form-group.form-group > :last-child {
	border-end-start-radius: calc(0.75rem - 1px);
	border-end-end-radius: calc(0.75rem - 1px);
}

#viewport #connect.form-cards .form-group > * + * {
	border-top: 1px solid var(--settings-card-line);
}

/* Every row: the same height and inset, whatever it holds. */
#viewport #connect.form-cards .form-group > :is(.connect-row, .opt) {
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 0.75rem;
	min-height: 3rem;
	margin: 0;
	padding: 0.5rem 1rem;
	border-radius: 0;
	border-inline: 0;
	border-bottom: 0;
	background: none;
	box-sizing: border-box;
}

#viewport #connect.form-cards .form-group > .opt:not(:first-child) {
	border-top: 1px solid var(--settings-card-line);
}

/* A switch row: the words, then the switch at the end. */
#viewport #connect.form-cards .form-group > .opt:has(> input[type="checkbox"]) {
	gap: 0.5rem;
}

#viewport #connect.form-cards .form-group > .opt > input[type="checkbox"] {
	order: 1;
	float: none;
	flex: none;
	margin: 0;
	margin-inline-start: auto;
}

/* A choice row (Authentication): the dot first, the chosen one in the
 * accent rather than a card of its own. */
#viewport #connect.form-cards .form-group > .opt:has(> input[type="radio"]) > input {
	flex: none;
	margin: 0;
}

#viewport #connect.form-cards .form-group > .opt:has(> input[type="radio"]:checked) {
	color: var(--body-color);
	background: color-mix(in srgb, var(--button-color) 10%, transparent);
}

#viewport #connect.form-cards label {
	width: auto;
	margin-top: 0;
}

#viewport #connect.form-cards label:empty {
	display: none;
}

/* A field's name: a column of its own, so the fields line up. */
#viewport #connect.form-cards .connect-row > label {
	flex: 0 0 7rem;
	color: var(--body-color);
}

#viewport #connect.form-cards .connect-row > .input,
#viewport #connect.form-cards .connect-row > .input-wrap {
	flex: 1 1 auto;
	min-width: 0;
}

#viewport #connect.form-cards .connect-row > .input-wrap {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.5rem;
}

/* The fields themselves, unboxed: the row is the box. */
#viewport #connect.form-cards .connect-row .input {
	width: 100%;
	height: auto;
	min-height: 2rem;
	margin: 0;
	padding: 0.25rem 0;
	line-height: 1.5;
	border: 0;
	border-radius: 0;
	background-color: transparent;
	box-shadow: none;
}

#viewport #connect.form-cards .connect-row select.input {
	padding-inline-end: 1.75rem;
}

#viewport #connect.form-cards .connect-row textarea.input {
	min-height: 2rem;
	resize: none;
}

#viewport #connect.form-cards .connect-row .input:focus {
	outline: none;
}

#viewport #connect.form-cards .form-group > .connect-row:focus-within > label {
	color: var(--button-color);
}

/* Host and port on one line, the port as wide as five digits. */
#viewport #connect.form-cards .connect-row > .input-wrap > .input {
	flex: 1 1 auto;
	width: auto;
	min-width: 0;
}

#viewport #connect.form-cards #connect\:host {
	flex: 1 1 0;
}

#viewport #connect.form-cards #connect\:port {
	flex: 0 0 3.5rem;
}

#viewport #connect.form-cards .connect-row:has(#connect\:host) > .input-wrap {
	flex-wrap: nowrap;
}

#viewport #connect.form-cards #connect\:portseparator {
	width: auto;
	color: var(--body-color-muted);
}

/* Status: the state, then the action at the end; the state says what it
 * is, so its name is for a screen reader only. */
#viewport #connect.form-cards .connect-status > label {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}

#viewport #connect.form-cards .connect-status .input-wrap {
	flex-wrap: nowrap;
	justify-content: space-between;
	margin: 0;
}

#viewport #connect.form-cards .connection-status {
	flex: 1 1 auto;
	min-width: 0;
}

#viewport #connect.form-cards .btn.connection-action {
	flex: none;
	margin: 0;
}

/* A section's line of explanation, under its card. */
#viewport #connect.form-cards :is(.connect-apply-note, .presence-mode-hint) {
	margin: -0.25rem 0.25rem 0.75rem;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
}

#viewport #connect.form-cards .push-stale-hint {
	flex-basis: 100%;
	margin: 0;
	font-size: 0.875rem;
	opacity: 1;
	color: var(--body-color-muted);
}

/* A password with its eye: the eye at the row's end, the text clear of it. */
#viewport #connect.form-cards .password-container {
	position: relative;
	display: block;
}

#viewport #connect.form-cards .password-container .input {
	padding-inline-end: 2.5rem;
	text-overflow: ellipsis;
}

#viewport #connect.form-cards .password-container .reveal-password {
	top: 0;
	bottom: 0;
	display: flex;
	align-items: center;
}

/* No room for a name and its field side by side (the biggest text sizes):
 * the name goes above. */
@container viewport (max-width: 18rem) {
	#viewport #connect.form-cards .form-group > .connect-row {
		flex-wrap: wrap;
	}

	#viewport #connect.form-cards .connect-row > label {
		flex-basis: 100%;
	}
}

/* Save: the form's one primary action, filled in the accent, on a bar
 * pinned to the bottom of the settings pane (its scroll container) so it
 * never sits out of sight below a long form. The bar takes the page's
 * width, inset as the page is (Windows/Settings.vue's .container). */
#settings #connect.network-form-embedded .network-form-save {
	position: sticky;
	bottom: -2rem;
	z-index: 1;
	margin: 1.25rem -1.5rem -2rem;
	padding: 0.75rem 1.5rem calc(0.75rem + 2rem + env(safe-area-inset-bottom, 0px));
	border-top: 1px solid var(--settings-card-line);
	background: var(--window-bg-color);
}

/* A field scrolled into view keeps clear of the pinned bar. */
#settings .settings-modal-body:has(.network-form-save) {
	scroll-padding-block-end: 6rem;
}

/* While a field is being typed in on a touch screen the keyboard takes
 * half the screen, and a pinned bar would cover the field it brought into
 * view: the bar goes back to the form's end until the typing stops (the
 * keyboard's own Return still saves). */
@media (pointer: coarse) {
	#settings
		#connect.network-form-embedded
		form:has(:is(input:not([type="checkbox"], [type="radio"]), textarea, select):focus)
		.network-form-save {
		position: static;
	}
}

@container settings (min-width: 44rem) {
	#settings #connect.network-form-embedded .network-form-save {
		margin-inline: -2rem;
		padding-inline: 2rem;
	}
}

#settings #connect.network-form-embedded button[type="submit"].btn {
	margin-top: 0;
	min-height: 3rem;
	border-color: var(--button-color);
	background: var(--button-color);
	color: var(--button-text-color-hover, #fff);
	font-weight: 600;
}

#connect .connect-note {
	padding: 10px;
	margin: 10px 0;
	border-radius: 2px;
	background-color: #d9edf7;
	color: #31708f;
}

#connect .connect-status .input-wrap {
	display: flex;
	align-items: center;
	gap: 12px;
	margin-top: 8px;
}

#connect .connection-status::before {
	content: "●";
	margin-inline-end: 6px;
}

#connect .connection-status.is-connected::before {
	color: #2ecc40;
}

#connect .connection-status.is-connecting::before {
	color: #f39c12;
}

#connect .connection-status.is-disconnected::before {
	color: #e74c3c;
}

#connect .btn.connection-action {
	width: auto;
	margin: 0;
}

#connect .services-notes {
	margin-top: 8px;
}

#connect .services-help,
#connect .services-check {
	margin: 0 0 6px;
	font-size: 90%;
	opacity: 0.85;
}

#connect .services-check.ok {
	color: var(--link-color);
	opacity: 1;
}

#connect .services-check.pending {
	font-style: italic;
}
</style>

<script lang="ts">
import RevealPassword from "./RevealPassword.vue";
import {beginProviderSignIn, providerAccount, providerSignInFor} from "../js/signIn";
import type {CreateNetworkOptions} from "../js/irc/manager";
import SidebarToggle from "./SidebarToggle.vue";
import {
	computed,
	defineComponent,
	nextTick,
	onMounted,
	onUnmounted,
	PropType,
	reactive,
	ref,
	watch,
} from "vue";
import {
	defaultPort,
	displayName,
	isSuggestedPort,
	parseCommands,
	presenceModeOf,
	SavedNetwork,
	SERVICE_ROLES,
} from "../js/irc/saved-networks";
import type {NetworkMode} from "../js/helpers/dnd";
import dnd from "../js/dnd";
import {SERVICES_PROFILES, servicesProfileById} from "../js/irc/services/index";
import {describeServiceCheck} from "../js/irc/services";
import {servicesCheck} from "../js/helpers/operRequest";
import {isOperOn} from "../js/helpers/operMenu";
import {askNativeAlertPermission, nativeAlertsAvailable} from "../js/helpers/nativeAlerts";
import {isDesktopShell, isShell, macDragRegion} from "../js/helpers/shell";
import {useStore} from "../js/store";
import webpush from "../js/webpush";
import {useI18n} from "../js/i18n";
import {formatFingerprint} from "../js/certificatePrompt";
import type {ServicesConfig, SharedNetworkStatus} from "../../shared/types/network";
/** The services roles as the form shows them, in order. */
type ServiceRoleField = {
	id: (typeof SERVICE_ROLES)[number];
	label: string;
	placeholder: string;
};

/** How long the bots' fields rest before they are checked again. */
const CHECK_DELAY_MS = 600;

function blankBots(): ServicesConfig["bots"] {
	return {oper: "", account: "", channel: "", report: "", snoop: ""};
}

/** What the edit form binds to: a saved entry plus the live connection flag. */
export type NetworkFormDefaults = SavedNetwork & {
	connected?: boolean;
};

/** What the status button asks for; `connect` saves the form first. */
export type ConnectionAction = "connect" | "disconnect";

export default defineComponent({
	name: "NetworkForm",
	components: {
		RevealPassword,
		SidebarToggle,
	},
	props: {
		handleSubmit: {
			type: Function as PropType<(network: SavedNetwork) => void>,
			required: true,
		},
		defaults: {
			type: Object as PropType<NetworkFormDefaults>,
			required: true,
		},
		disabled: Boolean,
		embedded: Boolean,
		/** Live connection state; shows the status row when given. */
		status: {
			type: Object as PropType<SharedNetworkStatus | null>,
			default: null,
		},
		/** Connect / cancel / disconnect from the status row. */
		handleAction: {
			type: Function as PropType<(action: ConnectionAction, network: SavedNetwork) => void>,
			default: undefined,
		},
	},
	setup(props) {
		const {t} = useI18n();
		// The deploy's sign-in provider (passkeys), offered only while the
		// form points at the deploy's own server (host, port and TLS): its
		// tokens go to no other endpoint. Who is
		// signed in with it on this device is read once, since signing in
		// leaves the page.
		const oauthOffered = computed(() =>
			providerSignInFor({
				host: props.defaults.host,
				port: Number(props.defaults.port) || undefined,
				tls: props.defaults.tls,
			})
		);
		const oauthAccount = providerAccount();

		// A network moved off the deploy's server (or saved before that
		// rule) loses the choice, so saving it does not keep a login that
		// can never be used there.
		watch(
			oauthOffered,
			(offered) => {
				if (!offered && props.defaults.sasl === "oauthbearer") {
					// The form edits its defaults throughout (v-model).
					props.defaults.sasl = "";
				}
			},
			{immediate: true}
		);
		const oauthBusy = ref(false);
		const onOAuthSignIn = async () => {
			oauthBusy.value = true;

			try {
				await beginProviderSignIn({
					...(props.defaults as unknown as CreateNetworkOptions),
					sasl: "oauthbearer",
				});
			} catch (e) {
				oauthBusy.value = false;
			}
		};
		// Labels bound to attributes: computeds, so a locale change re-renders.
		const ariaEditLabel = computed(() => t("form.ariaEdit"));
		const namePlaceholder = computed(() => t("form.namePlaceholder"));
		const serverAddressLabel = computed(() => t("form.serverAddress"));
		const serverPortLabel = computed(() => t("form.serverPort"));
		const channelsPlaceholder = computed(() => t("form.channelsPlaceholder"));
		// The catalog's text breaks its lines by hand, for a tooltip that
		// never wrapped; tooltips wrap now (style.css), so the breaks go.
		const commandsHelp = computed(() => t("form.commandsHelp").replace(/\s*\n\s*/g, " "));
		const passwordPlaceholder = computed(() => t("form.passwordPlaceholder"));
		const pushHelp = computed(() => t("form.pushHelp"));
		const serverPasswordHelp = computed(() => t("form.serverPasswordHelp"));
		// The form opened on a configured one: blank keeps it (saved-networks fromForm).
		const serverPasswordWasSet = !!props.defaults.hasServerPassword;
		// A blank password keeps the current one only for the same account
		// (saved-networks fromForm): another account needs its own.
		const accountOf = () => (props.defaults.saslAccount ?? "").trim();
		const accountWas = ref(accountOf());
		const accountChanged = computed(() => accountOf() !== accountWas.value);
		const browserNotificationsHelp = computed(() => t("form.browserNotificationsHelp"));
		const store = useStore();
		const commandsInput = ref<HTMLTextAreaElement | null>(null);
		const commandsText = ref((props.defaults.commands ?? []).join("\n"));

		// --- Services support: the package and the bots by role, shown once
		// this network is connected and opered (nothing to set up before).
		const liveNetwork = computed(() =>
			props.defaults.uuid ? store.getters.findNetwork(props.defaults.uuid) : undefined
		);
		// The network's presence mode (the lobby dot's four, client/js/dnd.ts).
		// Until the select is touched it shows the live mode, which the dot
		// may have changed since this form was filled, and the field is not
		// posted, so saving the form keeps what is stored. Same as global is
		// no key at all, hence presenceModeOf; a pick is posted as is, and
		// "global" clears the key.
		const presenceTouched = ref(false);
		const presenceMode = computed<NetworkMode>({
			get: () =>
				presenceTouched.value
					? presenceModeOf(props.defaults)
					: liveNetwork.value?.presence?.mode ?? presenceModeOf(props.defaults),
			set(mode) {
				presenceTouched.value = true;
				props.defaults.presenceMode = mode;
			},
		});
		// What each presence mode means, under the select (the dot menu's
		// words); Same as global names what the global mode is now.
		const presenceHint = computed(() => {
			switch (presenceMode.value) {
				case "global":
					return dnd.state.mode.value === "online"
						? t("form.presenceHintGlobalOnline")
						: dnd.state.mode.value === "away"
						? t("form.presenceHintGlobalAway")
						: t("form.presenceHintGlobalAuto");
				case "online":
					return t("form.presenceHintOnline");
				case "auto":
					return t("form.presenceHintAuto");
				case "away":
					return t("form.presenceHintAway");
				default:
					return t("form.presenceHintDnd");
			}
		});
		const serviceRoleFields = computed((): ServiceRoleField[] => [
			{
				id: "oper",
				label: t("form.servicesOper"),
				placeholder: t("form.servicesOperPlaceholder"),
			},
			{
				id: "account",
				label: t("form.servicesAccount"),
				placeholder: t("form.servicesAccountPlaceholder"),
			},
			{
				id: "channel",
				label: t("form.servicesChannel"),
				placeholder: t("form.servicesChannelPlaceholder"),
			},
			{
				id: "report",
				label: t("form.servicesReport"),
				placeholder: t("form.servicesReportPlaceholder"),
			},
			{
				id: "snoop",
				label: t("form.servicesSnoop"),
				placeholder: t("form.servicesSnoopPlaceholder"),
			},
		]);
		// Another network (or a fresh copy of this one) is a fresh form.
		watch(
			() => props.defaults,
			() => {
				presenceTouched.value = false;
			}
		);
		const showServices = computed(
			() => !!props.defaults.uuid && !!props.status?.connected && isOperOn(liveNetwork.value)
		);
		const servicesPackage = ref<string>(props.defaults.services?.package ?? "");
		const serviceBots = reactive<ServicesConfig["bots"]>({
			...blankBots(),
			...(props.defaults.services?.bots ?? {}),
		});
		const servicesName = computed(
			() =>
				servicesProfileById(servicesPackage.value)?.name ??
				t("form.servicesPackageFallback")
		);
		const checkText = ref("");
		const checkOk = ref(false);
		const checkPending = ref(false);
		let checkTimer: ReturnType<typeof setTimeout> | undefined;
		let checkSeq = 0;

		const servicesValue = (): ServicesConfig | undefined => {
			const profile = servicesProfileById(servicesPackage.value);
			return profile ? {package: profile.id, bots: {...serviceBots}} : undefined;
		};

		/** Picking a package fills the empty fields with its usual names, never a typed one. */
		const onServicesPackage = () => {
			const profile = servicesProfileById(servicesPackage.value);

			if (!profile) {
				return;
			}

			for (const role of SERVICE_ROLES) {
				if (serviceBots[role].trim() === "") {
					serviceBots[role] = profile.defaults[role];
				}
			}
		};

		/** WHOIS the bots and say in plain words which are there. */
		const runCheck = async () => {
			const services = servicesValue();
			const uuid = props.defaults.uuid;

			if (!services || !uuid || !showServices.value) {
				checkText.value = "";
				checkOk.value = false;
				return;
			}

			const seq = ++checkSeq;
			checkPending.value = true;
			checkText.value = t("form.servicesChecking");
			const reply = await servicesCheck(uuid, services);

			if (seq !== checkSeq) {
				return; // the fields moved on
			}

			checkPending.value = false;
			checkText.value = describeServiceCheck(reply, servicesName.value);
			checkOk.value =
				!reply.failure && reply.results.length > 0 && reply.results.every((r) => r.online);
		};

		const scheduleCheck = () => {
			clearTimeout(checkTimer);
			checkSeq++;
			checkPending.value = false;

			if (!servicesPackage.value || !showServices.value) {
				checkText.value = "";
				checkOk.value = false;
				return;
			}

			checkTimer = setTimeout(() => void runCheck(), CHECK_DELAY_MS);
		};

		watch([servicesPackage, () => ({...serviceBots}), showServices], scheduleCheck, {
			deep: true,
		});

		// Another network's entry: its own setting, not the last one's.
		watch(
			() => props.defaults.uuid,
			() => {
				// The last network's verdict is not this one's, and its check
				// still out lands nowhere: check this one afresh. With the same
				// services on both (the usual X3 names) no field changes, so
				// the field watcher would not.
				checkText.value = "";
				checkOk.value = false;
				servicesPackage.value = props.defaults.services?.package ?? "";
				Object.assign(serviceBots, blankBots(), props.defaults.services?.bots ?? {});
				scheduleCheck();
			}
		);

		onUnmounted(() => {
			clearTimeout(checkTimer);
			checkSeq++;
		});

		// This device's push situation for the network being edited (reactive
		// over webpush's servers/subscriptions): `stale` — a subscription is
		// stored, but not for the key this server announces — offers Renew.
		const pushInfo = computed(() => webpush.networkPushInfo(props.defaults.uuid ?? ""));

		const renewPush = () => {
			if (props.defaults.uuid) {
				webpush.renew(props.defaults.uuid);
			}
		};

		/** The toggle itself is the user gesture: ask for the Notification
		 * permission the first time a network's browser notifications are
		 * switched on (only while the decision is still open). */
		const onNotifyToggle = () => {
			if (props.defaults.notifyEnabled && nativeAlertsAvailable()) {
				void askNativeAlertPermission();
				return;
			}

			if (
				props.defaults.notifyEnabled &&
				typeof Notification !== "undefined" &&
				Notification.permission === "default"
			) {
				void Notification.requestPermission().catch(() => undefined);
			}
		};

		const resizeCommandsInput = () => {
			if (!commandsInput.value) {
				return;
			}

			// Reset height first so it can down size
			commandsInput.value.style.height = "";

			// 2 pixels to account for the border
			commandsInput.value.style.height = `${Math.ceil(
				commandsInput.value.scrollHeight + 2
			)}px`;
		};

		watch(
			() => props.defaults.commands,
			(commands) => {
				commandsText.value = (commands ?? []).join("\n");
				void nextTick(() => {
					resizeCommandsInput();
				});
			}
		);

		onMounted(() => {
			resizeCommandsInput();
		});

		// Keep the port on the suggested ones (saved-networks defaultPort, as
		// the connect screen does) while the TLS box is toggled.
		watch(
			() => props.defaults.tls,
			(isSecureChecked) => {
				const transport = props.defaults.transport;

				if (isSuggestedPort(props.defaults.port, !isSecureChecked, transport)) {
					props.defaults.port = defaultPort(isSecureChecked, transport);
				}
			}
		);

		// IRC over TCP: only the app shell can open a raw socket.
		const canUseTcp = isShell();
		const connection = computed({
			get: () => (props.defaults.transport === "tcp" ? "tcp" : "websocket"),
			set(value: string) {
				const tcp = value === "tcp";
				const tls = props.defaults.tls;

				if (isSuggestedPort(props.defaults.port, tls, tcp ? "websocket" : "tcp")) {
					props.defaults.port = defaultPort(tls, tcp ? "tcp" : "websocket");
				}

				props.defaults.transport = tcp ? "tcp" : "websocket";
			},
		});

		// Applied with the rest of the form, on Save (saved-networks fromForm).
		const forgetCertificate = (fp: string) => {
			props.defaults.trustedCertificates = (props.defaults.trustedCertificates ?? []).filter(
				(other) => other !== fp
			);
		};

		const formData = (): SavedNetwork => {
			const data: SavedNetwork = {
				...props.defaults,
				commands: parseCommands(commandsText.value),
				// The key is always sent: absent would mean "keep", and
				// undefined means None. A form without the section (not opered
				// right now) hands back what was stored.
				services: showServices.value ? servicesValue() : props.defaults.services,
			};
			delete (data as NetworkFormDefaults).connected;

			// The provider's sign-in names the account, not the form: without
			// it the token's account goes unchecked at connect (client.ts
			// forThisAccount), and a network switched from PLAIN would keep
			// the old account and refuse every token.
			if (data.sasl === "oauthbearer") {
				data.saslAccount = oauthAccount;
			}

			if (!presenceTouched.value) {
				delete data.presenceMode;
			}

			return data;
		};

		const onSubmit = () => {
			props.handleSubmit(formData());
		};

		const statusText = computed(() => {
			const s = props.status;

			if (!s) {
				return "";
			}

			if (s.connected) {
				return s.secure ? t("form.connectedTls") : t("form.connectedInsecure");
			}

			return s.connecting ? t("form.connecting") : t("form.disconnected");
		});

		const statusClass = computed(() =>
			props.status?.connected
				? "is-connected"
				: props.status?.connecting
				? "is-connecting"
				: "is-disconnected"
		);

		const actionLabel = computed(() =>
			props.status?.connected
				? t("form.actionDisconnect")
				: props.status?.connecting
				? t("form.actionCancel")
				: t("form.actionConnect")
		);

		const formEl = ref<HTMLFormElement | null>(null);

		const onAction = () => {
			const busy = !!(props.status?.connected || props.status?.connecting);

			// Connect saves the form first (NetworkEdit), so it needs what Save
			// needs: a password for an account that changed.
			if (!busy && formEl.value && !formEl.value.reportValidity()) {
				return;
			}

			props.handleAction?.(busy ? "disconnect" : "connect", formData());

			if (!busy) {
				// Saved in place: blank now keeps this account's password.
				accountWas.value = accountOf();
			}
		};

		const appName = computed(() => store.state.branding.appName);

		return {
			appName,
			formatFingerprint,
			forgetCertificate,
			dragRegion: macDragRegion(),
			t,
			ariaEditLabel,
			namePlaceholder,
			serverAddressLabel,
			serverPortLabel,
			channelsPlaceholder,
			commandsHelp,
			passwordPlaceholder,
			pushHelp,
			serverPasswordHelp,
			serverPasswordWasSet,
			accountChanged,
			browserNotificationsHelp,
			presenceMode,
			presenceHint,
			pushInfo,
			desktopShell: isDesktopShell(),
			canUseTcp,
			connection,
			renewPush,
			onNotifyToggle,
			SERVICES_PROFILES,
			serviceRoleFields,
			showServices,
			servicesPackage,
			serviceBots,
			servicesName,
			onServicesPackage,
			checkText,
			checkOk,
			checkPending,
			commandsInput,
			commandsText,
			resizeCommandsInput,
			displayName,
			onSubmit,
			statusText,
			statusClass,
			actionLabel,
			onAction,
			formEl,
			oauthOffered,
			oauthAccount,
			oauthBusy,
			onOAuthSignIn,
		};
	},
});
</script>
