# Inside the yurt: the `ps` theme's private conversations

**Status: plan 1 (the still room), plan 2 (its motion) and plan 3 (the stove's fire, §16) built, 2026-11-15** (`docs/projects/ps-yurt-plan-1.md` and `ps-yurt-plan-2.md`, merged into develop; `docs/projects/ps-yurt-plan-3.md`, on `ps-yurt-fire`). The approved mockup is `docs/resources/themes/ps-yurt/mockup.html` (its README says what in it is the design); where the two disagree, this document wins. It supersedes `docs/projects/ps-theme.md` §5.7 (the frosted plains).

## 1. Intent

In a private conversation the `ps` scene stops showing the plains and shows the **inside of the yurt**, so that a user knows at a glance they are inside, in a private place, rather than out on the plains with a channel. The room is a lived-in tiny house: the round felt walls on their lattice, the roof poles running up to the crown, the stove to the right with its pipe through the roof (2026-11-27; it stood in the middle until then), a wide back window onto the mountains and the day's weather, and the furniture of a home along the round wall.

It replaces the frosted, still plains that private conversations show today (ps-theme.md §5.7, decided 2026-09-24: "I love the frosted glass look", "it can stay still").

## 2. Decisions, in the user's words

| Date       | Decision                                                                                | The user                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-13 | A private conversation is inside the yurt                                               | "when in private messages the setting is the inside of the yurt, with a back window depicting the mountains (and weather) in the background, but clearly inside the yurt. Inside it has warm rugs, and the stove in the middle, a computer, a bed, dining table, cabinets, closet, etc"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-11-13 | The stove is what the eye finds first                                                   | "the stove would be the most eye catching thing. it warms the room, it cooks the food, it's in the center"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-13 | The furniture follows the round wall                                                    | "the room is round so there are no corners; furniture on the outside of the room should have a projective effect in it's orientation"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-11-13 | Real perspective                                                                        | "there doesn't appear to be enough perspective in the scene" → the whole room drawn in 3D from one eye inside the door; "ok the perspectives are nice now"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-14 | Dining table, rugs, walls, windows, stove                                               | the table taller and "completely under the dining table or not, but not partially" on the rug; one rug ("the big one in the center is great"); wall rugs below the roof; "a bigger window (or 2 more side windows)"; "I'd like the stove to be rounder"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-11-14 | The bed                                                                                 | "the bed could stand to be fancier and nicer looking", then "visually incoherent", then "the 4-post bed style only has 2 posts. but it does look a lot nicer now"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-11-14 | Approved; the back window as large as it can be                                         | "The interior looks great. I don't know if the center window can be enlarged. This is otherwise ready to start integrating" → enlarged to 3.1 × 1.45 m (mockup version 8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-11-14 | Motion and cost follow the plains                                                       | "Use the same rules for when to animate and how. Make use of similar optimizations."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-11-14 | One weather, inside and out                                                             | "The weather should be the same seed so outside and inside views are in the same weather conditions (outside)"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-11-14 | Private conversations drop the always-Glass rule                                        | asked after the builder check, the user chose "Different treatment" over keeping the glass or lightening it at night: a private conversation follows the user's own "Words over the plains" setting, as a channel does (the option's own example)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-11-14 | Contrast: the room's darkest colours lighten                                            | "Lighten the darkest room colours": the iron greyer, the dark wood and the rug's blue lighter, until every floor holds at today's caps; a small departure from the approved mockup, accepted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-11-14 | The room moves like the plains                                                          | "Moves like the plains": the same tiers, freezing and reduced-motion rules as a channel; a query no longer forces still                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-11-14 | The stove in the middle                                                                 | "In the middle": the stove centred under the crown (superseded 2026-11-27: on the right, as outside)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-11-16 | In calm the flames flicker                                                              | "in calm, make the flames flicker instead of dance" (after §11.3): the tongues and the core fade on the mockup's flickers, each on its own beat                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-11-19 | The crown posts and the curtain rod                                                     | "end caps at the top that have the wrong z-order", "a brown bar in the middle … free-floating": the poles rise into their caps; the back curtains' rod hangs on the wall, on finials and brackets (the posts removed 2026-11-27)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-11-20 | The bed, cleaned up                                                                     | "there's still some imperfections in the porportions/angles on the bed": its corner posts are its legs, and the quilt's turned-down fold hangs to the hem                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-11-21 | The fire redrawn                                                                        | "too childish of an animation", then of the soft firelight "very choppy; the smooth edges look great", then "soft firelight, flowing is very good. i'll take that" (§16.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-27 | The stove to the side, as outside                                                       | the stove on the right between the bed and the kitchen, its pipe through the roof (§5): "the stove is still in the middle of the yurt, which was intentional before, but no longer matches the outside view where its on the side"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-11-27 | The table at the centre                                                                 | the dining table and its chairs at the middle of the big rug, a phone showing the centre with the stove at its right edge (§5): "1"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-11-27 | Solid, whole furniture                                                                  | chairs with whole backs, the table, kitchen, chests, closet and bed drawn as solids, no nonsense marks, soft shadows (§5): "much of the furniture looks 2D still, or is missing parts of it, like the backs of chairs missing, or nonsensical things"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-11-27 | The windows show the outside                                                            | the back window the outside's own mountains with their caps, the side windows its pines and river (§5): "make sure the window view still matches the outside external view coherently (I realize they are not exactly the same)"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-11-27 | No posts, no sunbeam, no sun pool                                                       | the two posts under the crown removed; the sun's beam through the crown (a pale overlay over all it crossed, which washed the furniture out) and its pool on the floor (which read as a stray mat) removed: "remove the internal pillars holding up the yurt. The wooden furniture is weirdly partially transparent. There is an oddly placed floor mat that should probably just be removed"                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-11-27 | The bed, put right                                                                      | its head posts taller than the headboard (1.52 m over 1.42), its boards' ornament the painted lozenge medallion, the headboard's above the pillows, no stray dots on its rail, the wall rug hung toward the head so the stove's pipe misses its medallion (centred again 2026-11-28): "Review the details of the bed, there are several things wrong with it"                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-11-28 | The bed redrawn as solids, the rug's blue ring gone                                     | the bedding as boxes that rest on one another (a slim mattress, two pillows lying at the head, the quilt on the mattress with a straight hem and its pattern centred, the throw across the foot), the upright cushion gone, the wall rug centred again; the big rug without its dark blue dashed ring: "The bed details are still weird. Strange dimensions and offset patterns. Bad perspectives. Additionally remove the blue ring from the center rug"                                                                                                                                                                                                                                                                                                                                               |
| 2026-11-28 | The bed softened, the stove squared to its door                                         | the bedding drawn as soft boxes (`yurt.ts` `softBox`: every edge and corner rounded, its silhouette the hull of its rounded corners), so the pillows are cushions and the quilt has soft corners; the footboard a plain, straight-topped panel (its arch and medallion, seen nearly edge-on, read lopsided); the stove's feet turned with it, two either side of its door (they kept the angles they had facing the door from the middle): "The bed is too square/sharp. Like the pillows look like blocks. The bed frame doesn't look symmetrical, especially at the foot. The stove opening looks like it faces the viewer but looks like it's the wrong angle for being the front of the stove"                                                                                                      |
| 2026-11-28 | No lid on the bedding, no skirt on the stove                                            | a soft box's top drawn as a cap on its rounded edge, in two steps (half the top's shade from 20° up, the full shade from 55°), inside its outline: the top had been a plate the box's full size at its very top, standing proud of the rounded edge by the rounding all round; the quilt's top in its own colour, the turned-down sheet a soft band round the quilt's head end, the throw's stripes inset; the stove's skirt (an uncapped band a little wider than the body, the hearth showing between them) gone, the body down to its feet: "there's still a weird flat layer on top of the rounded bed objects. also theres a weird detached ring around the bottom of the stove"                                                                                                                   |
| 2026-11-28 | A stereo for the bench; a kitchenette and wet bar                                       | the bench gone, a stereo in its place (a walnut console with records, a receiver and a tape deck, a turntable between two speakers), turned to show its face; the kitchen both a kitchenette (a tap at the basin, a cutting board) and a wet bar (bottles, hanging glasses, tumblers, a wine cooler, a shaker and drinks), the bar's things and the sink where a 1440-wide window shows them; the thermos and the jars gone: "I don't like the empty purposeless bench on the left of the scene - perhaps replace it with a cool stereo system, on the right is a wet bar? either make it look like a tiny kitchen or more clearly a wet bar (I rather like the idea of both)"                                                                                                                          |
| 2026-11-29 | The mattress whole                                                                      | the quilt drapes partway down the mattress's side (`BED.quiltHem`, 0.44 m, the mattress 0.36–0.54 m), so the side shows under it head to foot; the turned-down sheet lies on the quilt, its foot the quilt's hem, not a slab standing proud and below it: with the quilt hanging past the mattress and the sheet a cream slab over its head end, only a stub of the mattress showed at the head: "the mattress is truncated, now"                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-11-29 | The quilt over the mattress whole                                                       | the quilt covers the mattress from the headboard (`BED.quiltStart`) to the foot and over its sides to 0.33 m, over the frame's rail, and the pillows lie on it (`BED.pillowBottom` = `quiltTop`); the mattress, the turned-down sheet and the cream line along the quilt's side are not drawn; the pattern centred between the pillows and the throw. This undoes the row above: the mattress's side showing under the hem, and its top under the pillows, read as the mattress seen through the quilt: "the bed still looks wrong; like I can see the mattress under the pillows through the blanket/comforter on it"                                                                                                                                                                                  |
| 2026-11-30 | The roof collar closed underneath                                                       | the collar where the pipe meets the roof gets its underside, a disc in its bottom shade drawn behind the pipe: it was its side alone, and seen from below its open foot showed the roof through it either side of the pipe: "the top of the stove pipe has a partial ring that seems transparent where it would connect to the roof"                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-11-30 | The wood basket in the round                                                            | the basket a solid (`room.ts` `woodBasket`): a wicker body 0.18 m in radius and 0.26 m high with its stakes, three woven bands and a rim, its inside dark through the opening, and five logs standing in it (`BASKET_LOGS`), their pale ends up; it was a flat picture: "the basket of wood should be similarly 3d like the other objects; it looks unusually 2D"                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-11-30 | The turntable's arm raised                                                              | the platter a low cylinder with the record and its label on it; the tone arm solids raised over the record (a pivot post right of the platter, a counterweight behind it, the arm and its headshell), running across the eye's view so its length shows, its shadow on the record; it was a line painted on the deck's top: "the record player needle arm looks unusually flat"                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-11-30 | The floor under the bed in shade                                                        | four soft ellipses of black (.12 each) on the floor under the bed, darkest under its front half, drawn before its frame: the boards seen under the frame ran nearly with its side rail and read as rails joining its legs; in its shade they read as floor: "there appears to be weird connecting brown lines under the bed legs joining them that don't make coherent sense"                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-11-30 | Pieces inside the round wall                                                            | each piece along the wall stands off it just so far that its back corners, at its half-width, meet the round wall (`room.ts` `WALL_PIECES`, `wallPieceFrame`): set square to the wall at its middle, a straight piece passed through the curved wall at its ends, the desk "partly placed on the wall and not squarely on the floor", the bed's far foot post (1.17 m out, 0.17 m) standing in it; what hangs on the wall stays on it (`onWall`)                                                                                                                                                                                                                                                                                                                                                        |
| 2026-11-30 | The bed's legs free, its posts capped                                                   | the head- and footboards start at the frame's foot (`BED.boardFoot` = `railFoot`, 0.16 m), so the posts stand free below as legs: the footboard down to the floor read as "a strange connector shape between the bed feet"; each post capped where its ball sits ("the bed posts also seem hollow")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-11-30 | A trim plate at the roof                                                                | the pipe meets the roof with a plate lying in the roof's slope, in the metal of its bands, and ends at the roof's lowest point round it (`PIPE.top`), never through it: the collar hanging below the roof, even closed underneath, read as a hollow tube from below ("still looks hollow")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-30 | The desk in shade; the stereo on casters                                                | the desk lays a soft shade on the floor under it (`underShade`, shared with the bed): "the desk needs shadow"; the stereo rolls on four casters, a mount plate and a thick wheel with a hub under each corner, in place of its legs: "the music cabinet should be on casters, not just legs"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-11-30 | The stove turned to the room; turned feet                                               | the stove's door faces the room's middle (`STOVE_FACE`), about 50° from the eye, its fire, pot, kettle, pipe and the floor's glow turning with it: turned to the eye, it "faces the viewer too much - it's the wrong angle for the front of the stove"; its feet turned cast iron (`stoveFoot`: a bun pad, a slim shaft with a brass ring, a flange under the body), round from every side, where they were square blocks standing square to the room: "work on the look of the stove feet more"                                                                                                                                                                                                                                                                                                        |
| 2026-11-30 | The fire's glow forward; pieces clear of the wall; posts ringed round; bottles in depth | the fire's glow thrown forward from the door, in the air (centred 1.15 m before the stove) and on the floor (an ellipse along the way it faces), none behind it: "light can't project through the back of the stove"; each piece along the wall 4 cm clear of it at its back corners (`WALL_CLEAR`): touching, the desk "is still sitting a little bit on the wall"; each bed post in three lengths with its two rings between, each ring's top ledge drawn, so the rings go round ("no apparent backside to them"); the wine cooler's bottles lying neck out in depth behind its dark glass, each a shaded shoulder with a glint, a neck and its foil, clipped to the glass: "just appear as circles"                                                                                                  |
| 2026-11-30 | The wood basket beside the stove                                                        | the basket stands at the stove's side toward the eye, square to the way its door faces, 0.92 m from its middle (`BASKET`, from `STOVE_FACE`): off the hearth plate, on the rug and clear of the stove on screen; it had stood before the door once the stove turned to the room: "move the basket of firewood to a more coherent place, to the side (in front to the viewer) of the stove". A phone, which shows the room to the stove, no longer shows it                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-30 | A table lamp on the chests                                                              | the oil lamp (a chimney sprite with a flame, its moving copy flickering only) made a table lamp of solids (`room.ts` `tableLamp`): a brass foot, a blue ceramic body, a brass stem and a cream fabric shade, a truncated cone open at its top; at night its shade lit from within in the lamp's glow, at its level, nothing moving: "the lamp on the table needs to look better; either make it a lamp, or if it's a candle it needs to animate like fire (this might be expensive so a lamp might be the better choice)". The moving flame (`.ps-ym-lamp`, `.ps-ym-flame`) and its rules are gone                                                                                                                                                                                                      |
| 2026-11-30 | Curtains at every window                                                                | each side window gets a pair of curtains as the back window has (`room.ts` `sideCurtains`): two panels gathered at gold tiebacks, with their folds, on a plane just before the sill and falling to just below it, on a wooden rod with gold finials and brackets back to the round wall, in place of the fabric pelmet: "why aren't there curtains on all the windows? there should be". The right window's right curtain stands behind the kitchen's shelves                                                                                                                                                                                                                                                                                                                                           |
| 2026-11-30 | Bottles on their sides; a vase for the picture                                          | the wine cooler's bottles lie on their sides on its racks, square to the glass (`bottleSide`): each its outline whole (a body with a rounded base, a shoulder, a neck), its lower half in its glass's shade, a label, its foil and a glint, a darker one behind it, their necks turned alternately: as discs at three depths they slid apart and "look super weird"; the framed picture of mountains on the chests gone ("Why would there be a picture of the very thing someone could look at out the window?"), a clay vase of dried feather grass on two books in its place (`featherVase`)                                                                                                                                                                                                          |
| 2026-11-30 | The bottles rounded                                                                     | each bottle in the cooler shaded across from a highlight along its top to shadow beneath (`ps-yt-bottle-round`, its stops in the hour's light), over its label and foil so they wrap round it, with a glint and its base's round end: "can you make the wine bottles more 3d?"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-11-30 | The window clouds as blobs, one drifting in calm while the stove is cold                | the window clouds drawn as blobs (four rounded `<i>`, as the plains' clouds are) rather than an svg each; calm lets the back window's first cloud drift, and while the stove burns (the room marked `.ps-ym-burn` with the smoke's gate) shows the back window's still drawing instead; the side windows' always rest on theirs: "the clouds dont move in the private message view on 'calm' setting", then "make them cheaper, then let a few drift". Measured in §11.5: so a calm query costs less than a calm channel at noon and at night; more clouds, or one beside the fire, cost several times more. The blobs are no cheaper in Chrome; the iPhone figure is still to come                                                                                                                     |
| 2026-12-01 | The dining table on curved legs                                                         | the collar round the pedestal removed (drawn as a cylinder's side only, it showed no top or back: "the ring around the dining table base has no back end and doesn't make sense - just remove it"); the cross of four boxes ("they just look like cheap cross beam wood") replaced by four curved legs from a turned plinth, each sweeping out and down to an upturned toe on a turned pad, a carved bead along its top, turned 45° off the eye's line so each shows its curve (`room.ts` `TABLE_LEGS`, `tableLeg`, `tablePlinth`)                                                                                                                                                                                                                                                                      |
| 2026-12-01 | Calm drifts a cloud in every window                                                     | the first cloud of every window drifts in calm, day and night, the rest hidden: "the clouds are only moving in one of the windows inside. not all". The one-cloud cap and the rest while the stove burned (2026-11-30) are gone. Their cost is real in Chrome but is not the clouds': any intersection observer in the page (the message list's history observer is always there) makes every frame with a transform animation a main-thread one that restyles every running animation (§11.5); as shipped a calm query cost Chrome 16–17 % at noon and 26–28 % at night beside the fire, against a calm channel's 6–7 % and 2.5–3 %. That fix is the message list's: evilnet/seance#365, with which a calm query costs Chrome 0.1 % at noon and 1.5–1.8 % at night. The iPhone figure is still to come |
| 2026-12-01 | Rain and snow fall in the windows in calm                                               | "let rain and snow fall in the windows in calm": one of a window's three rain sheets and its first twelve flakes, the plains' own fall restarted over NG's still (`!important`, as NG's still is), in the panes only and never while frozen; their still drawing goes. The plains' wet weather stays still in calm, and no lightning. With #365 a calm query costs Chrome about 2 % on a wet day; without it 19–43 % (§11.5)                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-02 | The crown has the day's weather                                                         | "why doesn't weather show (like rain or snow or wind) in the top glass skylight", "it should reflect clouds and the sky's color as well": the crown's sky colour was already the plains'; now it is one more opening for the windows' weather, still and moving (clouds lower in it, a deck over all of it on a wet day, rain, snow, the storm's flash), and calm's rules hold there as in a window (§7)                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-03 | Calm moves the room as it moves the plains                                              | "it should mimic the same animation conditions indoors as outdoors": the user had read calm as a lower frame rate; it is fewer things moving. The 2026-12-01 fall of rain and snow in calm is undone: in calm the windows and the crown show their still rain and flakes, as the plains do, and nothing of the wet weather moves; the clouds and the hearth move, indoors as out                                                                                                                                                                                                                                                                                                                                                                                                                        |

## 3. Goals, non-goals, anti-goals

**Goals.** The approved room, in the app, behind every private conversation in the `ps` theme. It follows the viewer's local clock minute by minute and the day's weather exactly as the plains do. It moves under the plains' rules and costs no more than the plains at the same tier. Every text floor holds over it. It works at every window the app supports: desktop, tablet, phone portrait and landscape, ultrawide.

**Non-goals.** No new setting, and no change to channels, the lobby or any other view. Nothing in the room is interactive. There is one room for every private conversation, not one per person.

**Anti-goals** (failure even if it works):

- The room so hidden that a user cannot tell they are inside. That is the whole point.
- Text below its contrast floor.
- A private conversation that costs a phone noticeably more than a channel does.
- Animation inside an `<svg>`, or SMIL.
- A window that shows weather the plains outside are not having.

## 4. What the user settled after the builder check

- **The words follow the setting.** A private conversation uses the user's own "Words over the plains" treatment (bubbles, glass, scrim, outline, rim or glow), as a channel does. The always-Glass rule from 2026-10-28 is withdrawn (§15). Glass at night on the desktop had hidden almost all of the room; the other treatments leave more of it in sight, and the user who wants Glass can still choose it.
- **The room moves under the plains' tiers.** `tierFor` stops returning `still` for a query (`psng/tiers.ts`). A private conversation goes from the app's cheapest state (ps-theme.md §10.1 measured 3.8 % busy on the phone at 4× in a query at dusk) to what a channel costs at the same tier.
- **The stove stands in the middle of the frame,** centred under the crown. The far-end composition (the same camera turned left until the stove stands 22 % in from the column's far end) is not built.
- **Contrast is met by lightening the room's darkest colours** (§9), not by thicker glass or a separate colour set.

## 5. The room

**The geometry is the mockup's.** Metres throughout:

- x runs to the right, y up from the floor and z away from the door, with the yurt's middle at the origin.
- The yurt has a radius of 4 m and a 2.0 m lattice wall. The crown ring sits at 3.2 m with a radius of 0.75 m, and the roof poles run every 5°.
- The eye stands at (0, 1.55, −3.0), 1 m inside the door, pitched 0.7° up, with a focal length of 507 px on an 800 px frame.

The pieces stand by angle along the wall, measured from the back (0°), positive to the right:

| Piece                                           | Angle |
| ----------------------------------------------- | ----- |
| Robe on hooks                                   | −120° |
| Washstand and mirror                            | −102° |
| Wardrobe                                        | −82°  |
| Desk, computer and chair, under the left window | −60°  |
| Painted chests with the lamp and a framed photo | −38°  |
| Four-poster bed, with the wall rug above it     | 45°   |
| Kitchen (cupboard, counter, open shelves)       | 86°   |

Everything else:

- **Windows:** the back window is 3.1 m wide, from 0.45 m to 1.90 m, with curtains, a sill, a plant and a jug. The side windows are at −60° and 69°, from 1.0 m to 1.85 m.
- **Stove:** round, 0.38 m in radius, with brass bands, an arched fire door and a round top plate holding a kettle and a pot. Since 2026-11-27 it stands on the right, between the bed and the kitchen, at (1.75, 0.5) (`room.ts` `STOVE`), on its hearth plate (0.6 m) wholly on the big rug, its door to the room's middle (`STOVE_FACE`, since 2026-11-30; it faced the eye before), on four turned cast feet; its round pipe rises straight up through the roof (to `yurt.ts` `roofHeightAt`, about 2.75 m there) with a collar at the felt, as the outside yurt's pipe stands on its roof's right slope; the crown is open sky. The fire, its glow, the pot's steam and the wood basket go with it.
- **Posts:** none since 2026-11-27 (the user: "remove the internal pillars holding up the yurt"); the roof poles hold the crown. They stood at x = ±0.63.
- **Rug and table:** the rug is 2.5 m in radius. Since 2026-11-27 the dining table (0.75 m high on a turned pedestal and four feet, its top with a thick edge) stands at the middle of the rug, a little behind the posts (`TABLE`, (0, 0.8)), its two chairs on its far side facing it (`CHAIRS`). Where it was, a low bench stood until 2026-11-28; a stereo stands there now (below).
- **Solid furniture (2026-11-27):** a box shows its back when it turns toward the eye (`yurt.ts`), so a chair seen from behind keeps its back; a chair is four legs, a seat with thickness, two back posts, a top rail and two slats (`CHAIR_PARTS`), drawn from the ground up; the kitchen's doors are raised panels with pulls, its counter thick with the basin set in, its plates china discs; the chests and the closet carry a painted lozenge medallion; the bed's corner posts are turned and round. Soft contact shadows (`ps-yt-shadows`, a fifth black at most) lie under what stands, and the wall's foot is a little darker.
- **The stereo (2026-11-28):** where the bench stood, on the rug at (−1.65, 0) (`STEREO`), turned 30° from the eye toward the room so its face shows: a walnut console on short legs, a shelf of records either side of a receiver (brushed face, two amber meters, a row of knobs) over a tape deck; on its top a turntable with a record and its arm, between two speakers (a cone in its surround and a tweeter on a dark grille). Drawn at four fifths of its measures; a phone does not show it.
- **The kitchenette and wet bar (2026-11-28):** the kitchen along the wall at 86° (`BAR` holds the layout): the bar's end farther from the door, where a 1440-wide window still shows it (along the wall short of a = 0.2): five bottles on the upper shelf, wine glasses hanging from a rack under it, tumblers on the lower shelf, a wine cooler's dark glass door with bottles lying in its racks and a steel bar, a shaker, two drinks and a lemon on the counter; the kitchen's end: the basin with a gooseneck tap behind it, bowls and cups, a cutting board with its knife, the plates on the upper shelf past the bottles, the cupboard's raised panel and pull. A phone does not show it.
- **The windows (2026-11-27):** the back window shows the outside's own three ranges (`peaks.ts` `rangesIn`, the same outlines, faces and caps in the plains' classes), so their light, caps and snow paling follow the plains exactly, over the far plain with small pines and the near hill; the left window the river and pines, the right window pines. The panes' grounds are those colours.

**Fitting every screen** (my call: one picture anchored in CSS, as the outside yurt is):

- **The picture:** the room is projected once into a fixed design frame and drawn as one SVG, wider than 1280 so the widest supported aspect never runs out.
- **The ultrawide end:** 21:9 needs about a 2.4 : 1 frame. Draw that much of the room; the camera already sees ±58° across.
- **Placing it:** `#theme-scene` places the picture with CSS alone: covering in height, its horizontal anchor on the stove, centred. A resize, the sidebar or the user list never moves it by script.
- **Portrait phone:** since 2026-11-27 shows the room's middle with the stove whole at its right edge: on a portrait window `.ps-indoor`'s box reaches left by twice `--ps-ym-dx` (150 design units), so the centred picture and the overlays placed in the same box slide together (`ps.css`). A 932 × 430 landscape phone shows a wider, shorter slice.
- **Right-to-left:** the room is not mirrored; it is a picture, and with the stove centred nothing depends on the side.

The geometry module is Vue-free and DOM-free: `client/js/scenes/ps/yurt.ts` (projection, near-plane clipping, the pieces), like `plains.ts`, so mocha runs it. The mockup's drawing code is the reference implementation of every piece.

## 6. Colour and light, minute by minute

**The windows and the crown are the plains' own sky and land.** They read the custom properties the minute tick already writes on the scene root (`markup.ts` `sceneVars`: `--ps-sky-top/-mid/-hor`, `--ps-mount`, `--ps-far`, `--ps-hill2`, `--ps-cloud`, …), from the same `momentAt(now)`. The season and the hour's colours are therefore the plains', and the mockup's three-hour `skyFor` table is not carried over.

**The moon keeps its true phase.** The back window shows it while it is up, drawn from `moonShape`, and a new moon is no moon (the binding rule, ps-theme.md §2). The sun's disc shows in the back window only low in the sky near rising and setting, in clear weather, as the mockup's golden hour does. By day its light falls through the crown as the beam and its pool on the floor.

**The room's light is a set of levels computed every minute,** in `indoor.ts` (`indoorLevels`), from the plains' levels:

- **Shade:** 0 by day, about 0.74 at night, from the table's existing `dark` column.
- **Golden warmth.**
- **Fire:** the stove's glow, strong at night.
- **Lamp:** on at night, in a storm, and in an overcast golden hour.
- **Beam:** clear, wind or heat around midday.

The levels change continuously and stay in step with `data-ps-light`. The mockup's three states are only samples of them.

**The night shading method is the builder's, chosen by measurement** (`perf-measure`). The mockup shades with SVG masks that hold a white copy of everything standing in front of a window, plus blend modes and a brightness filter. That is unmeasured cost and should not be assumed. Candidates:

- Every fill a class whose colour `ps.css` mixes toward its night value by the shade level (no masks).
- One static overlay with the window panes and the light pools cut out.

The result must match the mockup at noon, 18:00 and night:

- the windows and the crown's sky are never darkened;
- whatever stands in front of a window is;
- the stove's iron stays dark against its own glow.

## 7. The day's weather: one seed, inside and out

The room uses the same `Moment` as the plains: `momentAt(now)`, whose weather is `weatherFor(localDayNumber, season)`, seeded per local date. The windows therefore always show the weather the plains outside are having, and it is rebuilt on the same `weatherChanged` trigger (local midnight with the page open, or waking into another day). `momentAt(date, weather)` forcing a weather forces both. All six weathers map:

| Weather | Through the windows                                      | In the room               |
| ------- | -------------------------------------------------------- | ------------------------- |
| clear   | clouds by day; stars and the moon at night               | the golden hour's light   |
| wind    | more clouds, drifting faster                             | as clear                  |
| heat    | clear and bright                                         | warmer light on the floor |
| rain    | the overcast deck, streaks, drops on the panes           | dimmer by day             |
| storm   | a darker deck, heavier streaks, lightning in the windows | dim; the lamp lit         |
| snow    | white land, flakes, a drift on the sills                 | a cool, bright window     |

The mockup draws four of the six weathers; wind and heat are new.

**The crown has the day's weather too** (2026-12-02; the user: "why doesn't weather show (like rain or snow or wind) in the top glass skylight", and "it should reflect clouds and the sky's color as well"). Its sky was already the plains' (`--ps-sky-top` mixed with `--ps-sky-mid`, veiled on a wet day) and its stars, but the weather was the windows' only. Now the crown is one more opening for `windowWeather` and `windowMotion`: a fair day's clouds, lower in the opening, more and faster in the wind; a wet day's deck over all of it, the rain's streaks and drops on the glass, the snow's flakes (no sill for a drift); the storm's flash. Its veil stays the one drawn with its sky, and `.ps-yt-weather` is drawn after the crown's sky and stars, as it is after the views out. Calm treats it as a window: its first cloud drifts, and its rain or snow stays still, as on the plains.

## 8. Motion: the plains' rules, the plains' means

**The rules are ps-ng.md's, unchanged:**

- only `transform` and `opacity` animate;
- nothing animates inside an `<svg>`, and there is no SMIL;
- nothing is written per frame;
- no moving box is larger than the viewport;
- pose swaps go by opacity at 0.999/0.001;
- every delay is offset by `--psng-t`;
- the tiers are full, calm and still;
- a rest that ends on its own (a hidden or unattended page) freezes;
- reduced motion, Still and the open drawer snap.

A query is now just another view to `tierFor`.

**What moves is HTML over a static picture.** The room is one SVG that paints once per rebuild. What moves are HTML boxes laid over it in the same frame and clipped to their windows where needed. They join the group mechanism (`psng/groups.ts`, `psng-m-<group>`):

| Group     | What moves                                                                                                              | Status   |
| --------- | ----------------------------------------------------------------------------------------------------------------------- | -------- |
| `hearth`  | the stove's flames, as pose swaps (or the sun's canvas fire, `flame.ts`, if it measures better), and the lamp's flicker | new      |
| `steam`   | puffs from the pot, on the smoke group's keyframes                                                                      | new      |
| `clouds`  | clouds drifting across each window                                                                                      | existing |
| `weather` | rain sheets from `rain.ts` clipped to the panes, snow, the lightning flash                                              | existing |
| `stars`   | twinkling in the windows and the crown                                                                                  | existing |

