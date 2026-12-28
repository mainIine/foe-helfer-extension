/*
 * **************************************************************************************
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * **************************************************************************************
 */

// every quest update rides on the request that caused it: this is how the collector learns which action moves which task
FoEproxy.addHandler('QuestService', 'getUpdates', (data, postData) => {
	EventCockpit.Tips.Observe(data.responseData, postData);
});
FoEproxy.addWsHandler('QuestService', 'getUpdates', data => EventCockpit.Tips.Observe(data?.responseData));

// when other players can be motivated again: the social bar at the start and the lists of the player bar
FoEproxy.addHandler('StartupService', 'getData', data => EventCockpit.Tips.SetPlayers(data.responseData?.socialbar_list));
FoEproxy.addHandler('OtherPlayerService', 'all', data => {
	if (['getNeighborList', 'getFriendsList', 'getClanMemberList'].includes(data.requestMethod)) EventCockpit.Tips.SetPlayers(data.responseData);
	if (data.requestMethod === 'getSocialList') ['neighbours', 'guildMembers', 'friends'].forEach(key => EventCockpit.Tips.SetPlayers(data.responseData?.[key]));
});
// a motivation from the player bar or in the other city blocks the player for a day;
// the request holds the player id (and a building id), the known player id is taken
FoEproxy.addRequestHandler('OtherPlayerService', 'all', postData => {
	if (!['polivateRandomBuilding', 'motivateById', 'polishById'].includes(postData?.requestMethod)) return;

	const player = (postData.requestData || []).map(id => EventCockpit.Tips.Players[id]).find(Boolean);
	if (player) player.at = GameTime.get() + 86400;
	EventCockpit.Refresh();
});

// the suggestions depend on the placed buildings and on the kits in the inventory
FoEproxy.addFoeHelperHandler('CityMapUpdated', () => {
	EventCockpit.Tips.Harvests = null;
	EventCockpit.Refresh();
});
FoEproxy.addFoeHelperHandler('InventoryUpdated', () => EventCockpit.Refresh());


/**
 * @typedef QuestTipRule
 * @property {string} kind task type the solvers know
 * @property {string} icon iconType of the condition
 * @property {Object<string,RegExp>} words wording of the task per game language
 */

/**
 * @typedef QuestTipData
 * @property {Object<string,Object>} seen every task wording met so far, keyed by its signature
 * @property {Object<string,Object>} moves progress changes per signature and causing request
 */

/**
 * Suggestions for the tasks of the event quests and the collector behind them.
 *
 * The game only sends a task as an icon and a translated sentence, without a
 * type. One icon stands for several tasks ("gain population" and "own 3
 * residential blocks" share the house), so a task type is only recognised
 * when the icon and the wording of the game language both match a rule.
 *
 * The collector notes every task wording it meets and, whenever the progress
 * of a task changes, the request that caused it. That data (no player data in
 * it) is the base for further rules and proves which actions count.
 */
