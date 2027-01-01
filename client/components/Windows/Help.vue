<template>
	<div
		id="help"
		v-backdrop="close"
		class="window screen-overlay"
		role="dialog"
		aria-modal="true"
		:aria-label="title"
	>
		<div class="settings-modal help-modal">
			<div class="settings-modal-header">
				<h1>{{ title }}</h1>
				<button
					class="settings-modal-close settings-modal-done"
					type="button"
					@click="close"
				>
					{{ t("windows.settings.done") }}
				</button>
			</div>
			<div class="settings-modal-body">
				<div class="container">
					<h2>{{ t("help.about") }} {{ appName }}</h2>

					<div class="about">
						<div
							v-if="store.state.serverConfiguration?.isUpdateAvailable"
							class="update-banner"
							role="status"
						>
							<span class="update-banner-icon" aria-hidden="true"></span>
							<span class="update-banner-text">{{ t("help.updateAvailable") }}</span>
							<button
								type="button"
								class="update-banner-reload"
								@click="reloadForUpdate"
							>
								{{ t("help.reload") }}
							</button>
						</div>

						<div class="help-card">
							<router-link
								id="view-changelog"
								class="help-row help-row-link"
								to="/changelog"
							>
								<span>{{ t("windows.changelog.aria") }}</span>
								<span class="help-row-value">v{{ build.version }}</span>
							</router-link>
							<a
								v-if="links.website"
								:href="links.website"
								target="_blank"
								rel="noopener"
								class="help-row help-row-link website-link"
								>{{ t("help.website") }}</a
							>
							<a
								v-if="links.help"
								:href="links.help"
								target="_blank"
								rel="noopener"
								class="help-row help-row-link documentation-link"
								>{{ t("help.documentation") }}</a
							>
							<a
								v-if="links.privacy"
								:href="links.privacy"
								target="_blank"
								rel="noopener"
								class="help-row help-row-link privacy-link"
								>{{ t("help.privacy") }}</a
							>
							<a
								:href="source.newIssue"
								target="_blank"
								rel="noopener"
								class="help-row help-row-link report-issue-link"
								>{{ t("help.reportIssue") }}</a
							>
						</div>

						<div class="help-build">
							<p v-if="track.kind === 'release'" class="build-track">
								{{ t("help.track.release", {version: build.release}) }}
							</p>
							<p
								v-else-if="track.kind !== 'local' || pastRelease"
								class="build-track"
							>
								<template v-if="track.kind === 'pr'">
									<I18nFrame :text="t('help.track.pr', {pr: KEEP})"
										><template v-slot:pr
											><a
												:href="source.pullRequest"
												target="_blank"
												rel="noopener"
												>{{
													t("help.track.prLink", {number: track.pr ?? 0})
												}}</a
											></template
										></I18nFrame
									>
								</template>
								<template v-else-if="track.kind === 'develop'">
									<I18nFrame :text="t('help.track.develop', {branch: KEEP})"
										><template v-slot:branch
											><code>develop</code></template
										></I18nFrame
									>
								</template>
								<template v-else-if="track.branch">
									<I18nFrame :text="t('help.track.local', {branch: KEEP})"
										><template v-slot:branch
											><code>{{ track.branch }}</code></template
										></I18nFrame
									>
								</template>
								<template v-if="pastRelease">
									{{ " "
									}}<I18nFrame :text="builtFromText"
										><template v-slot:commit
											><a :href="source.commit" target="_blank" rel="noopener"
												><I18nFrame
													:text="t('help.commitHash', {hash: KEEP})"
													><template v-slot:hash
														><code>{{
															build.gitCommit
														}}</code></template
													></I18nFrame
												></a
											></template
										></I18nFrame
									>
								</template>
							</p>

							<template v-if="pastRelease">
								<ul>
									<li>
										<I18nFrame :text="t('help.compareSince', {range: KEEP})"
											><template v-slot:range
												><a
													:href="source.sinceRelease"
													target="_blank"
													rel="noopener"
													><I18nFrame
														:text="
															t('help.range', {from: KEEP, to: KEEP})
														"
														><template v-slot:from
															><code
																>v{{ build.release }}</code
															></template
														><template v-slot:to
															><code>{{
																build.gitCommit
															}}</code></template
														></I18nFrame
													></a
												></template
											></I18nFrame
										>
									</li>
									<li>
										<I18nFrame :text="t('help.compareBehind', {range: KEEP})"
											><template v-slot:range
												><a
													:href="source.behindDevelop"
													target="_blank"
													rel="noopener"
													><I18nFrame
														:text="
															t('help.range', {from: KEEP, to: KEEP})
														"
														><template v-slot:from
															><code>{{
																build.gitCommit
															}}</code></template
														><template v-slot:to
															><code>develop</code></template
														></I18nFrame
													></a
												></template
											></I18nFrame
										>
									</li>
								</ul>
							</template>
						</div>
					</div>

					<template v-if="isTouch">
						<h2>{{ t("help.gestures.heading") }}</h2>
						<div class="help-card">
							<div class="help-row">
								<span>{{ t("help.gestures.swipeRight") }}</span>
								<span class="help-row-value">{{
									t("help.gestures.showSidebar")
								}}</span>
							</div>
							<div class="help-row">
								<span>{{ t("help.gestures.swipeLeft") }}</span>
								<span class="help-row-value">{{
									t("help.gestures.hideSidebar")
								}}</span>
							</div>
						</div>
					</template>

					<details
						v-for="section in sections"
						:key="section"
						:class="['settings-group', 'help-section', `help-${section}`]"
						:open="section === 'shortcuts' && !isTouch"
					>
						<summary>
							<span class="settings-group-title">{{ sectionTitle(section) }}</span>
						</summary>
						<div v-if="section === 'commands'" class="help-items">
							<div class="help-item">
								<div class="subject">
									<code>/away [message]</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.away") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/back</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.back', {command: KEEP})"
											><template v-slot:command
												><code>/away</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/ban nick</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.ban', {mode: KEEP})"
											><template v-slot:mode
												><code>+b</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/banlist</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.banlist") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/collapse</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.commands.collapse', {command: KEEP})"
											><template v-slot:command
												><code>/expand</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/ctcp target cmd [args]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="
												t('help.commands.ctcp', {ctcp: KEEP, link: KEEP})
											"
											><template v-slot:ctcp
												><abbr :title="ctcpTitle">CTCP</abbr></template
											><template v-slot:link
												><a
													href="https://en.wikipedia.org/wiki/Client-to-client_protocol"
													target="_blank"
													rel="noopener"
													>{{ t("help.commands.ctcpLink") }}</a
												></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/ver nick</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="
												t('help.commands.ver', {ctcp: KEEP, command: KEEP})
											"
											><template v-slot:ctcp
												><abbr :title="ctcpTitle">CTCP</abbr></template
											><template v-slot:command
												><code>/ctcp nick version</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/deop nick [...nick]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.deop', {mode: KEEP})"
											><template v-slot:mode
												><code>-o</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/devoice nick [...nick]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.devoice', {mode: KEEP})"
											><template v-slot:mode
												><code>-v</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/disconnect [message]</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.disconnectLong") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/expand</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.commands.expand', {command: KEEP})"
											><template v-slot:command
												><code>/collapse</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/invite nick [channel]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.commands.invite', {channel: KEEP})"
											><template v-slot:channel
												><code>channel</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/ignore nick</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.ignore") }}
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/ignorelist</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.ignorelist") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/join channel [password]</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.join") }}
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/kick nick [reason]</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.kick") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/kickban nick [reason]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="
												t('help.commands.kickban', {mode: KEEP, ban: KEEP})
											"
											><template v-slot:mode><code>+b</code></template
											><template v-slot:ban
												><code>/ban</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/list</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.list") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/me message</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.me", {appName}) }}
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/mode flags [args]</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.mode") }}
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/msg channel message</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.msg") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/mute [...channel]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.mute', {command: KEEP})"
											><template v-slot:command
												><code>/unmute</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/nick newnick</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.nick") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/notice channel message</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.notice") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/op nick [...nick]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.op', {mode: KEEP})"
											><template v-slot:mode
												><code>+o</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/part [channel]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.part', {channel: KEEP})"
											><template v-slot:channel
												><code>channel</code></template
											></I18nFrame
										>
									</p>
									<p>
										{{ t("help.commands.aliases") }} <code>/close</code>,
										<code>/leave</code>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/rejoin</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.rejoin") }}
									</p>
									<p>{{ t("help.commands.alias") }} <code>/cycle</code></p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/query nick</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.query") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/quit [message]</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.quit") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/raw message</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.raw") }}</p>
									<p>
										{{ t("help.commands.aliases") }} <code>/quote</code>,
										<code>/send</code>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/slap nick</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.slap") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/search query</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.search") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/server host [port]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="
												t('help.commands.connect', {port: KEEP, plus: KEEP})
											"
											><template v-slot:port><code>port</code></template
											><template v-slot:plus
												><code>+</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/topic [newtopic]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.commands.topic', {newtopic: KEEP})"
											><template v-slot:newtopic
												><code>newtopic</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/cleartopic</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.cleartopic") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/unban nick</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.unban', {mode: KEEP})"
											><template v-slot:mode
												><code>-b</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/unignore nick</code>
								</div>
								<div class="description">
									<p>
										{{ t("help.commands.unignore") }}
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/unmute [...channel]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.unmute', {mute: KEEP})"
											><template v-slot:mute
												><code>/mute</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/voice nick [...nick]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.voice', {mode: KEEP})"
											><template v-slot:mode
												><code>+v</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/who [mask] [flags]</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame :text="t('help.commands.who', {mask: KEEP})"
											><template v-slot:mask
												><code>nick!user@host</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/whois nick</code>
								</div>
								<div class="description">
									<p>{{ t("help.commands.whois") }}</p>
								</div>
							</div>
						</div>
						<div v-else-if="section === 'formatting'" class="help-items">
							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>K</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>K</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.colorP1', {range: KEEP})"
											><template v-slot:range
												><code>0—15</code></template
											></I18nFrame
										>
									</p>
									<p>
										<I18nFrame
											:text="t('help.formatting.colorP2', {range: KEEP})"
											><template v-slot:range
												><code>0—15</code></template
											></I18nFrame
										>
									</p>
									<p>
										<I18nFrame
											:text="
												t('help.formatting.colorReference', {link: KEEP})
											"
											><template v-slot:link
												><a
													href="https://modern.ircdocs.horse/formatting.html#colors"
													target="_blank"
													rel="noopener"
													>{{ t("help.formatting.colorHere") }}</a
												></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>B</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>B</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.markAs', {style: KEEP})"
											><template v-slot:style
												><span class="irc-bold">{{
													t("help.formatting.bold")
												}}</span></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>U</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>U</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.markAs', {style: KEEP})"
											><template v-slot:style
												><span class="irc-underline">{{
													t("help.formatting.underline")
												}}</span></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>I</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>I</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.markAs', {style: KEEP})"
											><template v-slot:style
												><span class="irc-italic">{{
													t("help.formatting.italic")
												}}</span></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>S</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>S</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.markAs', {style: KEEP})"
											><template v-slot:style
												><span class="irc-strikethrough">{{
													t("help.formatting.strikethrough")
												}}</span></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>M</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>M</kbd></span>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.formatting.markAs', {style: KEEP})"
											><template v-slot:style
												><span class="irc-monospace">{{
													t("help.formatting.monospace")
												}}</span></template
											></I18nFrame
										>
									</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>O</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>O</kbd></span>
								</div>
								<div class="description">
									<p>
										{{ t("help.formatting.reset") }}
									</p>
								</div>
							</div>
						</div>
						<div v-else-if="section === 'autocomplete'" class="help-items">
							<p>
								<I18nFrame
									:text="
										t('help.autocomplete.intro', {
											up: KEEP,
											down: KEEP,
											tab: KEEP,
											enter: KEEP,
										})
									"
									><template v-slot:up><kbd>↑</kbd></template
									><template v-slot:down><kbd>↓</kbd></template
									><template v-slot:tab><kbd>Tab</kbd></template
									><template v-slot:enter><kbd>Enter</kbd></template></I18nFrame
								>
							</p>
							<p>{{ t("help.autocomplete.disabled") }}</p>

							<div class="help-item">
								<div class="subject">
									<code>@</code>
								</div>
								<div class="description">
									<p>{{ t("help.autocomplete.nick") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>#</code>
								</div>
								<div class="description">
									<p>{{ t("help.autocomplete.channel") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>/</code>
								</div>
								<div class="description">
									<p>{{ t("help.autocomplete.commands") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<code>:</code>
								</div>
								<div class="description">
									<p>
										<I18nFrame
											:text="t('help.autocomplete.emoji', {example: KEEP})"
											><template v-slot:example
												><code>:)</code></template
											></I18nFrame
										>
									</p>
								</div>
							</div>
						</div>
						<div v-else-if="section === 'shortcuts'" class="help-items">
							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>↓</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>↓</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.nextLobby") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>↑</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>↑</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.prevLobby") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>←</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>←</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.collapseNetwork") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>→</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>→</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.expandNetwork") }}</p>
								</div>
							</div>

							<div v-if="numberKey" class="help-item">
								<div class="subject">
									<span
										><kbd>{{ numberKey }}</kbd> <kbd>1</kbd>–<kbd>9</kbd></span
									>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.nthWindow") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>↓</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>↓</kbd></span>
									<br />
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>]</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>]</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.nextWindow") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>↑</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>↑</kbd></span>
									<br />
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>[</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>[</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.prevWindow") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Ctrl</kbd> <kbd>↓</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⌘</kbd> <kbd>↓</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.nextUnread") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"
										><kbd>Alt</kbd> <kbd>Ctrl</kbd> <kbd>↑</kbd></span
									>
									<span v-else><kbd>⌥</kbd> <kbd>⌘</kbd> <kbd>↑</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.prevUnread") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>A</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>A</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.firstUnread") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Ctrl</kbd> <kbd>F</kbd></span>
									<span v-else><kbd>⌘</kbd> <kbd>F</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.search") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>S</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>S</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.toggleSidebar") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>U</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>U</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.toggleUserlist") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>J</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>J</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.toggleJump") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>M</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>M</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.toggleMentions") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span><kbd>↑</kbd> <kbd>↓</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.mentionsMove") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span><kbd>Enter</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.mentionsOpen") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Backspace</kbd></span>
									<span v-else><kbd>⌫</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.mentionsDismiss") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>K</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>K</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.toggleMarkdown") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span v-if="!isApple"><kbd>Alt</kbd> <kbd>/</kbd></span>
									<span v-else><kbd>⌥</kbd> <kbd>/</kbd></span>
								</div>
								<div class="description">
									<p>{{ t("help.shortcuts.helpMenu") }}</p>
								</div>
							</div>

							<div class="help-item">
								<div class="subject">
									<span><kbd>Esc</kbd></span>
								</div>
								<div class="description">
									<p>
										{{ t("help.shortcuts.escape") }}
									</p>
								</div>
							</div>
						</div>
					</details>
				</div>
			</div>
		</div>
	</div>
