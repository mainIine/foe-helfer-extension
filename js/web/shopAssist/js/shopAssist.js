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

// A store has been opened: take over slots, unlock progress and discount state
FoEproxy.addHandler('ItemStoreService', 'getStore', (data, postData) => {
	shopAssist.slots = data.responseData.slots;
	shopAssist.storeId = data.responseData.id;

	// kit rows need the upgrade metadata, which the preview client does not load
	// itself: request it now instead of waiting for the 15 s startup fallback
	if (MainParser.BuildingUpgrades == null) MainParser.forceLoadMetadata();

	shopAssist.unlockProgress = Object.assign({}, ...data.responseData.unlockConditionsProgress.map(x => ({ [`${x.type}#${x.subtype || x.context}`]: x.amount })));

	// reset, check once for the freshly opened store, then reset again so the
	// same alerts may fire again on the next resource update
	shopAssist.alertsTriggered = {};
	shopAssist.checkAlerts();
	shopAssist.alertsTriggered = {};

	// only show discounts if the store refreshes within the next 24h
	shopAssist.showDiscount = data.responseData.refresh?.refreshAt - GameTime.get() < 24 * 3600;

	if ($('#shopAssist-Btn').hasClass('hud-btn-red')) {
		$('#shopAssist-Btn').removeClass('hud-btn-red');
		$('#shopAssist-Btn-closed').remove();
	}

	if ($('#shopAssist').length === 0 && !Settings.GetSetting('ShowShopAssist')) return;
	shopAssist.Show();
});

// A slot has been bought: update it and refresh the box. The new inventory
// stock arrives in the same response batch as InventoryService.updateItem
// and is applied centrally by MainParser.UpdateInventoryItemAmount.
FoEproxy.addHandler('ItemStoreService', 'purchaseSlot', (data, postData) => {
	const i = shopAssist.slots.findIndex(x => x.slotId === data.responseData.slot.slotId);
	if (i === -1) return;
	shopAssist.slots[i] = data.responseData.slot;

	if ($('#shopAssist').length === 0) return;
	shopAssist.Show();
});

// The store has been refreshed: take over the new slots
FoEproxy.addHandler('ItemStoreService', 'refreshStore', (data, postData) => {
	shopAssist.slots = data.responseData.slots;
	shopAssist.storeId = data.responseData.id;
	shopAssist.unlockProgress = Object.assign(shopAssist.unlockProgress, ...data.responseData.unlockConditionsProgress.map(x => ({ [`${x.type}#${x.subtype || x.context}`]: x.amount })));

	if ($('#shopAssist').length === 0) return;
	shopAssist.Show();
});

// Store metadata received: cache it and clean up stale favourites/alerts
FoEproxy.addHandler('ItemStoreService', 'getConfigs', (data, postData) => {
	shopAssist.shopMeta = Object.assign({}, ...data.responseData.map(x => ({ [x.id]: x })));

	// cleanup old shop favourites data
	let cleaned = false;
	for (const shopId of Object.keys(shopAssist.favourites)) {
		if (!shopAssist.shopMeta[shopId]) {
			delete shopAssist.favourites[shopId];
			cleaned = true;
		}
	}
	if (cleaned) localStorage.setItem('shopAssist.favourites', JSON.stringify(shopAssist.favourites));

	// cleanup old shop alerts data
	cleaned = false;
	for (const key of Object.keys(shopAssist.alerts)) {
		const shopId = key.split('#')[0];
		if (!shopAssist.shopMeta[shopId]) {
			delete shopAssist.alerts[key];
			cleaned = true;
		}
	}
	if (cleaned) localStorage.setItem('shopAssist.alerts', JSON.stringify(shopAssist.alerts));

	localStorage.setItem('shopAssist.shopMeta', JSON.stringify(shopAssist.shopMeta));
});

// Unlock progress changed: merge the deltas for the currently open store
FoEproxy.addHandler('ItemStoreService', 'updateUnlockConditions', (data, postData) => {
	for (const shop of data.responseData) {
		if (shop.id !== shopAssist.storeId) continue;
		for (const cond of shop.unlockConditionsProgress) {
			shopAssist.unlockProgress[`${cond.type}#${cond.subtype || cond.context}`] += cond.amount;
		}
	}
	if ($('#shopAssist').length === 0) return;
	shopAssist.timeout = setTimeout(shopAssist.Show, 100);
});

// Upgrade/selection kit metadata arrived late (preview client loads it only via
// MainParser.forceLoadMetadata): redraw so kit rows get their building tooltips
for (const meta of ['building_upgrades', 'selection_kits']) {
	FoEproxy.addMetaHandler(meta, () => {
		if ($('#shopAssist').length === 0) return;
		clearTimeout(shopAssist.timeout);
		shopAssist.timeout = setTimeout(shopAssist.Show, 100);
	});
}

// Guild battlegrounds map opened: remember league, end, store and the own rank,
// so the expected placement reward can be added to the stock of that store
FoEproxy.addHandler('GuildBattlegroundService', 'getBattleground', (data, postData) => {
	const battle = data.responseData;
	if (!battle?.battlegroundParticipants) return;

	const own = battle.battlegroundParticipants.find(p => p.clan?.id === ExtGuildID);
	const participantId = own?.participantId ?? battle.currentParticipantId ?? null;
	shopAssist.gbgVictoryPoints = Object.assign({}, ...battle.battlegroundParticipants.map(p => ({ [p.participantId]: p.victoryPoints || 0 })));

	shopAssist.updateGbg({
		league: battle.league?.id || null,
		endsAt: battle.endsAt || 0,
		storeId: battle.storeId || null,
		participantId: participantId,
		rank: shopAssist.gbgRankFromVictoryPoints(participantId)
	});
});

// Victory points pushed while on the map: follow the own rank
FoEproxy.addWsHandler('GuildBattlegroundService', 'getParticipantVictoryPoints', data => {
	const vp = data.responseData?.victoryPoints;
	if (!vp || !shopAssist.gbg || shopAssist.gbgVictoryPoints === null) return;

	Object.assign(shopAssist.gbgVictoryPoints, vp);
	const rank = shopAssist.gbgRankFromVictoryPoints(shopAssist.gbg.participantId);
	if (rank !== null && rank !== shopAssist.gbg.rank) shopAssist.updateGbg({ rank: rank });
});

// Battlegrounds leaderboard opened: it carries the player rewards of every rank
FoEproxy.addHandler('GuildBattlegroundService', 'getLeaderboard', (data, postData) => {
	const entries = data.responseData;
	if (!Array.isArray(entries) || !shopAssist.gbg) return;

	const rewards = {};
	let rank = shopAssist.gbg.rank;
	for (const entry of entries) {
		rewards[entry.rank] = (entry.reward?.playerRewards || []).map(r => ({ type: r.type, subType: r.subType, id: r.id, amount: r.amount || 0 }));
		if (entry.clan?.id === ExtGuildID) rank = entry.rank;
	}

	shopAssist.updateGbg({ rank: rank, rewards: rewards, rewardsKey: shopAssist.gbgKey(shopAssist.gbg) });
});

FoEproxy.addFoeHelperHandler('InventoryUpdated', () => {
	shopAssist.updateDialog();
});

FoEproxy.addFoeHelperHandler('ActiveMapUpdated', () => {
	$('#shopAssist').remove();
});

FoEproxy.addFoeHelperHandler('ResourcesUpdated', () => {
	shopAssist.checkAlerts();
});

