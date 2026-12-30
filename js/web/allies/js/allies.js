/*
 * ************************************************************************************
 *
 *  Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 *  You may use, distribute and modify this code under the
 *  terms of the AGPL license.
 *
 *  See file LICENSE.md or go to
 *  https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 *  for full license details.
 *
 *  *************************************************************************************
 *
 */

/**
 * Manages historical allies: player data from the AllyService, static meta data
 * (names, rarities, types) and the ally overview box.
 */
let Allies = {

	/** @type {?Object<number, Object>} All allies of the player, indexed by ally instance id */
	allyList: null,

	/** @type {?Object<number, Object<number, number>>} Ally instance ids grouped by the map entity they are assigned to */
	buildingList: null,

	/** @type {?Object<string, Object>} Static ally meta data (name, portrait, …), indexed by ally meta id */
	meta: null,

	/** @type {?Object<string, Object>} Rarity definitions, indexed by rarity id */
	rarities: null,

	/** @type {?Object<string, Object>} Ally type definitions, indexed by type id */
	types: null,

	/** @type {Object[]} Summed up boosts of all currently assigned allies */
	buildingBoostSums: [],

	/** @type {{rarity: string, term: string}} Active list filters, preserved across re-renders */
	filter: { rarity: '', term: '' },

	/**
	 * State of the level-up mini box: polling timer, ticks since it was opened, whether the
	 * game's ally window could be read, the displayed ally, the ally last selected in the
	 * game and the signature of the rendered content.
	 *
	 * @type {{timer: ?number, ticks: number, seen: boolean, allyId: ?number, gameAllyId: ?number, signature: string}}
	 */
	levelUp: { timer: null, ticks: 0, seen: false, allyId: null, gameAllyId: null, signature: '' },


	/**
	 * Stores the full ally list and rebuilds the building assignment index.
	 *
	 * @param {Object[]} allies Ally objects, each with an `id` and optionally a `mapEntityId`
	 */
	getAllies: (allies) => {
		Allies.allyList = Object.assign({}, ...allies.map(a => ({ [a.id]: a })));

		let list = Allies.buildingList = {};

		for (let ally of allies) {
			if (!ally.mapEntityId) continue;

			if (list[ally.mapEntityId]) {
				list[ally.mapEntityId][ally.id] = ally.id;
			}
			else {
				list[ally.mapEntityId] = { [ally.id]: ally.id };
			}
		}

		Allies.updateAllyList();
	},


	/**
	 * Updates a single ally and keeps the building assignment index in sync.
	 * With a `mapEntityId` the ally is (re-)assigned to that building,
	 * without one it is removed from its previous building.
	 *
	 * @param {Object} ally The ally object
	 * @param {number} ally.id Unique ally instance id
	 * @param {number} [ally.mapEntityId] Id of the map entity the ally is assigned to
	 */
	updateAlly: (ally) => {
		const list = Allies.buildingList,
			previous = Allies.allyList[ally.id]?.mapEntityId;

		// moving straight to another building also clears the previous one
		if (list[previous] && previous !== ally.mapEntityId) {
			delete list[previous][ally.id];

			if (Object.keys(list[previous]).length === 0) delete list[previous];
		}

		if (ally.mapEntityId) (list[ally.mapEntityId] ??= {})[ally.id] = ally.id;

		Allies.allyList[ally.id] = ally;
		Allies.updateAllyList();
	},


	/**
	 * Adds a newly acquired ally to the list.
	 *
	 * @param {Object} ally The ally object
	 * @param {number} ally.id Unique ally instance id
	 */
	addAlly: (ally) => {
		Allies.allyList[ally.id] = ally;
		Allies.updateAllyList();
	},


	/**
	 * Removes a disbanded ally from the list and from the building it was assigned to.
	 *
	 * @param {number} id Unique ally instance id
	 */
	removeAlly: (id) => {
		const ally = Allies.allyList?.[id];
		if (!ally) return;

		if (ally.mapEntityId) Allies.updateAlly({ ...ally, mapEntityId: undefined });

		delete Allies.allyList[id];
		Allies.updateAllyList();
	},


	/**
	 * Stores the static ally meta data (from the `allies` metadata file).
	 *
	 * @param {Object[]} raw Ally meta objects, each with an `id` property
	 */
	setMeta: (raw) => {
		let meta = Allies.meta = {};

		for (let ally of raw) {
			meta[ally.id] = ally;
		}
	},


	/**
	 * Stores the rarity definitions (from the `ally_rarities` metadata file).
	 *
	 * @param {Object[]} raw Rarity objects, each with an `id.value` property
	 */
	setRarities: (raw) => {
		Allies.rarities = Object.assign({}, ...raw.map(r => ({ [r.id.value]: r })));
	},


	/**
	 * Stores the ally type definitions (from the `ally_types` metadata file).
	 *
	 * @param {Object[]} raw Type objects, each with an `id` property
	 */
	setTypes: (raw) => {
		Allies.types = Object.assign({}, ...raw.map(t => ({ [t.id]: t })));
	},


	/**
	 * Returns the summed boost production of all allies assigned to a building.
	 *
	 * @param {number} CityMapId Id of the map entity
	 * @returns {?Object} Object with a `boosts` array, or null if no ally is assigned
	 */
	getProd: (CityMapId) => {
		if (!Allies.buildingList?.[CityMapId]) return null;

		let prod = {};

		Object.values(Allies.buildingList[CityMapId]).forEach(id => {
			const boosts = Allies.currentBoosts(Allies.allyList[id]);

			if (boosts.length) {
				prod.boosts = (prod.boosts || []).concat(boosts);
			}
		});

		return prod;
	},


	/**
	 * Metadata an ally benefits from: a rarity only lists what it adds, an ally keeps
	 * everything of all lower rarities as well.
	 *
	 * @param {Object} ally Ally (or assembled fragment reward) with `allyId` and `rarity`
	 * @returns {Object[]} `rarityInfo` entries up to the rarity of the ally, empty when unknown
	 */
	rarityInfo: (ally) => {
		const order = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
		const rankOf = (r) => order.indexOf(r?.value ?? r);
		const rank = rankOf(ally.rarity);
		const info = Allies.meta?.[ally.allyId]?.rarityInfo;
		if (rank < 0 || !info?.some(r => rankOf(r.rarity) === rank)) return [];

		return info
			.filter(r => rankOf(r.rarity) >= 0 && rankOf(r.rarity) <= rank)
			.sort((a, b) => rankOf(a.rarity) - rankOf(b.rarity));
	},


	/**
	 * Boosts of an ally at a given level from the `allies` metadata: per rarity one
	 * entry per boost with the value for every level. The new game client no longer
	 * delivers the boosts with the ally itself (`currentLevel.boosts` is empty).
	 *
	 * @param {Object} ally Ally (or assembled fragment reward) with `allyId` and `rarity`
	 * @param {number} level Ally level
	 * @returns {?Object[]} Boost objects with `type`, `value` and `targetedFeature`, null when unknown
	 */
	metaBoosts: (ally, level) => {
		const boosts = Allies.rarityInfo(ally).flatMap(r => r.rarityBoosts.map(b => b.boost?.[level]).filter(Boolean));
		return boosts.length ? boosts : null;
	},


	/**
	 * What an ally provides at its level besides the boosts: daily production (e.g. science
	 * allies) and limited effects (legendary allies), with the texts of the game.
	 *
	 * @param {Object} ally Ally object
	 * @returns {{icon: string, text: string}[]} `icon` as HTML, empty list when there is nothing
	 */
	extras: (ally) => Allies.rarityInfo(ally).flatMap(r => {
		const production = r.productionRewardData;
		const text = production?.names?.[CurrentEra]?.[production.levelAmounts?.[ally.level]];
		const reward = production?.base?.[CurrentEra];

		return [
			...(text ? [{ icon: reward ? Tooltips.genericEval({ ...reward, name: text }).icon : '', text }] : []),
			...(r.limitedBonuses?.[ally.level] || []).map(b => ({ icon: '', text: b.name })),
		];
	}),


	/**
	 * Current boosts of an ally: as delivered by the game, otherwise from the metadata.
	 *
	 * @param {Object} ally Ally object
	 * @returns {Object[]} Boost objects, empty when unknown
	 */
	currentBoosts: (ally) => {
		const own = ally?.currentLevel?.boosts?.length ? ally.currentLevel.boosts : ally?.boosts;
		return own?.length ? own : (Allies.metaBoosts(ally, ally.level) || []);
	},


	/**
	 * Boosts of an ally that is still a fragment reward (inventory, shop).
	 *
	 * @param {Object} reward Assembled reward with `iconAssetName` (= ally id), `rarity` and `level`
	 * @returns {Object[]} Boost objects, empty when unknown
	 */
	rewardBoosts: (reward) => {
		if (reward?.boosts?.length) return reward.boosts;

		return Allies.metaBoosts({ allyId: reward?.iconAssetName, rarity: reward?.rarity }, reward?.level || 1) || [];
	},


	/**
	 * Cost of the next level in training manuals (`levelUpCosts` of the metadata);
	 * replaces the experience the game used before.
	 *
	 * @param {Object} ally Ally object with `allyId` and `level`
	 * @returns {?number} Cost of the next level, null when unknown or at max level
	 */
	levelUpCost: (ally) => {
		const costs = Allies.meta[ally.allyId]?.levelUpCosts?.[ally.level + 1]?.resources;
		if (!costs) return null;

		return Object.values(costs).reduce((sum, amount) => sum + amount, 0);
	},


	/**
	 * Builds the attribute telling the building tooltip which buildings it stands for. The
	 * ally is looked up when the tooltip opens, so it always shows who lives there now.
	 * Elements with the building id in `data-id` do not need it. Entity ids are counted per
	 * player, so buildings of another player get an empty list.
	 *
	 * @param {number|number[]} ids Id(s) of the map entities, several for rows grouping equal buildings
	 * @returns {string} Attribute string
	 */
	tooltip: (ids) => `data-map_ids="${ActiveMap === 'OtherPlayer' ? '' : [].concat(ids).filter(Boolean).join(',')}"`,


	/**
	 * Returns the ally currently living in a building of the own city; a building never has more
	 * than one. For grouped equal buildings it is the one of the first occupied building.
	 *
	 * @param {(number|string)[]} ids Ids of the map entities
	 * @param {string} metaId City entity id the buildings must have, guards against foreign ids (e.g. of plans)
	 * @returns {?Object} Ally object, null when nobody lives there
	 */
	livingIn: (ids, metaId) => ids
		.filter(id => MainParser.CityMapData[id]?.cityentity_id === metaId)
		.flatMap(id => Object.values(Allies.buildingList?.[id] || {}))
		.map(id => Allies.allyList[id])
		.find(Boolean) || null,


	/**
	 * Renders the ally room of a building as table row for the building tooltip: portrait,
	 * name, level and boosts of the ally living there, or the empty room.
	 *
	 * @param {Object[]} [rooms] Room definitions of the building (`components.AllAge.ally.rooms`)
	 * @param {?Object} [ally] Ally living there
	 * @returns {string} HTML row(s), empty string when the building has no room
	 */
	roomRows: (rooms, ally) => {
		if (!rooms?.length) return '';

		const typeName = (type) => Allies.types?.[type]?.name || type;
		const rarityName = (rarity) => i18n('Boxes.Productions.AllyRarity.' + rarity);

		if (!ally) {
			return rooms.map(({ allyType, rarity }) => `<tr><td>${srcLinks.icons('historical_allies_slot_tooltip_icon_empty')}
				<div>${typeName(allyType)}${rarity?.value ? ` (${rarityName(rarity.value)})` : ''}</div>
			</td></tr>`).join('');
		}

		const meta = Allies.meta?.[ally.allyId];
		const boosts = Allies.boosts(Allies.currentBoosts(ally));

		return `<tr><td class="hasAlly">
			<img class="allyPortrait" src="${Allies.portraitSrc(ally.allyId)}" alt="">
			<div>
				<div class="allyName"><strong>${meta?.name || ally.allyId}</strong><span>${typeName(meta?.allyType || rooms[0].allyType)}, ${rarityName(ally.rarity?.value)}, ${i18n('General.Level')} ${ally.level}</span></div>
				${boosts ? `<div class="allyBoosts">${boosts}</div>` : ''}
				${Allies.extras(ally).map(x => `<div class="allyExtra">${x.icon}<span>${x.text}</span></div>`).join('')}
			</div>
		</td></tr>`;
	},


	/**
	 * Calculates the level-up cost and gain of an ally room entry.
	 *
	 * @param {Object} r Room entry built by `updateAllyList`
	 * @returns {?{missing: number, gain: number, efficiency: number}}
	 *          `missing` XP until the next level, `gain` as summed boost increase and
	 *          `efficiency` as boost gain per 100 XP (Infinity when the level-up is ready).
	 *          Null when no level data is available (fragments, empty rooms, max level).
	 */
	levelUpStats: (r) => {
		if (r.isMax || r.xpNeeded == null || !r.nextBoosts) return null;

		const sum = (list) => (list || []).reduce((s, b) => s + b.value, 0);
		const missing = Math.max(0, r.xpNeeded - (r.xp || 0));
		const gain = sum(r.nextBoosts) - sum(r.allyBoosts);

		return {
			missing: missing,
			gain: gain,
			efficiency: missing > 0 ? gain * 100 / missing : Infinity
		};
	},


	/**
	 * Opens the ally overview box (or closes it when already open).
	 *
	 * @param {boolean} [closeIfOpen=false] Close the box if it is already open
	 */
	showAllyList: (closeIfOpen = false) => {
		if ($('#AllyList').length === 0) {
			HTML.AddCssFile('allies');

			HTML.Box({
				id: 'AllyList',
				title: i18n('Boxes.AllyList.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true,
				popout: () => MainParser.PopOut('AllyList', 970, 600),
				settings: () => Allies.ShowSettings(),
				active_maps: 'main',
			});
		}
		else if (closeIfOpen) {
			HTML.CloseOpenBox('AllyList');
			return;
		}

		Allies.updateAllyList();
	},


	/**
	 * Rebuilds the content of the ally overview box: one row per ally room
	 * (assigned allies, unassigned allies, empty rooms and ally fragments)
	 * plus the boost sums of all assigned allies.
	 *
	 * Two views are available (toggle button, persisted in localStorage):
	 * - `compact`: boosts as chips in one column plus the level-up efficiency
	 *   columns (XP until level-up, boost gain, boost gain per 100 XP)
	 * - `matrix`: one column per boost type/feature for sorting and comparing
	 *
	 * Does nothing while the box is closed.
	 */
	updateAllyList: () => {
		Allies.buildingBoostSums = [];

		if ($('#AllyList').length === 0) return;

		const view = localStorage.getItem('AllyListView') || 'compact';

		// all buildings providing ally rooms, indexed by map entity id
		let buildings = Object.assign({}, ...Object.values(MainParser.CityMapData)
			.map(x => ({
				id: x.id,
				metaID: x.cityentity_id,
				rooms: structuredClone(MainParser.CityEntities[x.cityentity_id]?.components?.AllAge?.ally?.rooms)
			}))
			.filter(x => x.rooms !== undefined)
			.map(x => ({ [x.id]: x }))
		);

		let rooms = {};
		let unassigned = 0;

		// column layout of the boost matrix view
		const boostList = [
			{ feature: 'all', type: 'att_boost_attacker' },
			{ feature: 'all', type: 'att_boost_defender' },
			{ feature: 'battleground', type: 'att_boost_attacker' },
			{ feature: 'battleground', type: 'att_boost_defender' },
			{ feature: 'guild_expedition', type: 'att_boost_attacker' },
			{ feature: 'guild_expedition', type: 'att_boost_defender' },
			{ feature: 'all', type: 'def_boost_attacker' },
			{ feature: 'all', type: 'def_boost_defender' },
			{ feature: 'battleground', type: 'def_boost_attacker' },
			{ feature: 'battleground', type: 'def_boost_defender' },
			{ feature: 'guild_expedition', type: 'def_boost_attacker' },
			{ feature: 'guild_expedition', type: 'def_boost_defender' },
		];

		// level/XP fields shared by assigned and unassigned allies
		const orNull = (list) => (list?.length ? list : null);
		const levelData = (a) => ({
			allyLevel: a.level || null,
			allyBoosts: orNull(Allies.currentBoosts(a)),
			xp: a.experience ?? null,
			xpNeeded: a.currentLevel?.experience ?? Allies.levelUpCost(a),
			nextBoosts: a.nextLevel ? orNull(a.nextLevel.boosts) || Allies.metaBoosts(a, a.nextLevel.level) : null,
			isMax: !!(a.currentLevel && !a.nextLevel),
		});

		// match assigned allies to their building rooms, collect unassigned allies
		Object.values(Allies.allyList).forEach(x => {
			if (x.mapEntityId) {
				let rs = buildings[x.mapEntityId].rooms;

				// prefer a room matching the ally's rarity …
				for (let r of rs) {
					if (!r.ally && r.rarity?.value === x.rarity.value) {
						r.ally = x;
						return;
					}
				}
				// … otherwise take a room without rarity restriction
				for (let r of rs) {
					if (!r.ally && !r.rarity) {
						r.ally = x;
						return;
					}
				}
			}
			else {
				rooms['0#' + unassigned] = {
					allyId: x.allyId,
					allyRarity: x.rarity?.value || '',
					allyName: Allies.meta[x.allyId]?.name || '',
					...levelData(x),
				};
				unassigned++;
			}
		});

		// one entry per building room (occupied or empty)
		Object.values(buildings).forEach(b => {
			for (let [i, r] of Object.entries(b.rooms)) {
				rooms[b.id + '#' + i] = {
					buildingName: MainParser.CityEntities[b.metaID].name,
					buildingMeta: b.metaID,
					roomRarity: r.rarity?.value || Object.keys(Allies.rarities).join('#'),
					allyId: r.ally?.allyId || null,
					allyRarity: r.ally?.rarity?.value || '',
					allyName: Allies.meta[r.ally?.allyId]?.name || '',
					...(r.ally ? levelData(r.ally) : { allyLevel: null, allyBoosts: null }),
				};
			}
		});

		// allies still in fragments (from the inventory)
		Object.values(MainParser.Inventory)
			.filter(x => x?.item?.reward?.assembledReward?.type === 'ally')
			.forEach(x => {
				if (!x.inStock) return;

				rooms['0#' + unassigned] = {
					fragmentsAmount: x.inStock,
					fragmentsNeeded: x.item.reward.requiredAmount,
					allyId: x.item.reward.assembledReward.iconAssetName || null,
					allyRarity: x.item.reward.assembledReward.rarity?.value || '',
					allyLevel: x.item.reward.assembledReward.level || null,
					allyBoosts: orNull(Allies.rewardBoosts(x.item.reward.assembledReward)),
					allyName: x.item.reward.assembledReward.name,
				};
				unassigned++;
			});

		// level-up stats per room; ranking determines the highlighted top candidates
		const statsById = {};

		for (const [roomId, r] of Object.entries(rooms)) {
			const stats = Allies.levelUpStats(r);
			if (stats) statsById[roomId] = stats;
		}

		const ranking = Object.entries(statsById)
			.sort((a, b) => b[1].efficiency - a[1].efficiency)
			.map(([id]) => id);

		// toolbar: rarity filter, text search and view toggle
		let html = `<div class="dark-bg ally-toolbar">
			<select id="AllyFilter"><option value="">${i18n('Boxes.AllyList.All')}</option>`;

		for (let r of Object.values(Allies.rarities)) {
			html += `<option value="${r.id.value}"${Allies.filter.rarity === r.id.value ? ' selected' : ''}>${r.name}</option>`;
		}

		html += `</select>
			<input id="AllySearch" type="text" placeholder="${i18n('Boxes.AllyList.Search')}" value="${Allies.filter.term.replace(/"/g, '&quot;')}">
			<button id="AllyViewToggle" class="btn">${view === 'compact' ? i18n('Boxes.AllyList.ViewMatrix') : i18n('Boxes.AllyList.ViewCompact')}</button>
		</div>`;

		html += `<table id="AllyListTable" class="foe-table">`;
		html += `<thead class="sticky"><tr class="sorter-header sort2">
				<th class="no-sort">${i18n('Boxes.AllyList.Ally')}</th>
				<th class="is-number" data-type="ally-list">${i18n('Boxes.AllyList.Level')}</th>`;

		if (view === 'compact') {
			html += `<th class="is-number" data-type="ally-list">${i18n('Boxes.AllyList.XPMissing')}</th>
				<th class="is-number" data-type="ally-list">${i18n('Boxes.AllyList.BoostGain')}</th>
				<th class="is-number" data-type="ally-list">${i18n('Boxes.AllyList.Efficiency')}</th>
				<th class="no-sort">${i18n('Boxes.AllyList.Boosts')}</th>`;
		}
		else {
			for (const b of boostList) {
				html += `<th class="is-number" data-type="ally-list"><span class="resicon ${b.type}-${b.feature}"></span></th>`;
			}
		}

		html += `<th class="no-sort">${i18n('Boxes.AllyList.Building')}</th>
				</tr>
			</thead>
			<tbody class="ally-list">`;

		// unassigned first, then assigned, fragments last; each group sorted by rarity
		const sortRank = (r) => Object.keys(Allies.rarities).indexOf(r.allyRarity) + (r.buildingName ? 10 : 0) + (r.fragmentsAmount ? 100 : 0);
		const sortedRooms = Object.entries(rooms).sort((a, b) => sortRank(a[1]) - sortRank(b[1]));

		const columnCount = view === 'compact' ? 7 : 15;

		for (let [roomId, r] of sortedRooms) {
			let buildingId = roomId.split('#')[0];
			let rarities = r.roomRarity?.split('#') || [];

			rarities.push(r.allyRarity);
			rarities = rarities.map(x => 'Rarity-' + x);

			const rowClasses = ['allyRoomRow', 'vertical-middle', ...rarities];
			if (r.isMax) rowClasses.push('ally-max');

			const searchText = ((r.allyName || '') + ' ' + (r.buildingName || '')).toLowerCase().replace(/"/g, '&quot;');

			// name cell, for fragments with progress bar
			let fragments = '';
			if (r.fragmentsAmount) {
				fragments = `${srcLinks.icons('icon_tooltip_fragment')} ${r.fragmentsAmount}/${r.fragmentsNeeded}
					<div class="xp-bar"><span style="width:${Math.min(100, r.fragmentsAmount * 100 / r.fragmentsNeeded)}%"></span></div>`;
			}

			const allyBoosts = Allies.boostsArray(r.allyBoosts);
			const boostValue = (b) => allyBoosts.find(x => x.type === b.type && x.feature === b.feature)?.value;

			html += `<tr class="${rowClasses.join(' ')}" data-search="${searchText}" ${r.allyId ? HTML.ExportRow({
				[i18n('Boxes.AllyList.Ally')]: r.allyName || '',
				[i18n('Boxes.AllyList.Rarity')]: r.allyRarity ? i18n('Boxes.Productions.AllyRarity.' + r.allyRarity) : '',
				[i18n('Boxes.AllyList.Level')]: r.allyLevel || '',
				...Object.fromEntries(boostList.map(b => [Productions.GetTypeName(b.feature === 'all' ? b.type : `${b.type}-${b.feature}`), boostValue(b) || 0])),
				[i18n('Boxes.AllyList.XPMissing')]: statsById[roomId]?.missing ?? '',
				[i18n('Boxes.AllyList.BoostGain')]: statsById[roomId]?.gain ?? '',
				[i18n('Boxes.Productions.fragments')]: r.fragmentsAmount || '',
				[i18n('Boxes.AllyList.Building')]: r.buildingName || '',
				Ally_ID: r.allyId,
				Building_ID: r.buildingMeta || '',
			}) : ''}>
					<td style="white-space:nowrap">
						${Allies.portrait(r.allyId)}
						${Allies.rarityStars(r.allyRarity)}
						${r.allyName || ''}${fragments}
					</td>`;

			// level cell with XP progress bar
			let xpBar = '';
			if (r.allyLevel && r.xpNeeded && r.xp != null && !r.isMax) {
				xpBar = `<div class="xp-bar" title="${r.xp || 0} / ${r.xpNeeded} XP"><span style="width:${Math.min(100, (r.xp || 0) * 100 / r.xpNeeded)}%"></span></div>`;
			}
			html += `<td data-number="${(r.allyLevel || 0)}">${r.allyLevel || ''}${xpBar}</td>`;

			if (view === 'compact') {
				const stats = statsById[roomId];

				if (stats) {
					const ready = stats.missing === 0;
					const effClass = roomId === ranking[0] ? 'eff-best' : (ranking.slice(1, 3).includes(roomId) ? 'eff-top' : '');

					html += `<td data-number="${stats.missing}" class="${ready ? 'lvlup-ready' : ''}">${ready ? i18n('Boxes.AllyList.LevelUpReady') : HTML.Format(stats.missing)}</td>
						<td data-number="${stats.gain}">+${stats.gain}</td>
						<td data-number="${isFinite(stats.efficiency) ? stats.efficiency.toFixed(3) : 99999}" class="${effClass}">${isFinite(stats.efficiency) ? stats.efficiency.toFixed(2) : '∞'}</td>`;
				}
				else {
					html += `<td data-number="-1">${r.isMax ? i18n('Boxes.AllyList.MaxLevel') : '-'}</td>
						<td data-number="-1">-</td>
						<td data-number="-1">-</td>`;
				}

				html += `<td class="ally-chips">${Allies.boosts(r.allyBoosts || [])}</td>`;
			}
			else {
				for (const b of boostList) {
					html += `<td data-number="${boostValue(b) ?? 0}">${boostValue(b) ?? '-'}</td>`;
				}
			}

			html += `<td ${buildingId != 0 ? `class="fh-tooltip"
						data-id="${buildingId}"
						data-era="${Technologies.InnoEraNames[MainParser.CityMapData[buildingId].level]}"
						data-callback_tt="Tooltips.buildingTT"
						` : ``}
					>
						${r.buildingName || ''}
						${buildingId != 0 ? `<span class="show-entity" data-id="${buildingId}"><img class="game-cursor" src="${extUrl + 'css/images/hud/open-eye.png'}"></span>` : ''}
					</td>
				</tr>`;

			// gather sums of all boosts
			if (buildingId != 0 && r.allyBoosts != null) {
				for (let boost of r.allyBoosts) {
					let bBoost = Allies.buildingBoostSums.find(x => x.type === boost.type && x.targetedFeature === boost.targetedFeature);

					if (bBoost) {
						bBoost.value += boost.value;
					}
					else {
						Allies.buildingBoostSums.push(structuredClone(boost));
					}
				}
			}
		}

		Allies.buildingBoostSums.sort((a, b) => {
			if (a.type < b.type) return -1;
			if (a.type > b.type) return 1;
			return 0;
		});
		Allies.buildingBoostSums.sort((a, b) => {
			if (a.targetedFeature < b.targetedFeature) return -1;
			if (a.targetedFeature > b.targetedFeature) return 1;
			return 0;
		});

		html += `</tbody><tfoot><tr><td colspan="${columnCount}" class="text-center dark-bg">
			${Allies.boosts(Allies.buildingBoostSums)}
			</td></tr></tfoot></table>`;

		$('#AllyListBody').html(html).promise().done(function () {
			$('#AllyListTable').tableSorter();
		});

		$('#AllyFilter').on('change', () => {
			Allies.filter.rarity = $('#AllyFilter option:selected').val();
			Allies.applyFilters();
		});

		$('#AllySearch').on('input', () => {
			Allies.filter.term = ($('#AllySearch').val() || '').toLowerCase();
			Allies.applyFilters();
		});

		$('#AllyViewToggle').on('click', () => {
			localStorage.setItem('AllyListView', view === 'compact' ? 'matrix' : 'compact');
			Allies.updateAllyList();
		});

		$('#AllyListBody .foe-table .show-entity').on('click', async function () {
			const id = $(this).data('id');

			if (!await BuildingMarker.show(id)) {
				Productions.ShowOnMap(id);
			}
		});

		Allies.applyFilters();
	},


	/**
	 * Shows/hides the list rows according to the active rarity filter and search term.
	 */
	applyFilters: () => {
		const rarity = Allies.filter.rarity;
		const term = Allies.filter.term;

		$('.allyRoomRow').each((i, e) => {
			const matchesRarity = rarity === '' || $(e).hasClass('Rarity-' + rarity);
			const matchesTerm = term === '' || ('' + $(e).data('search')).includes(term);

			$(e).toggle(matchesRarity && matchesTerm);
		});
	},


	/**
	 * Returns the address of the small portrait of an ally.
	 *
	 * @param {string} allyId Ally meta id (e.g. "alexander"), also used as the portrait asset name
	 * @returns {string} Image url
	 */
	portraitSrc: (allyId) => srcLinks.get(`/historical_allies/portraits/historical_allies_portrait_ally_${allyId}.png`, true),


	/**
	 * Renders the portrait of an ally as a small image.
	 * On hover a tooltip with the large artwork is shown.
	 *
	 * @param {?string} allyId Ally meta id (e.g. "alexander"), also used as the portrait asset name
	 * @returns {string} HTML string with the portrait image, or an empty string
	 */
	portrait: (allyId) => {
		if (!allyId) return '';

		return `<img class="ally-portrait fh-tooltip" data-ally="${allyId}" data-callback_tt="Allies.portraitTT" src="${Allies.portraitSrc(allyId)}" alt="">`;
	},


	/**
	 * Tooltip callback for ally portraits: shows the large artwork of the ally.
	 *
	 * @param {Object} e Pointer event, its target carries the ally meta id in `data-ally`
	 * @returns {string} HTML string with the large artwork, or an empty string
	 */
	portraitTT: (e) => {
		let allyId = e?.currentTarget?.dataset?.ally;
		if (!allyId) return '';

		let name = Allies.meta?.[allyId]?.name;

		return `<div class="ally-portrait-tt">
				${name ? `<h2>${name}</h2>` : ''}
				<img src="${srcLinks.get(`/historical_allies/allies_large/historical_allies_big_${allyId}.png`, true)}" alt="">
			</div>`;
	},


	/**
	 * Renders the rarity of an ally as star icons.
	 *
	 * @param {string} r Rarity id (e.g. "common", "rare")
	 * @returns {string} HTML string with the rarity icons
	 */
	rarityStars: (r) => {
		if (!r || r === '') return '';

		let i = Object.keys(Allies.rarities).indexOf(r);

		if (i === -1) return `<img style="filter: drop-shadow(0px 2px 2px black)"  src="${srcLinks.get(`/shared/icons/when_motivated.png`, true)}">`;
		if (i === 0) return `<span style="font-size: large; color: transparent; text-shadow: 0px 0px 4px black;" >☆</span>`;

		let ret = '';
		let star = `<img style="margin-left:-3px"  src="${srcLinks.get(`/historical_allies/portraits/historical_allies_portrait_rarity_icon.png`, true)}">`;

		for (let j = 0; j < i; j++) {
			ret += star;
			star = `<img style="margin-left:-15px" src="${srcLinks.get(`/historical_allies/portraits/historical_allies_portrait_rarity_icon.png`, true)}">`;
		}

		return ret;
	},


	/**
	 * Renders a boost list as icon + value chips.
	 *
	 * @param {Object[]} boosts Boost objects with `type`, `value` and `targetedFeature`
	 * @returns {string} HTML string with one span per boost
	 */
	boosts: (boosts) => {
		const feature = {
			'all': '',
			'battleground': '_gbg',
			'guild_expedition': '_gex',
			'guild_raids': '_gr'
		};

		let ret = '';

		for (let b of boosts || []) {
			ret += `<span class="${b.targetedFeature}">${srcLinks.icons(b.type + feature[b.targetedFeature])} ${b.value + Boosts.percent(b.type)}</span>`;
		}

		return ret;
	},


	/**
	 * Normalizes a boost list: combined boost types (e.g. att/def) are split
	 * into their single types and duplicate entries are summed up.
	 *
	 * @param {Object[]} boosts Boost objects with `type`, `value` and `targetedFeature`
	 * @returns {Object[]} Flat list of `{feature, type, value}` objects
	 */
	boostsArray: (boosts) => {
		let ret = [];

		for (let b of boosts || []) {
			let combinedBoosts = Boosts.Mapper[b.type];
			let types = combinedBoosts || [b.type];

			for (let type of types) {
				let foundBoost = ret.find(x => x.feature === b.targetedFeature && x.type === type);

				if (foundBoost) {
					foundBoost.value += b.value;
				}
				else {
					ret.push({ feature: b.targetedFeature, value: b.value, type: type });
				}
			}
		}

		return ret;
	},


	/**
	 * Calculates how far the resources in stock level an ally up, one level after the other
	 * with the costs from the `allies` metadata, up to the max level of its rarity.
	 *
	 * @param {Object} ally Ally with `allyId`, `rarity` and `level`
	 * @returns {?{from: number, to: number, cost: number, rest: number, missing: ?number, resource: ?string}}
	 *          `to` is the highest affordable level, `cost` its total price, `rest` what is left
	 *          of the resources involved and `missing` what the level after `to` still needs
	 *          (null at max level). Null when the metadata has no costs for the ally.
	 */
	levelUpPlan: (ally) => {
		const costs = Allies.meta?.[ally.allyId]?.levelUpCosts;
		if (!costs) return null;

		const max = Allies.rarities?.[ally.rarity?.value ?? ally.rarity]?.maxLevel ?? Infinity;
		const left = {};
		const stock = (id) => left[id] ??= (ResourceStock[id] || 0);
		const step = (level) => Object.entries(costs[level + 1]?.resources || {});

		let level = ally.level;
		let cost = 0;

		for (; level < max; level++) {
			const price = step(level);
			if (!price.length || price.some(([id, amount]) => stock(id) < amount)) break;

			for (const [id, amount] of price) {
				left[id] -= amount;
				cost += amount;
			}
		}

		const next = level < max ? step(level) : [];

		return {
			from: ally.level,
			to: level,
			cost: cost,
			missing: next.length ? next.reduce((sum, [id, amount]) => sum + Math.max(0, amount - stock(id)), 0) : null,
			rest: Object.values(left).reduce((sum, amount) => sum + amount, 0),
			resource: Object.keys(left)[0] || null,
		};
	},


	/**
	 * Reads the game's ally window from the game engine (captured by the BuildingMarker,
	 * Chrome and Edge only): the selected ally with its level and the window position.
	 * Nothing is called or changed in the game besides reading the window bounds.
	 *
	 * @returns {?{allyId: ?number, level: ?number, pos: ?{left: number, top: number, width: number}}}
	 *          Null while the window is closed or the engine is not available
	 */
	gameWindowState: () => {
		const stage = BuildingMarker._app?.stage;
		if (!stage) return null;

		// the window sits a few levels below the stage: Main > window layer > window view
		const find = (node, depth) => {
			if (node?.__class__?.__name__?.endsWith('.allies.view.AllyWindow')) return node;
			if (depth === 0) return null;

			for (const child of node?.__children || []) {
				const hit = find(child, depth - 1);
				if (hit) return hit;
			}

			return null;
		};

		const win = find(stage, 5);
		if (!win) return null;

		const ally = win._model?._dependencies?.usableAllyModel?._selectedItem?.value;
		const state = { allyId: ally?.id ?? null, level: ally?._currentLevel?.value ?? null, pos: null };

		// stage coordinates are css pixels relative to the game canvas
		try {
			const bounds = win.getBounds(stage);
			const rect = document.querySelector('#openfl-content canvas')?.getBoundingClientRect();

			if (rect && bounds) {
				state.pos = { left: rect.left + bounds.x, top: rect.top + bounds.y, width: bounds.width };
			}
		} catch (e) { /* the box keeps its position from the css file */ }

		return state;
	},


	/**
	 * Opens the level-up mini box next to the game's ally window. It shows how many levels
	 * the scrolls in stock buy for the ally selected in the game. Where the game window
	 * can not be read (Firefox) the ally is chosen in the box and it is closed by hand.
	 */
	showLevelUpBox: () => {
		if (!Settings.GetSetting('ShowAllyLevelUpBox') || $('#AllyLevelUp').length > 0) return;

		HTML.AddCssFile('allies');

		HTML.Box({
			id: 'AllyLevelUp',
			title: i18n('Boxes.AllyLevelUp.Title'),
			onlyTitle: true,
			auto_close: true,
			active_maps: 'main',
		});

		$('#AllyLevelUp').on('change', 'select', function () {
			Allies.levelUp.allyId = Number($(this).val()) || null;
			Allies.levelUpTick();
		});

		if (BuildingMarker.supported) BuildingMarker._ensureEngine();

		clearInterval(Allies.levelUp.timer);
		Object.assign(Allies.levelUp, { ticks: 0, seen: false, allyId: null, gameAllyId: null, signature: '' });
		Allies.levelUp.timer = setInterval(Allies.levelUpTick, 250);
		Allies.levelUpTick();
	},


	/**
	 * Keeps the level-up mini box in sync: follows the selection and the position of the
	 * game's ally window, re-renders on changes (selection, level, stock) and removes the
	 * box together with the game window. Stops itself once the box is gone.
	 */
	levelUpTick: () => {
		const state = Allies.levelUp;
		const box = document.getElementById('AllyLevelUp');

		if (!box) {
			clearInterval(state.timer);
			state.timer = null;
			return;
		}

		const game = Allies.gameWindowState();
		state.ticks++;

		if (game) {
			state.seen = true;

			// follow the game's selection, a choice made in the box stays until it changes
			if (game.allyId && game.allyId !== state.gameAllyId) {
				state.gameAllyId = state.allyId = game.allyId;
			}

			if (game.pos) {
				const fit = (value, max) => Math.max(0, Math.min(value, max)) + 'px';

				box.style.left = fit(game.pos.left + game.pos.width - 8, window.innerWidth - box.offsetWidth - 2);
				box.style.top = fit(game.pos.top + 395, window.innerHeight - box.offsetHeight - 2);
			}
		}
		else if (state.seen) {
			// the game window was closed
			box.remove();
			return;
		}

		// give the engine a moment before falling back to the manual selection
		const waiting = !state.seen && BuildingMarker.supported && !BuildingMarker._unsupported && state.ticks < 20;
		box.classList.toggle('ally-levelup-waiting', waiting);
		if (waiting) return;

		const ally = Allies.allyList?.[state.allyId];
		const level = (game?.allyId === state.allyId && game.level) || ally?.level;
		const plan = ally ? Allies.levelUpPlan({ ...ally, level: level }) : null;
		const signature = JSON.stringify([state.seen, state.allyId, plan, state.seen ? 0 : Object.keys(Allies.allyList || {}).length]);

		if (signature === state.signature) return;

		state.signature = signature;
		$('#AllyLevelUpBody').html(Allies.levelUpHtml(ally, plan, !state.seen));
	},


	/**
	 * Renders the content of the level-up mini box.
	 *
	 * @param {?Object} ally Displayed ally, null when none is selected
	 * @param {?Object} plan Result of `levelUpPlan` for the ally
	 * @param {boolean} manual Offer the allies as a select (game window not readable)
	 * @returns {string} HTML string
	 */
	levelUpHtml: (ally, plan, manual) => {
		const name = (a) => Allies.meta?.[a.allyId]?.name || a.allyId;
		let h = '';

		if (manual) {
			const list = Object.values(Allies.allyList || {}).sort((a, b) => name(a).localeCompare(name(b)) || b.level - a.level);

			h += `<select><option value="">${i18n('Boxes.AllyLevelUp.Select')}</option>`;
			for (const a of list) {
				h += `<option value="${a.id}"${a.id === ally?.id ? ' selected' : ''}>${name(a)} (${a.level})</option>`;
			}
			h += `</select>`;
		}
		else if (ally) {
			h += `<div class="ally-name">${name(ally)}</div>`;
		}

		if (!plan) return h;

		const icon = plan.resource ? srcLinks.icons(plan.resource) : '';
		const levels = plan.to - plan.from;
		const row = (key, amount) => `<tr><td>${i18n('Boxes.AllyLevelUp.' + key)}</td><td>${icon} ${HTML.Format(amount)}</td></tr>`;
		let rows = '';

		if (levels > 0) rows += row('Cost', plan.cost) + row('Rest', plan.rest);
		if (plan.missing !== null) rows += row('Missing', plan.missing);

		return h + `<div class="ally-levels${levels > 0 ? '' : ' none'}">
				<strong>${plan.missing === null && levels === 0 ? i18n('Boxes.AllyList.MaxLevel') : '+' + levels}</strong>
				<span>${i18n('Boxes.AllyList.Level')} ${plan.from}${levels > 0 ? ' → ' + plan.to : ''}</span>
			</div>
			${rows ? `<table>${rows}</table>` : ''}`;
	},


	/**
	 * Renders the settings panel of the ally overview box.
	 */
	ShowSettings: () => {
		let autoOpen = Settings.GetSetting('ShowAllyList');

		let h = [];
		h.push(`<p><label><input id="allyListAutoOpen" type="checkbox" ${(autoOpen === true) ? ' checked="checked"' : ''} />${i18n('Boxes.Settings.Autostart')}</label></p>`);
		h.push(`<p><label><input id="allyLevelUpBox" type="checkbox" ${Settings.GetSetting('ShowAllyLevelUpBox') === true ? ' checked="checked"' : ''} />${i18n('Boxes.AllyLevelUp.Setting')}</label></p>`);
		h.push(`<p><button onclick="Allies.SaveSettings()" id="save-bghelper-settings" class="btn" style="width:100%">${i18n('Boxes.Settings.Save')}</button></p>`);
		h.push('<hr>' + HTML.ExportButtons('#AllyListTable', 'Allies'));

		$('#AllyListSettingsBox').html(h.join(''));
	},


	/**
	 * Persists the settings of the ally overview box and closes the panel.
	 */
	SaveSettings: () => {
		let value = false;

		if ($('#allyListAutoOpen').is(':checked')) {
			value = true;
		}

		localStorage.setItem('ShowAllyList', value);
		localStorage.setItem('ShowAllyLevelUpBox', $('#allyLevelUpBox').is(':checked'));

		$(`#AllyListSettingsBox`).remove();
	},
};


// --- FoEproxy handlers ---------------------------------------------------------------

// static meta data (names, portraits, rarities, types)
FoEproxy.addMetaHandler('allies', (xhr) => {
	Allies.setMeta(JSON.parse(xhr.responseText));
});

FoEproxy.addMetaHandler('ally_rarities', (xhr) => {
	Allies.setRarities(JSON.parse(xhr.responseText));
});

FoEproxy.addMetaHandler('ally_types', (xhr) => {
	Allies.setTypes(JSON.parse(xhr.responseText));
});

// player data
FoEproxy.addHandler('AllyService', 'getAllies', (data, postData) => {
	Allies.getAllies(data.responseData);

	// only the game's ally window requests the allies on their own
	if (postData[0].requestMethod !== 'getAllies') return;

	if (Settings.GetSetting('ShowAllyList')) Allies.showAllyList();

	// after the overview, so that the mini box ends up in front of it
	Allies.showLevelUpBox();
});

FoEproxy.addHandler('AllyService', 'getAssignedAllies', (data) => {
	Allies.getAllies(data.responseData);
});

FoEproxy.addHandler('AllyService', 'updateAlly', (data) => {
	Allies.buildingBoostSums = [];
	Allies.updateAlly(data.responseData);
});

FoEproxy.addHandler('AllyService', 'addAlly', (data) => {
	Allies.addAlly(data.responseData);
});

// the server only confirms the disbanding, the id of the ally is in the request
FoEproxy.addHandler('AllyService', 'disband', (data, postData) => {
	if (data.responseData?.__class__ === 'Error') return;

	Allies.removeAlly(postData[0]?.requestData?.[0]);
});

// fragments of allies live in the inventory
FoEproxy.addFoeHelperHandler('InventoryUpdated', () => {
	Allies.updateAllyList();
});