EventCockpit.Tips = {

	/** @type {Object<string,Object<number,RegExp>>} duration of a production task per game language: seconds of the unit and the wording with the number as first group */
	Durations: { de: { 3600: /(\d+)-Stunden-Produktion/i, 60: /(\d+)-Minuten-Produktion/i } },

	/** @type {number} happiness per inhabitant from which the population is enthusiastic */
	Enthusiasm: 1.4,

	/** @type {Object<string,string>} building type of the city entities per icon of a "build ..." task */
	BuildingTypes: { residential: 'residential', culture: 'culture', goods: 'goods', workshop: 'production', decoration: 'decoration' },

	/** @type {Object<string,RegExp>} wording of a task that asks for the previous era instead of the own one */
	PreviousEra: { de: /des vorigen Zeitalters/i },

	/** @type {QuestTipRule[]} known task types; a language without wording gets no suggestion */
	Rules: [
		{ kind: 'population_gain', icon: 'residential', words: { de: /Bevölkerung hinzugewinnen/i } },
		{ kind: 'happiness_gain', icon: 'icon_smiley', words: { de: /Zufriedenheit hinzugewinnen/i } },
		{ kind: 'enthusiasm', icon: 'icon_smiley', words: { de: /Bevölkerung begeistert machen/i } },
		{ kind: 'decoration_build', icon: 'decoration', words: { de: /Dekorationen errichten/i } },
		...['residential', 'culture', 'goods', 'workshop', 'decoration'].map(icon => ({ kind: 'building_build', icon, words: { de: /(?:deines|des vorigen) Zeitalters errichten/i } })),
		{ kind: 'guild_goods_donate', icon: 'icon_quest_clan_treasury', words: { de: /Gildenkasse spenden/i } },
		{ kind: 'goods_collect', icon: 'goods', words: { de: /^\S+ Güter (?=.*sammeln)(?=.*Handel)/i } },
		{ kind: 'tavern_silver_spend', icon: 'tavern_silver', words: { de: /Tavernensilber in der Freundes-Taverne ausgeben/i } },
		{ kind: 'fp_spend', icon: 'icon_quest_alchemie', words: { de: /Forge-Punkte ausgeben/i } },
		{ kind: 'fp_spend', icon: 'greatbuilding', words: { de: /Forge-Punkte zu Legendären Bauwerken beitragen/i } },
		{ kind: 'fp_buy', icon: 'icon_quest_alchemie', words: { de: /Forge-Punkte kaufen/i } },
		{ kind: 'supplies_collect', icon: 'icon_supplies_plus', words: { de: /Vorräte sammeln/i } },
		{ kind: 'coins_collect', icon: 'taxes', words: { de: /Münzen sammeln/i } },
		{ kind: 'production_own', icon: 'workshop', words: { de: /Produktionen in Produktionsstätten deines Zeitalters fertigstellen/i } },
		{ kind: 'production_previous', icon: 'workshop', words: { de: /Produktionen in Produktionsstätten des vorigen Zeitalters fertigstellen/i } },
		{ kind: 'production_options', icon: 'workshop', words: { de: /Jede der Produktionsoptionen einmal fertigstellen/i } },
		{ kind: 'motivate', icon: 'social', words: { de: /Gebäude anderer Spieler motivieren/i } },
		{ kind: 'army', icon: 'icon_quest_battle', words: { de: /^Diese .*Armee besiegen/i } },
		{ kind: 'negotiation', icon: 'icon_negotiation', words: { de: /^Diese .*Verhandlung lösen/i } },
		{ kind: 'production_duration', icon: 'workshop', words: { de: /-(?:Stunden|Minuten)-Produktion in einer Produktionsstätte fertigstellen/i } },
	],

	/** @type {number} progress changes kept at most */
	MaxMoves: 300,

	/** @type {number} suggested buildings per task */
	MaxChoices: 3,

	/** @type {?QuestTipData} collected data, loaded from the local storage on first use */
	Data: null,

	/** @type {?Object<string,{current: number, max: number}>} progress per task at the previous update, null before the first one */
	Last: null,

	/** @type {?Object[]} running and finished productions of coins and supplies, null until needed after a city change */
	Harvests: null,

	/** @type {Object<number,{at: number, neighbor: boolean, guild: boolean, friend: boolean}>} other players of the player bar: when they can be motivated again */
	Players: {},

	/** @type {number} build and sell rounds a suggestion asks for at most */
	MaxRounds: 30,

	/** @type {number} buildings a kit for all productions must finish at least to be worth it */
	KitBuildings: 3,


	/**
	 * Signature of a task: its icon and its wording with the numbers masked.
	 *
	 * @param {Object} condition success condition of a quest
	 * @returns {string} e.g. "residential|# Bevölkerung hinzugewinnen"
	 */
	Signature: (condition) => `${condition.iconType}|${(condition.description || '').replace(/\d+(?:[.,'\s  ]\d+)*/g, '#')}`,


	/**
	 * Task type of a condition.
	 *
	 * @param {Object} condition success condition of a quest
	 * @returns {?string} kind of the matching rule, null for an unknown task
	 */
	Classify: (condition) => EventCockpit.Tips.Rules.find(rule =>
		rule.icon === condition.iconType && rule.words[MainParser.Language]?.test(condition.description || ''))?.kind || null,


	/**
	 * Collected data of the player.
	 *
	 * @returns {QuestTipData} data
	 */
	GetData: () => {
		if (!EventCockpit.Tips.Data) {
			let stored = null;
			try {
				stored = JSON.parse(localStorage.getItem('EventCockpitTips_' + ExtPlayerID));
			} catch (e) {
				stored = null;
			}
			EventCockpit.Tips.Data = { seen: stored?.seen || {}, moves: stored?.moves || {} };
		}
		return EventCockpit.Tips.Data;
	},


	/**
	 * Takes over a quest update: notes unknown task wordings and the request
	 * behind every progress change. The first update only sets the baseline.
	 *
	 * @param {Object[]} quests quests of QuestService.getUpdates
	 * @param {Object[]} [postData] requests the update answered
	 */
	Observe: (quests, postData) => {
		if (!Array.isArray(quests) || !ExtPlayerID) return;

		const tips = EventCockpit.Tips,
			data = tips.GetData(),
			last = tips.Last,
			now = GameTime.get(),
			requests = (postData || []).filter(request => request?.requestClass),
			trigger = [...new Set(requests.map(request => `${request.requestClass}.${request.requestMethod}`))].join('+') || 'push';
		let changed = false;

		tips.Last = { ...(last || {}) };
		for (const quest of quests) {
			for (const condition of quest.successConditions || []) {
				const signature = tips.Signature(condition),
					key = `${quest.id}:${condition.id}`,
					current = condition.currentProgress || 0,
					before = last?.[key];

				tips.Last[key] = { current, max: condition.maxProgress };

				if (!data.seen[signature]) {
					data.seen[signature] = {
						category: quest.category,
						questType: (quest.type || '').replace(/\d+/g, '#'),
						flags: (condition.flags || []).join(','),
						max: condition.maxProgress,
						at: now,
					};
					changed = true;
				}

				if (!before || before.max !== condition.maxProgress || before.current === current) continue;

				const moveKey = `${signature}>${trigger}`,
					move = data.moves[moveKey] || { count: 0 };

				data.moves[moveKey] = {
					count: move.count + 1,
					delta: current - before.current,
					// numbers are masked: arguments can hold ids of other players
					args: JSON.stringify(requests[0]?.requestData ?? null, (key, value) => (typeof value === 'number' ? '#' : value)).slice(0, 300),
					at: now,
				};
				changed = true;
			}
		}

		if (!changed) return;

		// the oldest progress changes make room
		const keys = Object.keys(data.moves);
		if (keys.length > tips.MaxMoves) {
			keys.sort((a, b) => data.moves[a].at - data.moves[b].at)
				.slice(0, keys.length - tips.MaxMoves)
				.forEach(key => delete data.moves[key]);
		}
		localStorage.setItem('EventCockpitTips_' + ExtPlayerID, JSON.stringify(data));
	},


	/**
	 * Collected data as text for sharing: task wordings with the type the
	 * rules give them and progress changes, with the game language and the
	 * helper version, without player data.
	 *
	 * @returns {string} JSON
	 */
	Export: () => {
		const tips = EventCockpit.Tips,
			data = tips.GetData(),
			kind = (signature) => {
				const split = signature.indexOf('|');
				return tips.Classify({ iconType: signature.slice(0, split), description: signature.slice(split + 1) });
			};

		return JSON.stringify({
			version: extVersion,
			language: MainParser.Language,
			exported: GameTime.get(),
			seen: Object.entries(data.seen).map(([task, entry]) => ({ task, kind: kind(task), ...entry })),
			moves: Object.entries(data.moves).map(([move, entry]) => ({ move, ...entry })),
		}, null, '\t');
	},


	/**
	 * Marks suggested buildings with arrows in the city; where the arrows
	 * cannot be set, the city map box highlights them instead. From the pop-out
	 * window the game comes to the front, the arrows are there.
	 *
	 * @param {number[]} ids ids of the placed buildings
	 */
	Locate: async (ids) => {
		if (Popup.IsOpen('eventCockpit')) window.focus();
		if (!await BuildingMarker.show(ids)) Productions.ShowOnMap(ids);
	},


	/**
	 * Copies the collected data to the clipboard.
	 */
	Copy: () => {
		helper.str.copyToClipboard(EventCockpit.Tips.Export());
		HTML.ShowToastMsg({ head: i18n('Boxes.EventCockpit.Title'), text: i18n('Boxes.EventCockpit.Tip.Copied'), type: 'success', hideAfter: 3000, show: true });
	},


	/**
	 * Number of collected entries (task wordings and progress changes).
	 *
	 * @returns {number} count
	 */
	Count: () => {
		const data = EventCockpit.Tips.GetData();
		return Object.keys(data.seen).length + Object.keys(data.moves).length;
	},


	/**
	 * Stock of an inventory item.
	 *
	 * @param {string} assetName itemAssetName of the item
	 * @returns {number} pieces in the inventory
	 */
	ItemStock: (assetName) => Object.values(MainParser.Inventory || {})
		.filter(item => item.itemAssetName === assetName)
		.reduce((sum, item) => sum + (item.inStock || 0), 0),


	/**
	 * Placed special buildings that can be stored and placed again: not time
	 * limited (the timer would start anew or be lost), finished, and only as
	 * much population as the free population covers while they are stored.
	 *
	 * For 'enthusiasm' the value is what the population gains towards
	 * enthusiastic while the building is stored: its happiness is gone (a gain
	 * when it is negative) and its population no longer raises the demand.
	 *
	 * @param {string} resource 'population', 'happiness' or 'enthusiasm'
	 * @returns {{id: number, name: string, value: number, population: number}[]} buildings that give the resource, largest value first
	 */
	Storable: (resource) => {
		const free = ResourceStock.population || 0;

		return Object.values(MainParser.CityMapData || {})
			.map(building => {
				const meta = MainParser.CityEntities[building.cityentity_id];
				if (!meta || ['greatbuilding', 'main_building'].includes(building.type)) return null;
				if (!CityBuildings.isSpecialBuilding(meta) || CityBuildings.isLimitedBuilding(meta) !== false) return null;
				if (['ConstructionState', 'UnconnectedState'].includes(building.state?.__class__)) return null;

				const era = Technologies.getEraName(building.cityentity_id, building.level),
					population = CityBuildings.setPopulation(meta, building, era) || 0;
				if (population > free) return null;

				// a placed copy starts unpolished, so the happiness counts without the polish bonus
				const value = resource === 'population' ? population
					: resource === 'happiness' ? CityBuildings.setHappiness(meta, { ...building, state: {} }, era) || 0
					: Math.floor(EventCockpit.Tips.Enthusiasm * Math.max(0, population) - (CityBuildings.setHappiness(meta, building, era) || 0));
				return { id: building.id, name: meta.name, value, population: Math.max(0, population) };
			})
			.filter(building => building && building.value > 0)
			.sort((a, b) => b.value - a.value);
	},


	/**
	 * Clickable building name (or group of buildings) for a suggestion; the
	 * tooltip names the buildings, e.g. "4× Platinum Terraces", unless the
	 * link shows the name itself.
	 *
	 * @param {number|number[]} ids id(s) of the placed building(s)
	 * @param {string} label text of the link
	 * @returns {string} HTML
	 */
	BuildingLink: (ids, label) => {
		const list = [].concat(ids),
			count = {};

		list.forEach(id => {
			const name = MainParser.CityEntities[MainParser.CityMapData?.[id]?.cityentity_id]?.name || id;
			count[name] = (count[name] || 0) + 1;
		});
		// a link that already shows the name needs no tooltip
		if (list.length === 1 && label.includes(HTML.escapeHtml(String(Object.keys(count)[0])))) delete count[Object.keys(count)[0]];
		const title = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${n}× ${name}`).join('\n');

		return `<span class="ec-locate" data-id="${list.join(',')}"${title ? ` title="${HTML.escapeHtml(title)}"` : ''}>${label}</span>`;
	},


	/**
	 * Suggestion to store a building and place it again until the missing
	 * amount is reached. Every round costs one store kit, so the buildings that
	 * need the fewest rounds come first, among them the smallest one that still
	 * does it.
	 *
	 * @param {number} need missing amount
	 * @param {string} resource 'population' or 'happiness'
	 * @returns {string} HTML, empty without a fitting building
	 */
	StoreTip: (need, resource) => {
		const tips = EventCockpit.Tips,
			kits = tips.ItemStock('store_building'),
			choices = tips.Storable(resource)
				.map(building => ({ ...building, rounds: Math.ceil(need / building.value) }))
				.filter(building => building.rounds <= kits)
				.sort((a, b) => a.rounds - b.rounds || a.value - b.value)
				.filter((building, index, list) => list.findIndex(other => other.name === building.name) === index) // one of each kind is enough
				.slice(0, tips.MaxChoices);

		if (choices.length === 0) return '';

		const names = choices.map(building =>
			tips.BuildingLink(building.id, `${HTML.escapeHtml(building.name)} (+${EventCockpit.Num(building.value)}${building.rounds > 1 ? `, ${building.rounds}×` : ''})`));

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.StoreAndPlace'), {
			building: names[0],
			kits: EventCockpit.Num(choices[0].rounds),
			stock: EventCockpit.Num(kits),
		}) + (names.length > 1 ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), { buildings: names.slice(1).join(', ') }) : '');
	},


	/**
	 * Width and length of a building in tiles.
	 *
	 * @param {Object} meta city entity
	 * @returns {number[]} width and length
	 */
	Size: (meta) => {
		const size = meta.components?.AllAge?.placement?.size;
		return [meta.width || size?.x || 1, meta.length || size?.y || 1];
	},


	/**
	 * Tiles a building covers.
	 *
	 * @param {Object} meta city entity
	 * @returns {number} tiles
	 */
	Area: (meta) => EventCockpit.Tips.Size(meta).reduce((area, side) => area * side, 1),


	/**
	 * Buildings in the inventory with their stock per level; time limited ones
	 * are left out, their timer would start when placed.
	 *
	 * @returns {{id: string, level: number, stock: number, meta: Object}[]} buildings
	 */
	InventoryBuildings: () => {
		const stock = {};
		for (const { item, inStock } of Object.values(MainParser.Inventory || {})) {
			if (item?.__class__ !== 'BuildingItemPayload' || !(inStock > 0)) continue;

			const key = `${item.cityEntityId}|${item.level || 0}`;
			stock[key] = (stock[key] || 0) + inStock;
		}

		return Object.entries(stock)
			.map(([key, count]) => {
				const [id, level] = key.split('|');
				return { id, level: Number(level), stock: count, meta: MainParser.CityEntities[id] };
			})
			.filter(({ meta }) => meta && !['greatbuilding', 'main_building'].includes(meta.type) && CityBuildings.isLimitedBuilding(meta) === false);
	},


	/**
	 * Decorations in the inventory that give happiness: no time limit (its
	 * timer would start when placed), valued in the own era, the one that
	 * gives the most happiness per tile first.
	 *
	 * With every kind of building, the value is what the population gains
	 * towards enthusiastic: population a building brings raises the demand.
	 *
	 * @param {boolean} [any] every kind of building instead of decorations only
	 * @returns {{name: string, value: number, stock: number, area: number, population: number}[]} buildings; population is what one of them needs
	 */
	InventoryDecorations: (any = false) => {
		const stock = {};
		for (const building of EventCockpit.Tips.InventoryBuildings()) stock[building.id] = (stock[building.id] || 0) + building.stock;

		return Object.entries(stock)
			.map(([id, count]) => {
				const meta = MainParser.CityEntities[id];
				if (!any && meta.type !== 'decoration') return null;

				const population = any ? CityBuildings.setPopulation(meta, {}, CurrentEra) || 0 : 0;
				return {
					name: meta.name,
					value: Math.floor((CityBuildings.setHappiness(meta, {}, CurrentEra) || 0) - EventCockpit.Tips.Enthusiasm * Math.max(0, population)),
					stock: count,
					area: EventCockpit.Tips.Area(meta),
					population: Math.max(0, -population),
				};
			})
			.filter(deco => deco && deco.value > 0)
			.sort((a, b) => b.value / b.area - a.value / a.area || b.value - a.value);
	},


	/**
	 * Suggestion to place buildings from the inventory until the missing
	 * happiness is reached; no store kit needed. The kinds that give the most
	 * per tile come first; a kind is only taken when the kinds still allowed
	 * after it can cover the rest, so a few small stacks do not use them up.
	 *
	 * @param {number} need missing happiness
	 * @param {boolean} [any] every kind of building instead of decorations only (for an enthusiastic population)
	 * @returns {string} HTML, empty when the inventory does not cover it
	 */
	InventoryTip: (need, any = false) => {
		const tips = EventCockpit.Tips,
			picks = [];
		let left = need,
			tiles = 0,
			free = ResourceStock.population || 0;

		for (const deco of tips.InventoryDecorations(any)) {
			if (left <= 0 || picks.length >= tips.MaxChoices) break;

			const count = Math.min(deco.stock, Math.ceil(left / deco.value), deco.population ? Math.floor(free / deco.population) : Infinity);
			if (count * deco.value < left / (tips.MaxChoices - picks.length)) continue;

			picks.push(`<b>${EventCockpit.Num(count)}× ${HTML.escapeHtml(deco.name)}</b> (+${EventCockpit.Num(deco.value)})`);
			left -= count * deco.value;
			tiles += count * deco.area;
			free -= count * deco.population;
		}

		return left > 0 ? '' : HTML.i18nReplacer(i18n(any ? 'Boxes.EventCockpit.Tip.EnthusiasmPlace' : 'Boxes.EventCockpit.Tip.PlaceFromInventory'), {
			buildings: picks.join(', '),
			tiles: EventCockpit.Num(tiles),
		});
	},


	/**
	 * Happiness of the city against what an enthusiastic population needs.
	 * The population is the total of the game, the happiness the sum of the
	 * placed buildings as they are (polished ones count double).
	 *
	 * @returns {{happiness: number, population: number, needed: number, missing: number}} missing is 0 or less once the population is enthusiastic
	 */
	HappinessState: () => {
		const population = ResourceStock.total_population || 0,
			needed = Math.ceil(EventCockpit.Tips.Enthusiasm * population),
			happiness = Object.values(MainParser.CityMapData || {}).reduce((sum, building) => {
				const meta = MainParser.CityEntities[building.cityentity_id];
				if (!meta || building.state?.__class__ === 'ConstructionState') return sum;
				return sum + (CityBuildings.setHappiness(meta, building, Technologies.getEraName(building.cityentity_id, building.level)) || 0);
			}, 0);

		return { happiness, population, needed, missing: needed - happiness };
	},


	/**
	 * Suggestion to store buildings until the population is enthusiastic:
	 * buildings with negative happiness and those whose population raises the
	 * demand by more than their happiness covers. Every way listed is enough
	 * on its own: first one kind of building (the fewest buildings first,
	 * among them the smallest that still does it), then a mix of the others.
	 * While they are stored, the free population must cover their population.
	 *
	 * @param {number} need missing happiness
	 * @returns {string} HTML, empty without a fitting building
	 */
	EnthusiasmStoreTip: (need) => {
		const tips = EventCockpit.Tips,
			kits = tips.ItemStock('store_building'),
			free = ResourceStock.population || 0,
			buildings = tips.Storable('enthusiasm'),
			kinds = {};

		buildings.forEach(building => (kinds[`${building.name}|${building.value}`] = kinds[`${building.name}|${building.value}`] || []).push(building));

		const ways = Object.values(kinds)
			.map(list => list.slice(0, Math.ceil(need / list[0].value)))
			.filter(list => list.length * list[0].value >= need && list.length * list[0].population <= free)
			.sort((a, b) => a.length - b.length || a[0].value - b[0].value)
			.slice(0, tips.MaxChoices);

		// a mix of the remaining buildings, the largest first; the last one is the smallest that still does it
		if (ways.length < tips.MaxChoices) {
			const rest = buildings.filter(building => !ways.some(list => list[0].name === building.name)),
				mix = [];
			let left = need,
				room = free;

			for (const building of rest) {
				if (left <= 0) break;
				if (building.population > room) continue;

				const pick = [...rest].reverse().find(other => !mix.includes(other) && other.value >= left && other.population <= room) || building;
				mix.push(pick);
				left -= pick.value;
				room -= pick.population;
			}
			if (left <= 0) ways.push(mix);
		}

		const names = ways.filter(list => list.length <= kits).map(list => {
			const groups = {};
			list.forEach(building => (groups[`${building.name}|${building.value}`] = groups[`${building.name}|${building.value}`] || []).push(building));

			return Object.values(groups).map(group => tips.BuildingLink(group.map(building => building.id),
				`${group.length > 1 ? `${group.length}× ` : ''}${HTML.escapeHtml(group[0].name)} (+${EventCockpit.Num(group[0].value)})`)).join(' + ');
		});
		if (names.length === 0) return '';

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.EnthusiasmStore'), { building: names[0], stock: EventCockpit.Num(kits) })
			+ (names.length > 1 ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), { buildings: names.slice(1).join(', ') }) : '');
	},


	/**
	 * Whether the technology of a building is researched. Without the research
	 * progress of the game only the eras before the own one count as done.
	 *
	 * @param {?string} techId technology of the building
	 * @param {number} era era id of the building
	 * @returns {boolean} researched
	 */
	Researched: (techId, era) => {
		const { unlockedNodes, unlockedTechnologies } = Technologies.UnlockedTechnologies || {},
			unlocked = unlockedNodes?.length ? unlockedNodes : unlockedTechnologies;

		return unlocked?.length && techId ? unlocked.includes(techId) : era < CurrentEraID;
	},


	/**
	 * Buildings of the build menu the player can build now: no special
	 * buildings, researched and paid with coins, supplies and population only
	 * (some cost diamonds).
	 *
	 * @param {string[]} types building types
	 * @returns {{name: string, era: number, size: string, area: number, cost: {money: number, supplies: number, population: number}, back: {money: number, supplies: number}, happiness: number}[]} buildings with their costs and what a sale gives back
	 */
	MenuBuildings: (types) => Object.values(MainParser.CityEntities || {})
		.filter(meta => types.includes(meta.type) && meta.__class__ !== 'GenericCityEntity' && !meta.is_special && meta.requirements?.cost
			&& Object.entries(meta.requirements.cost.resources || {}).every(([resource, amount]) => !amount || ['money', 'supplies', 'population'].includes(resource)))
		.map(meta => {
			const cost = meta.requirements.cost.resources || {},
				back = meta.resaleResources?.resources || {},
				[width, length] = EventCockpit.Tips.Size(meta);
			return {
				name: meta.name,
				era: Technologies.Eras[meta.requirements.min_era],
				tech: meta.requirements.tech_id,
				size: `${width}×${length}`,
				area: width * length,
				cost: { money: cost.money || 0, supplies: cost.supplies || 0, population: Math.max(0, cost.population || 0) },
				back: { money: back.money || 0, supplies: back.supplies || 0 },
				happiness: meta.provided_happiness || 0,
			};
		})
		.filter(building => building.era > 0 && building.era <= CurrentEraID && EventCockpit.Tips.Researched(building.tech, building.era)),


	/**
	 * Whether the stock covers a number of buildings.
	 *
	 * @param {{money: number, supplies: number, population: number}} cost costs of one building
	 * @param {number} count buildings to build
	 * @returns {boolean} affordable
	 */
	Affordable: (cost, count) => Object.entries(cost).every(([resource, amount]) => amount * count <= (ResourceStock[resource] || 0)),


	/**
	 * Decorations of the build menu with enough coins and supplies in stock for
	 * the given number or, with a happiness to reach, for as many as that takes.
	 *
	 * @param {number} count decorations to build; ignored with a happiness
	 * @param {number} [happiness] happiness the decorations must give together
	 * @returns {Object[]} the ones that take the fewest tiles first, then the cheapest; see MenuBuildings, plus the count
	 */
	MenuDecorations: (count, happiness) => EventCockpit.Tips.MenuBuildings(['decoration'])
		.map(deco => ({ ...deco, count: happiness ? Math.ceil(happiness / deco.happiness) : count }))
		.filter(deco => (!happiness || deco.count <= EventCockpit.Tips.MaxRounds) && EventCockpit.Tips.Affordable(deco.cost, deco.count))
		.sort((a, b) => a.count * a.area - b.count * b.area || a.count * (a.cost.money + a.cost.supplies) - b.count * (b.cost.money + b.cost.supplies) || a.era - b.era),


	/**
	 * Decorations of the build menu that give the missing happiness, one kind is enough.
	 *
	 * @param {number} need missing happiness
	 * @returns {string} HTML, empty without a fitting decoration
	 */
	MenuHappinessTip: (need) => {
		const tips = EventCockpit.Tips,
			decos = tips.MenuDecorations(0, need).slice(0, tips.MaxChoices)
				.map(deco => `<b>${EventCockpit.Num(deco.count)}× ${HTML.escapeHtml(deco.name)}</b> (${i18n('Eras.' + deco.era)}, ${deco.size}, ${tips.CostText({ money: deco.cost.money * deco.count, supplies: deco.cost.supplies * deco.count })})`);

		return decos.length > 0 ? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.EnthusiasmBuild'), { buildings: decos.join(', ') }) : '';
	},


	/**
	 * Suggestion to build something from the build menu.
	 *
	 * @param {number} need buildings still to build
	 * @param {?Object} building building of MenuBuildings
	 * @returns {string} HTML, empty without a building
	 */
	MenuTip: (need, building) => building ? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.BuildDecoration'), {
		count: EventCockpit.Num(need),
		building: `<b>${HTML.escapeHtml(building.name)}</b>`,
		era: i18n('Eras.' + building.era),
		size: building.size,
		cost: EventCockpit.Tips.CostText({ money: building.cost.money * need, supplies: building.cost.supplies * need }),
	}) : '',


	/**
	 * Suggestion to place buildings from the inventory for a "build ..." task:
	 * it counts as soon as the building is placed. Each kind listed is enough
	 * on its own, a mix of a few when none is. A demolished building is lost,
	 * so the kinds with plenty in stock come first, among them the smallest.
	 *
	 * @param {number} need buildings still to build
	 * @param {string} type building type
	 * @param {?number} era era id the buildings must have, null for any
	 * @returns {string} HTML, empty when the inventory does not cover it
	 */
	PlaceTip: (need, type, era) => {
		const tips = EventCockpit.Tips,
			free = ResourceStock.population || 0,
			kinds = {};

		// the same building of several eras counts as one kind
		tips.InventoryBuildings()
			.map(building => {
				const age = Technologies.getEraName(building.id, building.level),
					eraName = age === 'AllAge' ? Technologies.InnoEraNames[building.level] : age;
				return {
					...building,
					era: Technologies.Eras[eraName],
					area: tips.Area(building.meta),
					population: Math.max(0, -(CityBuildings.setPopulation(building.meta, {}, eraName) || 0)),
				};
			})
			.filter(building => building.meta.type === type && (era === null || building.era === era) && building.population * need <= free)
			.forEach(building => (kinds[building.id] ? kinds[building.id].stock += building.stock : kinds[building.id] = building));

		const plenty = (building) => building.stock >= need * 2,
			fitting = Object.values(kinds).sort((a, b) => plenty(b) - plenty(a) || a.area - b.area || b.stock - a.stock),
			label = (building, count) => `<b>${EventCockpit.Num(count)}× ${HTML.escapeHtml(building.meta.name)}</b> (${tips.Size(building.meta).join('×')}, ${HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.InStock'), { count: EventCockpit.Num(building.stock) })})`,
			names = fitting.filter(building => building.stock >= need).slice(0, tips.MaxChoices).map(building => label(building, need));

		if (names.length === 0) {
			const mix = [];
			let left = need;
			for (const building of [...fitting].sort((a, b) => b.stock - a.stock).slice(0, tips.MaxChoices)) {
				if (left <= 0) break;
				const count = Math.min(left, building.stock);
				mix.push(label(building, count));
				left -= count;
			}
			if (left > 0) return '';
			names.push(mix.join(' + '));
		}

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.BuildFromInventory'), { buildings: names[0] })
			+ (names.length > 1 ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), { buildings: names.slice(1).join(', ') }) : '');
	},


	/**
	 * Goods with the largest stock.
	 *
	 * @param {number} need goods needed of one kind
	 * @param {?number[]} [eras] era ids the goods must have, any when left out
	 * @returns {{name: string, stock: number}[]} goods, largest stock first
	 */
	LargestGoods: (need, eras = null) => Object.values(GoodsData || {})
		.filter(good => good.abilities?.goodsProduceable !== undefined && (!eras || eras.includes(Technologies.Eras[good.era])))
		.map(good => ({ name: good.name, stock: ResourceStock[good.id] || 0 }))
		.filter(good => good.stock >= need)
		.sort((a, b) => b.stock - a.stock)
		.slice(0, EventCockpit.Tips.MaxChoices),


	/**
	 * Hint on the kit that finishes the supply productions of all buildings at
	 * once: start everywhere first, then use a single one. For a few buildings
	 * it would be a waste.
	 *
	 * @param {number} seconds longest remaining production time the kit has to cover
	 * @param {number} count buildings it finishes
	 * @returns {string} HTML, empty for too few buildings or without such a kit in the inventory
	 */
	KitHint: (seconds, count) => {
		if (count < EventCockpit.Tips.KitBuildings) return '';

		const kit = Object.values(MainParser.Inventory || {})
			.filter(({ item, inStock }) => item?.__class__ === 'SpeedupPayload' && item.target === 'all_supplies' && item.duration >= seconds && inStock > 0)
			.sort((a, b) => a.item.duration - b.item.duration)[0];

		return kit ? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.KitForAll'), { kit: `<b>${HTML.escapeHtml(kit.name)}</b>`, stock: EventCockpit.Num(kit.inStock) }) : '';
	},


	/**
	 * Takes over players of the player bar with the time until they can be motivated again.
	 *
	 * @param {Object[]} [list] players of the social bar or of a list of the player bar
	 */
	SetPlayers: (list) => {
		if (!Array.isArray(list)) return;

		const now = GameTime.get();
		for (const player of list) {
			if (!player?.player_id || player.is_self) continue;
			const known = EventCockpit.Tips.Players[player.player_id] || {};
			EventCockpit.Tips.Players[player.player_id] = {
				at: now + (player.next_interaction_in || 0),
				neighbor: player.is_neighbor ?? known.neighbor ?? false,
				guild: player.is_guild_member ?? known.guild ?? false,
				friend: player.is_friend ?? known.friend ?? false,
			};
		}
	},


	/**
	 * Suggestion for motivating other players: how many of the player bar can
	 * be motivated now, by group, and when the next one is free again.
	 *
	 * @param {number} need motivations still missing
	 * @returns {string} HTML, empty while the player bar is unknown
	 */
	MotivateTip: (need) => {
		const now = GameTime.get(),
			players = Object.values(EventCockpit.Tips.Players);
		if (players.length === 0) return '';

		const free = players.filter(player => player.at <= now),
			count = (group) => free.filter(player => player[group]).length,
			next = Math.min(...players.filter(player => player.at > now).map(player => player.at), Infinity),
			text = HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Motivate'), {
				count: EventCockpit.Num(free.length),
				guild: EventCockpit.Num(count('guild')),
				friends: EventCockpit.Num(count('friend')),
				neighbors: EventCockpit.Num(count('neighbor')),
			});

		if (free.length >= need) return `${text} ${i18n('Boxes.EventCockpit.Tip.MotivateEnough')}`;
		return `${text} ${HTML.i18nReplacer(i18n(next < Infinity ? 'Boxes.EventCockpit.Tip.MotivateMissing' : 'Boxes.EventCockpit.Tip.MotivateMissingNoNext'), {
			missing: EventCockpit.Num(need - free.length),
			time: next < Infinity ? EventCockpit.Countdown(next) : '',
		})}`;
	},


	/**
	 * Production time as short text.
	 *
	 * @param {number} seconds production time
	 * @returns {string} e.g. "5 min" or "4 h"
	 */
	TimeText: (seconds) => seconds < 3600
		? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Minutes'), { m: Math.round(seconds / 60) })
		: HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Hours'), { h: Math.round(seconds / 3600) }),


	/**
	 * Own production buildings with the state of their production: the
	 * classic workshops and the generic buildings of the type production
	 * (most event buildings), which keep their times in other fields.
	 *
	 * @param {?number} eraOffset 0 for the own era, -1 for the previous one together with the own one, null for every era
	 * @returns {{id: number, state: string, time: number, at: number, options: number[]}[]} buildings with their production times
	 */
	Workshops: (eraOffset) => Object.values(MainParser.CityMapData || {})
		.map(building => {
			const meta = MainParser.CityEntities[building.cityentity_id];
			if (meta?.type !== 'production' || ['ConstructionState', 'UnconnectedState'].includes(building.state?.__class__)) return null;

			// a task for the previous era also counts the buildings of the own era (seen in the game)
			const era = Technologies.getEraName(building.cityentity_id, building.level),
				eraId = Technologies.Eras[era];
			if (eraOffset === 0 && eraId !== CurrentEraID) return null;
			if (eraOffset !== null && eraOffset < 0 && (eraId < CurrentEraID + eraOffset || eraId > CurrentEraID)) return null;

			const options = meta.available_products?.map(option => option.production_time)
				|| (meta.components?.[era] || meta.components?.AllAge)?.production?.options?.map(option => option.time)
				|| [];
			return {
				id: building.id,
				state: CityBuildings.setState(building),
				time: building.state?.current_product?.production_time || building.state?.productionOption?.time || 0,
				at: building.state?.next_state_transition_at || 0,
				options: options.filter(Boolean),
			};
		})
		.filter(Boolean),


	/**
	 * Suggestion for finishing productions: the matching production buildings
	 * with what runs in them, is ready or idle, and how many rounds are still
	 * needed. A production counts when it is collected.
	 *
	 * @param {number} need productions still to finish
	 * @param {?number} eraOffset 0 for the own era, -1 for the previous one, null for every era
	 * @param {number} [duration] production time the task asks for, any when left out
	 * @returns {string} HTML
	 */
	ProductionTip: (need, eraOffset, duration) => {
		const tips = EventCockpit.Tips,
			buildings = tips.Workshops(eraOffset),
			era = eraOffset === null ? '' : eraOffset < 0
				? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.EraOrOwn'), { era: i18n('Eras.' + (CurrentEraID + eraOffset)) })
				: i18n('Eras.' + CurrentEraID);

		if (buildings.length === 0) return era ? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.NoWorkshops'), { era }) : i18n('Boxes.EventCockpit.Tip.NoWorkshopsAny');

		const fits = (building) => !duration || building.time === duration,
			running = buildings.filter(building => building.state === 'producing'),
			ready = buildings.filter(building => building.state === 'collectable'),
			idle = buildings.filter(building => building.state === 'idle'),
			counting = [...running, ...ready].filter(fits).length,
			parts = [];

		if (running.length > 0) {
			const byTime = {};
			running.forEach(building => (byTime[building.time] = byTime[building.time] || []).push(building));
			const groups = Object.entries(byTime).sort((a, b) => a[0] - b[0])
				.map(([time, list]) => tips.BuildingLink(list.map(building => building.id),
					`${list.length}× ${tips.TimeText(Number(time))}${duration && Number(time) !== duration ? ' ' + i18n('Boxes.EventCockpit.Tip.WrongTime') : ''}`));
			parts.push(HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Running'), {
				groups: groups.join(', '),
				time: EventCockpit.Countdown(Math.min(...running.map(building => building.at))),
			}));
		}
		if (ready.length > 0) parts.push(tips.BuildingLink(ready.map(building => building.id), HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Ready'), { count: ready.length })));
		if (idle.length > 0) parts.push(tips.BuildingLink(idle.map(building => building.id), HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Idle'), { count: idle.length })));

		// the rounds run in the buildings that offer the duration (the task's one or else the shortest of all)
		// and are free for it; while all of them are busy, in all that offer it
		const left = Math.max(0, need - counting),
			step = duration || Math.min(...buildings.flatMap(building => building.options)),
			offering = buildings.filter(building => building.options.includes(step)),
			free = offering.filter(building => building.state !== 'producing'),
			capable = free.length > 0 ? free : offering,
			rounds = Math.ceil(left / capable.length);

		// what runs and counts can be finished at once as well: the soonest ones that are still missing
		const waiting = running.filter(fits).sort((a, b) => a.at - b.at).slice(0, Math.max(0, need - ready.filter(fits).length)),
			kit = left > 0 ? tips.KitHint(step, capable.length) : tips.KitHint(waiting.at(-1)?.at - GameTime.get(), waiting.length);
		let next = i18n('Boxes.EventCockpit.Tip.CollectToFinish');
		if (left > 0) {
			next = capable.length === 0
				? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.NoDuration'), { time: tips.TimeText(step) })
				: HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Rounds'), {
					rounds,
					buildings: tips.BuildingLink(capable.map(building => building.id), HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.WorkshopCount'), { count: capable.length })),
					time: tips.TimeText(step),
					total: tips.TimeText(rounds * step),
				});
		}

		return HTML.i18nReplacer(i18n(era ? 'Boxes.EventCockpit.Tip.Workshops' : 'Boxes.EventCockpit.Tip.WorkshopsAll'), { count: buildings.length, era, state: parts.join(' · ') }) + ' ' + next + (kit ? ` ${kit}` : '');
	},


	/**
	 * Coins and supplies as text, e.g. "35 coins, 8 supplies".
	 *
	 * @param {{money?: number, supplies?: number}} cost amounts
	 * @returns {string} text, "0" when both are empty
	 */
	CostText: (cost) => [
		cost.money > 0 ? `${EventCockpit.Num(cost.money)} ${i18n('Boxes.EventCockpit.Tip.Coins')}` : '',
		cost.supplies > 0 ? `${EventCockpit.Num(cost.supplies)} ${i18n('Boxes.EventCockpit.Tip.Supplies')}` : '',
	].filter(Boolean).join(', ') || '0',


	/**
	 * Available Forge Points as text: the bar of the game plus the Forge
	 * Point packages in the inventory, the same count as the helper bar.
	 *
	 * @returns {string} e.g. "720.626 FP (0 in the bar, 720.626 in the inventory)"
	 */
	FPStock: () => {
		const bar = ResourceStock.strategy_points || 0,
			inventory = Object.values(MainParser.Inventory || {})
				.filter(item => item.item?.__class__ === 'ForgePointPackagePayload')
				.reduce((sum, item) => sum + (item.inStock || 0) * (item.item.resource_package?.gain || 0), 0);

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.FPStock'), {
			total: EventCockpit.Num(bar + inventory),
			bar: EventCockpit.Num(bar),
			inventory: EventCockpit.Num(inventory),
		});
	},


	/**
	 * Own great buildings that can take the Forge Points: not at their
	 * unlocked maximum and with at least that much missing to the next
	 * level. The one furthest along comes first, so a started level is
	 * finished before a new one is begun.
	 *
	 * @param {number} need Forge Points to spend
	 * @returns {{id: number, name: string, level: number, left: number, share: number}[]} great buildings
	 */
	OwnGreatBuildings: (need) => Object.values(MainParser.CityMapData || {})
		.filter(building => building.type === 'greatbuilding' && building.level < building.max_level)
		.map(building => {
			const total = building.state?.forge_points_for_level_up || 0,
				invested = building.state?.invested_forge_points || 0;
			return {
				id: building.id,
				name: MainParser.CityEntities[building.cityentity_id]?.name || building.cityentity_id,
				level: building.level,
				left: total - invested,
				share: total ? invested / total : 0,
			};
		})
		.filter(gb => gb.left >= need)
		.sort((a, b) => b.share - a.share || a.left - b.left),


	/**
	 * Suggestion to spend Forge Points: into an own great building or into a
	 * level of a guild chain.
	 *
	 * @param {number} need Forge Points to spend
	 * @returns {string} HTML
	 */
	SpendTip: (need) => {
		const tips = EventCockpit.Tips,
			names = tips.OwnGreatBuildings(need).slice(0, tips.MaxChoices)
				.map(gb => tips.BuildingLink(gb.id, `${HTML.escapeHtml(gb.name)} (${HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.FPLeft'), { fp: EventCockpit.Num(gb.left), level: gb.level + 1 })})`));

		if (names.length === 0) return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.SpendFPChain'), { fp: EventCockpit.Num(need) });

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.SpendFP'), { fp: EventCockpit.Num(need), building: names[0] })
			+ (names.length > 1 ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), { buildings: names.slice(1).join(', ') }) : '');
	},


	/**
	 * Running and finished productions of coins and supplies in the own city,
	 * cached until the city changes.
	 *
	 * @returns {{id: number, name: string, at: number, money: number, supplies: number}[]} productions, earliest first
	 */
	GetHarvests: () => {
		if (!EventCockpit.Tips.Harvests) {
			EventCockpit.Tips.Harvests = Object.values(MainParser.CityMapData || {})
				.map(building => {
					const meta = MainParser.CityEntities[building.cityentity_id],
						state = meta ? CityBuildings.setState(building) : 'idle';
					if (!['producing', 'collectable'].includes(state)) return null;

					const amounts = { money: 0, supplies: 0 },
						productions = CityBuildings.setCurrentProductions(building, meta, Technologies.getEraName(building.cityentity_id, building.level));
					for (const production of Array.isArray(productions) ? productions : []) {
						if (production.type !== 'resources') continue;
						amounts.money += production.resources?.money || 0;
						amounts.supplies += production.resources?.supplies || 0;
					}
					if (!amounts.money && !amounts.supplies) return null;

					return { id: building.id, name: meta.name, at: CityBuildings.setStateTimes(building).at || 0, ...amounts };
				})
				.filter(Boolean)
				.sort((a, b) => a.at - b.at);
		}
		return EventCockpit.Tips.Harvests;
	},


	/**
	 * Suggestion from the harvest: what is ready now, or which productions
	 * cover the missing amount and when the last of them is done.
	 *
	 * @param {number} need missing amount
	 * @param {string} resource 'money' or 'supplies'
	 * @returns {string} HTML, empty when the running productions do not cover it
	 */
	HarvestTip: (need, resource) => {
		const tips = EventCockpit.Tips,
			now = GameTime.get(),
			picks = [];
		let sum = 0;

		for (const harvest of tips.GetHarvests()) {
			if (!harvest[resource]) continue;
			picks.push(harvest);
			sum += harvest[resource];
			if (sum >= need) break;
		}
		if (sum < need) return '';

		const last = picks[picks.length - 1].at,
			names = [...picks].sort((a, b) => b[resource] - a[resource]).slice(0, tips.MaxChoices)
				.map(harvest => tips.BuildingLink(harvest.id, `${HTML.escapeHtml(harvest.name)} (+${EventCockpit.Num(harvest[resource])})`))
				.join(', ') + (picks.length > tips.MaxChoices ? ' …' : '');

		return last <= now
			? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.CollectNow'), { buildings: names })
			: HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.CollectAt'), { buildings: names, time: EventCockpit.Countdown(last), clock: moment.unix(last).format('LT') });
	},


	/**
	 * Suggestion to build something and sell it right away: a sale gives a
	 * quarter of the building costs back and works while the building is still
	 * under construction, without a road. The building with the largest return
	 * of the resource needs the fewest rounds, mostly a cultural one; a smaller
	 * one follows for a city without that much room.
	 *
	 * @param {number} need missing amount
	 * @param {string} resource 'money' or 'supplies'
	 * @returns {string} HTML, empty without a fitting building
	 */
	SellTip: (need, resource) => {
		const tips = EventCockpit.Tips,
			resources = ['money', 'supplies'],
			choices = tips.MenuBuildings(['culture', 'decoration'])
				.filter(building => building.back[resource] > 0)
				.map(building => {
					const rounds = Math.ceil(need / building.back[resource]);
					return { ...building, rounds, loss: { money: rounds * (building.cost.money - building.back.money), supplies: rounds * (building.cost.supplies - building.back.supplies) } };
				})
				// one round must be payable, the whole loss must be in stock
				.filter(building => building.rounds <= tips.MaxRounds && tips.Affordable(building.cost, 1) && resources.every(res => building.loss[res] <= (ResourceStock[res] || 0)))
				.sort((a, b) => a.rounds - b.rounds || (a.loss.money + a.loss.supplies) - (b.loss.money + b.loss.supplies)),
			best = choices[0],
			smaller = choices.find(building => building.area < best.area);

		if (!best) return '';

		return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.BuildAndSell'), {
			count: EventCockpit.Num(best.rounds),
			building: `<b>${HTML.escapeHtml(best.name)}</b>`,
			era: i18n('Eras.' + best.era),
			size: best.size,
			back: tips.CostText(best.back),
			cost: tips.CostText(best.loss),
		}) + (smaller ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), {
			buildings: `<b>${EventCockpit.Num(smaller.rounds)}× ${HTML.escapeHtml(smaller.name)}</b> (${i18n('Eras.' + smaller.era)}, ${smaller.size})`,
		}) : '');
	},


	/**
	 * Suggestion for collecting coins or supplies: the harvest, or else build and sell.
	 *
	 * @param {number} need missing amount
	 * @param {string} resource 'money' or 'supplies'
	 * @returns {string} HTML
	 */
	CollectTip: (need, resource) => [EventCockpit.Tips.HarvestTip(need, resource), EventCockpit.Tips.SellTip(need, resource)]
		.filter(Boolean)
		.join(`<br><em>${i18n('Boxes.EventCockpit.Or')}</em><br>`),


	/**
	 * Suggestions per task type. Each one gets the missing amount and the
	 * condition and returns the HTML of the suggestion, or an empty string
	 * when it has none.
	 * @type {Object<string,function(number, Object): string>}
	 */
	Solvers: {

		/**
		 * Gain population: store a building that gives population and place it again.
		 *
		 * @param {number} need missing population
		 * @returns {string} HTML
		 */
		population_gain: (need) => EventCockpit.Tips.StoreTip(need, 'population'),


		/**
		 * Gain happiness: place decorations from the inventory, which costs no
		 * kit, build some from the build menu, or store a building that gives
		 * happiness and place it again.
		 *
		 * @param {number} need missing happiness
		 * @returns {string} HTML
		 */
		happiness_gain: (need) => [EventCockpit.Tips.InventoryTip(need), EventCockpit.Tips.MenuHappinessTip(need), EventCockpit.Tips.StoreTip(need, 'happiness')]
			.filter(Boolean)
			.join(`<br><em>${i18n('Boxes.EventCockpit.Or')}</em><br>`),


		/**
		 * Make the population enthusiastic: the happiness must reach 140 % of
		 * the population. Shows how much is missing and every way that closes
		 * the gap on its own: buildings from the inventory, storing buildings
		 * that weigh on it, decorations from the build menu.
		 *
		 * @returns {string} HTML, empty once the population is enthusiastic
		 */
		enthusiasm: () => {
			const tips = EventCockpit.Tips,
				state = tips.HappinessState();
			if (state.missing <= 0) return '';

			const ways = [
				tips.InventoryTip(state.missing, true),
				tips.EnthusiasmStoreTip(state.missing),
				tips.MenuHappinessTip(state.missing),
			].filter(Boolean);

			return HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Enthusiasm'), {
				happiness: EventCockpit.Num(state.happiness),
				needed: EventCockpit.Num(state.needed),
				population: EventCockpit.Num(state.population),
				missing: EventCockpit.Num(state.missing),
			}) + ways.map(way => `<br>${way}`).join(`<br><em>${i18n('Boxes.EventCockpit.Or')}</em>`);
		},


		/**
		 * Build decorations: the task names no era, so the smallest ones of the
		 * inventory do it, or the smallest and cheapest one of the build menu.
		 *
		 * @param {number} need decorations still to build
		 * @returns {string} HTML
		 */
		decoration_build: (need) => [EventCockpit.Tips.PlaceTip(need, 'decoration', null), EventCockpit.Tips.MenuTip(need, EventCockpit.Tips.MenuDecorations(need)[0])]
			.filter(Boolean)
			.join(`<br><em>${i18n('Boxes.EventCockpit.Or')}</em><br>`),


		/**
		 * Build buildings of the own or the previous era: from the inventory, or
		 * the smallest and cheapest one of the build menu. The icon tells the
		 * type of the building, the wording the era.
		 *
		 * @param {number} need buildings still to build
		 * @param {Object} condition condition with the era in its wording
		 * @returns {string} HTML
		 */
		building_build: (need, condition) => {
			const tips = EventCockpit.Tips,
				type = tips.BuildingTypes[condition.iconType],
				era = CurrentEraID - (tips.PreviousEra[MainParser.Language]?.test(condition.description) ? 1 : 0),
				menu = tips.MenuBuildings([type])
					.filter(building => building.era === era && tips.Affordable(building.cost, need))
					.sort((a, b) => a.area - b.area || a.cost.money + a.cost.supplies - b.cost.money - b.cost.supplies)[0];

			return [tips.PlaceTip(need, type, era), tips.MenuTip(need, menu)].filter(Boolean).join(`<br><em>${i18n('Boxes.EventCockpit.Or')}</em><br>`);
		},


		/**
		 * Donate goods to the guild treasury: the good with the largest stock.
		 *
		 * @param {number} need goods still to donate
		 * @param {Object} condition condition, its wording can limit the goods to the own and the previous era
		 * @returns {string} HTML
		 */
		guild_goods_donate: (need, condition) => {
			const tips = EventCockpit.Tips,
				goods = tips.LargestGoods(need, tips.PreviousEra[MainParser.Language]?.test(condition.description) ? [CurrentEraID, CurrentEraID - 1] : null),
				label = (good) => `<b>${HTML.escapeHtml(good.name)}</b> (${EventCockpit.Num(good.stock)})`;

			return goods.length === 0 ? '' : HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.DonateGoods'), { count: EventCockpit.Num(need), good: label(goods[0]) })
				+ (goods.length > 1 ? ' ' + HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Alternatives'), { buildings: goods.slice(1).map(label).join(', ') }) : '');
		},


		/**
		 * Collect goods: a trade counts, so a single offer of the market does it;
		 * two opposite offers leave the stock as it was.
		 *
		 * @param {number} need goods still to collect
		 * @returns {string} HTML
		 */
		goods_collect: (need) => {
			const good = EventCockpit.Tips.LargestGoods(need)[0];
			return good ? HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.CollectGoods'), {
				count: EventCockpit.Num(need),
				good: `<b>${HTML.escapeHtml(good.name)}</b> (${EventCockpit.Num(good.stock)})`,
			}) : '';
		},


		/**
		 * Spend tavern silver: a short boost, since only one runs at a time.
		 *
		 * @param {number} need tavern silver still to spend
		 * @returns {string} HTML
		 */
		tavern_silver_spend: (need) => HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.SpendSilver'), {
			count: EventCockpit.Num(need),
			stock: EventCockpit.Num(ResourceStock.tavern_silver || 0),
		}),


		/**
		 * Spend Forge Points, with the ones in stock.
		 *
		 * @param {number} need Forge Points still to spend
		 * @returns {string} HTML
		 */
		fp_spend: (need) => `${EventCockpit.Tips.SpendTip(need)} ${EventCockpit.Tips.FPStock()}`,


		/**
		 * Buy Forge Points: the game only sells them while the bar holds less
		 * than it refills on its own, so a fuller bar has to be spent first.
		 *
		 * @param {number} need Forge Points still to buy
		 * @returns {string} HTML
		 */
		fp_buy: (need) => {
			const tips = EventCockpit.Tips,
				bar = ResourceStock.strategy_points || 0,
				limit = GoodsData.strategy_points?.abilities?.autoRefill?.maxAmount || 10,
				buy = HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.BuyFP'), { count: EventCockpit.Num(need), limit });

			return bar < limit ? buy : `${buy} ${HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.BuyFPFull'), { bar: EventCockpit.Num(bar) })}<br>${tips.SpendTip(bar)}`;
		},


		/**
		 * Collect supplies: the harvest of the own buildings, or else build
		 * something and sell it again.
		 *
		 * @param {number} need supplies still to collect
		 * @returns {string} HTML
		 */
		supplies_collect: (need) => EventCockpit.Tips.CollectTip(need, 'supplies'),


		/**
		 * Collect coins: the harvest of the own buildings, or else build
		 * something and sell it again.
		 *
		 * @param {number} need coins still to collect
		 * @returns {string} HTML
		 */
		coins_collect: (need) => EventCockpit.Tips.CollectTip(need, 'money'),


		/**
		 * Finish productions in production buildings of the own era.
		 *
		 * @param {number} need productions still to finish
		 * @returns {string} HTML
		 */
		production_own: (need) => EventCockpit.Tips.ProductionTip(need, 0),


		/**
		 * Finish productions in production buildings of the previous era.
		 *
		 * @param {number} need productions still to finish
		 * @returns {string} HTML
		 */
		production_previous: (need) => EventCockpit.Tips.ProductionTip(need, -1),


		/**
		 * Motivate or polish buildings of other players.
		 *
		 * @param {number} need motivations still missing
		 * @returns {string} HTML
		 */
		motivate: (need) => EventCockpit.Tips.MotivateTip(need),


		/**
		 * Finish every production option once: a different one in each building,
		 * then a single kit for all of them.
		 *
		 * @returns {string} HTML, empty without a building that offers a choice
		 */
		production_options: () => {
			const tips = EventCockpit.Tips,
				buildings = tips.Workshops(null).filter(building => building.options.length > 1),
				times = [...new Set(buildings.flatMap(building => building.options))].sort((a, b) => a - b),
				free = buildings.filter(building => building.state !== 'producing'),
				usable = free.length > 0 ? free : buildings,
				count = Math.min(times.length, usable.length);
			if (times.length === 0) return '';

			return [
				HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.ProductionOptions'), {
					buildings: tips.BuildingLink(usable.map(building => building.id), HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.WorkshopCount'), { count })),
					times: times.map(tips.TimeText).join(', '),
				}),
				tips.KitHint(times.at(-1), count),
			].filter(Boolean).join(' ');
		},


		/**
		 * Defeat the army of the quest: swap damaged units for fresh ones first.
		 *
		 * @returns {string} HTML
		 */
		army: () => i18n('Boxes.EventCockpit.Tip.Army'),


		/**
		 * Solve the negotiation of the quest with the negotiation helper.
		 *
		 * @returns {string} HTML
		 */
		negotiation: () => HTML.i18nReplacer(i18n('Boxes.EventCockpit.Tip.Negotiation'), { box: `<b>${i18n('Boxes.Negotiation.Title')}</b>` }),


		/**
		 * Finish productions of a given duration (hours or minutes) in any production building.
		 *
		 * @param {number} need productions still to finish
		 * @param {Object} condition condition with the duration in its wording
		 * @returns {string} HTML
		 */
		production_duration: (need, condition) => {
			const seconds = Object.entries(EventCockpit.Tips.Durations[MainParser.Language] || {})
				.map(([unit, words]) => Number((condition.description || '').match(words)?.[1]) * unit)
				.find(Boolean);
			return seconds ? EventCockpit.Tips.ProductionTip(need, null, seconds) : '';
		},
	},


	/**
	 * Suggestion for an open task.
	 *
	 * @param {Object} condition success condition of a quest
	 * @returns {string} HTML, empty without a suggestion
	 */
	Render: (condition) => {
		const solver = EventCockpit.Tips.Solvers[EventCockpit.Tips.Classify(condition)],
			need = condition.maxProgress - (condition.currentProgress || 0);

		if (!solver || need <= 0) return '';

		let text = '';
		try {
			text = solver(need, condition);
		} catch (e) {
			console.error(e);
		}
		return text ? `<div class="ec-tip">${text}</div>` : '';
	},
};
