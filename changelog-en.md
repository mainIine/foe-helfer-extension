## Extension Changelog

##### 5.1.1.0
**Update**

- FP Collector:
  - Forge Points from motivating and polishing have their own name in the list

- Statistics:
  - New tab in the rewards: everything motivating and polishing brings you, including "Aid all"
  - With the finds of the Seed Vault, Truce Tower and Rain Forest Project

**Bugfixes**

- Collect-all blocker:
  - No longer blocks when the only unmotivated building left has been plundered
  - No longer gets stuck after the game has started

- Blue Galaxy:
  - No longer suggests plundered buildings

- Production overview:
  - Plundered buildings are no longer listed as "Done"
  - Up to date right away when you speed up a production or clear a plundered building

- Settlements:
  - The production per 5 hours is also correct right after moving roads and buildings

- Statistics:
  - Tabs stay in the header even with long texts, e.g. in French or Polish

- Town overview:
  - An open map in settlements and the Quantum Incursion immediately shows what you build, remove or clear away
  - Newly placed roads connect the buildings next to them again right away

---

##### 5.1.0.1
**Bugfixes**

- Privacy:
  - Your name and portrait only go to foe-helper.com if your API token is entered
  - Opening a GB only transfers costs, bonuses and rewards, no more players or guilds

- Device sync:
  - Other browser extensions have no access to the data of the helper

- Menu:
  - No longer missing after an update of the helper, the note about the new version can be closed again
  - Also appears if the browser cannot open the saved data of the helper, e.g. on a full drive

---

##### 5.1.0.0
**New**

- Device sync:
  - Statistics, guild data, investments, FP Collector and more stay the same on all your devices
  - Stored in your own cloud storage

- Stock alarm:
  - Message when goods, treasury goods or units run low and when currencies are almost full
  - Also on your phone if you like (Push Hub or 🔔 in the statistics)

**Update**

- Blue Galaxy:
  - Choose preferred buildings to keep them on top of the list (cog of the box)

- Board Rewards:
  - Collected rewards stay at the end of the list, ticked and crossed out

- Efficiency rating:
  - The export contains the ID of the building

- Event Cockpit:
  - Can be moved into its own window
  - Tips for many more tasks, e.g. constructing buildings, donating goods, armies and negotiations
  - Tips first name what is already in your inventory
  - Tips name the kit that finishes many productions at once

- Building tooltip:
  - Shows the Historical Ally living there with picture, level and combat boosts

- Guild Battlegrounds:
  - Export of the snapshot log with every single entry (cog of the box)

- Historical Allies:
  - Export of the boost matrix as CSV or JSON (cog of the box)

- FP Investments:
  - Export of the open and the finished levels as CSV or JSON (cog of the box)

- GB Goods Planner:
  - Buildings are sorted by era, the matching one first, then by goods
  - Buildings already moved to another era are listed on top in green
  - Rows can be marked with a click

**Bugfixes**

- Pop-out windows:
  - Copying to the clipboard works

- Blue Galaxy:
  - Collected buildings no longer return to the list after half an hour

- Event Cockpit:
  - The tip for spending Forge Points first names the GBs whose level is furthest along

- Export:
  - Texts with a semicolon no longer shift the columns, explanations below the table are left out

- Guild Battlegrounds:
  - The calendar in the snapshot log marks the selected date range

- Historical Allies:
  - Disbanded allies disappear from the overview right away and no longer count for their building
  - Your own allies no longer count for single buildings in other players' cities

- Calendar:
  - The number of days is shown in your language while selecting

- GB Goods Planner:
  - Opened and closed eras stay that way, even after reloading the game
  - The “Days” column is fully visible in Spanish and French, too

- GB Calculator and GB Cost Calc:
  - Your own gold tier percentages stay, even with a Contribution Boost (Gold) from research

- Menu:
  - Moved icons land exactly where you drop them in the bottom bar and the box, too

- News:
  - The first start on a new device only shows the latest announcement instead of all the old ones

- Settlements:
  - The production per 5 hours is correct right after building, removing and placing roads

- Town overview:
  - Removed obstacles in settlements and the Quantum Incursion disappear from the map
  - Placing or removing roads instantly changes which buildings count as connected
  - Buildings at two-lane roads count as connected