</template>

<style>
/* Rows on one card, as the settings have them: the name at the start, what
 * it says or where it goes at the end. */
.help-card {
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
	overflow: hidden;
}

.help-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 0.25rem 1rem;
	min-height: 2.75rem;
	padding: 0.75rem 1rem;
}

.help-row + .help-row {
	border-top: 1px solid var(--settings-card-line);
}

.help-row-value {
	color: var(--body-color-muted);
}

.help-row-link:hover,
.help-row-link:focus-visible {
	background: color-mix(in srgb, var(--button-color) 10%, transparent);
	text-decoration: none;
}

.help-row-link:focus-visible {
	outline: 2px solid var(--button-color);
	outline-offset: -2px;
}

/* Which build this is: for a report, not for reading. */
.help-build {
	margin-top: 0.75rem;
	color: var(--body-color-muted);
	font-size: 0.875rem;
	line-height: 1.5;
}

.help-build ul {
	margin: 0;
	padding-inline-start: 1.25rem;
}

/* The page's first heading has the body's own room above it. */
#help .settings-modal-body > .container > h2:first-child {
	margin-top: 0;
}

/* A link with an icon keeps its words beside it. */
.help-row:is(.website-link, .documentation-link, .report-issue-link) {
	justify-content: flex-start;
}

