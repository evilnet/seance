# Design guide

How Seance's interface looks and talks, for whoever adds to it. Read it before you add or change a dialog, a page, a form or a button. What a theme may change is `themes.md`; what every setting must pass is `client-features.md` § Settings pages.

**Phones first.** Design at 390 × 844 with a thumb, then give a wide window the same parts with more room. The parts below are classes in `client/css/style.css`; use them and do not draw a new one. If none fits, change the shared part, so every place that uses it moves with it.

![The shared dialogs on a phone: a dangerous question, an offer, an upload, a form](design/dialogs-phone.webp)

![The same dialogs in a wide window](design/dialogs-desktop.webp)

## Which surface

| What you have                                           | Use                                                         | Model                    |
| ------------------------------------------------------- | ----------------------------------------------------------- | ------------------------ |
| A yes or no                                             | `eventbus.emit("confirm-dialog", …)`, never a new component | `helpers/contextMenu.ts` |
| A short form, an offer, a card about one person or file | a **dialog**: `.dialog-overlay > .dialog`                   | `BanDialog.vue`          |
| Something to read or work through                       | a **full page**: `.settings-modal`                          | `Windows/Settings.vue`   |
| A short list of actions on one thing                    | the context menu                                            | `helpers/contextMenu.ts` |
| A pick that belongs to one button                       | a popover at that button                                    | `ReactionPicker.vue`     |
| What just happened, nothing to decide                   | a line in the conversation, never a dialog                  |                          |

## Dialogs

```html
<div
  v-backdrop="close"
  class="screen-overlay dialog-overlay"
  :class="{opened}"
  :data-escape-close="opened ? 'my-dialog' : null"
>
  <form v-if="opened" class="dialog" role="dialog" aria-modal="true" aria-labelledby="my-title">
    <div class="dialog-body">
      <div id="my-title" class="dialog-title">{{ t("my.title") }}</div>
      …
    </div>
    <div class="dialog-actions">
      <button class="btn btn-cancel" type="button">{{ t("confirm.cancel") }}</button>
      <button class="btn btn-confirm" type="submit">{{ t("my.action") }}</button>
    </div>
  </form>
</div>
```

- On a phone it is a sheet on the bottom edge; in a wide window it is in the middle. Both come from the class. Do not set a width, radius, backdrop, shadow or z-index of your own.
- The title says what is asked. The body is one or two sentences. Only the body scrolls; the buttons stay (on a short screen, all of it scrolls).
- **Two answers** sit side by side, Cancel first and the action last. **Three or more** go under each other with `.dialog-actions-stacked`, the main one first.
- It closes with Cancel, the backdrop and Escape, and all three mean the same. A text field in it needs the class `mousetrap`, or Escape does nothing while it has the focus.
- The focus starts on Cancel when the answer cannot be taken back, otherwise on the main button or the first field. Not on a field on a touch phone: the keyboard would cover the sheet. The one exception is a dialog that is only a field, such as the topic's (`TopicDialog.vue`).
- The overlay is inside `#viewport`, which shrinks for the keyboard. Do not make it `position: fixed`.

## Buttons

One family, `.btn`, and one role each:

| Role           | For                                                 | Looks           |
| -------------- | --------------------------------------------------- | --------------- |
| `.btn-confirm` | the main answer; at most one on a surface           | filled, accent  |
| `.btn-danger`  | what deletes, removes, bans or cannot be taken back | filled, red     |
| `.btn-cancel`  | the way out, and any second answer                  | raised, neutral |
| `.btn-quiet`   | a rare extra, such as "Never ask for this network"  | words alone     |

`.btn` alone is outlined in the accent: an action inside a page (Refresh, Test). `.btn-small` and `.btn-sm` are for a row of a list. A role needs a rule in the CSS, and a test fails one that has none.

The oper pages and the lists keep `.oper-btn` with its own roles for dense rows; do not take it into a dialog's `.dialog-actions`.

Focus is a ring, never a fill: a filled Cancel reads as the answer to give.

## Full pages