- **Calm:** `hearth` and `clouds`.
- **Phone:** halves the particles, as outside.
- **Moving between plains and room is a cut,** as NG's `transition: none` already makes the frost.
- **Only one picture is in the render tree.** While the room shows, the plains leave it (`ps-private` takes `.ps-frost` out with `display: none`); while the plains show, the room does.
- **The room's markup is built on the first query,** so a user who never opens one pays nothing. It is kept until the theme unmounts, and rebuilt only for a new day's weather.

**Plan 1 ships the room still** (§13). Under today's rule a query is still anyway, and the still room is needed regardless for reduced motion and hidden pages.

**As built (plan 2, 2026-11-15).** The room is a stack of layers in `.ps-indoor`, bottom to top:

1. the back svg, with what is seen through the openings (the views out, their weather, the crown's sky), each overdrawing its opening;
2. `.ps-ym-panes`, the moving HTML panes (`windowMotion`);
3. the front svg, everything else, with holes at the openings (an even-odd clip; a mask re-rastered the svg off the pixel grid at fractional scales);
4. the glows as screen-blended layers of their own, the fire's in `.ps-ym-fireglow`;
5. the over svg, with the stove's second drawing, the dark firebox and its coal bed, and the still fire;
6. `.ps-ym-top`, with the moving fire, the lamp's flame and the steam.

One length, `--ps-ym-s`, places the HTML in the design frame as the svg's `slice` does. `psng/room-motion.ts` (`ROOM_MOTION_CSS`, adopted with the room's sheet) hangs the motion on NG's groups, in phase:

- `hearth`, a new group: the glow on the mockup's `flick` and the lamp's flame on its `flick-b`; since plan 3 (§16), the fire's three tongues licking on their own beats (`psng-yt-lick-a`, `-b`, `-c`), its core breathing (`psng-yt-core`) and in the door's box clipped to its opening, since 2026-11-21 the soft firelight of §16.1: three blurred layers of flame, six poses each, flowing into one another (`psng-yt-flow`), the embers' pulse (`psng-yt-embers`), the firebox's glow and a white-hot core, the same at full and in calm;
- `steam`, a new group: the smoke's keyframes;
- `clouds`;
- `weather`: the plains' own rain tiles, snow and flash, run by NG's rules;
- `stars`, which sleep by day with the plains' stars gate.

Each moving part swaps with plan 1's still drawing (`ps-yt-still-<group>`), and NG's catch-all still exempts the room's animated classes. Calm keeps the hearth; of the window clouds, the first of every window drifts and the rest are hidden under `psng-calm`; the rain, the snow and the storm's flash stay still in calm, indoors as on the plains (2026-12-03), as measured (§11.2; since 2026-11-30, §11.5: they all rested before). The fire burns while the plains' chimney smokes (plan 3: `--ps-in-burn`, the smoke's own level): its opacity and height follow the burn, and while the chimney sleeps the moving fire, its glow and the steam leave the render tree (`ps-off`, as the stars by day), leaving a dark door with a few embers. The sun's canvas never draws in a query, and a move between the plains and the room rewrites `--psng-t`, so the picture shown starts its loops where the clock puts them (a change of view that keeps the picture, a channel and Settings, leaves it alone). The browser census is `tools/scenarios/ps-yurt.mjs`.