- Statistics:
  - Delta view keeps the colors of the goods when several eras are selected
  - Delta view shows the bars on the right day and stacked correctly
  - PNG, table and CSV are now clearly visible buttons in the bar at the top, the table is readable again
  - Buttons and chart also respond in the pop-out window
  - The date range can also be picked in the pop-out window, today is always selectable
  - A narrow pop-out window no longer cuts off the buttons

---

##### 5.0.3.0
**Update**

- Shop assistant:
  - New column “Values” with efficiency, FP, goods and battle boosts

**Bugfixes**

- Efficiency rating, tooltip and guild members:
  - Guild goods of e.g. Air Corps Hangar now count

- Ascended buildings:
  - Expiry notifications no longer appear twice

- GB Calculator:
  - Saved gold tier percentages follow a raised Contribution Boost (Gold)

- Town overview:
  - Expansion counter includes expansions placed after opening the map

---

##### 5.0.2.0
**Update**

- Docs:
  - Documentation in all 22 languages, the [?] buttons open it in your language

- Efficiency rating:
  - New column “Older era goods” (off by default)

- Event Cockpit:
  - Event quests in boxes like in the game, “OR” line for alternatives

- Guild Battlegrounds:
  - Race button (🏁) also when a sector next to the target opens earlier for rivals

- Languages:
  - All 22 languages of the game – new are Finnish, Japanese, Norwegian and Thai

- Translations:
  - All languages fully translated, wrong translations fixed

**Bugfixes**

- Date picker:
  - Month and day names in Danish

- Ascended Buildings:
  - Remaining time in your language

- Event Cockpit:
  - “no production building” tip without an empty era

- Merger game:
  - Swapped tooltips for workers and soccer balls

- Power leveling:
  - Window no longer jumps to the right on opening

- Statistics:
  - Guild treasury and goods say whether hourly or daily

- Technologies:
  - Window title “Research Costs” no longer cut off

---

##### 5.0.1.0
**Update**

- Efficiency rating:
  - New tab “GB levels” – shows for each of your Great Buildings how it would score on the levels 101, 200/201, 301, 401 and 500, rated with your own settings. The colours from red to green compare with the average of your city, a tooltip breaks every level down, and bonuses the rating does not cover are listed next to it. The familiar list of all buildings is behind the button “All buildings” (so far “Result”)
  - The tabs above the settings are called “Preset 1”, “Preset 2” … instead of just “1”, “2” – each preset is its own set of expected values, a click switches between them and “Duplicate” adds another one

- Guild Battlegrounds:
  - A double click on a sector in the countdown tab or the focus targets panel opens it in the game, ready to fight or negotiate (Chrome and Edge)
  - On request the focus targets panel also lists the sectors your guild blocked – with a hand icon and a blue edge, so an attack on them stands out at once (setting in the Guild Battlegrounds box)
  - The sector alert names the time of the unlock, e.g. “Province E3A unlocks – 14:57:09” – in the push to your phone as well. The messages of the guild channel name it too, in the local time of each phone
  - The copied sector list can carry the race mark (🏁) of the guild channel – new checkbox in the settings under “Copying”
  - Races (🏁) stay in line between all helpers in the guild channel – when another battleground officer sets or removes a race, you see it within half a minute, as long as the Guild Battlegrounds box or the focus targets panel is open
  - The race button (🏁) only shows on focus targets another guild borders on as well – without an opponent there is no race

- Production Overview:
  - The special goods view (★) shows the era of the special good instead of the building's era – as a range for buildings with special goods of several eras

- Push Hub:
  - Phone, Discord, ntfy and the guild channel each sit in a box of their own with a short line on what they are for; the QR code opens right in the matching box
  - Races in the guild channel – battleground officers mark a focus target in the Guild Battlegrounds with 🏁 as a race, and phones set to “races only” get just these instead of every focus target
  - “Copy link” of the guild channel copies just the link, without “https://” and without a text in front – so the game chat no longer flags it as spam

**Bugfixes**

- Blue Galaxy:
  - Goods and guild goods now show the same amounts as the game – your goods boost is included

- City Builder:
  - Two-lane roads in the plan always line up – the game does not let you build 2x2 pieces offset by one tile

- Efficiency rating and production overview:
  - The guild goods of the Observatory from level 101 on count in full – so far only a part of them was counted