// Efficiency targets changed: the values column has to be rated again
FoEproxy.addFoeHelperHandler('RatingSettingsUpdated', () => {
	shopAssist.valueCache = {};
	if ($('#shopAssist').length === 0) return;
	clearTimeout(shopAssist.timeout);
	shopAssist.timeout = setTimeout(shopAssist.Show, 100);
});

/**
 * Shop assistant: augments ingame item stores (event shops, antique dealer
 * style stores etc.) with stock info, affordability, unlock progress,
 * favourites, purchase alerts, a search, filters and the expected guild
 * battlegrounds placement reward.
 */
let shopAssist = {

	/** @type {Object[]|null} slots of the currently open store */
	slots: null,

	/** @type {string|null} id of the currently open store */
	storeId: null,

	/** @type {string|null} store the search and category were made for */
	renderedStoreId: null,

	/** @type {Object<string, boolean>} alert keys that already fired a toast */
	alertsTriggered: {},

	/** @type {Object<string, Object>} store metadata by store id */
	shopMeta: JSON.parse(localStorage.getItem('shopAssist.shopMeta') || '{}'),

	/** @type {Object<string, Object<string, boolean>>} favourite slots by store id */
	favourites: JSON.parse(localStorage.getItem('shopAssist.favourites') || '{}'),

	/** @type {boolean} show favourite slots only */
	favouritesOnly: JSON.parse(localStorage.getItem('shopAssist.favouritesOnly') || 'false'),

	/** @type {boolean} show unlocked slots only */
	unlockedOnly: JSON.parse(localStorage.getItem('shopAssist.unlockedOnly') || 'false'),

	/** @type {boolean} show slots only that can be bought (now or with the selected reward) */
	buyableOnly: JSON.parse(localStorage.getItem('shopAssist.buyableOnly') || 'false'),

	/** @type {string} current search text */
	search: '',

	/** @type {string} selected category ('' = all) */
	category: '',

	/** @type {Object<string, string>} category id => i18n key, in display order */
	categories: {
		building: 'Boxes.ShopAssist.CategoryBuilding',
		kit: 'Boxes.ShopAssist.CategoryKit',
		fragment: 'Boxes.ShopAssist.CategoryFragment',
		resource: 'Boxes.ShopAssist.CategoryResource',
		other: 'Boxes.ShopAssist.CategoryOther'
	},

	/** @type {Object<string, boolean>} currency visibility filter (currency id => visible) */
	currencyfilter: {},

	/** @type {Object<string, Object>} slot snapshots with active purchase alerts, keyed by "storeId#slotId" */
	alerts: JSON.parse(localStorage.getItem('shopAssist.alerts') || '{}'),

	/** @type {Object<string, number>} unlock progress by "conditionType#context" */
	unlockProgress: {},

	/** @type {Object<string, string>} pre-rendered tooltip HTML by slot id (+ suffix) */
	allTTContent: {},

	/** @type {Object<string, {search: string, category: string, currencies: string[], unlocked: boolean, buyable: boolean}>} filter data by slot id */
	rowData: {},

	/** @type {boolean} whether discounts should be displayed */
	showDiscount: false,

	/** @type {number|null} debounce handle for delayed redraws */
	timeout: null,

	/** @type {{league: string|null, endsAt: number, storeId: string|null, participantId: number|null, rank: number|null, rewards?: Object<number, Object[]>, rewardsKey?: string}|null} running guild battleground */
	gbg: JSON.parse(localStorage.getItem('shopAssist.gbg') || 'null'),

	/** @type {Object<number, number>|null} victory points by participant id, only known after visiting the map */
	gbgVictoryPoints: null,

	/** @type {string} placement reward: 'auto' (own rank), 'off' or a fixed rank chosen for this session */
	gbgMode: localStorage.getItem('shopAssist.gbgMode') === 'off' ? 'off' : 'auto',

	/** @type {{applicable: boolean, known: boolean, ownRank: number|null, rank: number|null, ranks: number[], endsAt: number, resources: Object<string, number>, fragments: Object<string, number>}} reward added to the stock of the open store */
	bonus: { applicable: false, known: false, ownRank: null, rank: null, ranks: [], endsAt: 0, resources: {}, fragments: {} },

	/** @type {{show: boolean, efficiency: boolean, types: string[]}} values column: visibility, efficiency score and the rating types it lists */
	valueSettings: Object.assign({
		show: true,
		efficiency: true,
		types: [
			'strategy_points', 'goods-previous', 'goods-current', 'goods-next', 'clan_goods',
			'att_boost_attacker-all', 'def_boost_attacker-all', 'att_boost_defender-all', 'def_boost_defender-all',
			'att_boost_attacker-battleground', 'def_boost_attacker-battleground',
			'att_boost_attacker-guild_expedition', 'def_boost_attacker-guild_expedition'
		]
	}, JSON.parse(localStorage.getItem('shopAssist.values') || '{}')),

	/** @type {Object<string, {id: string, name: string, efficiency: number|null, values: Object<string, number>}|null>} rated buildings by city entity id */
	valueCache: {},


	/**
	 * Opens the shop assistant box (creates it if necessary) and renders its content
	 */
	Show: () => {
		clearTimeout(shopAssist.timeout);
		shopAssist.timeout = null;
		// boosts and era may have changed since the last store: rate the buildings again
		shopAssist.valueCache = {};

		if ($('#shopAssist').length === 0) {
			HTML.AddCssFile('shopAssist');

			HTML.Box({
				id: 'shopAssist',
				title: i18n('Boxes.ShopAssist.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true,
				popout: () => MainParser.PopOut('shopAssist', 800, 700),
				settings: () => shopAssist.ShowSettings(),
			});
		}

		shopAssist.updateDialog();
	},


	/**
	 * Creates the toolbar (search, category, reward, filters, currencies) and the
	 * table container once per box; all handlers are delegated, so the table can
	 * be re-rendered without losing the search field or its focus
	 */
	buildSkeleton: () => {
		$('#shopAssistBody').html(`
			<div id="shopAssistToolbar">
				<div class="shopAssistToolbarRow">
					<input type="text" id="shopAssistSearch" class="game-cursor" autocomplete="off" placeholder="${i18n('Boxes.ShopAssist.Search')}">
					<select id="shopAssistCategory" class="game-cursor"></select>
					<span id="shopAssistGbg"></span>
				</div>
				<div class="shopAssistToolbarRow">
					<label class="clickable"><input type="checkbox" id="shopAssistFav" class="clickable" data-filter="favouritesOnly">${i18n('Boxes.ShopAssist.onlyFavourites')}</label>
					<label class="clickable" id="shopAssistUnlockLabel"><input type="checkbox" id="shopAssistUnlock" class="clickable" data-filter="unlockedOnly">${i18n('Boxes.ShopAssist.onlyUnlocked')}</label>
					<label class="clickable"><input type="checkbox" id="shopAssistBuyable" class="clickable" data-filter="buyableOnly">${i18n('Boxes.ShopAssist.onlyBuyable')}</label>
					<span id="shopAssistCount"></span>
					<span id="shopAssistCurrencies"></span>
				</div>
			</div>
			<div id="shopAssistTableWrap"></div>`);

		$('#shopAssistBody')
			.on('input', '#shopAssistSearch', (e) => {
				shopAssist.search = e.currentTarget.value;
				shopAssist.applyFilters();
			})
			.on('change', '#shopAssistCategory', (e) => {
				shopAssist.category = e.currentTarget.value;
				shopAssist.applyFilters();
			})
			.on('change', '#shopAssistGbgRank', (e) => {
				shopAssist.gbgMode = e.currentTarget.value;
				// a fixed rank is a what-if for this session, only "off" is remembered
				localStorage.setItem('shopAssist.gbgMode', shopAssist.gbgMode === 'off' ? 'off' : 'auto');
				shopAssist.updateDialog();
			})
			.on('change', 'input[data-filter]', (e) => {
				const key = e.currentTarget.dataset.filter;
				shopAssist[key] = e.currentTarget.checked;
				localStorage.setItem(`shopAssist.${key}`, JSON.stringify(shopAssist[key]));
				shopAssist.applyFilters();
			})
			.on('click', '.shopResource', (e) => {
				const res = e.currentTarget.dataset.currency;
				shopAssist.currencyfilter[res] = !shopAssist.currencyfilter[res];
				e.currentTarget.classList.toggle('active', shopAssist.currencyfilter[res]);
				shopAssist.applyFilters();
			})
			.on('click', '.shopFavourite', (e) => {
				const id = e.currentTarget.dataset.id;
				const favourites = shopAssist.favourites[shopAssist.storeId] ||= {};
				if (favourites[id]) {
					delete favourites[id];
				} else {
					favourites[id] = true;
				}
				localStorage.setItem('shopAssist.favourites', JSON.stringify(shopAssist.favourites));
				$(e.currentTarget).closest('tr').toggleClass('isShopFavourite', !!favourites[id]);
				shopAssist.applyFilters();
			})
			.on('click', '.shopAlert', (e) => {
				const id = e.currentTarget.dataset.id;
				if (!shopAssist.alerts[id]) {
					const slotId = id.split('#')[1];
					shopAssist.alerts[id] = structuredClone(shopAssist.slots.find(x => String(x.slotId) === slotId));
				} else {
					delete shopAssist.alerts[id];
				}
				localStorage.setItem('shopAssist.alerts', JSON.stringify(shopAssist.alerts));
				e.currentTarget.classList.toggle('alertActive');
			});
	},


	/**
	 * Renders the shop table into the box body and refreshes the toolbar
	 */
	updateDialog: () => {
		shopAssist.allTTContent = {};
		if ($('#shopAssist').length === 0) return;

		const shopData = shopAssist.shopMeta[shopAssist.storeId];
		if (!shopData || !shopAssist.slots) return;

		if ($('#shopAssistToolbar').length === 0) shopAssist.buildSkeleton();

		// another store: start with a clean search
		if (shopAssist.renderedStoreId !== shopAssist.storeId) {
			shopAssist.renderedStoreId = shopAssist.storeId;
			shopAssist.search = '';
			shopAssist.category = '';
			if (shopAssist.gbgMode !== 'off') shopAssist.gbgMode = 'auto';
			$('#shopAssistSearch').val('');
		}

		shopAssist.bonus = shopAssist.gbgInfo();
		shopAssist.renderTitle(shopData.name);
		shopAssist.renderCurrencies(shopData.resources);
		shopAssist.renderGbgControl();

		// columns without any content in this store are left out
		const cols = {
			rarity: shopAssist.slots.some(s => (s.rarity?.value || 'none') !== 'none'),
			lock: shopAssist.slots.some(s => (s.unlockConditions?.length || 0) > 0),
			missing: shopAssist.slots.some(s => s.reward.subType === 'fragment'),
			values: shopAssist.valueSettings.show
				&& (shopAssist.valueSettings.efficiency || shopAssist.valueSettings.types.length > 0)
				&& shopAssist.slots.some(s => shopAssist.getBuildingIds(s.reward).length > 0)
		};

		let h = `<table class="shopAssistTable foe-table">
			<thead>
				<tr>
					<th>★</th>
					${cols.rarity ? '<th></th>' : ''}
					<th class="name">${i18n('Boxes.ShopAssist.Item')}</th>
					${cols.values ? `<th class="values" data-original-title="${i18n('Boxes.ShopAssist.ValuesHint')}">${i18n('Boxes.ShopAssist.Values')}</th>` : ''}
					${cols.lock ? '<th>🔒</th>' : ''}
					<th>${i18n('Boxes.ShopAssist.Inventory')}</th>
					<th>${i18n('Boxes.ShopAssist.Single')}</th>
					${cols.missing ? `<th>${i18n('Boxes.ShopAssist.Missing')}</th>` : ''}
					<th>${i18n('Boxes.ShopAssist.Max')}</th>
				</tr>
			</thead>
			<tbody>`;

		// keep the ingame order, sold out slots are only faded via css
		shopAssist.rowData = {};
		for (const slot of shopAssist.slots) {
			const alertKey = `${shopAssist.storeId}#${slot.slotId}`;
			if (shopAssist.alerts[alertKey]) shopAssist.alerts[alertKey] = structuredClone(slot); // update alert data
			h += shopAssist.renderSlotRow(slot, cols);
		}
		h += `</tbody></table>
			<div id="shopAssistNoResults">${i18n('Boxes.ShopAssist.NoResults')}</div>`;

		const wrap = $('#shopAssistTableWrap');
		const scrollTop = wrap.scrollTop();
		wrap.html(h).scrollTop(scrollTop);

		shopAssist.renderCategories();

		const hasFavourites = Object.keys(shopAssist.favourites[shopAssist.storeId] || {}).length > 0;
		$('#shopAssistFav').prop('checked', shopAssist.favouritesOnly && hasFavourites);
		$('#shopAssistUnlock').prop('checked', shopAssist.unlockedOnly);
		$('#shopAssistUnlockLabel').toggle(cols.lock);
		$('#shopAssistBuyable').prop('checked', shopAssist.buyableOnly);
		shopAssist.applyFilters();

		$('#shopAssist [data-original-title]').tooltip({ container: '#shopAssist' });
		localStorage.setItem('shopAssist.alerts', JSON.stringify(shopAssist.alerts));
	},


	/**
	 * Shows the name of the open store in the box title
	 *
	 * @param {string} name store name
	 */
	renderTitle: (name) => {
		const title = $('#shopAssistHeader .title');
		if (title.length === 0) return;

		if (title.find('.shopName').length === 0) title.find('small').first().before('<span class="shopName"></span>');
		title.find('.shopName').text(name ? `(${name})` : '');
		title.attr('title', title[0].textContent);
	},


	/**
	 * Renders the currency stock (plus the selected reward) with its click filter
	 *
	 * @param {string[]} resources currencies of the store
	 */
	renderCurrencies: (resources) => {
		const filter = {};
		let h = '';
		for (const res of resources) {
			filter[res] = shopAssist.currencyfilter[res] ?? true;
			const bonus = shopAssist.bonus.resources[res] || 0;
			h += `<span class="shopResource${filter[res] ? ' active' : ''} clickable" data-original-title="${i18n('Boxes.ShopAssist.filterCurrency')}" data-currency="${res}">${HTML.Format(ResourceStock[res] || 0)}${bonus > 0 ? `<span class="gbgBonus">+${HTML.Format(bonus)}</span>` : ''}${srcLinks.icons(res)}</span>`;
		}
		shopAssist.currencyfilter = filter;
		$('#shopAssistCurrencies').html(h);
	},


	/**
	 * Renders the placement reward selector of the guild battlegrounds, or a
	 * hint while the rewards of the running battle are not known yet
	 */
	renderGbgControl: () => {
		const bonus = shopAssist.bonus;
		const container = $('#shopAssistGbg');
		if (!bonus.applicable) {
			container.html('');
			return;
		}

		if (!bonus.known) {
			container.html(`<span class="gbgHint" data-original-title="${i18n('Boxes.ShopAssist.GbgUnknownHint')}">${i18n('Boxes.ShopAssist.GbgReward')}: ?</span>`);
			return;
		}

		const option = (value, text) => `<option value="${value}"${shopAssist.gbgMode === value ? ' selected' : ''}>${text}</option>`;
		let options = option('off', i18n('Boxes.ShopAssist.GbgOff'));
		options += option('auto', i18n('Boxes.ShopAssist.GbgOwnRank').replace('__rank__', bonus.ownRank || '?'));
		for (const rank of bonus.ranks) {
			options += option(String(rank), i18n('Boxes.ShopAssist.GbgRank').replace('__rank__', String(rank)));
		}

		const hint = i18n('Boxes.ShopAssist.GbgRewardHint').replace('__end__', moment.unix(bonus.endsAt).format('dddd, HH:mm'));
		container.html(`<label for="shopAssistGbgRank" data-original-title="${hint}">${i18n('Boxes.ShopAssist.GbgReward')}:</label>
			<select id="shopAssistGbgRank" class="game-cursor${bonus.rank ? ' active' : ''}">${options}</select>`);
	},


	/**
	 * Fills the category selector with the categories of the open store and
	 * hides it when the store offers one category only
	 */
	renderCategories: () => {
		const counts = {};
		for (const row of Object.values(shopAssist.rowData)) {
			counts[row.category] = (counts[row.category] || 0) + 1;
		}
		const present = Object.keys(shopAssist.categories).filter(c => counts[c]);
		if (!present.includes(shopAssist.category)) shopAssist.category = '';

		const total = Object.keys(shopAssist.rowData).length;
		$('#shopAssistCategory')
			.html([
				`<option value="">${i18n('Boxes.ShopAssist.CategoryAll')} (${total})</option>`,
				...present.map(c => `<option value="${c}">${i18n(shopAssist.categories[c])} (${counts[c]})</option>`)
			].join(''))
			.val(shopAssist.category)
			.toggle(present.length > 1);
	},


	/**
	 * Shows the rows matching search, category, filters and currency selection
	 */
	applyFilters: () => {
		const terms = shopAssist.normalize(shopAssist.search).split(/\s+/).filter(Boolean);
		const favourites = shopAssist.favourites[shopAssist.storeId] || {};
		const favouritesOnly = $('#shopAssistFav').prop('checked');

		let visible = 0;
		let total = 0;
		$('#shopAssistTableWrap tbody tr').each((i, tr) => {
			const row = shopAssist.rowData[tr.dataset.slot];
			if (!row) return;

			total++;
			const show = terms.every(term => row.search.includes(term))
				&& (shopAssist.category === '' || row.category === shopAssist.category)
				&& (!favouritesOnly || !!favourites[tr.dataset.slot])
				&& (!shopAssist.unlockedOnly || row.unlocked)
				&& (!shopAssist.buyableOnly || row.buyable)
				&& (row.currencies.length === 0 || row.currencies.some(res => shopAssist.currencyfilter[res]));
			tr.classList.toggle('filtered', !show);
			if (show) visible++;
		});

		$('#shopAssistNoResults').toggle(total > 0 && visible === 0);
		$('#shopAssistCount').text(visible < total ? `${visible}/${total}` : '');
	},


	/**
	 * Normalizes a text for the search (lower case, without diacritics)
	 *
	 * @param {string} text
	 * @returns {string}
	 */
	normalize: (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(),


	/**
	 * Determines the category of a slot reward
	 *
	 * @param {Object} reward reward data of a slot
	 * @returns {string} key of shopAssist.categories
	 */
	categoryOf: (reward) => {
		if (reward.subType === 'fragment') return 'fragment';
		if (reward.type === 'building') return 'building';
		if (['selection_kit', 'upgrade_kit'].includes(reward.subType)) return 'kit';
		if (['resource', 'good'].includes(reward.type)) return 'resource';
		return 'other';
	},


	/**
	 * Collects the unlock requirements of a slot
	 *
	 * @param {Object} slot slot data from the store service
	 * @returns {{progress: number, required: number, icon: function(): string}[]} one entry per requirement; icon is rendered lazily
	 */
	unlockRequirements: (slot) => {
		const requirements = [];
		for (const cond of slot.unlockConditions || []) {
			if (cond.type === 'resource_spend') {
				for (const [res, amount] of Object.entries(cond.resourcesVO?.resources || {})) {
					requirements.push({
						progress: shopAssist.unlockProgress[`${cond.type}#${res}`] || 0,
						required: amount,
						icon: () => srcLinks.icons(res)
					});
				}
			} else if (cond.type === 'grand_prize_progress') {
				requirements.push({
					progress: shopAssist.unlockProgress[`${cond.type}#${cond.context}`] || 0,
					required: cond.amount,
					icon: () => srcLinks.regEx(RegExp(`store.*?${cond.context.replace('_event', '')}.*?grand_prize`))
				});
			} else if (cond.type === 'rarity') {
				const rarity = cond.rarityPurchase.rarity.value;
				requirements.push({
					progress: shopAssist.unlockProgress[`${cond.type}#${rarity}`] || 0,
					required: cond.rarityPurchase.amount,
					icon: () => `<img alt="" src="${srcLinks.get(`/item_store/store_shared/item_store_rarity_icon_${rarity}.png`, true)}">`
				});
			}
		}
		return requirements;
	},


	/**
	 * Price of one purchase in a currency, including the slot discount
	 *
	 * @param {Object} slot slot data from the store service
	 * @param {number} amount base price
	 * @returns {number}
	 */
	unitCost: (slot, amount) => Math.ceil(amount * (1 - (slot.discount || 0))),


	/**
	 * Stock of a currency, optionally including the selected placement reward
	 *
	 * @param {string} res currency id
	 * @param {boolean} [withReward=true] add the selected guild battlegrounds reward
	 * @returns {number}
	 */
	stockOf: (res, withReward = true) => (ResourceStock[res] || 0) + (withReward ? shopAssist.bonus.resources[res] || 0 : 0),


	/**
	 * Renders the cost lines of a slot for a given amount of purchases
	 *
	 * @param {Object} slot slot data from the store service
	 * @param {number} multiplier number of purchases the costs are multiplied with
	 * @param {boolean} [markDiscount] highlight the costs as discounted
	 * @returns {{html: string, canBuy: boolean, canBuyWithReward: boolean}} rendered cost lines, whether the stock covers them and whether stock plus selected reward do
	 */
	costRows: (slot, multiplier, markDiscount = false) => {
		let html = '';
		let canBuy = true;
		let canBuyWithReward = true;
		for (const [res, amount] of Object.entries(slot.baseCost?.resources || {})) {
			const cost = multiplier * shopAssist.unitCost(slot, amount);
			if (shopAssist.stockOf(res, false) < cost) canBuy = false;
			if (shopAssist.stockOf(res) < cost) canBuyWithReward = false;
			html += `<div class="text-right${markDiscount ? ' shopDiscount' : ''}">${HTML.Format(cost)}${srcLinks.icons(res)}</div>`;
		}
		return { html, canBuy, canBuyWithReward };
	},


	/**
	 * Css class of a cost cell: affordable now (green), only with the selected
	 * placement reward (yellow) or not at all
	 *
	 * @param {{canBuy: boolean, canBuyWithReward: boolean}} costs result of costRows
	 * @param {boolean} purchasable slot is unlocked and not sold out
	 * @returns {string}
	 */
	buyClass: (costs, purchasable) => {
		if (!purchasable) return 'canNotBuy';
		if (costs.canBuy) return 'canBuy';
		return costs.canBuyWithReward ? 'canBuyReward' : 'canNotBuy';
	},


	/**
	 * Renders a tooltip table showing the costs for a given amount of purchases
	 *
	 * @param {string} title tooltip headline
	 * @param {Object} slot slot data from the store service
	 * @param {number} buys number of purchases
	 * @param {boolean} purchasable whether the slot is unlocked and not sold out
	 * @returns {string} tooltip HTML
	 */
	ttCostTable: (title, slot, buys, purchasable) => {
		const costs = shopAssist.costRows(slot, buys);
		const fragments = slot.reward.subType === 'fragment' && buys > 0 && buys < Infinity
			? `<span>${srcLinks.icons('icon_tooltip_fragment')}${HTML.Format(buys * slot.reward.amount)}</span>`
			: '';
		return `<table class="foe-table shopAssistTable">
				<tr><th>${title}</th></tr>
				<tr><td class="costs ${shopAssist.buyClass(costs, purchasable)}">
					<div>${fragments} <span>(${buys}x)</span></div>
					${costs.html}
				</td></tr>
			</table>`;
	},


	/**
	 * Renders one table row for a store slot, registers its tooltips and its filter data
	 *
	 * @param {Object} slot slot data from the store service
	 * @param {{rarity: boolean, lock: boolean, missing: boolean, values: boolean}} cols optional columns shown in this store
	 * @returns {string} row HTML
	 */
	renderSlotRow: (slot, cols) => {
		const reward = slot.reward;
		const stock = shopAssist.getStock(reward);
		const isFragment = reward.subType === 'fragment';
		const limitedBuys = slot.purchaseLimit ? slot.purchaseLimit.remainingPurchases || 0 : Infinity;
		const limitReached = !!(slot.purchaseLimit?.maxPurchases && !slot.purchaseLimit.remainingPurchases);
		const isDiscounted = (slot.discount || 0) > 0 && shopAssist.showDiscount;
		const buildingList = shopAssist.getBuildingIds(reward);

		const requirements = shopAssist.unlockRequirements(slot);
		const hasLock = (slot.unlockConditions?.length || 0) > 0;
		const unlocked = requirements.every(r => r.progress >= r.required);
		const purchasable = unlocked && !limitReached;

		// fragments: owned ones plus the selected placement reward
		const required = isFragment ? reward.requiredAmount : 0;
		const fragments = isFragment ? stock.fragments || 0 : 0;
		const bonusFragments = isFragment ? shopAssist.bonus.fragments[shopAssist.fragmentTarget(reward.id)] || 0 : 0;
		let neededFragments = null;
		let neededBuys = null;
		if (isFragment) {
			neededFragments = Math.max(required - ((fragments + bonusFragments) % required), 0);
			neededBuys = Math.ceil(neededFragments / reward.amount);
			neededFragments = neededBuys * reward.amount;
		}

		const rowClasses = [
			shopAssist.favourites[shopAssist.storeId]?.[slot.slotId] ? 'isShopFavourite' : '',
			limitReached ? 'soldOut' : ''
		].filter(Boolean).join(' ');

		// favourites + alerts
		let h = `<tr class="${rowClasses}" data-slot="${slot.slotId}">
			<td>
				<div class="shopFavourite clickable" data-id="${slot.slotId}"></div>
				<div class="shopAlert clickable ${shopAssist.alerts[`${shopAssist.storeId}#${slot.slotId}`] ? 'alertActive' : ''}" data-id="${shopAssist.storeId}#${slot.slotId}"></div>
			</td>`;

		// rarity
		if (cols.rarity) {
			h += `<td>
				<img src="${(slot.rarity?.value || 'none') !== 'none' ? srcLinks.get(`/item_store/store_shared/item_store_rarity_icon_${slot.rarity.value}.png`, true, true) : ''}" alt="">
			</td>`;
		}

		// name (with building or ally tooltip); fragments as "<icon><amount> <item>"
		// instead of the long ingame "75 '<item>'-Fragments"
		const name = isFragment && reward.assembledReward?.name
			? `${srcLinks.icons('icon_tooltip_fragment')}<span class="fragmentAmount">${HTML.Format(reward.amount)}</span> ${reward.assembledReward.name}`
			: reward.name;
		h += `<td data-ids="${buildingList}" class="name fh-tooltip" data-callback_tt="${buildingList.length > 0 ? 'shopAssist.TT' : 'shopAssist.allTT'}" data-slotid="${slot.slotId}A">${(reward.target ? srcLinks.icons(`booster_target_${reward.target}`) : '') + name}</td>`;
		if (reward?.assembledReward?.type === 'ally') {
			shopAssist.allTTContent[`${slot.slotId}A`] = `<table class="foe-table shopAssistTable">
					<tr><th><img src=${srcLinks.get(`/historical_allies/portraits/historical_allies_portrait_ally_${reward.assembledReward.iconAssetName}.png`, true)} style="height:unset">
					${Allies.rarityStars(reward.assembledReward.rarity.value)}</th></tr>
					<tr><td> ${Allies.boosts(Allies.rewardBoosts(reward.assembledReward))}</td></tr>
				</table>`;
		}

		// values of the building (the most efficient one, if the reward offers several)
		if (cols.values) h += shopAssist.renderValueCell(slot.slotId, buildingList);

		// unlock conditions
		if (cols.lock) {
			let lockInfo = '';
			if (hasLock && !unlocked) {
				lockInfo = '🔒' + requirements.map(r => `<div class="text-right">${HTML.Format(r.progress)}/${r.required}${r.icon()}</div>`).join('');
			}
			h += `<td class="${unlocked ? '' : 'locked'}">
				${lockInfo}
			</td>`;
		}

		// inventory: owned items, fragment count (+ reward and assemblable items) and
		// progress bar (owned part green, reward part yellow, full once an item can be assembled)
		let fragmentInfo = '';
		if (isFragment) {
			const assemblable = Math.floor((fragments + bonusFragments) / required);
			const ownWidth = Math.min(100, fragments * 100 / required);
			const bonusWidth = Math.min(100 - ownWidth, bonusFragments * 100 / required);
			// HTML.Format shows 0 as "-", which reads oddly in front of "+reward"
			const owned = bonusFragments > 0 && fragments === 0 ? '0' : HTML.Format(fragments);
			fragmentInfo = `<div>${srcLinks.icons('icon_tooltip_fragment')}${owned}${bonusFragments > 0 ? `<span class="gbgBonus">+${HTML.Format(bonusFragments)}</span>` : ''}/${HTML.Format(required)}${assemblable > 0 ? ` <span class="assemblable">(${HTML.Format(assemblable)})</span>` : ''}</div>
				<div class="fragment-bar"><span style="width:${ownWidth}%"></span><span class="bonus" style="width:${bonusWidth}%"></span></div>`;
		}
		h += `<td class="inventory">
			<div class="stock">${stock.stock ? HTML.Format(stock.stock) : ''}</div>
			${fragmentInfo}
		</td>`;

		// costs: single purchase
		const single = shopAssist.costRows(slot, 1, isDiscounted);
		h += `<td class="costs ${shopAssist.buyClass(single, purchasable)}">
			${single.html}
		</td>`;

		// costs: complete the next assembly (fragments only) + "full" tooltip
		if (cols.missing) {
			if (isFragment) {
				const complete = shopAssist.costRows(slot, neededBuys);
				h += `<td class="costs ${shopAssist.buyClass(complete, purchasable)} fh-tooltip" data-callback_tt="shopAssist.allTT" data-slotid="${slot.slotId}F">
					<div><span>${srcLinks.icons('icon_tooltip_fragment')}${HTML.Format(neededFragments)}</span> <span>(${neededBuys}x)</span></div>
					${complete.html}
				</td>`;

				if (neededFragments < required) {
					const fullBuys = Math.floor(required / reward.amount);
					shopAssist.allTTContent[`${slot.slotId}F`] = shopAssist.ttCostTable(i18n('Boxes.ShopAssist.Full'), slot, fullBuys, purchasable);
				}
			} else {
				h += `<td></td>`;
			}
		}

		// costs: maximum affordable purchases, with and without the selected reward
		const maxBuysFor = (withReward) => {
			let max = Math.min(slot.flag?.value === 'increasingCosts' ? 1 : Infinity, limitedBuys);
			if (max <= 0) return max;
			for (const [res, amount] of Object.entries(slot.baseCost?.resources || {})) {
				max = Math.min(max, Math.floor(shopAssist.stockOf(res, withReward) / shopAssist.unitCost(slot, amount)));
			}
			return max;
		};
		const maxBuys = maxBuysFor(true);
		const maxBuysNow = maxBuysFor(false);
		const buysAll = (max) => purchasable && max > 0 && (max === limitedBuys || limitedBuys === Infinity);
		const maxClass = buysAll(maxBuysNow) ? 'canBuy' : (buysAll(maxBuys) ? 'canBuyReward' : '');
		// the count turns yellow as soon as it includes purchases paid with the reward
		const countClass = !purchasable || maxBuys <= 0 ? '' : (maxBuys > maxBuysNow ? 'buyableReward' : 'buyable');

		const maxCosts = maxBuys !== Infinity && maxBuys > 0 ? shopAssist.costRows(slot, maxBuys).html : '';
		const maxHasTT = limitedBuys > 0 && limitedBuys < Infinity;
		const maxFragments = isFragment && maxBuys !== Infinity && maxBuys !== 0
			? `<span>${srcLinks.icons('icon_tooltip_fragment')}${HTML.Format(maxBuys * reward.amount)}</span>`
			: '';
		const maxSuffix = slot.flag?.value !== 'increasingCosts' && maxHasTT
			? `/${limitedBuys}`
			: (slot.flag?.value === 'increasingCosts' && limitedBuys > 0 ? '/?' : 'x');
		// sold out slots get an empty max cell, "(0x)" carries no information
		h += limitReached
			? `<td class="costs"></td>`
			: `<td class="costs ${maxClass}${maxHasTT ? ' fh-tooltip' : ''}"${maxHasTT ? ` data-callback_tt="shopAssist.allTT" data-slotid="${slot.slotId}"` : ''}>
				<div>
					${maxFragments}
					<span>(<span class="${countClass}">${maxBuys}</span>${maxSuffix})</span>
				</div>
				${maxCosts}
			</td>`;
		h += `</tr>`;

		// "buy all remaining" tooltip
		if (maxHasTT && limitedBuys > maxBuys) {
			shopAssist.allTTContent[slot.slotId] = shopAssist.ttCostTable(i18n('Boxes.ShopAssist.All'), slot, limitedBuys, purchasable);
		}

		// filter data: the search also finds kits by the buildings they contain
		shopAssist.rowData[slot.slotId] = {
			search: shopAssist.normalize([reward.name, reward.assembledReward?.name, ...buildingList.map(id => MainParser.CityEntities?.[id]?.name)].filter(Boolean).join('\n')),
			category: shopAssist.categoryOf(reward),
			currencies: Object.keys(slot.baseCost?.resources || {}),
			unlocked: unlocked,
			buyable: purchasable && single.canBuyWithReward
		};

		return h;
	},


	/**
	 * Rates a building like the efficiency rating does (current era, unlinked) and
	 * collects its values of every rating type; cached until the next store opens
	 *
	 * @param {string} id city entity id
	 * @returns {{id: string, name: string, efficiency: number|null, values: Object<string, number>}|null}
	 *   efficiency is null for buildings the efficiency rating leaves out; null if the metadata is missing
	 */
	buildingValues: (id) => {
		if (shopAssist.valueCache[id] !== undefined) return shopAssist.valueCache[id];

		let result = null;
		try {
			if (MainParser.CityEntities?.[id]) {
				if (!Productions.Rating.Data) Productions.Rating.load();
				const building = CityBuildings.createBuilding(id, CurrentEra);
				const rated = Productions.rateBuildings([building]).length > 0;
				result = {
					id: id,
					name: building.name,
					efficiency: rated ? Math.round(100 * (building.rating?.totalScore || 0)) : null,
					values: Object.fromEntries(Productions.Rating.Types.map(type => [type, Productions.getRatingValueForType(building, type) || 0]))
				};
			}
		} catch (e) {
			console.error(`shopAssist: rating of ${id} failed`, e);
		}

		shopAssist.valueCache[id] = result;
		return result;
	},


	/**
	 * Renders the selected values of a rated building as icon/number pairs; values of 0 are left out
	 *
	 * @param {{efficiency: number|null, values: Object<string, number>}} entry result of buildingValues
	 * @param {boolean} [withTitles=true] name every value in a tooltip (off where the cell has a tooltip of its own)
	 * @returns {string} HTML
	 */
	renderValues: (entry, withTitles = true) => {
		const settings = shopAssist.valueSettings;
		const round = (value) => Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
		const title = (text) => withTitles ? ` data-original-title="${text}"` : '';

		let h = '';
		if (settings.efficiency && entry.efficiency !== null) {
			h += `<span class="shopValue efficiency"${title(i18n('Boxes.ShopAssist.ValuesEfficiency'))}>${entry.efficiency === 0 ? '0' : HTML.Format(entry.efficiency)}</span>`;
		}
		for (const type of Productions.Rating.Types) {
			const value = entry.values[type];
			if (!settings.types.includes(type) || !value) continue;
			h += `<span class="shopValue"${title(Productions.GetTypeName(type))}><span class="resicon ${type}"></span>${HTML.Format(round(value))}</span>`;
		}
		return h;
	},


	/**
	 * Renders the values cell of a slot: the most efficient building it can
	 * resolve to, with a tooltip comparing all of them if there are several
	 *
	 * @param {number} slotId slot id, used as tooltip key
	 * @param {string[]} buildingIds city entity ids of the reward (getBuildingIds)
	 * @returns {string} cell HTML
	 */
	renderValueCell: (slotId, buildingIds) => {
		const entries = buildingIds.map(shopAssist.buildingValues).filter(Boolean)
			.sort((a, b) => (b.efficiency ?? -1) - (a.efficiency ?? -1));
		if (entries.length === 0) return '<td class="values"></td>';

		if (entries.length === 1) return `<td class="values"><div class="shopValues">${shopAssist.renderValues(entries[0])}</div></td>`;

		shopAssist.allTTContent[`${slotId}V`] = `<table class="foe-table shopAssistTable shopValuesTT">
				${entries.map(entry => `<tr><td class="name">${entry.name}</td><td><div class="shopValues">${shopAssist.renderValues(entry, false)}</div></td></tr>`).join('')}
			</table>`;
		return `<td class="values fh-tooltip" data-callback_tt="shopAssist.allTT" data-slotid="${slotId}V">
				<div class="shopValues">${shopAssist.renderValues(entries[0], false)}<span class="shopValueMore">+${entries.length - 1}</span></div>
			</td>`;
	},


	/**
	 * Item a fragment reward assembles to, taken from its id
	 * ("fragment#selection_kit_GBG26G#75" => "selection_kit_GBG26G"), so slot
	 * rewards and battleground rewards with other amounts can be matched
	 *
	 * @param {string} id reward id
	 * @returns {string}
	 */
	fragmentTarget: (id) => /^fragment#(.+)#\d+$/.exec(id || '')?.[1] || id,


	/**
	 * Key the placement rewards are valid for: they depend on store (season) and league
	 *
	 * @param {Object} gbg battleground state
	 * @returns {string}
	 */
	gbgKey: (gbg) => `${gbg.storeId}#${gbg.league}`,


	/**
	 * Rank of a participant by the known victory points
	 *
	 * @param {number|null} participantId
	 * @returns {number|null}
	 */
	gbgRankFromVictoryPoints: (participantId) => {
		const vp = shopAssist.gbgVictoryPoints;
		if (!vp || participantId === null || vp[participantId] === undefined) return null;
		return 1 + Object.values(vp).filter(v => v > vp[participantId]).length;
	},


	/**
	 * Merges new battleground data, persists it and redraws an open box
	 *
	 * @param {Object} changes fields of shopAssist.gbg
	 */
	updateGbg: (changes) => {
		shopAssist.gbg = Object.assign(shopAssist.gbg || {}, changes);
		localStorage.setItem('shopAssist.gbg', JSON.stringify(shopAssist.gbg));

		if ($('#shopAssist').length === 0) return;
		clearTimeout(shopAssist.timeout);
		shopAssist.timeout = setTimeout(shopAssist.Show, 100);
	},


	/**
	 * Determines the placement reward of the running guild battleground that
	 * applies to the open store (its currencies and the fragments it sells)
	 *
	 * @returns {{applicable: boolean, known: boolean, ownRank: number|null, rank: number|null, ranks: number[], endsAt: number, resources: Object<string, number>, fragments: Object<string, number>}}
	 *   applicable: the battle rewards this store; known: rewards per rank are known; rank: selected rank (null = off)
	 */
	gbgInfo: () => {
		const gbg = shopAssist.gbg;
		const info = { applicable: false, known: false, ownRank: gbg?.rank || null, rank: null, ranks: [], endsAt: gbg?.endsAt || 0, resources: {}, fragments: {} };

		// the rewards are credited when the battle ends, from then on they are part of the stock
		if (!gbg?.endsAt || gbg.endsAt <= GameTime.get() || !shopAssist.slots) return info;

		const currencies = shopAssist.shopMeta[shopAssist.storeId]?.resources || [];
		const kits = new Set(shopAssist.slots.filter(s => s.reward.subType === 'fragment').map(s => shopAssist.fragmentTarget(s.reward.id)));
		const relevant = (r) => r.subType === 'fragment'
			? kits.has(shopAssist.fragmentTarget(r.id))
			: r.type === 'resource' && currencies.includes(r.subType);

		info.known = !!gbg.rewards && gbg.rewardsKey === shopAssist.gbgKey(gbg);
		info.applicable = info.known
			? Object.values(gbg.rewards).some(list => list.some(relevant))
			: gbg.storeId === shopAssist.storeId;
		if (!info.applicable || !info.known) return info;

		info.ranks = Object.keys(gbg.rewards).map(Number).sort((a, b) => a - b);
		info.rank = shopAssist.gbgMode === 'off' ? null : (shopAssist.gbgMode === 'auto' ? info.ownRank : Number(shopAssist.gbgMode));
		for (const r of gbg.rewards[info.rank] || []) {
			if (!relevant(r)) continue;
			const [target, key] = r.subType === 'fragment' ? [info.fragments, shopAssist.fragmentTarget(r.id)] : [info.resources, r.subType];
			target[key] = (target[key] || 0) + r.amount;
		}
		return info;
	},


	/**
	 * Finds the inventory entry a reward is stored in
	 *
	 * @param {Object} reward reward data of a slot
	 * @returns {Object|null} inventory entry from MainParser.Inventory or null (also for rewards not kept in the inventory)
	 */
	findInventoryEntry: (reward) => {
		if (reward.type === 'unit' || reward.type === 'resource') return null;

		const inventory = Object.values(MainParser.Inventory);
		if (reward.type === 'building') {
			const buildingId = reward.id.replace('building#', '');
			return inventory.find(x => x.item.cityEntityId === buildingId) || null;
		}
		if (reward.subType === 'selection_kit') {
			return inventory.find(x => x.item.selectionKitId === reward.id) || null;
		}
		if (reward.subType === 'upgrade_kit') {
			return inventory.find(x => x.item.upgradeItemId === reward.id) || null;
		}
		return inventory.find(x => x.item.id === reward.id || (x.item.reward?.id && x.item.reward?.id === /(^.*?#(\(.*?\)|[^#])*)/.exec(reward.id)?.[1])) || null;
	},


	/**
	 * Determines the current inventory stock for a reward
	 *
	 * @param {Object} reward reward data of a slot
	 * @returns {{stock: number|string|null, fragments: number|null}} owned amount (of the assembled item for fragments) and owned fragment count
	 */
	getStock: (reward) => {
		let stock = null;
		let assembledStock = null;

		if (reward.subType === 'fragment') {
			assembledStock = shopAssist.getStock(reward.assembledReward).stock;
		}
		if (reward.type === 'unit') {
			stock = Object.values(Unit?.Cache?.counts || {}).find(x => x.unitTypeId === reward.unit.unitTypeId)?.unattached || '???';
		} else if (reward.type === 'resource') {
			const id = /#(.*?)#/.exec(reward.id)?.[1];
			stock = ResourceStock[id] ?? 0;
		} else {
			stock = shopAssist.findInventoryEntry(reward)?.inStock || 0;
		}

		return {
			stock: assembledStock !== null ? assembledStock : stock,
			fragments: assembledStock !== null ? stock : null
		};
	},


	/**
	 * Collects all city entity ids a reward can resolve to (directly, via kits or chests)
	 *
	 * @param {Object} reward reward data of a slot
	 * @returns {string[]} unique list of city entity ids
	 */
	getBuildingIds: (reward) => {
		let ids = [];
		const getFromUpgrade = (id) => {
			// metadata may not be loaded yet (e.g. beta client before forceLoadMetadata)
			const steps = MainParser.BuildingUpgrades?.[id]?.upgradeSteps || [];
			return steps[steps.length - 1]?.buildingIds || [];
		};

		if (reward.type === 'building') {
			ids.push(reward.subType);
		} else if (reward.subType === 'fragment') {
			ids.push(...shopAssist.getBuildingIds(reward.assembledReward));
		} else if (reward.subType === 'selection_kit') {
			for (const option of MainParser.SelectionKits?.[reward.id]?.options || []) {
				if (option.item.__class__ === 'BuildingItemPayload') ids.push(option.item.cityEntityId);
				if (option.item.__class__ === 'UpgradeKitPayload') ids.push(...getFromUpgrade(option.item.upgradeItemId));
			}
		} else if (reward.subType === 'upgrade_kit') {
			ids.push(...getFromUpgrade(reward.id));
		} else if (reward.type === 'chest') {
			for (const rew of reward.possible_rewards || []) {
				ids.push(...shopAssist.getBuildingIds(rew.reward));
			}
		}
		return Array.from(new Set(ids));
	},


	/**
	 * Tooltip callback: renders building details for all buildings a slot can resolve to
	 *
	 * @param {Object} e tooltip event whose currentTarget carries the data-ids attribute
	 * @returns {Promise<string|undefined>} tooltip HTML
	 */
	TT: async (e) => {
		const buildingIds = e?.currentTarget?.dataset?.ids?.split(',');
		if (!buildingIds) return;

		const eff = Object.assign({}, ...Productions.rateBuildings(buildingIds, true, CurrentEra)?.map(x => ({ [x.entityId]: Math.round(100 * (x.rating?.totalScore || 0)) })));
		const meta = Object.assign({}, ...buildingIds.map(x => ({ [x]: MainParser.CityEntities[x] })));

		const upgrades = Object.assign({}, ...buildingIds.map(x => {
			const upgradeCount = Kits.allBuildingsUpgradeCounts[x] || {};
			if (Object.keys(upgradeCount).length === 0) return { [x]: '' };

			let u = '<span class="upgrades"><span class="base">1</span>';
			for (const i in upgradeCount) {
				if (!upgradeCount[i]) continue;
				u += `<span class="${i}">${upgradeCount[i]}</span>`;
			}
			u += '</span>';
			return { [x]: u };
		}));

		let h = `<div class="buildingTT">
				<table class="foe-table">`;
		let head = '';
		let images = '';
		let body = '';

		// show full building cards side by side as long as they fit the viewport, otherwise a compact list
		const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
		const limit = Math.floor(vw / 330);

		for (const b of buildingIds) {
			if (buildingIds.length <= limit) {
				head += `<td style="width:100%; vertical-align:top"><h2><span>${meta[b].name}  ${eff[b] ? `(${i18n('Boxes.Kits.Efficiency')}: ${eff[b]})` : ''}</span>${upgrades[b]}</h2></td>`;
				images += `<td class="buildingTTImg">${typeof meta[b].asset_id === 'string' ? `<img alt="${meta[b].name}" src="${srcLinks.get(`/city/buildings/${meta[b].asset_id.replace(/^(\D_)(.*?)/, '$1SS_$2')}.png`, true)}">` : ''}</td>`;
				body += `<td style="width:100%; vertical-align:top">`;
				body += await Tooltips.BuildingData(meta[b], CurrentEra, null, eff);
				body += `</td>`;
			} else {
				head += `<tr style="white-space:nowrap"><td><span style="font-weight:600">${meta[b].name}</td><td>  ${eff[b] ? `(${i18n('Boxes.Kits.Efficiency')}: ${eff[b]})` : ''}</td><td>${upgrades[b]}</td></tr>`;
			}
		}
		if (buildingIds.length <= limit) {
			h += `<tr>${head}</tr><tr>${images}</tr><tr>${body}</tr>`;
		} else {
			h += head;
		}
		h += `</table></div>`;

		setTimeout(() => {
			$('.handleOverflow').each((index, el) => {
				const w = (el.scrollWidth - el.parentNode.clientWidth) || 0;
				if (w < 0) {
					el.style['animation-name'] = 'unset';
				} else {
					el.style.width = `${w}px`;
				}
			});
		}, 100);

		return h;
	},


	/**
	 * Tooltip callback: returns pre-rendered tooltip content by slot id
	 *
	 * @param {Object} e tooltip event whose currentTarget carries the data-slotid attribute
	 * @returns {Promise<string|undefined>} tooltip HTML
	 */
	allTT: async (e) => {
		const slotId = e?.currentTarget?.dataset?.slotid;
		if (!slotId) return;
		return shopAssist.allTTContent[slotId];
	},


	/**
	 * Shows a toast for every alerted slot that became affordable (actual stock only)
	 */
	checkAlerts: () => {
		for (const [key, slot] of Object.entries(shopAssist.alerts)) {
			if (shopAssist.alertsTriggered[key]) continue;
			if (slot.purchaseLimit?.maxPurchases && !slot.purchaseLimit.remainingPurchases) continue;

			if (!shopAssist.costRows(slot, 1).canBuy) continue;

			shopAssist.alertsTriggered[key] = true;
			const shopId = key.split('#')[0];
			HTML.ShowToastMsg({
				show: 'force',
				head: `${i18n('Boxes.ShopAssist.Shop')} - ${shopAssist.shopMeta[shopId]?.name || ''}`,
				text: `${i18n('Boxes.ShopAssist.canBeBought')}: ${slot.reward.name}`,
				type: 'success',
				hideAfter: 60000
			});
		}
	},


	/**
	 * Renders the settings pane of the box
	 */
	ShowSettings: () => {
		const autoOpen = Settings.GetSetting('ShowShopAssist');

		const values = shopAssist.valueSettings;
		const checked = (on) => on ? ' checked' : '';
		if (!Productions.Rating.Data) Productions.Rating.load();

		// rating types in the order of the efficiency rating, with its battle and QI headings
		let types = '';
		for (const type of Productions.Rating.Types) {
			if (type === 'units') types += `<li class="heading">${i18n('General.Battle')}</li>`;
			else if (type === 'guild_raids_action_points_collection') types += `<li class="heading">${i18n('Boxes.General.Quantum_Incursion')}</li>`;
			types += `<li><label><input type="checkbox" class="shopAssistValueType" value="${type}"${checked(values.types.includes(type))}><span class="resicon ${type}"></span>${Productions.GetTypeName(type)}</label></li>`;
		}

		$('#shopAssistSettingsBox').html(`
			<p><label><input id="shopAssistAutoOpen" type="checkbox"${checked(autoOpen === true)} />${i18n('Boxes.Settings.Autostart')}</label></p>
			<hr>
			<p><label><input id="shopAssistValuesShow" type="checkbox"${checked(values.show)} />${i18n('Boxes.ShopAssist.ValuesColumn')}</label></p>
			<div id="shopAssistValueOptions">
				<p><label><input id="shopAssistValuesEfficiency" type="checkbox"${checked(values.efficiency)} />${i18n('Boxes.ShopAssist.ValuesEfficiency')}</label></p>
				<p>${i18n('Boxes.ShopAssist.ValuesTypes')}:</p>
				<ul class="shopValueTypes">${types}</ul>
			</div>
			<p><button onclick="shopAssist.SaveSettings()" class="btn" style="width:100%">${i18n('Boxes.Settings.Save')}</button></p>`);

		// the value options only matter while the column is shown
		$('#shopAssistValueOptions').toggle(values.show);
		$('#shopAssistValuesShow').on('change', (e) => $('#shopAssistValueOptions').toggle(e.currentTarget.checked));
	},


	/**
	 * Persists the settings, closes the settings pane and redraws the table
	 */
	SaveSettings: () => {
		localStorage.setItem('ShowShopAssist', $('#shopAssistAutoOpen').is(':checked'));

		shopAssist.valueSettings = {
			show: $('#shopAssistValuesShow').is(':checked'),
			efficiency: $('#shopAssistValuesEfficiency').is(':checked'),
			types: $('.shopAssistValueType:checked').map((i, el) => el.value).get()
		};
		localStorage.setItem('shopAssist.values', JSON.stringify(shopAssist.valueSettings));

		$('#shopAssistSettingsBox').remove();
		shopAssist.updateDialog();
	},
};