#help .help-section {
	margin-top: 0.75rem;
}

#help :not(.help-section) + .help-section {
	margin-top: 2rem;
}
</style>

<script lang="ts">
import {computed, defineComponent} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {KEEP} from "../../js/i18n/core";
import {isApplePlatform} from "../../js/helpers/device";
import {numberShortcutModifier} from "../../js/helpers/numberShortcut";
import {
	buildIdentityOf,
	buildTrackOf,
	isPastRelease,
	sourceLinks,
} from "../../js/helpers/sourceLinks";
import {leavePage} from "../../js/router";
import I18nFrame from "../I18nFrame.vue";

type Section = "commands" | "formatting" | "autocomplete" | "shortcuts";

export default defineComponent({
	name: "Help",
	components: {
		I18nFrame,
	},
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const title = computed(() => t("help.title"));
		const ctcpTitle = computed(() => t("help.commands.ctcpTitle"));
		const isApple = isApplePlatform();
		const numberKey = {meta: "⌘", ctrl: "Ctrl", alt: "Alt", none: ""}[
			numberShortcutModifier() ?? "none"
		];
		const isTouch = navigator.maxTouchPoints > 0;
		// What a phone has no keys for comes last there, and first at a desk.
		const sections: Section[] = isTouch
			? ["commands", "formatting", "autocomplete", "shortcuts"]
			: ["shortcuts", "commands", "formatting", "autocomplete"];

		const sectionTitle = (section: Section): string => {
			switch (section) {
				case "commands":
					return t("help.commands.heading");
				case "formatting":
					return t("help.formatting.heading");
				case "autocomplete":
					return t("help.autocomplete.heading");
				case "shortcuts":
					return t("help.shortcuts.heading");
			}
		};

		const appName = computed(() => store.state.branding.appName);
		const links = computed(() => store.state.branding.links ?? {});

		// What this build is (configuration.ts, filled in by the build), which
		// of the Pages site's builds it is, and where it comes from
		// (branding.links.source).
		const build = computed(() => buildIdentityOf(store.state.serverConfiguration));
		const track = computed(() => buildTrackOf(build.value));
		const pastRelease = computed(() => isPastRelease(build.value));
		// "It is built from …" after a sentence that says which build this
		// is; a local build that knows no branch has none, and names the app.
		const builtFromText = computed(() =>
			track.value.kind === "local" && !track.value.branch
				? t("help.builtFromCommit", {
						app: appName.value,
						commit: KEEP,
						version: build.value.release,
				  })
				: t("help.trackBuiltFromCommit", {commit: KEEP, version: build.value.release})
		);
		const source = computed(() => sourceLinks(links.value.source, build.value));

		// Installed PWAs have no reload button; a newer build's worker flags
		// itself in the store (see pwa.ts) and this picks it up. The route is
		// the URL's hash, so a plain reload would come back to Help; loading
		// the bare path lands on the conversation instead (boot.ts picks the
		// route when there is none). There is no query to keep: boot strips
		// connect parameters from the address bar as soon as it reads them.
		const reloadForUpdate = () => {
			window.location.replace(window.location.pathname);
		};

		const close = () => {
			leavePage();
		};

		return {
			title,
			ctcpTitle,
			KEEP,
			appName,
			build,
			builtFromText,
			close,
			isApple,
			numberKey,
			isTouch,
			links,
			pastRelease,
			reloadForUpdate,
			sections,
			sectionTitle,
			source,
			store,
			t,
			track,
		};
	},
});
</script>