- Guild Battlegrounds:
  - Eleven sectors now carry the same name as on the map everywhere – X1X and A2A to F2A on the waterfall map, A1M, B1O, C1N and D1B on the volcano map. In lists, copied text, alerts and pushes their third letter was missing (e.g. “F2” instead of “F2A”)

- GB Calculator:
  - If another player contributes to your GB while the calculator stays open, the spot shows as taken right away – so far the calculator took the FP off the total without filling a spot and showed the GB as overpaid until you reopened it

- Push Hub:
  - The field for the guild link takes typing and Ctrl+V again – so far only right click → paste worked

---

##### 5.0.0.0
**New**

- Push Hub:
  - Push messages to your phone for everything that is easily forgotten: the GE shortly before it ends if your goal is not reached yet (with your progress, e.g. “52/64”), the PvP arena before your attempts are full and refills go to waste (both optionally once more shortly before), the harvest in the Quantum Incursion and the settlement (sets the “All ready” bell by itself) and the focus targets of the Guild Battlegrounds. If you like, every reminder and every other alert of the helper arrives on your phone and rings there even while the browser is closed – easiest without an app and without an account: pair, scan the QR code with the camera of your phone, allow notifications (on the iPhone via the home screen). Alternatively via the free app ntfy (also via QR code) or via Discord with a ping while the browser is running

- QI Situation:
  - Every open node of the Quantum Incursion at a glance, live with progress and the players involved. The targets of your guild leaders come first, plus bosses and strongholds with their state, the steps from your position and the effects of garrisons & co. One click sends the overview to Discord or copies it as text for the guild chat

**Update**

- Event Cockpit:
  - For the task “Make the population enthusiastic” the cockpit shows how much happiness is still missing and names every way to get there – place buildings from the inventory, store buildings for a while or build decorations from the build menu

- Guild Battlegrounds:
  - Sectors in the "Progress" tab can now be sent to Discord and Web Requests as well, and the new placeholder #progress puts the progress of the guilds in the sector into templates (e.g. "Guild A 120/200, Guild B 40/200")

- FP Investments:
  - New tab "Finished levels" – lists the GB levels of the last days you contributed to, with your spot, your contribution, reward and profit. If you were outbid after your last contribution, the row is marked red

- GB Calculator:
  - Spots that are already promised in the chat but not paid yet are reserved with a click on the lock next to the spot number. They then count as taken and are left out of the copy text. The reservation is kept until the level-up and released by itself once the matching contribution arrives

- Market Filter:
  - Keeps every filter, including the chosen goods, for your next visit; a button resets them

- New logo:
  - The FoE Helper has a fresh icon – in the browser toolbar, in the window behind the icon and in notifications, now sharp on high-resolution screens as well

- Power leveling:
  - Next to the own part of every level, the running total up to that level

- Push Hub:
  - Guild channel – one link for the guild chat, and the focus targets of the Guild Battlegrounds ring on the phones of the whole guild shortly before they unlock (optionally the end of the GE as well). Everyone in the guild can subscribe, even without the FoE Helper – a phone is enough. Opened on a computer, the link shows a QR code for the phone; every helper with the link reports the targets, and “New code” locks out former members

**Bugfixes**

- English:
  - Date and time no longer show a 24-hour time with “am/pm” (e.g. “15:50:00 pm”)

- Event Cockpit:
  - Tasks with productions of some minutes (e.g. “finish a 15-minute production 13 times”) now get a tip as well

- Building Marker:
  - Arrow markers (building search, GB Goods Planner, Guild Battlegrounds sectors) work again with the new game client – no more “not supported in this browser” in Chrome and Edge

- GB Tracker:
  - A level range with both fields filled (e.g. 80 to 100) no longer leaves the list empty

- Production overview:
  - Buildings that produce special goods together with other resources (e.g. Didukh Dreams, Pirate Treasure Cove) are listed under special goods again instead of “There are no buildings in this category”

- Statistics:
  - A custom time range that ends today shows data again instead of an empty chart

---

Older versions: [4.x](https://github.com/mainIine/foe-helfer-extension/blob/master/changelog/4.x-en.md) · [3.x](https://github.com/mainIine/foe-helfer-extension/blob/master/changelog/3.x-en.md)