![Help, one of its sections open, the connect form and a link's question on a phone](design/pages-phone.webp)

- The header is `PageHeader.vue`, for every one of them: `title`, a muted `subtitle` for the network or channel it is about, and Done. `in-window` is for a page beside the sidebar (Browse channels), which starts with the menu button. On a phone every title is the chat's size. A test fails a page that draws its own.
- The card is the class `.card` (style.css), with `.card-rows` for a hairline between its rows. Its colours are `--card-bg` and `--card-line`; a page adds only margins and what is in a row. A control that is a card by itself in Settings gets the look from `Windows/Settings.vue`. A test fails a second drawing of it.
- Settings is the model: one header with the title and **one** way out at its end. Not a ✕ above and a Done below as well.
- A footer is only for a note or a link back, never for Done.
- A long reference folds: `.settings-group` (Help's commands and shortcuts).
- Group what belongs together in a card with a small heading, one row per thing, the label at the start and the control at the end.
- A checkbox is a switch (`v-switch`). A choice of a few is a select or a segmented control.
- The oper pages follow the same rules: a list is a `.card.card-rows`, an on/off row is `label.oper-switch-row`, and a choice of a few is an `.oper-seg`, which takes the row's width when it stands alone on a phone.
- A strip of tabs names each one under its icon when there are few enough to fit (the oper panel's three). Every tab opens at its top.
- What you cannot act on is not an error yet: a field nobody has typed in says nothing in red.
- What a phone user needs comes first. Keyboard shortcuts come after gestures and commands, or in a section that opens.

## Lists from the server

![Browse channels, a refused join and a channel's bans on a phone](design/lists-phone.webp)

`Windows/ChannelBrowser.vue` and `Windows/BanList.vue` share the `.browse-*` parts, styled in the first of them.

- Done in the head, then the search, then the filter chips. The chips scroll sideways; nothing that must be found goes at their end.
- The sort is in the head of the list it sorts, beside the count.
- The list is one `.card.card-rows`, a row for each thing, with a hairline between them.
- When the whole row is the button, its action is only a tinted label (`.browse-action`). A list of filled buttons has no main one.
- An action on everything shown ("Unban these 4") comes after the list, in red words.
- Results under dates, recent searches and mentions are the same card under a small heading: `.search-hits` (`Windows/SearchResults.vue`), `.mentions-card` (`Mentions.vue`).
- One answer at a time: when a search names a channel the list lacks, its join row is the answer, with no "nothing matches" under it.

![Mentions, message search and the oper alert form on a phone](design/results-phone.webp)

## Forms

- A form is cards of rows: `.form-cards` on the form's root, `.form-group` for a card, `.connect-row` for a name and its field, `label.opt` for a switch. `Windows/Connect.vue` and `NetworkForm.vue` share them.
- The main button is filled and stays in view at the bottom; with a keyboard up it goes back to the form's end, so it never covers the field.
- At the biggest text sizes the name goes above its field.
- A form over the app, such as the oper alert form, has Cancel, then the other buttons, then the main one in its foot, and no ✕ in its head.

## Size, colour, space

- Every page's header is the chat's: 3rem tall, the menu button and title where the channel's are, Done ending where the last button does. Nothing in it moves when one page replaces another.
- Something short to read that belongs to the header, such as the topic, slides down under it over the messages (`TopicPanel.vue`) instead of opening a dialog. The next tap anywhere puts it away.
- A page has one left edge: title, headings, cards and the notes under them all start on it (`--page-inset`, 1rem on a phone).
- `rem` always, so the text size setting carries everything. Check at the biggest size: a button whose words do not fit takes a line of its own.
- A touch target is at least 2.75rem (44px); a dialog's button on a phone is 3rem.
- A small pop-up that is a sheet on a phone (the emoji picker) has the dialog sheet's 1.25rem top corners and a fixed height, so it does not jump as a search narrows, and it shows no keyboard hints.
- A control on top of a picture is a round 2.75rem dark button with a white icon, the same size and inset for all of them (`#image-viewer`).
- A container query in `rem` goes on an element made when its pop-up opens, not on an overlay that waits hidden: Chromium keeps a hidden container's `rem` at the text size it first had (`#user-card`).
- Padding inside a dialog or a card is 1.25rem, gaps 0.5rem or 0.75rem. Corners: 1.25rem on a phone sheet's top, 0.75rem on a dialog, button or card, 0.5rem on something small.
- Colours come from variables, never a literal: `--window-bg-color`, `--body-color`, `--body-color-muted`, `--button-color` with `--button-text-color-hover` on it, `--button-ink` for the accent as text, `--danger-color` with `--window-bg-color` on it, `--overlay-bg-color`. A raised surface is `color-mix(in oklab, var(--body-color) 9%, var(--window-bg-color))`, so it works in all 20 themes.
- Text on a fill reads at 4.5:1 or better in every theme.
- Logical properties (`margin-inline-start`), for right to left.
- State is never colour alone: a red button also names what it does.

## Words

- Sentence case, as written: no capitals through CSS on a button or a title.
- A button says what happens: "Clear history", "Ban", "Upload 2 files". Never "Yes", "OK" or "Submit".
- "Cancel" gives up what was started. "Not now" turns down an offer that comes back. "Never ask for this network" says how far it reaches. "Done" closes a page whose changes are already saved.
- A question's title ends in a question mark when it is an offer ("Enable push notifications?"), and is the action's name when the user asked for it ("Clear history").
- Say what cannot be undone, in those words, and only when it is true.
- Plain words and short sentences, for somebody who does not know IRC. The glossary is `CONTEXT.md`.
- Every string goes through `t()`, a whole phrase at a time (`i18n.md`). Languages run longer than English, so leave room.

## Checking it

1. `pnpm test`. `test/tests/dialogs.ts` fails a dialog with a shell of its own and a button role without a rule; `test/tests/screenOverlays.ts` one that ignores the notch.
2. `tools/scenarios/dialogs.mjs` draws the shared dialog in a real browser. Run it three times: wide, `--mobile --width=390 --height=844`, and `--mobile --width=844 --height=390` (commands at its top).
3. Look at yours: a phone, a phone on its side, a wide window, the biggest text size, Arabic, one light and one dark theme, and `ps`.
4. Put before and after pictures in the pull request.

The pictures above are the reference. When you change the shared part, take them again.