## 9. Legibility

The floors do not change: 4.6 : 1 for text and 3 : 1 for marks (ps-theme.md §11). They must hold through whichever of the six words treatments the user has chosen, and through the header, composer, sidebar and chips, over the room's grounds, at every minute and in every weather:

- the window panes, which are the plains' own sky and land;
- the fire and the lamp;
- the iron, the orange paint, the cream wall, the roof and the poles;
- the night shade.

These grounds are in no ground list today. `grounds.ts` gains an indoor list, sampled from the picture's colours and the light levels, and `tools/ps/legibility.ts` sweeps it.

The glass tints are solved over the plains' grounds and published regardless of the view, and `theme-ps.mjs` asserts that a query publishes exactly what a channel does. The sidebar's tint is shared across views. The builder decides by measurement between:

- **one set of tints solved over both lists:** they stay independent of the view, but every channel's glass rises;
- **tints that depend on the view:** that assertion then changes. This is the one taken (below).

On the phone the message column reads the card tint the scene publishes (`--ps-g-tint-card`, `ps.css` near line 3472; about 0.44 at a clear June noon), capped at 0.66. The chrome reads the flat 0.78. Both must hold over the room as well.

**The builder check measured where the floors fail over the room at today's caps** (2026-11-14, the mockup's colours through `glass.ts`'s own compositing; throwaway scripts, nothing in the repo changed):

- **Desktop reaction chips:** over the stove's darkest iron (`#1c1d22`: its edges, legs and the door's frame), the soft ink reads 4.42 : 1 through the luminous glass at its 0.78 cap.
- **Phone reaction chips:** on the flat 0.78 glass, the soft ink reads 4.33 and the green marks 2.99.
- **Phone message column:** at the card's 0.66 cap under a mention's highlight, text reads 4.22 and faint ink 2.76. Over the rug the card needs 0.60, and over the iron 0.70.
- **Dusk:** shaded 0.37 toward night, just before the glass flips to night, the dark wood (`#5a341c`) and the rug's blue (`#24466e`) fail as well.

