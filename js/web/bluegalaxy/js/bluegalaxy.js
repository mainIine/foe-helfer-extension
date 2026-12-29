/*
 * *************************************************************************************
 *
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * *************************************************************************************
 */

FoEproxy.addHandler('CityProductionService', 'pickupProduction', (data) => {
	const entities = data.responseData['updatedEntities'];

	if (!entities) return;

	const collectedBlueGalaxy = entities.some(entity => entity['cityentity_id'] === 'X_OceanicFuture_Landmark3');

	if (collectedBlueGalaxy && $('#bluegalaxy').length === 0 && Settings.GetSetting('ShowBlueGalaxyHelper')) {
		BlueGalaxy.Show();
		BlueGalaxy.AutoOpened = true;
	}
});

FoEproxy.addFoeHelperHandler('BonusUpdated', () => {
	const bonus = BonusService.Bonuses.find(b => b['type'] === 'double_collection');

	if (bonus) {
		BlueGalaxy.DoubleCollections = bonus['amount'] | 0;
		BlueGalaxy.GalaxyFactor = bonus['value'] / 100;
	}

	BlueGalaxy.SetCounter();

	if ($('#bluegalaxy').length > 0) {
		BlueGalaxy.Show(true, true);
	}
});

const BlueGalaxy = {

	GoodsValue: 0.2,
	NextGoodsValue: 0.4,
	OlderGoodsValue: 0.1,
	DoubleCollections: 0,
	GalaxyFactor: 0,
	// true while the box was opened automatically by collecting the Blue Galaxy;
	// only such a box may close itself again when the charges run out
	AutoOpened: false,
	sort: JSON.parse(localStorage.getItem('BlueGalaxySorting') || '{"col":null,"order":null}'),
	// keys of the preferred buildings (see PreferredKey)
	Preferred: JSON.parse(localStorage.getItem('BlueGalaxyPreferred') || '[]'),


	/**
	 * Opens the box (or refreshes/toggles it), restores the stored goods values and wires the input events.
	 *
	 * @param {boolean} [event=false] - True refreshes an already open box instead of closing it.
	 * @param {boolean} [auto_close=false] - Close an automatically opened box again when no double collections are left.
	 */
	Show: (event = false, auto_close = false) => {
		if ($('#bluegalaxy').length === 0) {
			BlueGalaxy.AutoOpened = false;

			const storedGoodsValue = localStorage.getItem('BlueGalaxyGoodsValue');
			if (storedGoodsValue !== null) {
				BlueGalaxy.GoodsValue = parseFloat(storedGoodsValue);
			}

			const storedNextGoodsValue = localStorage.getItem('BlueGalaxyNextGoodsValue');
			if (storedNextGoodsValue !== null) {
				BlueGalaxy.NextGoodsValue = parseFloat(storedNextGoodsValue);
			}

			const storedOlderGoodsValue = localStorage.getItem('BlueGalaxyOlderGoodsValue');
			if (storedOlderGoodsValue !== null) {
				BlueGalaxy.OlderGoodsValue = parseFloat(storedOlderGoodsValue);
			}

			HTML.Box({
				id: 'bluegalaxy',
				title: i18n('Boxes.BlueGalaxy.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true,
				settings: () => BlueGalaxy.ShowSettings(),
				popout: () => MainParser.PopOut('bluegalaxy', 560, 560),
				active_maps: 'main',
			});

			HTML.AddCssFile('bluegalaxy');

			// counter in the title bar, only visible once the body header has been scrolled away
			$('#bluegalaxyHeader .title').after('<div class="collections-left-title"></div>');
			$('#bluegalaxyBody').on('scroll', () => BlueGalaxy.UpdateTitleCounter());

			// live hint "1 FP ist X Güter wert" in the settings
			$('#bluegalaxy').on('input', '.bg-goods-value', function () {
				const value = parseFloat($(this).val());
				$(this).siblings('small').text(value > 0 ? `(${HTML.i18nReplacer(i18n('Boxes.BlueGalaxy.GoodsPerFP'), { goods: Math.round(1 / value * 100) / 100 })})` : '');
			});

			// goods ratings in the settings: save and recalculate when leaving the field, the settings box stays open
			$('#bluegalaxy').on('change', '.bg-goods-value', function () {
				const value = parseFloat($(this).val());
				const property = $(this).data('property');

				BlueGalaxy[property] = isNaN(value) ? 0 : value;
				localStorage.setItem(`BlueGalaxy${property}`, BlueGalaxy[property]);

				BlueGalaxy.CalcBody();
			});

			// all other settings: save and recalculate immediately on click/change
			$('#bluegalaxy').on('change', '#bluegalaxySettingsBox > p input:not(.bg-goods-value)', () => BlueGalaxy.SaveSettings());

			// preferred buildings in the settings: filter the list while typing, save every tick
			$('#bluegalaxy').on('input', '#BGPreferredSearch', (e) => BlueGalaxy.FilterPreferredList(e.currentTarget));
			$('#bluegalaxy').on('change', '#BGPreferredList input', (e) => BlueGalaxy.SetPreferred(e.currentTarget.value, e.currentTarget.checked));

			// A building should be marked in the city, fall back to the city map box if unsupported
			$('#bluegalaxy').on('click', '.foe-table .show-entity', async function () {
				const id = $(this).data('id');

				if (!await BuildingMarker.show(id)) {
					Productions.ShowOnMap(id);
				}
			});

			BlueGalaxy.CalcBody();
		}
		else if (event) {
			BlueGalaxy.CalcBody();
		}
		else {
			HTML.CloseOpenBox('bluegalaxy');
		}

		if (auto_close && BlueGalaxy.AutoOpened && BlueGalaxy.DoubleCollections === 0) {
			HTML.CloseOpenBox('bluegalaxy');
		}
	},


	/**
	 * Collects all buildings with FP, goods or fragment productions and renders the box content.
	 *
	 * @param {Object[]} [data] - Optional raw city map entities to (re)process, passed through to CityBuildings.createBuildings.
	 */
	CalcBody: (data) => {
		CityBuildings.createBuildings(data);

		const FPB = Productions.Boosts['fp'] === undefined ? (Boosts.Sums['forge_points_production'] + 100) / 100 : Productions.Boosts['fp'];
		const FPBoost = (FP) => Math.round(FP * FPB);
		/**
		 * Adds a production boost the way the game does: the extra amount is rounded, for "all goods" placeholders per good.
		 *
		 * @param {number} amount - Unboosted amount.
		 * @param {number} percent - Boost in percent.
		 * @param {boolean} [perGood=false] - The amount is spread evenly over the five goods of an era.
		 * @returns {number} The boosted amount.
		 */
		const Boosted = (amount, percent, perGood = false) => amount + (perGood ? Math.round(amount / 5 * percent / 100) * 5 : Math.round(amount * percent / 100));
		const showBGFragments = JSON.parse(localStorage.getItem('showBGFragments') || 'true');
		const showBGNextGoods = JSON.parse(localStorage.getItem('showBGNextGoods') || 'true');
		const showBGPreferred = JSON.parse(localStorage.getItem('showBGPreferred') || 'false');
		const MaxBgList = parseInt(localStorage.getItem('MaxBgList') || 50);
		const IsCollectable = BlueGalaxy.CollectableCheck();

		let Buildings = [];

		for (const CityEntity of Object.values(MainParser.CityBuildingsData)) {
			if (['main_building', 'greatbuilding', 'off_grid'].includes(CityEntity.type) || !CityEntity.state.production) {
				continue;
			}

			// the server sends unboosted amounts; great buildings, the castle system and wishing wells are not boosted
			const BoostFP = (FP) => CityEntity.isBoostable ? FPBoost(FP) : FP;
			const GoodsBoost = CityEntity.isBoostable ? Boosts.Sums['goods_production'] || 0 : 0;
			const GuildGoodsBoost = Boosts.Sums['guild_goods_production'] || 0;

			let FP = 0;
			let GoodsSum = 0;
			let NextGoodsSum = 0;
			let OlderGoodsSum = 0;
			let GuildGoodsSum = 0;
			let FragmentAmount = 0;
			const Fragments = [];

			for (const product of CityEntity.state.production) {
				if (product.resources?.strategy_points) {
					FP += BoostFP(product.resources.strategy_points);
				}
				else if (product.type === 'genericReward' && product.resources?.subType === 'strategy_points') {
					FP += BoostFP(product.resources.amount);
				}
				else if (product.type === 'genericReward' && product.resources?.subType !== 'fragment' &&
					(product.resources?.type === 'good' || /good/.test(product.resources?.icon || ''))) {
					const amount = Boosted(parseInt(product.resources.amount) || 0, GoodsBoost, /all_goods/.test(product.resources.id || ''));

					if (product.resources.icon === 'next_age_goods' || /next/i.test(product.resources.id || '')) {
						NextGoodsSum += amount;
					}
					else if (/previous/i.test(product.resources.id || '')) {
						OlderGoodsSum += amount;
					}
					else {
						GoodsSum += amount;
					}
				}
				else if (product.type === 'genericReward' && product.resources?.fp) {
					// forge point packages and package sets, already multiplied by the package count (CityBuildings.getForgePointPackageValue)
					FP += product.resources.fp;
				}
				else if (product.type === 'genericReward' && product.resources?.type === 'forgepoint_package') {
					FP += (parseInt(product.resources.subType) || 0) * (parseInt(product.resources.amount) || 1);
				}

				if (product.type === 'resources' || product.type === 'guildResources') {
					for (const { id: GoodID, era: GoodEra } of GoodsList) {
						if (!product.resources[GoodID]) continue;

						if (product.type === 'guildResources') {
							GuildGoodsSum += Boosted(product.resources[GoodID], GuildGoodsBoost);
							continue;
						}

						const amount = Boosted(product.resources[GoodID], GoodsBoost);
						if (GoodEra === CurrentEra) {
							GoodsSum += amount;
						}
						else if (Technologies.InnoEras[GoodEra] > Technologies.InnoEras[CurrentEra]) {
							NextGoodsSum += amount;
						}
						else {
							OlderGoodsSum += amount;
						}
					}

					// generic rewards are stored as pseudo goods (e.g. "random_good_of_next_age"), see CityBuildings.setGoodsRewardFromGeneric
					if (product.type === 'resources') {
						const Pseudo = (age) => Boosted(product.resources[`random_good_of_${age}`] || 0, GoodsBoost) + Boosted(product.resources[`all_goods_of_${age}`] || 0, GoodsBoost, true);
						GoodsSum += Pseudo('age');
						NextGoodsSum += Pseudo('next_age');
						OlderGoodsSum += Pseudo('previous_age');
					}
				}

				if (product.type === 'genericReward' && product.resources?.subType === 'fragment') {
					Fragments.push(product.resources);
					FragmentAmount += product.resources.amount;
				}
			}

			const preferred = showBGPreferred && IsCollectable(CityEntity) && BlueGalaxy.Preferred.includes(BlueGalaxy.PreferredKey(CityEntity));

			if (preferred || GoodsSum > 0 || NextGoodsSum > 0 || FP > 0 || FragmentAmount > 0 || OlderGoodsSum > 0) {
				Buildings.push({
					building: CityEntity,
					preferred: preferred,
					ID: CityEntity.id,
					EntityID: CityEntity.entityId,
					name: CityEntity.name,
					Fragments: Fragments,
					FragmentAmount: FragmentAmount,
					FragmentName: Fragments[0]?.name || '',
					FP: FP,
					Goods: GoodsSum,
					NextGoods: NextGoodsSum,
					OlderGoods: OlderGoodsSum,
					GuildGoods: GuildGoodsSum,
					In: CityEntity.state.times.in,
					At: CityEntity.state.times.at,
					CombinedValue: FP + BlueGalaxy.GoodsValue * GoodsSum + (showBGNextGoods ? BlueGalaxy.NextGoodsValue * NextGoodsSum : 0) + BlueGalaxy.OlderGoodsValue * OlderGoodsSum,
				});
			}
		}

		if (BlueGalaxy.DoubleCollections > 0) {
			// Hide everything already collected
			Buildings = Buildings.filter(b => b.preferred || ((b.FP > 0 || b.Goods > 0 || b.NextGoods > 0 || b.GuildGoods > 0 || b.FragmentAmount > 0) && IsCollectable(b.building)));
		}

		Buildings.sort((a, b) => {
			// the preferred buildings stay on top in every sorting
			if (a.preferred !== b.preferred) return b.preferred - a.preferred;

			const { col, order } = BlueGalaxy.sort;

			if (!col) return b.CombinedValue - a.CombinedValue;

			const direction = (order === 'ascending' ? -1 : 1);
			const valueA = a[col];
			const valueB = b[col];

			if (typeof valueA === 'string') {
				// Buildings without a value (e.g. no fragments) always go last
				if (valueA === '' || valueB === '') return (valueA === '' ? 1 : 0) - (valueB === '' ? 1 : 0);
				return direction * valueA.localeCompare(valueB);
			}

			return direction * (valueB - valueA);
		});

		const h = [];

		if (BlueGalaxy.DoubleCollections > 0) {
			h.push(`<div class="text-center dark-bg header"><div class="collections-left">${i18n('Boxes.BlueGalaxy.AvailableCollections')} <strong>${BlueGalaxy.DoubleCollections}</strong></div></div>`);
		}

		const sortClass = (col) => (BlueGalaxy.sort.col === col ? BlueGalaxy.sort.order : '');
		const iconTh = (col, icon, title, align = 'text-center') => `<th class="is-number icon ${icon} ${sortClass(col)} ${align}" title="${title}" data-type="bg-group" data-colname="${col}"><span></span></th>`;

		const table = [];
		table.push('<table id="BGTable" class="foe-table">');
		table.push('<thead class="sticky">' +
			'<tr class="sorter-header vertical-middle">' +
			'<th class="no-sort"></th>' +
			`<th class="no-sort" data-type="bg-group">${i18n('Boxes.BlueGalaxy.Building')}</th>` +
			(showBGFragments ?
				iconTh('FragmentAmount', 'fragments', i18n('Boxes.BlueGalaxy.Fragments'), 'text-right') +
				`<th class="${sortClass('FragmentName')}" data-type="bg-group" data-colname="FragmentName">${i18n('Boxes.BlueGalaxy.Fragments')}</th>`
				: '') +
			iconTh('FP', 'fp', i18n('Boxes.BlueGalaxy.FP')) +
			iconTh('OlderGoods', 'old_goods', i18n('Boxes.BlueGalaxy.OlderGoods')) +
			iconTh('Goods', 'goods', i18n('Boxes.BlueGalaxy.Goods')) +
			(showBGNextGoods ? iconTh('NextGoods', 'next_goods', i18n('Boxes.BlueGalaxy.NextGoods')) : '') +
			iconTh('GuildGoods', 'guildgoods', i18n('Boxes.GuildMemberStat.GuildGoods')) +
			`<th colspan="2" class="case-sensitive no-sort" data-type="bg-group">${i18n('Boxes.BlueGalaxy.DoneIn')}</th>` +
			'</tr>' +
			'</thead>');
		table.push('<tbody class="bg-group">');

		const rowCount = Math.max(MaxBgList, Buildings.filter(b => b.preferred).length);

		for (const b of Buildings.slice(0, rowCount)) {
			const isPolivated = b.building.state.isPolivated;

			table.push(`<tr class="vertical-middle${b.preferred ? ' bg-green' : ''}">`);
			table.push(`<td>${isPolivated !== undefined ? (isPolivated ? '<span class="text-bright">★</span>' : '☆') : ''}</td>`);
			table.push(`<td class="fh-tooltip" data-meta_id="${b.EntityID}" data-text="${b.name.replace(/[. -]/g, '')}" data-callback_tt="BlueGalaxy.BuildingImageTT">${b.preferred ? '📌 ' : ''}${b.name}</td>`);

			if (showBGFragments) {
				// showBuildingItems may return false, indexing it then yields undefined
				const items = Productions.showBuildingItems(true, b.building)[2] || [];
				table.push(`<td class="text-right item-amount" data-number="${b.FragmentAmount}">${items.map(item => item.random ? `Ø ${item.random}x` : `${item.rolled ? '🎲 ' : ''}${item.amount}x`).join('<br>')}</td>`);
				table.push(`<td>${items.map(item => `${item.fragment ? '🧩 ' : ''}${item.name}`).join('<br>')}</td>`);
			}

			table.push(`<td class="text-center" data-number="${b.FP}">${HTML.Format(b.FP)}</td>`);
			table.push(`<td class="text-center" data-number="${b.OlderGoods}">${HTML.Format(b.OlderGoods)}</td>`);
			table.push(`<td class="text-center" data-number="${b.Goods}">${HTML.Format(b.Goods)}</td>`);
			if (showBGNextGoods) {
				table.push(`<td class="text-center" data-number="${b.NextGoods}">${HTML.Format(b.NextGoods)}</td>`);
			}
			table.push(`<td class="text-center" data-number="${b.GuildGoods}">${HTML.Format(b.GuildGoods)}</td>`);

			if (b.In === 0 || b.At * 1000 <= MainParser.getCurrentDateTime()) {
				table.push(`<td style="white-space:nowrap"><strong class="success">${i18n('Boxes.BlueGalaxy.Done')}</strong></td>`);
			}
			else {
				table.push(`<td style="white-space:nowrap"><strong class="error">${moment.unix(b.At).fromNow()}</strong></td>`);
			}

			table.push(`<td class="text-right"><span class="show-entity" data-id="${b.ID}"><img class="game-cursor" src="${extUrl}css/images/hud/open-eye.png"></span></td>`);
			table.push('</tr>');
		}

		table.push('</tbody>');
		table.push('</table>');

		h.push(table.join(''));

		BlueGalaxy.SetCounter();

		$('#bluegalaxyBody').html(h.join('')).promise().done(() => {
			$('#BGTable').tableSorter();
			BlueGalaxy.UpdateTitleCounter();
		});

		$('#BGTable th').on('click', (e) => {
			let el = e.target;
			if (el.nodeName !== 'TH') el = el.parentElement;
			if (el.classList.contains('no-sort')) return;

			if (el.classList.contains('descending')) {
				BlueGalaxy.sort = { col: null, order: null };
			} else {
				BlueGalaxy.sort = { col: el.dataset.colname, order: 'descending' };
			}

			localStorage.setItem('BlueGalaxySorting', JSON.stringify(BlueGalaxy.sort));
			BlueGalaxy.CalcBody();
		});
	},


	/**
	 * Tooltip callback for the building column: shows just the building graphic.
	 *
	 * @param {PointerEvent} e - The pointerenter event of the hovered cell.
	 * @returns {string|null} Tooltip HTML with the building image, or null when the building is unknown.
	 */
	BuildingImageTT: (e) => {
		const meta = MainParser.CityEntities[e?.currentTarget?.dataset?.meta_id];
		if (!meta) return null;

		const src = srcLinks.get(`/city/buildings/${meta.asset_id.replace(/^(\D_)(.*?)/, '$1SS_$2')}.png`, true);
		return `<img alt="${meta.name}" src="${src}" style="max-width:280px">`;
	},


	/**
	 * Shows the remaining double collections in the title bar as soon as the
	 * counter in the body header is scrolled out of view (table head gets sticky).
	 */
	UpdateTitleCounter: () => {
		const titleCounter = $('#bluegalaxyHeader .collections-left-title');
		const header = $('#bluegalaxyBody > .header');

		if (!titleCounter.length) return;

		titleCounter.html(`${i18n('Boxes.BlueGalaxy.AvailableCollections')} <strong>${BlueGalaxy.DoubleCollections}</strong>`);

		const scrolledAway = header.length > 0 && $('#bluegalaxyBody').scrollTop() >= header.outerHeight(true);
		titleCounter.toggleClass('visible', BlueGalaxy.DoubleCollections > 0 && scrolledAway);
	},


	/**
	 * Shows or hides the double collection counter in the menu.
	 */
	SetCounter: () => {
		if (BlueGalaxy.DoubleCollections > 0) {
			$('#hidden-blue-galaxy-count').text(BlueGalaxy.DoubleCollections).show();
		} else {
			$('#hidden-blue-galaxy-count').hide();
		}
	},


	/**
	 * Creates the check whether a building can still be collected with the current
	 * charges. A daily production collected after the Blue Galaxy is only done again
	 * after the Blue Galaxy itself, so such a building stays away until then. While the
	 * Blue Galaxy waits to be collected, only what was collected within the last half
	 * hour is left out.
	 *
	 * @returns {function(Object): boolean} Check for a building from MainParser.CityBuildingsData.
	 */
	CollectableCheck: () => {
		const now = MainParser.getCurrentDateTime() / 1000;
		const galaxy = Object.values(MainParser.CityBuildingsData).find(building => building.entityId === 'X_OceanicFuture_Landmark3');
		const galaxyAt = galaxy?.state.name === 'producing' ? galaxy.state.times.at : 0;
		// half an hour of tolerance: buildings collected right before the Blue Galaxy count as collected, too
		const limit = (galaxyAt > now ? galaxyAt : now + 24 * 3600) - 1800;

		return ({ state: { times } }) => times.in === 0 || times.at <= now || times.at < limit;
	},


	/**
	 * Key a preferred building is remembered under. Buildings of the same kind standing
	 * in the same era share it, so the choice survives moving or rebuilding them.
	 *
	 * @param {Object} building - Building from MainParser.CityBuildingsData.
	 * @returns {string} The key.
	 */
	PreferredKey: (building) => `${building.entityId}|${building.eraName}`,


	/**
	 * Adds a building to the preferred ones or removes it, and refreshes the list.
	 *
	 * @param {string} key - See PreferredKey.
	 * @param {boolean} preferred - True adds the building, false removes it.
	 */
	SetPreferred: (key, preferred) => {
		BlueGalaxy.Preferred = BlueGalaxy.Preferred.filter(entry => entry !== key);
		if (preferred) BlueGalaxy.Preferred.push(key);

		localStorage.setItem('BlueGalaxyPreferred', JSON.stringify(BlueGalaxy.Preferred));
		BlueGalaxy.CalcBody();
	},


	/**
	 * Renders the search field and the checkboxes to choose the preferred buildings:
	 * every producing building of the city once per era, the chosen ones first.
	 *
	 * @returns {string} HTML
	 */
	PreferredPicker: () => {
		const groups = {};

		for (const building of Object.values(MainParser.CityBuildingsData)) {
			const key = BlueGalaxy.PreferredKey(building);
			const chosen = BlueGalaxy.Preferred.includes(key);

			if (['main_building', 'greatbuilding', 'off_grid'].includes(building.type) || !(building.state.production || chosen)) continue;

			const eraId = Technologies.Eras[building.eraName] || 0;
			groups[key] ??= { key, chosen, name: building.name, eraId, era: (eraId > 0 ? i18n(`Eras.${eraId}`) : ''), count: 0 };
			groups[key].count++;
		}

		const rows = Object.values(groups)
			.sort((a, b) => (b.chosen - a.chosen) || a.name.localeCompare(b.name) || (a.eraId - b.eraId))
			.map(({ key, chosen, name, era, count }) =>
				`<label><input type="checkbox" value="${key}"${chosen ? ' checked' : ''}> <span>${count > 1 ? `${count}× ` : ''}${HTML.escapeHtml(name)} <small>${era}</small></span></label>`);

		return `<input type="text" id="BGPreferredSearch" autocomplete="off" placeholder="${HTML.i18nTooltip(i18n('Boxes.CitySearch.Placeholder'))}">
				<div id="BGPreferredList">${rows.join('')}</div>
				<em class="no-match" style="display:none">${i18n('Boxes.CitySearch.NoMatch')}</em>`;
	},


	/**
	 * Only shows the buildings whose name or era contains the text of the search field.
	 *
	 * @param {HTMLInputElement} input - The search field.
	 */
	FilterPreferredList: (input) => {
		const term = input.value.trim().toLowerCase();
		const labels = $(input).siblings('#BGPreferredList').children();
		const matches = labels.filter((i, label) => label.textContent.toLowerCase().includes(term));

		labels.not(matches).hide();
		matches.show();
		$(input).siblings('.no-match').toggle(matches.length === 0);
	},


	/**
	 * Renders the settings box content.
	 */
	ShowSettings: () => {
		const autoOpen = Settings.GetSetting('ShowBlueGalaxyHelper');
		const showBGFragments = JSON.parse(localStorage.getItem('showBGFragments') || 'true');
		const showBGNextGoods = JSON.parse(localStorage.getItem('showBGNextGoods') || 'true');
		const showBGPreferred = JSON.parse(localStorage.getItem('showBGPreferred') || 'false');
		const MaxBgList = localStorage.getItem('MaxBgList') || 50;

		const goodsValueInput = (id, property, label, value) => {
			const hint = value > 0 ? `(${HTML.i18nReplacer(i18n('Boxes.BlueGalaxy.GoodsPerFP'), { goods: Math.round(1 / value * 100) / 100 })})` : '';
			return `<p class="bg-goods-row"><label for="${id}">${label}</label> <input type="number" class="bg-goods-value" id="${id}" data-property="${property}" step="0.01" min="0" max="1000" value="${value}" title="${HTML.i18nTooltip(i18n('Boxes.BlueGalaxy.TTGoodsValue'))}"> <small>${hint}</small></p>`;
		};

		const h = [];
		h.push(goodsValueInput('goodsValue', 'GoodsValue', i18n('Boxes.BlueGalaxy.GoodsValue'), BlueGalaxy.GoodsValue));
		h.push(goodsValueInput('NextGoodsValue', 'NextGoodsValue', i18n('Boxes.BlueGalaxy.NextGoodsValue'), BlueGalaxy.NextGoodsValue));
		h.push(goodsValueInput('OlderGoodsValue', 'OlderGoodsValue', i18n('Boxes.BlueGalaxy.OlderGoodsValue'), BlueGalaxy.OlderGoodsValue));
		h.push(`<p><input id="MaxBgList" name="MaxBgList" style="max-width:50px" value="${MaxBgList}" type="number" min="1" step="1" /> <label for="MaxBgList">${i18n('Boxes.Settings.MaxBgList')}</label></p>`);
		h.push('<hr>')
		h.push(`<p><input id="autoStartBGHelper" name="autoStartBGHelper" value="1" type="checkbox" ${(autoOpen === true) ? ' checked="checked"' : ''} /> <label for="autoStartBGHelper">${i18n('Boxes.Settings.Autostart')}</label></p>`);
		h.push(`<p><input id="showBGFragments" name="showBGFragments" value="1" type="checkbox" ${(showBGFragments === true) ? ' checked="checked"' : ''} /> <label for="showBGFragments">${i18n('Boxes.Settings.showBGFragments')}</label></p>`);
		h.push(`<p><input id="showBGNextGoods" name="showBGNextGoods" value="1" type="checkbox" ${(showBGNextGoods === true) ? ' checked="checked"' : ''} /> <label for="showBGNextGoods">${i18n('Boxes.Settings.showBGNextGoods')}</label></p>`);
		h.push(`<p title="${HTML.i18nTooltip(i18n('Boxes.BlueGalaxy.PreferredTT'))}"><input id="showBGPreferred" name="showBGPreferred" value="1" type="checkbox" ${(showBGPreferred === true) ? ' checked="checked"' : ''} /> <label for="showBGPreferred">${i18n('Boxes.BlueGalaxy.Preferred')}</label></p>`);
		h.push(`<div id="BGPreferred"${showBGPreferred ? '' : ' style="display:none"'}>${BlueGalaxy.PreferredPicker()}</div>`);

		$('#bluegalaxySettingsBox').html(h.join(''));
	},


	/**
	 * Persists the settings and refreshes the box, the settings panel stays open.
	 */
	SaveSettings: () => {
		localStorage.setItem('ShowBlueGalaxyHelper', $('#autoStartBGHelper').is(':checked'));
		localStorage.setItem('MaxBgList', Math.max(1, parseInt($('#MaxBgList').val()) || 50));
		localStorage.setItem('showBGFragments', String($('#showBGFragments').is(':checked')));
		localStorage.setItem('showBGNextGoods', String($('#showBGNextGoods').is(':checked')));
		localStorage.setItem('showBGPreferred', String($('#showBGPreferred').is(':checked')));
		$('#BGPreferred').toggle($('#showBGPreferred').is(':checked'));

		// drop a stored sorting on the now hidden column
		if (!$('#showBGNextGoods').is(':checked') && BlueGalaxy.sort.col === 'NextGoods') {
			BlueGalaxy.sort = { col: null, order: null };
			localStorage.setItem('BlueGalaxySorting', JSON.stringify(BlueGalaxy.sort));
		}

		BlueGalaxy.CalcBody();
	},
};