**The resolution (the user's choice):** the room's darkest colours lighten until every floor holds at today's caps. The stove's iron goes greyer; the dark wood (`#5a341c`) and the rug's blue (`#24466e`) go lighter; so does anything else the sweep finds. They move only as far as the floors need, so the room stays the approved room. In a query the scene publishes tints solved over the room's grounds, within the caps `glass.ts` already applies (`TINT_FLOOR` 0.40 to `TINT_CAP` 0.78), and a channel keeps its own, so channels are unchanged. (Corrected while planning, 2026-11-14: one set solved over both lists would raise every channel's glass, which "no change to channels" rules out.) If a ground still fails, its colour lightens further; the tints and caps do not move.

**What moved (plan 1 task 8, 2026-11-14).** Over the sparse sweep, all six weathers, at the caps: six colours, OKLCH lightness alone, each to the smallest value at which every held floor passes (`indoor.ts` `ROOM_COLOURS`). The worst moment was a storm just before the glass turns to night, when the room is shaded 0.36 toward night.

| Colour                                  | Was       | Now       | ΔL    | What it failed                                 |
| --------------------------------------- | --------- | --------- | ----- | ---------------------------------------------- |
| `ironShadow` (the stove's darkest stop) | `#18191d` | `#3d3e42` | +0.15 | the luminous glass's soft ink, 4.58 at the cap |
| `ironD` (the stove's door, legs, slot)  | `#1c1d22` | `#3c3d43` | +0.13 | the same                                       |
| `monitor`                               | `#1d212b` | `#383c47` | +0.11 | the phone's flat glass, soft ink 4.48          |
| `ironMid`                               | `#34363d` | `#3c3e45` | +0.03 | the same                                       |
| `pipe`                                  | `#383a41` | `#3b3d44` | +0.01 | the same                                       |
| `woodD`                                 | `#5a341c` | `#5d371f` | +0.01 | the same, 4.50                                 |

The rug's blue held without moving. Every held floor then holds over the room: the luminous glass at the query's tints, the phone's flat glass, the declared day and night glass, the day surface palette on the card and the glass column (and under a mention's wash), the night surface palette and its wash, and every light-treatment colour through the outline (`test/scenes/ps/legibility.ts`, "inside the yurt").

**What stays pinned, and one figure for the user.** The rim's and the glow's worst figures over the room equal the plains' pinned ones exactly (white 2.35 and 1.37; both set by the white cloud in a window, the same ground as outside). The scrim's far edge over the room is 2.04 at night (the plains' pin is 1.42), but **2.01 by day, 0.11 under the plains' 2.12** (the monitor under a mention, in a storm). It is pinned at 2.01 in the test, not held, as the plains' figure is; whether to lighten the monitor further for it is the user's call before this ships.

**The shadow family** (outline, rim, glow: white words with no surface) meets the room's brightest grounds instead: the cream wall, the roof and the window panes by day. These are the same kind as the plains' white clouds. The sweep pins their indoor worst figures beside the plains' accepted ones (`test/scenes/ps/legibility.ts`: under the rim and the glow, white over a white cloud reads 2.35 and 1.37). A worse indoor figure is the user's call before it ships.

## 10. What the scene publishes

`data-ps-light`, `--ps-halo` and `--ps-rim` are unchanged. In a query `data-ps-text` is `light` (`grounds.ts`), and the glass tints are the room's own (`glass.ts` `indoorTints`), subject to §9.

**My call:** in a query the top of the screen is the roof, not the sky. `--canvas-bg-color`, the `theme-color` meta and so the iOS status bar take the roof's colour at that minute, which makes `publishMoment` aware of the view. The iPhone status-bar check (ps-theme.md §12) is the user's to do on a device.

## 11. Cost

**The gate (my call, after the builder check):** the room may cost no more than the plains at the same tier, measured on the iPhone (`perf-measure`, ps-ng.md §11.5's method). Still stays absolute at 3 % or less. ps-ng.md's 30 % and 24 % ceilings are not the gate, because the plains themselves read 62–84 % at full on the iPhone. ps-theme.md §10.1's headless measure, where a channel at dusk is already 99 % busy, is for comparing two ways of doing one thing, not for passing.

- **Plan 1** picks the night shading method by measuring in Chrome on this machine.
- **The iPhone sitting is the user's,** with the room still, calm and full at noon, dusk, night and in a storm, as with ps-theme.md §12's status-bar check.
- **If calm reads over the plains' calm,** the window clouds leave calm before the stove's fire does, because the fire is what the eye finds first.

The static SVG paints once per rebuild; the minute tick writes custom properties only. The room's markup is heavy (the lattice, 72 poles, the furniture faces), so it is kept out of the render tree whenever the plains show.

### 11.1 The still room, measured (plan 1 task 10, 2026-11-15)

Headless Chromium 156 on this machine (56 cores; the 1-minute load 5–13 through the sitting, recorded per run), production builds served side by side: the room (this branch at plan 1 task 9) against the frosted plains (`6fa941e`, the commit before task 6). Each run is a first visit under ps on a pinned clock (2 January 2026, GMT, clear), `/join` a channel, then `/query`; it reads the long animation frames from the query's open, then 10 s of main-thread task time (`scene-rest.mjs`'s `taskLoad`: CDP `TaskDuration` per second of wall clock) and the scene's animations. Three rounds, the four slots rotated by one each round, at 1280 × 800 and on the phone profile (390 × 844 `--mobile`, CPU throttled 4×); one frost/21:00/phone run timed out, so that slot has two readings. Script: `tmp/yurt-check/perf.mjs` (scratch).

| Query, still, 10 s                            | Room        | Frosted plains |
| --------------------------------------------- | ----------- | -------------- |
| Desktop, 12:00                                | 0.07–0.08 % | 0.08–0.10 %    |
| Desktop, 21:00                                | 0.07–0.08 % | 0.07 %         |
| Phone 4×, 12:00                               | 0.29–0.35 % | 0.34–0.53 %    |
| Phone 4×, 21:00                               | 0.29–0.48 % | 0.37–0.39 %    |
| Style recalculations a second, CSS animations | 0, 0        | 0, 0           |

**The still room costs what the frosted plains cost, within noise,** far under the 3 % still gate, and no CSS animation runs in either.

**The first open costs more, once a page load.** The room is built on the first query and kept (task 6), so that query's open is one long frame: on the desktop about 104 ms (100–145) against the frost's 66 ms (57–108), and on the phone profile 492–593 ms against 180–364 ms. A CPU profile at 50 µs (three runs each, the frames mapped through the build's source map) puts `buildRoom` (`psng/scene.ts`) at 37–39 ms on the desktop and 188–203 ms on the phone profile, of which `roomMarkup()` generating the picture is 28–31 ms and 146–159 ms, the HTML parse (`insertAdjacentHTML`; the scene then holds 2 981 elements against 1 974 without the room) 6–7 ms and 29–30 ms, and the stylesheet 1 ms and 3 ms. The rest of the phone's difference is the first style, layout and paint of the room. The cause is generating the markup at run time; generating it once at build time, or before the first query while the page is idle, would take most of it away. Plan 1 does not tune it (the user's call).

**The shading method (§6) costs nothing at rest and one restyle when the light moves.** The room is coloured by classes whose `color-mix` reads the minute's levels (`indoor.ts` `roomCss`); at noon and at night the levels hold still, and none of the 24 windows above restyled anything. A change of `--ps-in-shade` and `--ps-in-warm` (five changes, two runs each) costs 30–36 ms of task time on the desktop (26–32 ms of it style recalculation, no layout) and 130–188 ms on the phone profile (117–157 ms style): once a minute while the light moves, at dawn and dusk. No other method was built to compare (the plan fixed this one); an overlay that shades the whole picture in one layer would trade that restyle for a blend over the screen, and would be measured against this if the restyle shows on the iPhone.

The iPhone sitting (§11's gate) is the user's.

### 11.2 The moving room, measured (plan 2 task 6, 2026-11-15)

Headless Chromium 156 on this machine, the production build of plan 2 task 5. Each run is a first visit under ps on a pinned clock (GMT), `/join` a channel and 10 s of its main-thread task time (`scene-rest.mjs`'s `taskLoad`), then `/query`: the long animation frames of the room's first open and 10 s of the query's task time, the scene's animations counted in both. The motion setting (`psAnimation`) is full or calm; still is reduced motion emulated. Profiles: 1280 × 800, and the phone profile (390 × 844 `--mobile`, CPU throttled 4×). Three rounds of seven slots, rotated by two each round. The 1-minute load ran 8–40 through the sitting (other sessions on the machine), recorded per run. These are Chrome figures, which rank only. Script: `tmp/yurt-check/perf2.mjs` (scratch).

Each figure is the median of three, with its range:

| Slot                               | Desktop: channel → query           | Phone 4×: channel → query               |
| ---------------------------------- | ---------------------------------- | --------------------------------------- |
| Full, clear noon                   | 9.1 % (8.2–14.9) → 2.4 % (2.3–2.5) | 34.1 % (32.7–35.4) → 23.5 % (21.2–26.4) |
| Full, rainy noon                   | 11.6 (10.6–18.9) → 3.0 (2.7–3.2)   | 44.7 (43.1–46.8) → 33.1 (32.3–33.3)     |
| Full, clear 21:00                  | 6.4 (6.4–7.0) → 3.5 (3.4–3.6)      | 30.1 (29.9–61.7) → 36.1 (33.1–70.9)     |
| Calm, clear noon, clouds moving    | 1.9 (1.6–2.3) → 2.0 (1.9–2.2)      | 4.5 (4.3–6.3) → 20.4 (18.2–42.0)        |
| Calm, clear 21:00, clouds moving   | 2.0 (2.0–5.4) → 2.0 (2.0–2.1)      | 14.6 (3.9–14.8) → 20.5 (20.3–44.0)      |
| Calm, rainy noon                   | 1.9 (1.5–2.6) → 0.16 (0.15–0.24)   | 17.3 (4.2–18.0) → 2.0 (1.1–2.3)         |
| Calm, clear noon, clouds resting   | 2.2 (2.2–2.9) → 0.18 (0.17–0.33)   | 6.4 (4.2–18.5) → 1.1 (1.0–1.4)          |
| Calm, clear 21:00, clouds resting  | 2.9 (2.0–5.1) → 0.23 (0.16–0.30)   | 4.9 (4.7–17.6) → 1.1 (1.1–2.2)          |
| Still (reduced motion), clear noon | — → 0.08 % (0.08–0.13)             | — → 0.45 % (0.32–0.52)                  |

**Still stays far under 3 %. At full the query costs less than the channel in every slot but one.** On the phone profile at a clear 21:00 it read 36.1 % against 30.1 %; leaving out the one run of each at a load of 34, 33.1–36.1 against 29.9–30.1. Single runs with one group off, at a load of 33–40 (rank only), point at what the room adds at night:

- the windows' twinkling stars: the query fell from 70.6 to 53.0 without them;
- then the window clouds, 61.3, and the steam, 61.4;
- then the hearth, 65.2;
- the glow's flicker alone, 67.5, so it is not what crosses.

Plan 2 does not tune this (the user's call). The candidates are fewer twinkling stars in the windows, or window clouds drawn as the plains' HTML clouds rather than an svg each.

**Calm read over the plains' calm with the window clouds moving, so they leave calm (spec §11).** On the phone profile a calm query read 20 % against the channel's 4.5 % at noon, while the hearth's flickers alone (a rainy noon) cost it 2 %. `room-motion.ts` now rests the window clouds under `psng-calm` and shows their still drawing, and calm in a query then costs about a tenth of calm in a channel. (Since 2026-12-01 the first cloud of every window drifts in calm, the clouds drawn as blobs: §11.5.)

NG's cloud drift recalculates style each frame in both views: about 47 a second in a calm channel on the phone profile, and 55–60 in a query with its window clouds moving. Neither taking the panes' clip, container or overflow away nor `will-change: transform` changed that. The room's clouds, an svg each, cost more per frame than the plains' blob clouds.

**The first open is what it was in §11.1.** Its long frame was about 110–120 ms on the desktop (§11.1: 104) and about 477 ms on the phone profile (§11.1: 492–593). A 50 µs CPU profile puts `buildRoom` at 35–38 ms on the desktop and 148–210 ms on the phone profile:

- `roomMarkup()`: 27–29 ms and 112–167 ms;
- the HTML parse: 5.5 ms and 23–28 ms;
- the stylesheet, now with the motion's: 1 ms and 4–5 ms.

The iPhone sitting is the user's.

### 11.3 The stove's fire, measured (plan 3 task 3, 2026-11-15)

§11.2's method and script, on the production builds, with one change: plan 2's own build (`90d818bd2`, local develop before plan 3) served beside plan 3's and measured in the same sitting, in place of §11.2's figures. The 1-minute load was 2–4 throughout (§11.2's sitting ran 8–40), so this sitting reads lower than §11.2 everywhere; its two builds compare with each other, not with §11.2. A clear 21:00 (2 January), full and calm, three rounds of four slots rotated by one each round; the noon rows are single runs. These are Chrome figures, which rank only.

Each 21:00 figure is the median of three, with its range:

| Slot                                | Desktop: channel → query          | Phone 4×: channel → query               |
| ----------------------------------- | --------------------------------- | --------------------------------------- |
| Full, clear 21:00, plan 2           | 7.0 % (6.9–7.1) → 2.7 % (2.5–4.0) | 27.4 % (25.6–28.8) → 30.3 % (29.6–34.3) |
| Full, clear 21:00, plan 3           | 6.8 (6.5–7.4) → 4.1 (3.9–4.1)     | 27.1 (26.0–27.6) → 34.6 (33.7–34.8)     |
| Calm, clear 21:00, plan 2           | 2.1 (1.8–2.3) → 0.16 (0.16)       | 4.2 (3.5–4.3) → 0.95 (0.92–1.04)        |
| Calm, clear 21:00, plan 3           | 2.0 (1.9–2.2) → 1.7 (1.6–2.0)     | 4.5 (3.5–4.8) → 18.9 (18.7–20.8)        |
| Full, clear noon, plan 2 (one run)  | 10.0 → 2.4                        | 30.4 → 21.4                             |
| Full, clear noon, plan 3 (one run)  | 7.8 → 2.3                         | 32.0 → 17.2                             |
| Still, clear noon, plan 3 (one run) | — → 0.09                          | — → 0.27                                |

**Calm at night reads over the plains' calm.** On the phone profile a calm query at 21:00 read 18.9 % against the channel's 4.5 % (plan 2: 0.95 %), and the page recalculated style 60 times a second against plan 2's 2. A phone's Auto is calm (tiers.ts), so this is every phone's default in a query at night. That is the case §11 names, where the fire would be the next to leave calm; §16 keeps the dance in calm. Plan 3 leaves it as built and reports it: the two sections disagree, and §11's gate is the iPhone sitting.

**The trigger is the page; what each tick costs in the room is not settled.** Single runs on the phone profile, calm at 21:00, rank only:

- One CSS change at a time, none moved it from 17–21 %: no clip, no size container, no overflow, the licks without skew, the burn's opacity pinned, the licks alone off, the core alone off.
- With the licks and the core both off the query read 0.85 %, and with the fire hidden 0.87 %.
- The same six animations, with the tongues and the core on the lamp's opacity flicker in place of their licks, read 1.08 % with 2 recalculations a second.
- A probe with a plain transform animation (its `animation` set inline and `important`, so NG's catch-all leaves it alone) recalculated style 60 times a second wherever it stood: on `body`, `#theme-scene`, `.ps-indoor`, `.ps-ym-top`, `.ps-ym-fire` and `.ps-ym-flames`. With no probe it was 2 a second.
- Chrome's trace reports no compositing failure for any of the room's six animations. A bare page built the same way composites the same keyframes at under one recalculation a second: the clip, the size container, the isolation, the screen-blended glow, the burn-scaled parent, the svg gradient and the delay from a custom property.

So in this headless Chromium every transform animation in the app's page is ticked on the main thread and opacity animations are not: §11.2's finding for NG's own cloud drift. That explains why there is a tick every frame, not what it costs. A calm channel also restyles every frame (about 47 a second, §11.2) and reads 4.5 %, while the calm query restyles 60 a second and reads 18.9 %: a tick costs about three to four times as much in the room, which has about 1,000 more elements (§11.1), whatever the number of moving boxes. Giving the tongues and the core layers of their own (`will-change: transform`) did not change it (18.7 % against 17.8 %, two runs each). Whether a phone's compositor ticks the same way is for the iPhone sitting (§11), with the room calm at night first.

**At full the night costs a little more, and the day less.** At full a 21:00 query read 34.6 % against plan 2's 30.3 % on the phone profile, and 4.1 against 2.7 on the desktop: the four dancing boxes on top of the drift's recalculation every frame. That widens §11.2's open breach, where the query at night already cost more than the channel (now 34.6 % against 27.1 %). At a clear noon the fire, its glow and the steam are out, and a query read 17.2 % against plan 2's 21.4 % on the phone profile (single runs).

The candidates are the user's call:

- keep the dance in calm, as built (§16);
- in calm, let the tongues and the core flicker by opacity instead of licking: 1.1 % in Chrome, but a flicker rather than a dance;
- find out what a tick costs in the room (the trace's restyled elements and paint per frame, a calm query against a calm channel): a room-side cause could keep the dance in calm and narrow the full tier's breach too;
- decide after the iPhone sitting.

**The user's call (2026-11-16): in calm the flames flicker.** "in calm, make the flames flicker instead of dance". The tongues and the core now fade on the mockup's two flickers, each on its own beat and offset, and dance only at full. Measured the same way, a calm query at a clear 21:00, three runs each at a load of 3–4: 0.18 % (0.17–0.18) on the desktop and 1.05 % (1.05–1.13) on the phone profile, with 2 recalculations a second. That is back under the plains' calm (2.2 % and 4.5 %) and level with plan 2 (0.16 % and 0.95 %). Full keeps the dance, and its open breach (above).

Scripts: `tmp/yurt-check/perf3-run.sh`, `perf3-iso.sh`, `probe-anc.mjs` and `trace-fire.mjs` (scratch).

### 11.4 The room made real: what it adds (2026-11-27)

The furniture's missing parts, the contact shadows and the outside in the windows add static markup, nothing that moves: the room's markup went from 1,277 elements (201.9 KB) to 1,413 (about 245 KB), +10.6 % elements and about +21 % bytes (`roomMarkup()`, counted in node at 28b53f761 and after; the back window's view draws only the part of the ranges it shows). Each animation tick, the minute's restyle at dawn and dusk and the first open of a private conversation scale with the room's elements (§11.1–11.3), so those may be about a tenth dearer; they were **not measured** in this change (no Chrome ranks before and after, and no iPhone). That is open: the iPhone sitting that measures the plains' shooting stars in calm (ps-ng.md) measures a private conversation's first open, its dawn restyle and its full and calm tiers against §11.1–11.3 too.

### 11.5 The window clouds in calm, measured (2026-11-30, revised 2026-12-01)

The user, 2026-11-30: "the clouds dont move in the private message view on 'calm' setting", then "make them cheaper, then let a few drift". Calm had rested every window cloud (§11.2). The window clouds became blobs (`room.ts` `WINDOW_CLOUD_BLOBS`, four rounded `<i>` in the plains' cloud colour) rather than an svg each, and calm drifted one cloud, the back window's, resting it while the stove burned. Then, 2026-12-01: "the clouds are only moving in one of the windows inside. not all". **Calm now drifts the first cloud of every window, day and night, beside the fire too, and hides the rest** (`room-motion.ts`: `.psng-calm .ps-ym-cloud ~ .ps-ym-cloud`; `ps-room.mjs` checks each window at a calm noon and a calm night: one cloud shown and running, no still cloud).

**Why a drift costs Chrome so much (2026-12-01): the page's intersection observers.** Headless Chromium restyled a drifting window cloud on the main thread 60 times a second. A transform slide on a bare page composites in the same browser, flags and harness (0 restyles a second, `--disable-gpu`, phone or desktop); the same square appended to Seance's page restyles 60 a second, with the scene hidden, every stylesheet off, or the constructed sheets cleared. Removing nodes finds `.chat`, the message log, and stopping one observer from observing ends it: `MessageList.vue`'s history observer (`root: chat`, watching the "Show older messages" button), the only one in that test's page. Any intersection observer does it: on the bare page one on the viewport, or one rooted on a scrolling box, turns the composited slide into 60 restyles a second. Observed: while an observer is live, every frame with a transform animation on the page is a main-thread frame that restyles every running animation; opacity animations alone (the fire's 22 are all opacity) cause none. So one drifting cloud beside the fire cost five times one alone, and a calm channel's own two drifting clouds pay it too. **The cost is real in Chrome for as long as the chat keeps an intersection observer**; the fix belongs to the message list (it is not the theme's): evilnet/seance#365 (`chat-in-view`) tells it without one. With it, this branch's calm query cost 0.1 % at a clear noon and 1.5–1.8 % at a winter night beside the fire, a calm channel 0.1–0.2 % (2026-12-01, the same method, two passes; headless Chromium, unverified in headed Chrome and in Safari).

The sittings, as measured on 2026-11-30, all with that observer in the page: headless Chromium, the production build, a phone viewport (390 × 844), the CPU slowed 4×, calm, a clear moment pinned (a summer noon, 2026-07-10 12:30 UTC; a winter noon, 2027-01-10 12:30; a winter night, 2027-01-10 22:00, the stove lit). Each slot connects to a stand-in ircd, measures a calm channel, then the query: main-thread task time over three 10 s windows, the median and its range; two passes a sitting, the second reversed; load 4–8, **rank only**. Sittings A (every back-window cloud drifting), B (the same at night), C and D (one drifting), E (one by day, none while the stove burned).

| Calm query                                     | Sitting | Pass 1              | Pass 2              | Calm channel, same runs |
| ---------------------------------------------- | ------- | ------------------- | ------------------- | ----------------------- |
| Summer noon, one cloud drifting                | C       | 4.2 % (2.1–4.9)     | 3.7 % (1.0–4.6)     | 5.6 %, 5.8 %            |
| Winter noon, one cloud drifting (as shipped)   | E       | **3.5 %** (2.3–6.0) | **4.3 %** (1.7–4.9) | 6.9 %, 6.2 %            |
| Winter noon, no cloud drifting                 | D       | 1.0 % (0.0–2.2)     | 1.2 % (0.0–2.1)     | 5.4 %, 6.2 %            |
| Summer noon, every window cloud drifting (3)   | A       | 14.5 % (6.2–15.7)   | 14.4 % (6.2–18.7)   | 6.0 %, 7.3 %            |
| Summer noon, old: every svg cloud drifting (3) | A       | 11.5 % (5.6–16.7)   | 13.3 % (5.4–15.6)   | 6.8 %, 8.6 %            |
| Winter night, the fire lit, one cloud drifting | B       | 15.1 % (5.7–17.3)   | 14.0 % (4.9–17.2)   | 3.1 %, 2.6 %            |
| Winter night, the fire lit, as shipped         | E       | **0.1 %** (0.1–4.4) | **0.1 %** (0.1–4.8) | 1.9 %, 1.9 %            |

As shipped on 2026-12-01 (a cloud drifting in every window, day and night), the same method, two passes, load 5–5.5, rank only:

| Calm query, as shipped 2026-12-01  | Pass 1             | Pass 2             | Calm channel, same runs |
| ---------------------------------- | ------------------ | ------------------ | ----------------------- |
| Summer noon, three clouds drifting | 17.0 % (7.1–18.5)  | 15.7 % (6.5–17.1)  | 7.1 %, 6.2 %            |
| Winter night, the fire lit, three  | 26.0 % (11.0–30.0) | 27.6 % (12.0–32.4) | 3.0 %, 2.5 %            |

Read with the finding above: every row is the observer's main-thread restyle of whatever animates, growing with the number of running animations. By night a calm query now costs Chrome about what full motion did (28–36 %, the three-build comparison of 2026-11-30), until the chat's observers go. The blobs were no cheaper than the svg clouds in Chrome (sitting A); a drift in plain % of its track, no container unit and no variable in its keyframes, restyled as often (11.4 % and 13.0 % beside the fire) and was not kept.

**Rain and snow in calm (2026-12-01; undone 2026-12-03).** The user, 2026-12-03: "Calm is animating weather in the yurt now; this is due to my misunderstanding what calm was … it should mimic the same animation conditions indoors as outdoors": calm leaves the wet weather still indoors too, as on the plains, and the rules below are gone. The record of what they were and cost: the user, 2026-12-01: "let rain and snow fall in the windows in calm". Calm keeps the plains' wet weather still, but in the windows one of the three rain sheets falls (two tiles a window) and the first twelve flakes, the plains' own fall restarted over NG's still, in the panes only (`room-motion.ts`; `ps-room.mjs` checks a rain and a snow day). The same method, a calm query against a calm channel: with #365, 1.7–2.0 % on a rain day (six moving tiles) and 1.6–2.3 % on a snow day (36 flakes), against the channel's 0.2–0.3 %, no restyle a frame; without it, one pass, 18.7 % and 42.6 % against 6.9 % and 11.9 %, every flake restyled every frame. So this wants #365 first.

**Still to measure, on the user's iPhone** (WebContent + GPU + backboardd, the perf-measure skill): a calm query with a cloud drifting in every window, at a clear noon and at a winter night with the fire lit, against a calm channel and against still. WebKit composites a transform drift, but a moving layer is not free there: the plains' clouds in calm cost 28–30 % of a core on the iPhone, all of it backboardd (`ps-ng.md` §11.4), and the skill puts a small moving layer at about 2–4, so three windows might add 6–12. WebKit repaints a moving svg sprite, which the blobs avoid.

## 12. Tests and checks

**Mocha:**

- `test/scenes/ps/yurt.ts`: the projection and near-plane clipping; `test/scenes/ps/room.ts`: every piece's faces, and a markup census (no SMIL, unique ids, colours through classes or custom properties).
- The weather mapping for all six weathers.
- `tiers.ts`'s truth table: a query no longer forces still.
- `test/helpers/psWords.ts` loses the `wordsFor` test with the withdrawn rule (§15).
- `mount.ts`: a query shows the room and drops the plains; a query freezes and thaws as a channel does; destroy after a query leaves nothing.
- The legibility sweep over the indoor grounds.

**Browser:** a new `tools/scenarios/ps-yurt.mjs` covering:

- a query shows the room;
- every forced weather shows indoors and matches the plains outside (the same `data-weather`);
- the colours follow the hour across a pinned clock;
- the animation census in a query (known groups only, `transform`/`opacity` only, nothing animating inside an `<svg>`);
- the freeze on a hidden or unattended page, and reduced motion's snap;
- 390 × 844, 932 × 430 and an ultrawide window;
- screenshots at pinned moments.

**Changed on purpose:**

- `theme-ps.mjs` `checkFrosted` becomes a room check, and its `FROST_STATE` stops reading `.ps-sun` (done, plan 1 task 9; the room runs in a query since plan 2).
- `ps-ng.mjs` `frozenCensus` in a query becomes "a query runs as a channel does" (done, plan 2 task 5: `queryMoving`).
- `ps-scene-settings.mjs` loses its query checks with the withdrawn rule (nothing to change: the rule never landed, §15).

**Docs:**

- ps-theme.md §5.7 points here.
- `docs/resources/ps-theme-map.md` describes the room.
- The stale frost notes the research found (the frost "eases over `--ps-flip`" in ps.css and §5.7; §5.7's classic-renderer "Still" bullet) go with it.

## 13. Plans

1. **The still room.**

   - `yurt.ts` and the markup.
   - Colours by the minute and the light levels.
   - All six weathers from the engine.
   - The room in a query with the plains out of the render tree.
   - The legibility sweep and whatever it decides about tints.
   - Publishing.
   - The tests.

   A query stays still in this plan.

2. **Motion.** The indoor groups (`hearth`, `steam`, and the window `clouds`, `weather` and `stars`), the tier change (a query no longer forces still), freeze and thaw in a query, and the budget measured.

3. **The fire** (§16). The stove burns while the chimney smokes and goes out by day, and its flames dance.

## 14. Left to the builder

- Small moves of a piece so the projection sits well on real screens.
- The night shading method (§6).
- HTML poses or the canvas for the fire.
- How the window sun and moon are placed.
- Pose and particle counts within the budget.
- How the SVG is anchored in CSS.
- Whether the room is built from strings, as `plains.ts` is.

## 15. Before any code

The uncommitted change on this branch that made a private conversation always Glass (2026-10-28: `helpers/psWords.ts` `wordsFor`, `settings.ts` `applyPsWords`, the watch in `App.vue`, its test, its scenario checks and its notes in `docs/projects/ps-words.md` and `docs/resources/ps-theme-map.md`) is withdrawn by the user's answer in §4. It is not committed. Plan 1 begins by backing it out, with the patch kept so it can be recovered.

## 16. The stove's fire (2026-11-15)

**Status: built, 2026-11-15** (plan 3, `docs/projects/ps-yurt-plan-3.md`, on `ps-yurt-fire`); approved by the user the same day. Its cost in Chrome is §11.3: a calm query at night reads over the plains' calm, left to the user.

### Intent

The user, after plan 2: "the fire isn't animated. I'd like good fire animation for the inner yurt in the stove (at night time or in the cold seasons - or whichever times the yurt normally emits smoke from the external view)".

As built, the stove burns at every hour. Its only motion is the mockup's opacity flicker (§8, plan 2), which never changes the flames' shape, so the fire reads as still.

### Decided

**The stove burns while the chimney smokes, and goes out by day.** This is the user's choice A, over:

- a fire that always burns and only dances at night;
- winter days that burn and smoke all day, which would change the plains too.

The plains' yurt smokes from dusk to dawn in every season. Its smoke opacity is `palette.ts` `smokeOpacity` = min(1, (dark − 0.38) / 0.62 × 1.2), with no seasonal term.

- **One rule for both:** the room's fire follows that same value. It catches as the smoke starts (small at dusk) and burns full by night.
- **By day the stove is out:**
  - a dark door with a few dull embers glowing in its coal bed;
  - no fire glow in the room;
  - no steam from the pot.
- **The lamp is unchanged:** it is lit at night, in a storm, and in an overcast golden hour.
- **A stormy day is out too:** the chimney does not smoke then.

**The flames dance.** This is the user's choice A, approach A below. In the stove's door:

- three flame tongues and a bright core, each licking up from the coals on its own beat, stretching and leaning about its base;
- a few sparks rising inside the door;
- the stove's glow pulsing on the mockup's `flick`, as now.

The flames' size and strength follow the fire's level: small at dusk, full by night.

**Tiers:**

- Full: the flames, the core, the sparks and the glow. As built since 2026-11-21 (§16.1): the flowing soft firelight, with no sparks.
- Calm: the flames, the core and the glow, without the sparks. Phones on Auto are calm. The flames flickered in calm rather than danced from 2026-11-16; since 2026-11-21 calm shows the same flowing fire as full (§16.1).
- Still, reduced motion, a frozen rest or the drawer open: the still fire while it burns, the embers while it is out. Since 2026-11-21 the still fire is one frame of the soft firelight (§16.1).

### Approaches

Shown side by side in an Artifact; the user picked A:

- **A. Dancing flames** (chosen): each tongue and the core is an HTML box over the door with its own svg, moved by `transform` and `opacity` alone; the sparks rise the same way. It is cheap, follows ps-ng.md's rules, reads at the stove's real size (about 60 × 57 px at 1280 wide), and runs in calm.
- **B. Flipbook:** four drawn fires swapped by opacity (0.999/0.001), as the birds' wings are. It is as cheap, but hand-drawn and storybook-like.
- **C. Canvas fire:** a small fire simulation drawn every frame, like the sun's (`flame.ts`). It looks the most natural, but costs per-frame work, so it would run at full only, and phones on Auto would see a still fire.

### Consequences

- **The levels:**
  - `indoor.ts` gains a level for the fire's burn, the chimney's smoke value.
  - `--ps-in-fire`, the glow, becomes min(1, burn × (0.8 + 0.18 × storm)). That is 0 by day and the same 0.8 as now at full night.
- **The swaps and gates:**
  - The still fire shows only while the fire burns. As built, the embers are always drawn and the fire burns over them, so by day they are all the door shows.
  - The moving fire, the sparks and the steam take `ps-off` while the stove is out. That is the stars' gate (plan 2): nothing animates unseen.
- **Legibility:** the sweep loses the day's grounds under the fire's glow, which only removes light. As built it gains the door: the firebox and its coal bed are room colours, as dark as the floors allow by day (about the door's own iron), and the firebox darkens behind the flames only once the night glass is up (`cavity`), each swept at its strength (the final review of plan 3). The night is otherwise unchanged.

### Non-goals

- No change to the plains or their smoke.
- No seasonal fire.
- No canvas fire.
- No change to the lamp.

### Left to the builder

- The tongues' exact shapes, sizes and beats (the Artifact's are a start: 0.95, 1.2 and 0.8 s; the core 0.45 s).
- How many sparks.
- How the embers are drawn.
- Whether the embers pulse by day. The design's call: they are still, so nothing moves by day.

### 16.1 The fire redrawn: soft firelight, flowing (2026-11-21)

**Status: built, 2026-11-21**, approved by the user from the fire's Artifact (version 4, "Soft firelight, flowing").

**Why.** The user: "I don't love the fire. It looks too childish of an animation with the quality of the rest of the scene. can you improve the fire effect without a great performance loss?" Two rounds of hard-edged flame shapes did not land ("i don't think any of them look very great"). At the stove's real size, about 60 pixels across, a hard edge reads as an icon. Soft edges and light that glows read as fire. The soft firelight landed, but "it feels very choppy; the smooth edges look great though". The flowing version was "very good. i'll take that".

**What it is** (`client/js/scenes/ps/flames.ts`, `room.ts`, `psng/room-motion.ts`):

- **Three layers of flame:** red outside, then orange, then yellow. Each is a body joining the feet of two to four tongues. Each tongue has a bulging foot, a pinched waist and a curling, pointed tip, and sometimes a smaller fork.
- **Blur:** each layer is blurred in its own svg, the outer most (1.7 units), then 1.15 and 0.7. The blur is rasterized once, when the room is built.
- **Light:** a white-hot core sits between the outer flame and the two inner ones. The mid flame, the inner flame and the core are screen-blended over the outer, so they add light to it.
- **Embers and glow:** behind the flames, the firebox glows (`psng-yt-flick`, 1.2 s) and the embers pulse (`psng-yt-embers`, 2 s, alternate).
- **Six poses a layer:** drawn as one loop, so each tongue's height, lean, sway and fork follow slow waves through it. A pose differs only a little from the next, and the loop wraps.
- **The flow:** each pose fades in over a sixth of its layer's beat, holds for a sixth, and fades out over a sixth while its neighbours fade (`psng-yt-flow`). One pose is always at full, so the flames morph without a break. The outer layer turns over every 1.8 s, the mid every 1.35 s and the inner every 1 s, so a shape changes every 0.17 to 0.3 s, as quick as real fire flickers, and the whole never visibly repeats. It was built at 3.6, 2.7 and 2.1 s; the user, 2026-11-22: "the flames transition animation would look better if it cycled faster, more like real fire".
- **Opacity only:** nothing in the fire moves by transform.
- **The flat flame space:** 60 by 54 units, with the flames standing at 50. It is stretched over the door's opening and clipped to it, so the fire still follows the burn: its strength and height.
- **Tiers:**
  - Full and calm show the same fire.
  - Still, reduced motion and the like show its first pose, blurred, in the over layer.
  - The sparks went with the dancing tongues; the version the user chose has none.
- **What it replaces:**
  - plan 3's dancing tongues, core and sparks;
  - the calm flicker of 2026-11-16;
  - plan 1's still fire.
- **Tests:**
  - `test/scenes/ps/flames.ts` pins that the loop flows: each pose looks more like the next than like the pose across the loop. Independently drawn poses, which is how the choppy version moved, fail that.
  - `room.ts` and `room-motion.ts` pin the markup and the flow.
  - `tools/scenarios/ps-yurt.mjs` counts the 18 poses flowing at full and in calm.

**Cost.** §11.2's method, against the fire it replaces (the dance, with calm's flicker), both builds served side by side in the same sitting. A clear 21:00, the phone profile (390 × 844, CPU throttled 4×), three rotated rounds; the desktop once each. The load ran 2–13, so these figures rank only. Script: `tmp/yurt-check/perf5-run.sh` (scratch). Each phone figure is the median of three, with its range:

| Slot, clear 21:00                 | Before          | Soft firelight  |
| --------------------------------- | --------------- | --------------- |
| Calm, phone 4× (a channel: 3.5 %) | 1.0 % (0.9–1.1) | 1.6 % (1.5–1.6) |
| Full, phone 4× (a channel: 26 %)  | 37.8 % (32–38)  | 39.5 % (39–57)  |
| Calm, desktop (one run)           | 0.18 %          | 0.27 %          |
| Full, desktop (one run)           | 4.4 %           | 4.1 %           |

Calm, which is a phone's Auto, costs about half a point more and stays well under the plains' calm. Its style recalculations stay at 2 a second, so the fading never reaches the main thread. Full costs a point or two more, within this sitting's noise. The 18 poses, the core, the glow and the embers are 21 composited layers in a box about 60 pixels across.
