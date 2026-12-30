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

// Building efficiency rating ("Optimierungsmodul") — split out of productions.js.
// Loaded after productions.js via the "parts" mechanism in js/internal.json,
// so it can safely extend the existing Productions object.
Object.assign(Productions, {
	ratedBuildings:null,

	RatingCurrentTab: 'Results',
	RatingFilteredSizes: [],
	RatingSearchTerm: '',


	/**
	 * Reflects the active size filter in the dropdown label (e.g. "Größe: 4, 9")
	 * and highlights the dropdown while a filter is set
	 */
	RatingUpdateSizeLabel: () => {
		const sizes = [...Productions.RatingFilteredSizes].sort((a, b) => a - b);
		const label = i18n('Boxes.Productions.Headings.size') + (sizes.length > 0 ? ': ' + sizes.join(', ') : '');
		$('#buildingsize > span').text(label);
		$('#buildingsize').toggleClass('filtered', sizes.length > 0);
	},


	/** @type {Object<string, string|null>} cached replacement tooltips per inventory building, reset on each table rebuild */
	RatingReplacementCache: {},

	/** @type {Object<string, number>} city/inventory counts per entity id ("<id>C" / "<id>I") and city counts per entity and era ("<id>|<era>C"), filled by CalcRatingBody */
	RatingBuildingCount: {},

	/** @type {Object<string, Object>} rows of the great building level view by building id, filled by CalcRatingGBLevels */
	RatingGBLevelData: {},


	/**
	 * Key of the per-era city count of a building in RatingBuildingCount
	 *
	 * @param {Object} building building with entityId and eraName
	 * @returns {string} count key
	 */
	RatingEraCountKey: (building) => building.entityId + '|' + building.eraName + 'C',


	/**
	 * Tooltip callback for the swap icon on inventory buildings: shows a spinner,
	 * then up to three suggestions which worse rated city buildings could make
	 * room for the hovered building
	 *
	 * @param {Object} e pointer event whose currentTarget carries data-entity
	 * @returns {Promise<string|null|undefined>} tooltip HTML
	 */
	ReplacementTT: async (e) => {
		const entityId = e?.currentTarget?.dataset?.entity;
		if (!entityId) return;

		if (Productions.RatingReplacementCache[entityId] === undefined) {
			// show the spinner first; the search only runs if the cursor is still on the icon afterwards
			Tooltips.set('<div class="swap-loading"><div></div></div>');

			await new Promise(resolve => setTimeout(resolve, 350));

			Productions.RatingReplacementCache[entityId] = Productions.RatingReplacementContent(entityId);
		}
		return Productions.RatingReplacementCache[entityId];
	},


	/**
	 * Searches combinations of worse rated city buildings whose footprints
	 * exactly tile the footprint of the given inventory building. Matching is
	 * done purely by dimensions and orientation is respected: a 3x2 building is
	 * NOT interchangeable with a 2x3 one. Candidates are taken from the bottom
	 * of the unfiltered list (worst rated first); only buildings rated worse
	 * than the new one qualify, and the combined rating of a suggestion must
	 * stay below it. Great buildings and limited (irreplaceable) buildings are
	 * never suggested. A single building that is at least as large in both
	 * dimensions also qualifies, as long as it wastes at most half of the new
	 * building's area. For variety, each accepted suggestion bans its largest
	 * building from the following search round.
	 *
	 * @param {Object} newBuilding rated inventory building to place
	 * @returns {{parts: Object[], area: number, score: number, key: string}[]} up to three structurally different combinations, best net gain first
	 */
	RatingFindReplacements: (newBuilding) => {
		const L = newBuilding.size.length;
		const W = newBuilding.size.width;
		const targetScore = newBuilding.rating.totalScore;
		const counts = Productions.RatingBuildingCount || {};

		// only buildings rated worse than the new one (below it in the unfiltered list),
		// worst first; the town hall belongs to the city and can never be replaced
		const fullPool = Productions.ratedBuildings
			.filter(b => !b.isInInventory && !b.highlight && !b.isLimited
				&& b.type !== 'greatbuilding' && b.type !== 'main_building'
				&& b.rating.totalScore < targetScore)
			.sort((a, b) => a.rating.totalScore - b.rating.totalScore)
			.map(b => ({
				building: b,
				l: b.size.length,
				w: b.size.width,
				score: b.rating.totalScore,
				avail: counts[Productions.RatingEraCountKey(b)] || 1
			}));

		// single buildings may waste at most half the target area, otherwise huge
		// worthless buildings (e.g. a 7x3 event ship for a 2x3 spot) would top the list
		const maxWaste = Math.ceil((L * W) / 2);

		// one bounded search over the given candidate pool, best net gain first
		const runSearch = (pool) => {
			const results = [];
			const seen = new Set();

			const record = (parts, area) => {
				// the swap must pay off: the combined rating has to stay below the new building
				const score = parts.reduce((sum, p) => sum + p.score, 0);
				if (score >= targetScore) return;
				const key = parts.map(p => p.building.entityId).sort().join('|');
				if (seen.has(key)) return;
				seen.add(key);
				results.push({ parts: parts.slice(), area: area, score: score, key: key });
			};

			// a single building whose footprint fully covers the new one
			for (const p of pool) {
				if (p.l >= L && p.w >= W && p.l * p.w - L * W <= maxWaste) record([p], p.l * p.w);
			}

			// combinations that tile the exact footprint, found via guillotine splits
			const tiles = pool.filter(p => p.l <= L && p.w <= W).slice(0, 20);
			let steps = 0;
			const fill = (regions, parts) => {
				if (steps++ > 20000 || results.length >= 40) return;
				if (regions.length === 0) {
					record(parts, L * W);
					return;
				}
				const [region, ...rest] = regions;
				for (const p of tiles) {
					if (p.avail === 0 || p.l > region.l || p.w > region.w) continue;
					p.avail--;
					parts.push(p);

					// place the piece in the region corner; the leftover L-shape can be cut two ways
					const belowFull = { l: region.l - p.l, w: region.w };   // full width strip below the piece
					const right = { l: p.l, w: region.w - p.w };            // gap right of the piece
					const rightFull = { l: region.l, w: region.w - p.w };   // full length strip right of the piece
					const below = { l: region.l - p.l, w: p.w };            // gap below the piece

					for (const split of [[belowFull, right], [rightFull, below]]) {
						fill(split.filter(r => r.l > 0 && r.w > 0).concat(rest), parts);
						// both cut variants coincide unless the piece leaves a real L-shape
						if (belowFull.l === 0 || rightFull.w === 0) break;
					}

					parts.pop();
					p.avail++;
				}
			};
			fill([{ l: L, w: W }], []);

			// highest net gain first: the weakest buildings get sieved out of the city first
			results.sort((a, b) => (a.score - b.score) || (a.area - b.area) || (a.parts.length - b.parts.length));
			return results;
		};

		// diversity: after each accepted suggestion its largest building is banned
		// from the next round, so the suggestions differ structurally instead of
		// being three near identical variants of the same core set
		const suggestions = [];
		const banned = new Set();

		for (let round = 0; round < 3; round++) {
			const results = runSearch(fullPool.filter(p => !banned.has(p.building.entityId)));
			const combo = results.find(r => !suggestions.some(s => s.key === r.key));
			if (!combo) break;
			suggestions.push(combo);
			const anchor = combo.parts.reduce((max, p) => (p.l * p.w > max.l * max.w ? p : max), combo.parts[0]);
			banned.add(anchor.building.entityId);
		}

		// fill up with the next best overall combos when banning dried the search up
		if (suggestions.length < 3) {
			for (const r of runSearch(fullPool)) {
				if (suggestions.length >= 3) break;
				if (!suggestions.some(s => s.key === r.key)) suggestions.push(r);
			}
		}

		suggestions.sort((a, b) => (a.score - b.score) || (a.area - b.area) || (a.parts.length - b.parts.length));
		return suggestions;
	},


	/**
	 * Builds the tooltip HTML with up to three replacement suggestions
	 *
	 * @param {string} entityId entity id of the inventory building
	 * @returns {string|null} tooltip HTML or null when the building is unknown
	 */
	RatingReplacementContent: (entityId) => {
		const target = Productions.ratedBuildings.find(b => b.entityId === entityId && b.isInInventory);
		if (!target) return null;

		// building screenshot from the game assets, same pattern as Tooltips.buildingTT
		const buildingImg = (id) => {
			const asset = MainParser.CityEntities[id]?.asset_id;

			if (typeof asset !== 'string') {
				return '';
			}

			return `<img alt="" src="${srcLinks.get(`/city/buildings/${asset.replace(/^(\D_)(.*?)/, '$1SS_$2')}.png`, true)}">`;
		};

		const targetArea = target.size.length * target.size.width;
		const targetScore = Math.round(target.rating.totalScore * 100);
		const combos = Productions.RatingFindReplacements(target);

		let tt = `<div class="swap-tt"><h2>${i18n('Boxes.ProductionsRating.Replacements')}</h2>`;
		tt += `<div class="swap-head"><div class="swap-img">${buildingImg(target.entityId)}</div>` +
			`<p>${target.name}<br>${target.size.length}x${target.size.width} (${targetArea}), ${i18n('Boxes.ProductionsRating.Score')}: <span class="gain">${targetScore}</span></p></div>`;

		// upgrade path from the kits calculation: a lower stage already stands in the
		// city and the required kits are in stock - upgrading beats any swap
		const cityChain = (Productions.InventoryBuildings?.[target.entityId]?.chains || [])
			.find(c => c.chain.some(el => el.type === 'building' && el.from === 'city'));
		if (cityChain) {
			const stepName = (el) => {
				if (el.type === 'upgrade') return MainParser.BuildingUpgrades?.[el.id]?.upgradeItem?.name || MainParser.SelectionKits?.[el.id]?.name || el.id;
				if (el.from === 'selectionKit') return MainParser.SelectionKits[el.id]?.name || el.id;
				return MainParser.CityEntities[el.id]?.name || el.id;
			};
			const steps = cityChain.chain.map(el =>
				(el.count > 1 ? `${el.count}x ` : '') + stepName(el) + (el.from === 'city' ? ` (${i18n('Boxes.ProductionsRating.ReplacementInCity')})` : ''));
			tt += `<p class="swap-upgrade">${i18n('Boxes.ProductionsRating.ReplacementUpgrade')}:<br>${steps.join(' &rarr; ')}</p>`;
		}

		if (combos.length === 0) {
			return tt + `<p>${i18n('Boxes.ProductionsRating.ReplacementNone')}</p></div>`;
		}

		combos.forEach((combo, index) => {
			// aggregate instances of the same building for display
			const grouped = {};
			for (const part of combo.parts) {
				if (!grouped[part.building.entityId]) grouped[part.building.entityId] = { building: part.building, amount: 0 };
				grouped[part.building.entityId].amount++;
			}
			const gain = targetScore - Math.round(combo.score * 100);
			tt += `<table class="foe-table"><tr><th colspan="2">#${index + 1} &ndash; ${i18n('Boxes.Productions.Headings.size')}: ${combo.area}/${targetArea}</th>` +
				`<th class="text-right ${gain >= 0 ? 'gain' : 'loss'}" data-original-title="${i18n('Boxes.ProductionsRating.ReplacementGain')}">${gain >= 0 ? '+' : ''}${gain}</th></tr>`;

			for (const group of Object.values(grouped)) {
				tt += `<tr><td>${group.amount}x</td><td>${buildingImg(group.building.entityId)}${group.building.name} (${group.building.size.length}x${group.building.size.width})</td>` +
					`<td class="text-right">${Math.round(group.building.rating.totalScore * 100)}</td></tr>`;
			}
			tt += `</table>`;
		});
		return tt + `</div>`;
	},


	efficiencySettings: Object.assign(
		JSON.parse(localStorage.getItem("Productions.efficiencySettings") ||
			`{
			"tilevalues":false,
			"showitems":true,
			"showhighlighted":false,
			"inventorybuildings":false,
			"inventorybuildingscore":0,
			"gBs":true,
			"showLimited":true,
			"showallies":true,
			"chainmax":false,
			"replacements":false
			}`
		),
		{showhighlighted: false}
	),


	Rating: {
		Data:null,
		Types:null,
		Presets: null,
		PresetStorageKey: 'Productions.Rating.Presets',
		LegacyStorageKey: 'Productions.Rating.Data',


		/**
		 * Returns the default rating data configuration.
		 *
		 * @returns {Object} Default data object with scores per tile and active status for each production type.
		 */
		getDefaultData: () => ({
			'strategy_points': {order:1,perTile:8,active:true,group:1},
			'forge_points_production': {order:2,perTile:0.25,active:true,group:1},
			'fsp': {order:3,perTile:0.8,active:true,group:1},
			'goods-older': {order:4,perTile:null,active:false,group:1},
			'goods-previous': {order:5,perTile:7,active:true,group:1},
			'goods-current': {order:7,perTile:6,active:true,group:1},
			'goods-next': {order:9,perTile:5,active:true,group:1},
			'goods_production': {order:11,perTile:0.25,active:true,group:1},
			'money': {order:13,perTile:null,active:false,group:1},
			'supplies': {order:15,perTile:null,active:false,group:1},
			'medals': {order:16,perTile:null,active:false,group:1},
			'population': {order:17,perTile:null,active:false,group:1},
			'happiness': {order:19,perTile:null,active:false,group:1},
			'clan_goods': {order:21,perTile:10,active:true,group:1},
			'units': {order:22,perTile:4,active:true,group:2},
			'att_boost_attacker-all': {order:23,perTile:8,active:true,group:2} ,
			'att_boost_attacker-guild_expedition': {order:24,perTile:11,active:true,group:2},
			'att_boost_attacker-battleground': {order:25,perTile:10,active:true,group:2} ,
			'def_boost_attacker-all': {order:26,perTile:8,active:true,group:2},
			'def_boost_attacker-guild_expedition': {order:27,perTile:11,active:true,group:2},
			'def_boost_attacker-battleground': {order:28,perTile:10,active:true,group:2} ,
			'att_boost_defender-all': {order:29,perTile:8,active:true,group:2},
			'att_boost_defender-guild_expedition': {order:30,perTile:11,active:true,group:2},
			'att_boost_defender-battleground': {order:31,perTile:10,active:true,group:2},
			'def_boost_defender-all': {order:32,perTile:8,active:true,group:2},
			'def_boost_defender-guild_expedition': {order:33,perTile:11,active:true,group:2},
			'def_boost_defender-battleground': {order:34,perTile:10,active:true,group:2},
			'guild_raids_action_points_collection': {order:60,perTile:8,active:true,group:3},
			'guild_raids_goods_start': {order:62,perTile:1,active:false,group:3},
			'guild_raids_units_start': {order:64,perTile:1,active:false,group:3},
			'guild_raids_coins_start': {order:66,perTile:5000,active:true,group:3},
			'guild_raids_coins_production': {order:68,perTile:1,active:false,group:3},
			'guild_raids_supplies_start': {order:70,perTile:5000,active:true,group:3},
			'guild_raids_supplies_production': {order:72,perTile:1,active:false,group:3},
			'att_boost_attacker-guild_raids': {order:74,perTile:null,active:false,group:3},
			'def_boost_attacker-guild_raids': {order:76,perTile:null,active:false,group:3},
			'att_boost_defender-guild_raids': {order:78,perTile:null,active:false,group:3},
			'def_boost_defender-guild_raids': {order:80,perTile:null,active:false,group:3},
		}),


		/**
		 * Creates a deep copy of the provided data object.
		 *
		 * @param {Object} data - The object to clone.
		 * @returns {Object} A deep copy of the data.
		 */
		cloneData: (data) => JSON.parse(JSON.stringify(data || {})),


		/**
		 * Merges provided data with default rating values to ensure all fields are present.
		 *
		 * @param {Object} data - The custom data to normalize.
		 * @returns {Object} Normalized data object.
		 */
		normalizeData: (data) => Object.assign(Productions.Rating.getDefaultData(), Productions.Rating.cloneData(data || {})),


		/**
		 * Retrieves the currently active preset.
		 *
		 * @returns {Object|null} The active preset object or null if none is active.
		 */
		getActivePreset: () => {
			const presets = Productions.Rating.Presets;
			if (!presets?.presets) return null;
			return presets.presets[presets.activePresetId] || null;
		},


		/**
		 * Updates the list of production types and sorts them based on their defined order.
		 */
		updateTypes: () => {
			Productions.Rating.Types = Object.keys(Productions.Rating.Data)
				.sort((a,b) => {
					return Productions.Rating.Data[a].order - Productions.Rating.Data[b].order
				});
		},


		/**
		 * Saves all presets to the local storage and tells the other modules
		 * (e.g. the city map heatmap) that the rating settings changed.
		 */
		savePresets: () => {
			if (!Productions.Rating.Presets) return;
			localStorage.setItem(Productions.Rating.PresetStorageKey, JSON.stringify(Productions.Rating.Presets));
			FoEproxy.triggerFoeHelperHandler('RatingSettingsUpdated');
		},


		/**
		 * Creates a new preset with unique ID and normalizes its data.
		 *
		 * @param {Object} data - The data for the new preset.
		 * @returns {string} The ID of the created preset.
		 */
		createPreset: (data) => {
			const presetId = `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,7)}`;
			Productions.Rating.Presets.presets[presetId] = {
				data: Productions.Rating.normalizeData(data)
			};
			return presetId;
		},


		/**
		 * Deletes a preset by its ID and resets the active preset if necessary.
		 *
		 * @param {string} presetId - The ID of the preset to delete.
		 * @returns {boolean} True if deletion was successful, false otherwise.
		 */
		deletePreset: (presetId) => {
			if (!Productions.Rating.Presets?.presets[presetId]) return false;
			delete Productions.Rating.Presets.presets[presetId];
			if (Productions.Rating.Presets.activePresetId === presetId) {
				Productions.Rating.Presets.activePresetId = Object.keys(Productions.Rating.Presets.presets)[0] || null;
			}
			return true;
		},


		/**
		 * Ensures that the presets structure exists, loading from storage or migrating legacy data if needed.
		 */
		ensurePresets: () => {
			if (Productions.Rating.Presets) return;
			let stored = localStorage.getItem(Productions.Rating.PresetStorageKey);
			if (stored) {
				try {
					Productions.Rating.Presets = JSON.parse(stored);
				} catch (e) {
					Productions.Rating.Presets = null;
				}
			}
			if (!Productions.Rating.Presets) {
				const legacyData = JSON.parse(localStorage.getItem(Productions.Rating.LegacyStorageKey)||"{}");
				const presetId = 'default';
				Productions.Rating.Presets = {
					activePresetId: presetId,
					presets: {
						[presetId]: {
							data: Productions.Rating.normalizeData(legacyData)
						}
					}
				};
				localStorage.removeItem(Productions.Rating.LegacyStorageKey);
				Productions.Rating.savePresets();
			}
			if (!Productions.Rating.Presets.presets || Object.keys(Productions.Rating.Presets.presets).length === 0) {
				const presetId = 'default';
				Productions.Rating.Presets = {
					activePresetId: presetId,
					presets: {
						[presetId]: {
							data: Productions.Rating.normalizeData({})
						}
					}
				};
				Productions.Rating.savePresets();
			}
			if (!Productions.Rating.Presets.presets[Productions.Rating.Presets.activePresetId]) {
				Productions.Rating.Presets.activePresetId = Object.keys(Productions.Rating.Presets.presets)[0];
				Productions.Rating.savePresets();
			}
		},


		/**
		 * Sets the specified preset as active and loads its data.
		 *
		 * @param {string} presetId - The ID of the preset to activate.
		 */
		setActivePreset: (presetId) => {
			Productions.Rating.ensurePresets();
			if (!Productions.Rating.Presets.presets[presetId]) return;
			Productions.Rating.Presets.activePresetId = presetId;
			Productions.Rating.savePresets();
			Productions.Rating.load();
		},


		/**
		 * Resets the currently active preset to default values.
		 */
		resetActivePreset: () => {
			const preset = Productions.Rating.getActivePreset();
			if (!preset) return;
			preset.data = Productions.Rating.normalizeData({});
			Productions.Rating.Data = preset.data;
			Productions.Rating.updateTypes();
			Productions.Rating.savePresets();
			Productions.CalcRatingBody();
		},


		/**
		 * Generates HTML list items for the preset selection menu, one tab per preset labelled with its running number
		 * ("Preset 1", "Preset 2", …).
		 *
		 * @returns {string} HTML string of list items representing available presets.
		 */
		getPresetOptions: () => {
			const activeId = Productions.Rating.Presets?.activePresetId,
				label = i18n('Boxes.ProductionsRating.PresetTab');

			return Object.keys(Productions.Rating.Presets?.presets || {})
				.map((id, index) => `<li data-id="${id}"${id === activeId ? ' class="active"' : ''}>${HTML.i18nReplacer(label, { number: index + 1 })}</li>`)
				.join('');
		},


		/**
		 * Exports all presets to a JSON file.
		 */
		exportPresets: () => {
			Productions.Rating.ensurePresets();
			const payload = {
				version: 1,
				activePresetId: Productions.Rating.Presets.activePresetId,
				presets: Productions.Rating.Presets.presets
			};
			const fileName = `EfficiencyRatingPresets_${moment().format('YYMMDD-HHmm')}.json`;
			MainParser.ExportFile(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), fileName);
		},


		/**
		 * Imports presets from a JSON file.
		 *
		 * @param {File} file - The JSON file containing preset data.
		 */
		importPresets: (file) => {
			if (!file) return;
			const reader = new FileReader();
			reader.onload = (evt) => {
				try {
					const data = JSON.parse(evt.target.result);
					const presets = data?.presets;
					if (!presets || typeof presets !== 'object') throw new Error('invalid');
					const importedPresets = {};
					for (const [id, preset] of Object.entries(presets)) {
						if (!preset?.data) continue;
						importedPresets[id] = { data: Productions.Rating.normalizeData(preset.data) };
					}
					if (Object.keys(importedPresets).length === 0) throw new Error('empty');
					Productions.Rating.Presets = {
						activePresetId: data.activePresetId && importedPresets[data.activePresetId] ? data.activePresetId : Object.keys(importedPresets)[0],
						presets: importedPresets
					};
					Productions.Rating.savePresets();
					Productions.Rating.load();
				} catch (e) {
					alert(i18n('Boxes.ProductionsRating.PresetImportError'));
				}
			};
			reader.onerror = () => alert(i18n('Boxes.ProductionsRating.PresetImportError'));
			reader.readAsText(file);
		},


		/**
		 * Loads rating data, either from an active preset or an overwrite object.
		 *
		 * @param {Object|null} [overwrite=null] - Optional data to overwrite current rating.
		 */
		load: (overwrite = null) => {
			Productions.Rating.ensurePresets();
			const activePreset = Productions.Rating.getActivePreset();
			let data = overwrite || activePreset?.data || {};

			Productions.Rating.Data = Productions.Rating.normalizeData(data);

			if (activePreset) {
				activePreset.data = Productions.Rating.Data;
			}
			Productions.Rating.updateTypes();

			if (localStorage.getItem('ProductionRatingProdPerTiles')) {
				let RatingProdPerTiles = Object.assign({},JSON.parse(localStorage.getItem('ProductionRatingProdPerTiles')||"{}"))

				for (let [type,perTile] of Object.entries(RatingProdPerTiles)) {
					if (Productions.Rating.Data[type]) {
						Productions.Rating.Data[type].perTile = perTile
					}
				}

				localStorage.removeItem('ProductionRatingProdPerTiles')
				Productions.Rating.save()
			}

			if (Productions.Rating.Data.clan_power) {
				delete Productions.Rating.Data.clan_power;
			}
		},


		/**
		 * Saves the current rating data back to the active preset and persists to storage.
		 */
		save:() => {
			Productions.Rating.ensurePresets();
			const preset = Productions.Rating.getActivePreset();
			if (preset) {
				preset.data = Productions.Rating.Data;
			}
			Productions.Rating.savePresets();
		}
	},


	/**
	 * Displays the building efficiency rating box.
	 *
	 * @param {boolean} [external=false] - Whether the box is opened from an external trigger.
	 * @param {string} [eraName=null] - The era to use for calculations.
	 */
	ShowRating: (external = false, eraName = null) => {
		if (!Productions.Rating.Data)
			Productions.Rating.load();

		if (ActiveMap === 'OtherPlayer' && !external)
			return;

		let era = (eraName === null) ? CurrentEra : eraName;
		let $ProductionsRating = $('#ProductionsRating');

		if ($ProductionsRating.length === 0) {
			HTML.Box({
				id: 'ProductionsRating',
				title: i18n('Boxes.ProductionsRating.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true,
				popout: () => MainParser.PopOut('ProductionsRating', 1100, 580),
				settings: () => Productions.RSettings()
			});

			helper.preloader.show('#ProductionsRating');

			HTML.AddCssFile('productions');

			// bound once per box opening, so drop the handler of a previous opening first
			$('body').off('click.productionsRating').on('click.productionsRating', '.toggle-tab', async function () {
				helper.preloader.show('#ProductionsRating');
				Productions.RatingCurrentTab = $(this).data('value');

				Productions.CalcRatingBody(era);
			});
			Productions.CalcRatingBody(era);

		} else {
			HTML.CloseOpenBox('ProductionsRating');
		}

	},


	AdditionalSpecialBuildings:null,


	/**
	 * Generates a tooltip HTML string showing best and top efficiency values for a production type.
	 *
	 * @param {Event} e - The mouse event triggering the tooltip.
	 * @returns {string} HTML string for the tooltip.
	 */
	efficiencyTT: (e) => {
		let type=e?.currentTarget?.dataset?.type
		let y = Productions.ratedBuildings.filter(x=>(!x.isInInventory && x?.rating?.[type]>0)).map(x=>(x.rating[type])).sort((a,b) => a - b);
		if (!y || y.length === 0) return
		let tooltip = `<h2>${i18n("Boxes.ProductionsRating.TooltipTitle")}</h2>`
		tooltip +=`<table class="foe-table"><tr><td>${i18n("Boxes.ProductionsRating.Best")}:</td><td>${y[y.length-1].toFixed(2)}</td></tr>`
		tooltip += `<tr><td>${i18n("Boxes.ProductionsRating.Fifth")}:</td><td>${y[Math.max(y.length-5,0)].toFixed(2)}</td></tr>`
		tooltip += `<tr><td>${i18n("Boxes.ProductionsRating.top10percent")}:</td><td>${y[Math.round((y.length-1)*0.9)].toFixed(2)}</td></tr></table>`
		return tooltip
	},


	/**
	 * Calculates the Finish Special Production (FSP) efficiency and updates the rating data.
	 *
	 * @param {string} type - The type of production being calculated.
	 * @param {number} value - The efficiency value to check or update.
	 */
	calculateFSP: (type,value) =>{
		let sum = 0
		for (let x of Productions.FSPqualifiedResources) {
			if (Productions.Rating.Data.fsp[x] && Productions.Rating.Data[x].active && Productions.Rating.Data[x].perTile > 0) {
				sum += (Productions.Rating.Data.fsp[x] / Productions.Rating.Data[x].perTile)
			}
		}
		if (type === "fsp") {
			if (Math.round(30 / sum*100)/100 === value) return
			$("#FSPCalculator").remove()
			for (let x of Productions.FSPqualifiedResources) {
				delete Productions.Rating.Data.fsp[x]
			}
		} else if (sum > 0) {
			let FSPeff = Math.round(30 / sum*100)/100
			$("#ProdPerTile-fsp").val(FSPeff)
			$("#ProdPerTile-fsp").trigger("blur")
		}
	},


	/**
	 * Calculates and generates the body content for the building efficiency rating box.
	 *
	 * @param {string} [era=''] - The era to use for calculations, defaults to current era if empty.
	 */
	CalcRatingBody: (era = '') => {
		let buildingCount = {};
		let uniqueBuildings = [];
		let buildingSizes = [];
		let ratedBuildings = [];
		let h = [];
		let withAllies = Productions.efficiencySettings.showallies;
		// entity ids are counted per player: the own allies must not show up in another player's city
		const allyHomes = (ActiveMap !== 'OtherPlayer' && Allies.buildingList) || {};
		// city buildings behind each row, equal ones share a row
		const rowIds = new Map();
		Productions.BuildingsAll = Object.values(CityBuildings.createBuildings(Object.values(MainParser.CityMapData),withAllies));
		Productions.setChainsAndSets(Productions.BuildingsAll);

		// grab special buildings
		if (!Productions.AdditionalSpecialBuildings) {
			let spB = Object.values(MainParser.CityEntities).filter(x=> (x.is_special && !["O_","U_","V_","H_","Y_"].includes(x.id.substring(0,2))) || x.id.substring(0,11) === "W_MultiAge_")
			Productions.AdditionalSpecialBuildings = {}
			for (x of spB) {
				Productions.AdditionalSpecialBuildings[x.id] = {id:x.id,name:x.name,selected:false,filter:x.id+";"+x.name}
			}
		}
		let InventoryBuildings = Productions.InventoryBuildings = Kits.BuildingsFromInventory();

		if (ActiveMap === 'OtherPlayer') {
			InventoryBuildings = [];
		}

		for (let [id,data] of Object.entries(InventoryBuildings)){
			//if(!id || id.slice(0, 2) !== 'W_') continue; // if starts not with "W_", continue
			let metaData = MainParser.CityEntities[id];
			let building = CityBuildings.createBuilding(metaData, CurrentEra);
			building.isInInventory = true;
			Productions.BuildingsAll.push(building);
			buildingCount[id+"I"] = data.amount||1;
		}

		// one row per building and era: copies in other eras (e.g. aged down ascended buildings) are rated separately
		for (const building of Productions.BuildingsAll) {
			if (Productions.RatingSkips(building)) continue;

			let compare = building.name;
			if (allyHomes[building.id] && withAllies) {
				compare += "+" + Object.keys(allyHomes[building.id]).join("+");
			}

			const isSameRow = x => x.name === compare && x.isInInventory === building.isInInventory && x.eraName === building.eraName
				&& (!withAllies || !allyHomes[x.id]);

			if (building.isInInventory) {
				// inventory amount was preset above
				buildingCount[building.entityId + 'I'] ??= 1;
			}
			else {
				const eraKey = Productions.RatingEraCountKey(building);
				buildingCount[building.entityId + 'C'] = (buildingCount[building.entityId + 'C'] || 0) + 1;
				buildingCount[eraKey] = (buildingCount[eraKey] || 0) + 1;
			}

			const row = uniqueBuildings.find(isSameRow);

			if (row) {
				rowIds.get(row).push(building.id);
			}
			else {
				uniqueBuildings.push(building);
				rowIds.set(building, [building.id]);
				delete Productions.AdditionalSpecialBuildings[building.entityId];
			}

			// gather building sizes
			let buildingSize = building.size.length * building.size.width;
			if (buildingSizes.find(x => x === buildingSize) === undefined)
				buildingSizes.push(buildingSize);
		}

		buildingSizes.sort((a,b)=>{
			if (a < b) return -1
			if (a > b) return 1
			return 0
		});

		let selectedAdditionals = Object.values(Productions.AdditionalSpecialBuildings).filter(x=>x.selected).map(x=>x.id);

		// keep counts for the replacement search and drop cached suggestions
		Productions.RatingBuildingCount = buildingCount;
		Productions.RatingReplacementCache = {};

		Productions.ratedBuildings = ratedBuildings = Productions.rateBuildings(uniqueBuildings,false,era).concat(Productions.rateBuildings(selectedAdditionals,true,era));

		if (Productions.RatingCurrentTab === 'Settings') {
			h.push(Productions.CalcRatingSettings());
		}

		else if (Productions.RatingCurrentTab === 'GBLevels') {
			h.push(Productions.CalcRatingGBLevels());
		}

		else if (Productions.RatingCurrentTab === 'Results') {
			helper.preloader.show('#ProductionsRating');

			ratedBuildings.sort((a,b) => {
				if (a.rating.totalScore < b.rating.totalScore) return 1
				if (a.rating.totalScore > b.rating.totalScore) return -1
				return 0
			});

			// combine attack and defend boosts if both are active
			let combinedRatingTypes = [];
			for (const type of Productions.Rating.Types) {
				// skip inactive ones
				if (!Productions.Rating.Data[type]?.active || Productions.Rating.Data[type]?.perTile === null) {
					continue;
				}

				if (!type.includes('att_') && !type.includes('def_')) {
					combinedRatingTypes.push(type);
					continue;
				}
				// combine att & def into one - list always starts with att_
				if (type.includes('att_') || type.includes('def_')) {
					let coreType = type.replace('att_','').replace('def_','');
					let combinedType = 'att_def_'+coreType;
					let twinType = type.includes('att_') ? 'def_'+coreType : 'att_'+coreType;

					if (combinedRatingTypes.find(x => x.includes(combinedType))) continue;

					if (Productions.Rating.Data[twinType]?.active) {
						combinedRatingTypes.push(combinedType);
					}
					else {
						combinedRatingTypes.push(type);
					}
				}
			}

			let colNumber = Object.values(Productions.Rating.Data).filter(x=>x.active && x.perTile !== null && x.perTile !== undefined).length;

			// render the saved checkbox states inline - the previous trigger("click") sync
			// re-entered CalcRatingBody endlessly when combined with the chainmax recalc
			const checked = (key) => Productions.efficiencySettings[key] ? ' checked' : '';

			h.push('<div class="ratingtable">');
			h.push(Productions.RatingTabButtons(Productions.RatingHasGBLevels() ? ['Settings', 'GBLevels'] : ['Settings']));
			h.push('<table class="foe-table sortable-table TSinactive exportable">');
			h.push('<thead class="sticky">');

			// keep the dropdown open across rebuilds triggered from inside it (e.g. chainmax toggle)
			const optionsOpen = $('#ratingOptions').hasClass('open');

			h.push('<tr class="settings">');
				h.push('<th colspan="'+(colNumber+5)+'"><div class="options">');
				h.push('<a class="btn" id="addMetaBuilding">' + i18n('Boxes.ProductionsRating.AddBuilding') + '</a>');
				h.push('<input type="text" id="efficiencyBuildingFilter" size=20 value="' + Productions.RatingSearchTerm + '" placeholder="' + i18n('Boxes.ProductionsRating.Filter') + ': neo|eden" />');

				// all display options live in one dropdown to keep the bar compact
				h.push('<div id="ratingOptions"'+(optionsOpen ? ' class="open"' : '')+'>');
				h.push('<a class="btn" id="ratingOptionsBtn">' + i18n('Boxes.ProductionsRating.Options') + ' &#9662;</a>');
				h.push('<div class="dropdown-panel">');
				h.push('<label for="tilevalues"><input type="checkbox" id="tilevalues"'+checked('tilevalues')+' />' + i18n('Boxes.ProductionsRating.ShowValuesPerTile') + '</label>');
				h.push('<label for="showhighlighted" data-original-title="'+i18n('Boxes.ProductionsRating.ShowHighlightedExplanation')+'"><input type="checkbox" id="showhighlighted"'+checked('showhighlighted')+' />' + i18n('Boxes.ProductionsRating.ShowHighlighted') + '</label>');
				h.push('<label for="gBs"><input type="checkbox" id="gBs"'+checked('gBs')+' /><img src="'+srcLinks.get(`/shared/gui/constructionmenu/icon_greatbuilding.png`,true)+'" />' + i18n('Boxes.ProductionsRating.NoGBsExplanation') + '</label>');
				if (ActiveMap !== 'OtherPlayer') {
					h.push('<label for="inventorybuildings"><input type="checkbox" id="inventorybuildings"'+checked('inventorybuildings')+' /><img class="game-cursor" src="' + extUrl + 'js/web/x_img/inventory.png">' + i18n('Boxes.ProductionsRating.ShowInventoryBuildingsExplanation') + '</label>');
					h.push('<label for="inventorybuildingscore" data-original-title="'+i18n('Boxes.ProductionsRating.InventoryBuildingScoreExplanation')+'">' + i18n('Boxes.ProductionsRating.InventoryBuildingScore') + ': <input type="number" size="6" value="'+(Productions.efficiencySettings.inventorybuildingscore*100)+'" id="inventorybuildingscore" /></label>');
					h.push('<label for="showLimited"><input type="checkbox" id="showLimited"'+checked('showLimited')+' /><img src="'+srcLinks.get(`/shared/gui/upgrade/upgrade_icon_limited_building.png`,true)+'" />' + i18n('Boxes.ProductionsRating.NoLimitedExplanation') + '</label>');
					h.push('<label for="chainmax"><input type="checkbox" id="chainmax"'+checked('chainmax')+' /><img src="'+srcLinks.get(`/shared/icons/limited_building_upgrade.png`,true)+'" />' + i18n('Boxes.ProductionsRating.OnlyMaxStageExplanation') + '</label>');
					h.push('<label for="showallies"><input type="checkbox" id="showallies"'+checked('showallies')+' /><span class="filter showallies"></span>' + i18n('Boxes.ProductionsRating.ShowAllies') + '</label>');
					h.push('<label for="replacements" data-original-title="'+i18n('Boxes.ProductionsRating.ReplacementsExplanation')+'"><input type="checkbox" id="replacements"'+checked('replacements')+' /><span class="swap-icon"></span>' + i18n('Boxes.ProductionsRating.Replacements') + '</label>');
				}
				h.push('<label for="showitems"><input type="checkbox" id="showitems"'+checked('showitems')+' /><span class="filter showitems"></span>' + i18n('Boxes.ProductionsRating.ShowItems') + '</label>');
				h.push('</div></div>');

				h.push('</div></th>');
			h.push('</tr>');

			h.push('<tr class="sorter-header exportheader sort2">');
			h.push('<th data-type="ratinglist" class="is-number descending" data-export="' + i18n('Boxes.ProductionsRating.Score') + '">' + i18n('Boxes.ProductionsRating.Score') + '</th>');
			h.push('<th data-type="ratinglist" data-export="'+ i18n('Boxes.ProductionsRating.BuildingName') +'"><div class="flex-between"><span>'+ i18n('Boxes.ProductionsRating.BuildingName') +'</span>' +
			' <div id="buildingsize"><span>'+i18n('Boxes.Productions.Headings.size')+'</span><ul>');
				for (let size of buildingSizes) {
					h.push('<li data-value="'+size+'" class="' + (Productions.RatingFilteredSizes.includes(size) ? 'selected' : '') + '">'+size+'</li>')
				}
			h.push('</ul></div></div></th><th data-type="ratinglist" class="is-number" data-export="#"></th><th class="no-sort inventory-buildings text-center" data-export="' + i18n('Boxes.ProductionsRating.ExportBuilt') + '"><img alt="" data-original-title="'+i18n('Boxes.ProductionsRating.InventoryTooltip')+'" class="game-cursor" src="' + extUrl + 'js/web/x_img/inventory.png" /></th>');

			for (const type of combinedRatingTypes) {
				let firstType = type;
				let secondType = null;
				let divider = 1;
				if (type.includes('att_def_')) {
					firstType = type.replace('def_','');
					secondType = type.replace('att_','');
					divider = 2;
				}

				h.push('<th data-type="ratinglist" style="width:1%" data-export="'+ Productions.GetTypeName(firstType) +'" class="is-number text-center buildingvalue"'+
					(secondType !== null ? ` data-original-title="${Productions.Rating.Data[firstType].perTile} + ${Productions.Rating.Data[secondType]?.perTile} / 2"` : '')+
					'><span class="resicon ' + firstType + '"' + (secondType === null ? ' style="margin-bottom:0"' : '') + '></span>'+ (secondType === null ? '<br>' : '') +
					(secondType !== null ? '<span class="resicon ' + secondType + '"></span><i>': '')+
					((Productions.Rating.Data[firstType].perTile + (Productions.Rating.Data[secondType]?.perTile || 0) || 0) /divider)+
					'</i></th>');

				h.push('<th data-type="ratinglist" style="width:1%" data-export="' + Productions.GetTypeName(firstType) + ' (' + i18n('Boxes.ProductionsRating.PerTile') + ')" class="is-number text-center tilevalue"'+
					(secondType !== null ? ` data-original-title="${Productions.Rating.Data[firstType].perTile} + ${Productions.Rating.Data[secondType]?.perTile} / 2"` : '')+
					'><span class="resicon ' + firstType + '"></span>'+
					(secondType !== null ? '<span class="resicon ' + secondType + '"></span><i>': '')+
					((Productions.Rating.Data[firstType].perTile + (Productions.Rating.Data[secondType]?.perTile || 0) || 0) /divider)+
					'</i></th>');
			}

			h.push('<th data-type="ratinglist" data-export="Items" class="no-sort items">' + i18n('General.Items') + '</th>');
			h.push('</tr>');

			h.push('</thead>');
			h.push('<tbody class="ratinglist">');

			// "highest chain stage only": map every chain member to its scheme and find
			// the highest stage that is visible under the current filter settings
			let chainStage = {};
			for (let [endBuilding, scheme] of Object.entries(Kits.UpgradeSchemes || {})) {
				scheme.upgradeSteps.forEach((step, index) => {
					chainStage[step.buildingId] = {family: endBuilding, stage: index};
				});
				chainStage[endBuilding] = {family: endBuilding, stage: scheme.upgradeSteps.length};
			}

			let chainMaxStage = {};
			for (const building of ratedBuildings) {
				if (building.highlight) continue;
				if (building.isInInventory) {
					if (!Productions.efficiencySettings.inventorybuildings) continue;
					if (building.isLimited && !Productions.efficiencySettings.showLimited) continue;
					if (building.rating.totalScore < Productions.efficiencySettings.inventorybuildingscore) continue;
					if (buildingCount[building.entityId+"C"] !== undefined) continue;
				}
				let stageInfo = chainStage[building.entityId];

				if (stageInfo && (chainMaxStage[stageInfo.family] ?? -1) < stageInfo.stage)
					chainMaxStage[stageInfo.family] = stageInfo.stage;
			}

			for (const building of ratedBuildings) {
				// skip inventory buildings with a score lower than the threshold
				if (building.isInInventory && building.rating.totalScore < Productions.efficiencySettings.inventorybuildingscore) continue;

				// skip inventory buildings that are already in the city
				if (building.isInInventory && (buildingCount[building.entityId+"C"] !== undefined || buildingCount[building.entityId+"C"] >= 1)) {
					continue;
				}

				let buildingSize = building.size.length * building.size.width;

				// tag rows below the highest visible stage of their upgrade chain
				let stageInfo = chainStage[building.entityId];
				let isLowerStage = !building.highlight && stageInfo !== undefined && stageInfo.stage < (chainMaxStage[stageInfo.family] ?? -1);

				[randomItems,randomUnits] = Productions.showBuildingItems(false, building)
				h.push(`<tr class="${building.type==='greatbuilding'?'gb ':''}${building.isLimited?'limited ':''}${building.highlight?'additional bg-blue ':''}${building.isInInventory?'inventory-building ':''}${isLowerStage?'chain-lower ':''}size${buildingSize}" ${HTML.ExportRow({ Building_ID: building.entityId })}>`)
				h.push('<td data-number="'+ (building.rating.totalScore * 100) +'" class="text-right">'+Math.round(building.rating.totalScore * 100)+'</td>')

				h.push('<td exportvalue="'+building.name+'" data-text="'+helper.str.cleanup(building.name)+'" class="'+(rowIds.get(building)?.some(id => allyHomes[id]) ? "ally" : "") +'"><div class="flex-between"><div>');
				if (!building.highlight && !building.isInInventory)
					h.push('<span class="show-all" data-original-title="'+i18n('Boxes.General.ShowOnMap')+'" data-name="'+building.name+'"><img class="game-cursor" alt="" src="' + extUrl + 'css/images/hud/open-eye.png"></span>');

				// swap icon on inventory buildings: suggests worse city buildings to replace (visible via the "replacements" option)
				if (!building.highlight && building.isInInventory) {
					h.push('<span class="swap-suggest fh-tooltip game-cursor" data-callback_tt="Productions.ReplacementTT" data-entity="' + building.entityId + '"></span>');
				}

				// icon in front of the name so great buildings are recognizable at a glance
				if (building.type === 'greatbuilding') {
					h.push('<img class="gb-icon" alt="" src="' + srcLinks.get('/shared/gui/constructionmenu/icon_greatbuilding.png', true) + '" /> ');
				}

				h.push('<span data-meta_id="'+building.entityId+'" data-eff="'+building.rating.totalScore * 100+'" data-era="'+(building.eraName==="AllAge"?"":building.eraName)+'" data-callback_tt="Tooltips.buildingTT" class="fh-tooltip" '+ Allies.tooltip(rowIds.get(building)) + '>'+building.name+'</span>')

				let eraShortName = i18n("Eras."+Technologies.Eras[building.eraName]+".short")
				if (eraShortName !== "-")
					h.push(" ("+i18n("Eras."+Technologies.Eras[building.eraName]+".short") +')')
				h.push("</div></td>");

				// show amount in city if > 1
				let buildingAmount = (allyHomes[building.id] && withAllies ? 1 : (buildingCount[Productions.RatingEraCountKey(building)] || 1));
				h.push('<td exportvalue="'+buildingAmount+'" data-number="'+buildingAmount+'"><div class="text-right">')
				if (buildingAmount > 1)
					h.push('<span data-original-title="'+i18n('Boxes.ProductionsRating.CountTooltip')+'">' + buildingAmount + 'x</span>')
				h.push("</div></td>");

				// export whether the row is a built city building (1) or an inventory item (0) (#3529)
				h.push('<td class="text-center" exportvalue="' + (building.isInInventory ? 0 : 1) + '">')

				// show additional buildings from inventory
				if ((buildingCount[building.entityId+"I"] !== undefined && !building.isInInventory) || building.isInInventory) {
					h.push('<span data-callback_tt="Kits.InventoryTooltip" data-id="' + building.entityId + '" class="fh-tooltip"><img alt="" class="game-cursor" src="' + srcLinks.get(`/shared/gui/event_hub/event_meta_icon_checkmark.png`, true) + '" /></span> ')
				}
				h.push('</td>')

				for (const type of combinedRatingTypes) {
					let firstType = type;
					let secondType = null;

					if (type.includes('att_def_')) {
						firstType = type.replace('def_','');
						secondType = type.replace('att_','');
					}

					// normal boosts
					if (secondType === null) {
						h.push(`<td class="text-right${firstType==="units" ? " units":""} buildingvalue" data-number="${Math.round(parseFloat(building.rating[firstType]))}" ${firstType==="units" ? `data-original-title="${randomUnits}"`:""}>`)
						h.push(HTML.Format(building.rating[firstType]))
						h.push('</td>')

						let roundingFactor = building.rating[firstType+'-tile'] > 100 || building.rating[firstType+'-tile'] < -100 ? 1 : 100
						let tileValue = Math.round(building.rating[firstType+'-tile'] * roundingFactor) / roundingFactor
						h.push(`<td class="text-right${firstType==="units" ? " units":""} tilevalue" data-number="${tileValue}" ${firstType==="units" ? `data-original-title="${randomUnits}"`:""}>`)
						h.push(HTML.Format(tileValue))
						h.push('</td>')
					}
					// combined attack boosts
					else {
						// Calculate combined value for building value
						let firstValue = Math.round(building.rating[firstType]);
						let secondValue = Math.round(building.rating[secondType]);
						let combinedValue = (firstValue + secondValue);

						h.push(`<td class="text-right buildingvalue" data-number="${combinedValue}">`)
						h.push(HTML.Format(building.rating[firstType]+building.rating[secondType]))
						h.push('</td>')

						// Calculate combined value for tile value - simplified to avoid precision errors
						let firstTileValue = building.rating[firstType+'-tile'];
						let secondTileValue = building.rating[secondType+'-tile'];

						// Apply appropriate rounding based on value size
						let roundFirstTile = firstTileValue > 100 || firstTileValue < -100 ?
							Math.round(firstTileValue) : Math.round(firstTileValue * 100) / 100;

						let roundSecondTile = secondTileValue > 100 || secondTileValue < -100 ?
							Math.round(secondTileValue) : Math.round(secondTileValue * 100) / 100;

						let tileValue = Math.round((roundFirstTile + roundSecondTile) * 10) / 10;

						h.push(`<td class="text-right tilevalue" data-number="${tileValue}">`)
						h.push(HTML.Format(tileValue))
						h.push('</td>')
					}
				}

				h.push('<td class="no-sort items">'+randomItems+'</td>')
				h.push('</tr>')
			}

			h.push('</tbody>');
			h.push('<tfoot><tr class="highlighted-explained"><td colspan="'+(colNumber+3)+'">'+i18n('Boxes.ProductionsRating.HighlightsExplained')+'</td></tr></tfoot>');
			h.push('</table>');
				h.push('<div class="overlay"><a class="window-close closeMetaBuilding"></a>')
					h.push('<div class="content">')
						h.push('<input id="findMetaBuilding" placeholder="'+i18n('Boxes.ProductionsRating.FindSpecialBuilding')+'" value="">')
						h.push('<ul class="results"></ul>')
						h.push('<div class="btns">')
						h.push('<a class="btn selectMetaBuildings">'+i18n('Boxes.ProductionsRating.ToggleBuildingSelection')+'</a>')
						h.push('<a class="btn closeMetaBuilding btn-green">'+i18n('Boxes.ProductionsRating.AddBuildings')+'</a>')
						h.push('</div>')
					h.push('</div>')
				h.push('</div>')
			h.push('</div>');
		}
		else {
			h.push('Something went wrong');
		}

		/**
		 * Stores a display option of the rating box, mirrors it as body class
		 * and tells the other modules that the rating settings changed.
		 *
		 * @param {string} x - Key of the option in `Productions.efficiencySettings`.
		 */
		SaveSettings=(x)=>{
			Productions.efficiencySettings[x] = $('#'+x).is(':checked')
			if (x === "inventorybuildingscore")
				Productions.efficiencySettings[x] = parseFloat($('#'+x).val())/100
			localStorage.setItem("Productions.efficiencySettings",JSON.stringify(Productions.efficiencySettings))
			FoEproxy.triggerFoeHelperHandler('RatingSettingsUpdated');
			if (x === "inventorybuildingscore") return;

			if ($('#'+x).is(':checked')) {
				$("#ProductionsRatingBody").addClass(x);
			} else {
				$("#ProductionsRatingBody").removeClass(x);
			}
		}

		// remove open tooltips before the body is replaced, otherwise they stay behind orphaned
		$('.tooltip').remove();

		$('#ProductionsRatingBody').html(h.join('')).promise().done(function () {
			$('.TSinactive').removeClass('TSinactive');
			const refreshPresetSelect = () => {
				Productions.Rating.ensurePresets();
				$('#ratingPresetSelect').html(Productions.Rating.getPresetOptions());
			};
			$('#ratingPresetSelect li:not(.duplicate)').on('click', function () {
				const presetId = $(this).data('id');
				if (!presetId) return;
				Productions.Rating.setActivePreset(presetId);
				Productions.CalcRatingBody();
			});
			$('#ratingPresetDuplicate').on('click', () => {
				const preset = Productions.Rating.getActivePreset();
				if (!preset) return;
				const newId = Productions.Rating.createPreset(preset.data);
				Productions.Rating.setActivePreset(newId);
				Productions.Rating.savePresets();
				Productions.CalcRatingBody();
			});
			$('.ratingPresetDelete').on('click', () => {
				const preset = Productions.Rating.getActivePreset();
				if (!preset) return;
				if (!window.confirm(i18n('Boxes.ProductionsRating.PresetConfirmDelete'))) return;
				const activeId = Productions.Rating.Presets?.activePresetId;
				Productions.Rating.deletePreset(activeId);
				Productions.Rating.savePresets();
				Productions.Rating.load();
				Productions.CalcRatingBody();
			});
			$('#ratingPresetExport').on('click', () => {
				Productions.Rating.exportPresets();
			});
			$('#ratingPresetImport').on('click', () => {
				$('#ratingPresetImportFile').trigger('click');
			});
			$('#ratingPresetImportFile').on('change', function () {
				const file = this.files?.[0];
				this.value = '';
				Productions.Rating.importPresets(file);
			});

			$('#tilevalues, label[tilevalues]').on('click', function () {
				SaveSettings("tilevalues")
			});

			$('#showitems, label[showitems]').on('click', function () {
				SaveSettings("showitems")
			});

			$('#showhighlighted, label[showhighlighted]').on('click', function () {
				SaveSettings("showhighlighted")
			});

			$('#gBs, label[gBs]').on('click', function () {
				SaveSettings("gBs")
			});

			$('#showLimited, label[limited]').on('click', function () {
				SaveSettings("showLimited")
				// visibility of limited rows changes which chain stage is the highest visible one
				if (Productions.efficiencySettings.chainmax) Productions.CalcRatingBody();
			});

			$('#inventorybuildings, label[inventorybuildings]').on('click', function () {
				SaveSettings("inventorybuildings")
				if (Productions.efficiencySettings.chainmax) Productions.CalcRatingBody();
			});

			$('#chainmax').on('click', function () {
				SaveSettings("chainmax");
				Productions.CalcRatingBody();
			});

			$('#replacements').on('click', function () {
				SaveSettings("replacements");
			});

			$('#ratingOptionsBtn').on('click', function (e) {
				e.stopPropagation();
				$('#ratingOptions').toggleClass('open');
			});
			// close the options dropdown when clicking anywhere outside of it
			$(document).off('click.ratingOptions').on('click.ratingOptions', function (e) {
				if (!e.target.closest('#ratingOptions')) $('#ratingOptions').removeClass('open');
			});

			$('.show-all').on('click', async function () {
				const name = $(this).attr('data-name');

				if (!await BuildingMarker.showByName(name)) {
					Productions.ShowSearchOnMap(name);
				}
			});

			$('.ratinglist tr').on('click', function () {
				$(this).toggleClass('highlighted')
			});

			$('#addMetaBuilding').on('click',function (){
				$('#ProductionsRatingBody .overlay').show()
			})

			// closing "add building" screen
			$('.closeMetaBuilding').on('click',function () {
				$(this).parent('.overlay').hide()

				marked=[]
				$(".ratingtable .highlighted td:nth-child(2)").each((x,el)=>{
					marked.push(el.dataset.text)
				})
				search=new RegExp($('#efficiencyBuildingFilter').val(),"i")
				Productions.CalcRatingBody();
				setTimeout(()=>{
					$(".ratingtable td:nth-child(2)").each((x,el)=>{
						if (marked.includes(el.dataset.text)) {
							el.parentElement.classList.add("highlighted")
						}
					})
					$('#efficiencyBuildingFilter').val(search.source==="(?:)"?"":search.source)
					$('#efficiencyBuildingFilter').trigger("input")
				},500)
			})

			// checkbox states are rendered inline, only sync the body classes with the settings.
			// no trigger("click") here: the synthetic clicks re-entered CalcRatingBody endlessly
			// via the chainmax recalc in the showLimited/inventorybuildings handlers
			// they only belong to the result list: "only highlighted" would hide every row of the other views
			for (const key of ['tilevalues', 'showitems', 'showhighlighted', 'inventorybuildings', 'gBs', 'showLimited', 'chainmax', 'showallies', 'replacements']) {
				$('#ProductionsRatingBody').toggleClass(key, Productions.RatingCurrentTab === 'Results' && !!Productions.efficiencySettings[key]);
			}

			$('#findMetaBuilding').on('input', function () {
				let regEx=new RegExp($(this).val(),"i");
				filterMeta(regEx)
			});
			let filterMeta = (regEx) => {
				$('#ProductionsRatingBody .overlay .results').html("");

				let foundBuildings = Object.values(Productions.AdditionalSpecialBuildings).filter(x => regEx.test(x.filter)).sort((a,b)=>(((a.selected !== b.selected) ? (a.selected ? -2 : 2) : 0)+(a.name>b.name?1:-1)))

				for (building of foundBuildings) {
					$('#ProductionsRatingBody .overlay .results').append(`<li data-meta_id="${building.id}" data-era="${(era==="AllAge"?"":era)}" data-callback_tt="Tooltips.buildingTT" class="fh-tooltip${building.selected ? " selected":""}">${building.name}</li>`)
				}
			}
			filterMeta(/./)
			$('#ProductionsRatingBody .overlay .results').on("click","li",(e)=>{
				let id = e.target.dataset.meta_id
				Productions.AdditionalSpecialBuildings[id].selected =!Productions.AdditionalSpecialBuildings[id].selected
				e.target.classList.toggle("selected")
			})
			$('#ProductionsRatingBody .overlay .selectMetaBuildings').on("click",(e)=>{
				let li = $('#ProductionsRatingBody .overlay .results li');
				for (let item of li) {
					item.classList.toggle("selected");
					let id = item.dataset.meta_id;
					Productions.AdditionalSpecialBuildings[id].selected =!Productions.AdditionalSpecialBuildings[id].selected
				}
			})

			$('#ProductionsRatingSettings input[type=checkbox]').on('click', function () {
				let elem = $(this)
				let isChecked = elem.prop('checked')
				let type = elem.attr('id').replace('Enabled-','')

				elem.parent().children('input[type=number]').toggleClass('hidden')

				Productions.Rating.Data[type].active = isChecked
				Productions.calculateFSP(type,0)

				if (isChecked) {
					Productions.CalcRatingBody();
				}
				Productions.Rating.save()
			});

			$('#showallies, label[allies]').on('click', function () {
				SaveSettings("showallies");
				Productions.CalcRatingBody();
			});

			// settings: change any number
			$('#ProductionsRatingSettings input[type=number]').on('blur', function () {
				let elem = $(this);
				let type = elem.attr('id').replace('ProdPerTile-','');
				Productions.Rating.Data[type].perTile = parseFloat(elem.val()) || 0;
				Productions.calculateFSP(type,Productions.Rating.Data[type].perTile)
				Productions.Rating.save();
			});

			// result: search function
			$('#efficiencyBuildingFilter').on('input', e => {
				let filter = $('#efficiencyBuildingFilter').val();
				Productions.RatingSearchTerm = filter;
				let regEx;
				try {
					regEx = new RegExp(filter,"i");
				} catch (err) {
					// incomplete regex while typing (e.g. "(") — treat it as literal text
					regEx = new RegExp(filter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),"i");
				}

				$('.ratinglist tr td:nth-child(2)').each((x,y) => {
					let match = regEx.test($(y).text());
					if (filter !== "" && match) {
						y.parentElement.classList.add('highlighted2')
					} else {
						y.parentElement.classList.remove('highlighted2')
					}
					// hide rows that do not match the search term
					y.parentElement.classList.toggle('filtered-out', filter !== "" && !match);
				});
			});
			// settings: show FSP calculator
			$("#ShowFSPCalculator").on('click', e => {
				if ($("#FSPCalculator").length === 1) {
					$("#FSPCalculator").remove()
					return
				}
				h=`<div id="FSPCalculator" class="dark-bg p5"><h2>${i18n("Boxes.ProductionsRating.TitleFSPCalculator")}</h2><div class="cats flex-between my-5 p5">`
				for (let x of Productions.FSPqualifiedResources) {
					h+=`<div><span class="resicon ${x}"></span> <input type="number" step="1" min="0" max="1000000" class="${x} no-grow" value="${Productions.Rating.Data.fsp[x]||""}"></div>`
				}
				h+="</div>"
				$(h).insertAfter($("li.fsp")).promise().done(()=>{
					$("#FSPCalculator input").on('input', e => {
						type=e.target.classList[0]
						Productions.Rating.Data.fsp[type] = Number(e.target.value||0)||0
						Productions.calculateFSP()
					})
				})
			})

			$('#buildingsize').on('click', e => {
				e.stopPropagation();
				$('#buildingsize').toggleClass('active');
			});

			// result: building size filter
			$('#buildingsize li').on('click', e => {
				e.stopPropagation();
				let filter = parseInt(e.target.getAttribute('data-value'));
				e.target.classList.toggle('selected');

				if (Productions.RatingFilteredSizes.includes(filter)) {
					let index = Productions.RatingFilteredSizes.indexOf(filter);
					Productions.RatingFilteredSizes.splice(index, 1);
				}
				else {
					Productions.RatingFilteredSizes.push(filter);
				}
				Productions.RatingUpdateSizeLabel();

				$('.ratinglist tr').addClass('hidden');
				if (isNaN(parseInt(filter)) || Productions.RatingFilteredSizes.length === 0) {
					$('.ratinglist tr').removeClass('hidden');
					return;
				}
				$('.ratinglist tr').each((i,elem) => {
					let size = Array.from(elem.classList).find(x => x.includes('size'));
					if (size) {
						for (let filteredSize of Productions.RatingFilteredSizes) {
							if ("size"+filteredSize === size) {
								elem.classList.remove('hidden');
								return;
							}
						}
					}
				});
			});

			// change minimum score for inventory buildings
			$('#inventorybuildingscore').on('blur', e => {
				SaveSettings("inventorybuildingscore");
				Productions.CalcRatingBody();
			});

			$('#ProductionsRatingBody [data-original-title]').tooltip({container: "#game_body", html:true});

			$('.sortable-table').tableSorter();

			$('.reset-button').on('click', function () {
				if (window.confirm(i18n('Boxes.ProductionsRating.ConfirmReset'))) {
					Productions.Rating.resetActivePreset();
					Productions.Rating.save();
				}
			});

			helper.preloader.hide('#ProductionsRating');
			//$('#ProductionsRatingBody').fadeIn(501);

			Productions.RatingUpdateSizeLabel();

			if (Productions.RatingSearchTerm !== "") {
				$('#efficiencyBuildingFilter').trigger('input');
			}

			if (Productions.RatingFilteredSizes.length > 0) {
				$('.ratinglist tr').addClass('hidden');
				$('.ratinglist tr').each((i,elem) => {
					let size = Array.from(elem.classList).find(x => x.includes('size'));
					if (size) {
						for (let filteredSize of Productions.RatingFilteredSizes) {
							if ("size"+filteredSize === size) {
								elem.classList.remove('hidden');
								return;
							}
						}
					}
				});
			}
		});
    },


	/**
	 * Calculates and generates the HTML content for the efficiency rating settings tab.
	 *
	 * @returns {string} HTML string representing the rating settings.
	 */
	CalcRatingSettings: () => {
		let h = [];
		h.push('<div id="ProductionsRatingSettings">');
			h.push(Productions.RatingTabButtons(['Results']));
			Productions.Rating.ensurePresets();
			h.push('<div class="tabs rating-presets dark-bg">')
			h.push(`<ul id="ratingPresetSelect" class="no-grow horizontal dark-bg clickable">
				${Productions.Rating.getPresetOptions()}
				</ul>`)
			h.push('</div>')
			h.push('<input type="file" id="ratingPresetImportFile" accept="application/json" style="display:none" />')
			h.push('<ul class="foe-table">')

			h.push('<li class="dark-bg">')
			h.push('<span>' + i18n('Boxes.ProductionsRating.Enabled') + '</span>')
			h.push('<span></span><span></span>')
			h.push('<span class="text-right">' + i18n('Boxes.ProductionsRating.ProdPerTile') + '</span>')
			h.push('</li>')

			for (let type of Productions.Rating.Types) {
				if (type === "guild_raids_action_points_collection")
					h.push(`<li class="heading">${i18n('Boxes.General.Quantum_Incursion')}</li>`)
				else if (type === "units")
					h.push(`<li class="heading">${i18n('General.Battle')}</li>`)
				h.push('<li class="'+type+'">')
				let activeSetting = (Productions.Rating.Data[type]?.perTile !== null && Productions.Rating.Data[type]?.active !== false)
				h.push('<input id="Enabled-' + type + '" class="no-grow enabled game-cursor" ' + (activeSetting ? 'checked' : '') + ' type="checkbox">')
				h.push('<span class="no-grow resicon ' + type + '"></span>')
				h.push('<label for="Enabled-'+type+'">' + Productions.GetTypeName(type) + '</label>')
				if (type === "fsp") h.push(`<span id="ShowFSPCalculator" class="clickable" data-original-title="${i18n("Boxes.ProductionsRating.ShowFSPCalculator")}">🧮</span>`)
				h.push('<input type="number" id="ProdPerTile-' + type + '" step="0.01" min="0" max="1000000" class="no-grow fh-tooltip '+(Productions.Rating.Data[type]?.active ? '': 'hidden')+'" value="' + (Productions.Rating.Data[type]?.perTile||0) + '", data-callback_tt="Productions.efficiencyTT", data-type="'+type+'-tile">')
				h.push('</li>');
			}

			h.push(`<li class="text-right">
				<div class="btn-group" style="justify-content:end;">
				<button class="reset-button btn" data-value="Results">${i18n('Boxes.ProductionsRating.Reset')}</button>
				<button id="ratingPresetDuplicate" class="btn duplicate clickable">${i18n('Boxes.ProductionsRating.PresetDuplicate')}</button>
				<button class="btn btn-delete icon ratingPresetDelete"></button>
				</li>`);
			h.push('</ul>');
			h.push('<div class="content">');
				h.push('<a class="toggle-tab btn btn-green" data-value="Results">' + i18n('Boxes.ProductionsRating.Results') + '</a>');
				h.push('<p>'+i18n('Boxes.ProductionsRating.Explainer')+'</p>')
				h.push('<p>'+i18n('Boxes.ProductionsRating.Disclaimer')+'</p>')
				h.push('<div class="btn-group">')
				h.push(`<button class="btn" id="ratingPresetExport">${i18n('Boxes.ProductionsRating.PresetExport')}</button>`)
				h.push(`<button class="btn" id="ratingPresetImport">${i18n('Boxes.ProductionsRating.PresetImport')}</button>`)
				h.push('</div>')
			h.push('</div>')
		h.push('</div>')

		return h.join('');
	},


	/**
	 * Filters and prepares buildings for rating, excluding certain types like wishing wells.
	 *
	 * @param {Array} uniqueBuildings - List of unique buildings to rate.
	 * @param {boolean} [additional=false] - If true, treats buildings as additional/manually added.
	 * @param {string} [era=null] - The era to use for additional buildings.
	 * @returns {Array} Array of buildings prepared for rating.
	 */
	rateBuildings: (uniqueBuildings,additional=false,era=null) => {
		let ratedBuildings = [];
		if (additional) {
			uniqueBuildings = uniqueBuildings.map(x=>CityBuildings.createBuilding(x,era||CurrentEra));
		}
		for (const building of uniqueBuildings) {
			// do not include wishingwell type buildings
			if (building.entityId.includes("L_AllAge_EasterBonus1") || building.entityId.includes("L_AllAge_Expedition16") || building.entityId.includes("L_AllAge_ShahBonus17") || (building.isSpecial === undefined && building.type !== "greatbuilding"))
				continue;
			let ratedBuilding = building;
			if (additional) ratedBuilding.highlight = true;
			ratedBuildings.push(ratedBuilding);
		}
		return ratedBuildings;
	},


	/**
	 * Calculates the efficiency score for a single building based on the current rating configuration.
	 *
	 * @param {Object} building - The building object to rate.
	 * @returns {Object} Score object containing total score and individual scores per production type.
	 */
	rateBuilding: (building) => {
		if (!Productions.Rating.Data) Productions.Rating.load();
		let size = building.size.width * building.size.length;
		size += ((building.size.width === 1 || building.size.length === 1) ? building.needsStreet * 0.5 : building.needsStreet);

		let score = {totalScore:0};

		for (const type of Object.keys(Productions.Rating.Data)) {
			if (Productions.Rating.Data[type].active) {
				let desiredValuePerTile = parseFloat(Productions.Rating.Data[type].perTile) || 0;
				if (desiredValuePerTile !== null && !isNaN(desiredValuePerTile)) {
					let typeValue = Productions.getRatingValueForType(building, type) || 0; // production amount
					let valuePerTile = typeValue / size;

					if (valuePerTile !== 0 && desiredValuePerTile !== 0)
						score.totalScore += (valuePerTile / desiredValuePerTile);

					score[type] = ( Math.round( typeValue * 100 ) / 100 ) || 0;
					score[type+'-tile'] = valuePerTile || 0;
				}
			}
		}
		return score;
	},


	/**
	 * Retrieves the production value for a specific type from a building, considering boosts and set/chain bonuses.
	 *
	 * @param {Object} building - The building object.
	 * @param {string} type - The production type to retrieve the value for.
	 * @returns {number} The production value.
	 */
	getRatingValueForType: (building, type) => {
		if (type === "happiness")
			return building.happiness;
		else if (type === "population")
			return building.population;
		else if (type.includes('att') || type.includes('def')) {
			if (building.boosts === undefined) return 0;

			let bsum = 0;
			for (const boost of building.boosts) {

				let feature = type.split('-')[1];
				if (feature !== boost.feature) continue;

				let bType = boost.type.find(x => x === type.split('-')[0]);
				if (bType === undefined) continue;

				if (boost.needsLink && building.setBuilding !== undefined) {
					if (boost.requiredLinks > (building.setBuilding.uniqueAdjacentCount || 0)) continue;
				}

				// multiplier boost of the prestige rework: rated by the percent it adds on top of the additive city boosts
				if (boost.isMultiplier) {
					bsum += Boosts.AdditiveSum(bType, feature) * boost.value / 100;
					continue;
				}

				bsum += boost.value;
			}
			return bsum;
		}
		else if (type === "forge_points_production" || type === "goods_production" || type === "coin_production" || type === "supply_production") {
			// collection boosts (FP, goods, coins, supplies); summed, as a building
			// can carry several sources (base boost + set/chain bonuses)
			if (building.boosts === undefined) return 0;
			let bsum = 0;
			for (const boost of building.boosts) {
				if (boost.needsLink && building.setBuilding !== undefined) {
					if (boost.requiredLinks > (building.setBuilding.uniqueAdjacentCount || 0)) continue;
				}
				if (boost.type.includes(type)) bsum += boost.value;
			}
			return bsum;
		}
		else if (type === "strategy_points" || type === "medals" || type === "premium" || type === "money" || type === "supplies" || type === "units" || type === "clan_goods")
			return Productions.getBuildingProductionByCategory(false, building, type).amount

		else if (type.includes("goods") && !type.includes("guild_raids_")) {
			// boosted like FP, coins and supplies, so the values match the game
			let allGoods = CityBuildings.getBuildingGoodsByEra(false, building, true);
			let era = (ActiveMap === "OtherPlayer" ? CityMap.OtherPlayer.eraName : CurrentEra)

			if (allGoods !== undefined) {
				let prevEra = Technologies.InnoEras[era]-1;
				let currEra = Technologies.InnoEras[era];
				let nextEra = Technologies.InnoEras[era]+1;

				if (type === "goods-previous") {
					if (allGoods.eras[prevEra])
						return allGoods.eras[prevEra];
				}
				if (type === "goods-current") {
					if (allGoods.eras[currEra])
						return allGoods.eras[currEra];
				}
				if (type === "goods-next") {
					if (allGoods.eras[nextEra])
						return allGoods.eras[nextEra];
				}
				// goods of all eras before the previous one (e.g. for great buildings of older eras)
				if (type === "goods-older") {
					return Object.entries(allGoods.eras)
						.filter(([eraId]) => Number(eraId) < prevEra)
						.reduce((sum, [, amount]) => sum + amount, 0);
				}
			}
		}
		else if (type === "fsp") {
			let fsp = 0
			if (building.production) {
				let possibleProductions = building.production.filter(x => x.type === "genericReward").concat(building.production.filter(x => x.type === "random"))
				let multiplier = 1
				for (let production of possibleProductions) {
					if (production.type === "genericReward") {
						if (!production.resources.id.includes('rush_event_buildings_instant')) continue

						if (production.resources.subType === 'rush_event_buildings_instant')
							multiplier = 30 // 30, because 30 fragments are needed for one item
						fsp = production.resources.amount * multiplier
					}
					else if (production.type === "random") {
						let hasFsp = production.resources.filter(x => x.id?.includes('rush_event_buildings_instant'))
						if (hasFsp.length === 0) continue

						if (hasFsp[0].subType === "instant_finish_building")
							multiplier = 30 // 30, because 30 fragments are needed for one item
						fsp = hasFsp[0].amount * hasFsp[0].dropChance * multiplier
					}
				}
			}
			return fsp
		}
		else if (type.includes("guild_raids_") && !type.includes("att") && !type.includes("def")) {
			if (building.boosts !== undefined) {
				let qi_resources = 0;
				for (const boost of building.boosts) {
					let bType = boost.type.find(x => x === type);
					if (bType !== undefined) {
						qi_resources += boost.value;
					}
				}
				return qi_resources;
			}
		}
		else
			return 0
	},


	/**
	 * Checks whether the rating box leaves a building out: streets, military
	 * buildings, hubs and entities off the grid are never rated.
	 *
	 * @param {?Object} building - The processed building.
	 * @returns {boolean}
	 */
	RatingSkips: (building) => building === undefined || building.type === 'street' || building.type === 'military' || building.id >= 2000000000 || building.type.includes('hub'),


	/**
	 * Buttons in the top right corner that switch to the other views of the rating box.
	 *
	 * @param {string[]} tabs - Views to offer ('Results', 'GBLevels' or 'Settings'), the first one ends up rightmost.
	 * @returns {string} HTML string.
	 */
	RatingTabButtons: (tabs) => tabs.map((tab, index) =>
		`<a${index === 0 ? ' id="RatingsResults"' : ''} class="toggle-tab rating-tab btn btn-slim" data-value="${tab}">${i18n('Boxes.ProductionsRating.' + tab)}</a>`
	).join(''),


	/**
	 * Checks whether the great building level view has something to show: the own
	 * city is rated and the game data lists the bonuses of the great buildings per level.
	 *
	 * @returns {boolean}
	 */
	RatingHasGBLevels: () => ActiveMap !== 'OtherPlayer' && GreatBuildings.HasReworkData(),


	/**
	 * Average score per tile of the rated buildings standing in the city, weighted by
	 * their area - the reference of the colour scale in the great building level view.
	 * Linked chains count once with the area of the whole chain, like in the result list.
	 *
	 * @returns {number} Score as the result list shows it (100 meets the targets of the settings).
	 */
	RatingCityAverage: () => {
		const rated = Productions.rateBuildings(Productions.BuildingsAll.filter(building => !Productions.RatingSkips(building) && !building.isInInventory));
		let area = 0,
			sum = 0;

		for (const building of rated) {
			const tiles = building.size.width * building.size.length;

			area += tiles;
			sum += building.rating.totalScore * 100 * tiles;
		}

		return (area > 0 ? sum / area : 0);
	},


	/**
	 * Colour step of a score on the traffic light scale of the efficiency heatmap:
	 * -3 (far below the reference, red) to 3 (far above it, green).
	 *
	 * @param {number} score - Score to colour.
	 * @param {number} reference - Score that counts as average.
	 * @returns {number}
	 */
	RatingStep: (score, reference) => {
		const deviation = (reference ? (score - reference) / Math.abs(reference) : Math.sign(score));

		return CityMap.EfficiencyMap.Steps.filter(limit => deviation >= limit).length - 3;
	},


	/**
	 * Product of a great building production bonus in the format of the city state, for
	 * bonuses the building does not produce at the moment. Only for bonuses whose product
	 * is certain (all checked against running productions): plain resources carry the bonus
	 * value under their own name, guild goods pay it for every good of the current era,
	 * units come as an amount.
	 *
	 * @param {string} type - Bonus type, e.g. 'strategy_points'.
	 * @param {number} value - Bonus value.
	 * @returns {?Object} The product, null when its format is not known.
	 */
	RatingGBProduct: (type, value) => {
		if (['strategy_points', 'money', 'supplies', 'medals'].includes(type)) {
			return { name: type, product: { resources: { [type]: value } } };
		}
		if (type === 'clan_goods') {
			return { name: type, goods: GoodsList.filter(good => good.era === CurrentEra).map(good => ({ good_id: good.id, value: value })) };
		}
		if (type === 'penal_unit') {
			return { name: type, amount: value };
		}

		return null;
	},


	/**
	 * Copy of a placed great building as it would be on another level, to send it
	 * through the same rating as the real one. The bonuses take the values the metadata
	 * lists for the level (it only lists a few level breakpoints), the running productions
	 * are scaled with their bonus - the game names every product after its bonus and
	 * derives all its amounts from the bonus value. Production bonuses the building
	 * does not produce yet only count where their product is certain (see RatingGBProduct).
	 *
	 * @param {Object} placed - The placed city entity.
	 * @param {Object} meta - City entity metadata of the great building.
	 * @param {number} level - Level breakpoint of the metadata.
	 * @param {?Object} [only=null] - Metadata bonus the copy is limited to, null for all bonuses.
	 * @returns {{entity: Object, missing: Object[]}} The copy and the production bonuses it lacks.
	 */
	RatingGBAtLevel: (placed, meta, level, only = null) => {
		const current = placed.state?.current_product,
			running = (current?.products || (current ? [current] : [])),
			live = MainParser.GetGBBonuses(placed),
			bonuses = [],
			products = [],
			missing = [];

		for (const bonus of meta.bonuses.flatMap(tier => tier.bonuses || [])) {
			const value = bonus.valuesMap?.[level]?.value;
			if ((only && bonus !== only) || !(value > 0)) continue;

			bonuses.push({
				type: bonus.type,
				value: value,
				amount: bonus.valuesMap[level].amount,
				bonusCategory: bonus.bonusCategory,
				targetedFeature: bonus.targetedFeature || 'all',
				isBonusMultiplier: !!bonus.isBonusMultiplier,
			});
			if (bonus.bonusCategory?.value !== 'productionBonus') continue;

			const template = running.find(product => product.name === bonus.type),
				now = live.find(entry => entry.type === bonus.type && entry.bonusCategory?.value === 'productionBonus')?.value;
			let product;

			if (template && now > 0) {
				const scale = amount => Math.round(parseFloat(amount) * value / now);

				product = JSON.parse(JSON.stringify(template));
				for (const resources of [product.product?.resources, product.guildProduct?.resources]) {
					for (const id of Object.keys(resources || {})) resources[id] = scale(resources[id]);
				}
				(product.goods || []).forEach(good => good.value = scale(good.value));
				for (const key of ['amount', 'clan_power']) {
					if (product[key] !== undefined) product[key] = scale(product[key]);
				}
			}
			else {
				product = Productions.RatingGBProduct(bonus.type, value);
			}

			if (product) products.push(product);
			else missing.push(bonus);
		}

		const state = { ...placed.state, current_product: { products: products } };
		// a building that stands idle would drop the productions again
		if (products.length > 0 && CityBuildings.setState(placed) === 'idle') state.__class__ = 'ProducingState';

		return { entity: { ...placed, level: level, bonuses: bonuses, state: state }, missing: missing };
	},


	/**
	 * Tells how the rating treats one bonus of a great building: it counts with the
	 * current settings ('rated'), its rating value is switched off ('off'), the rating
	 * has no value for it ('none'), or it is a production whose product is not known as
	 * long as the building does not produce it ('unknown').
	 *
	 * @param {Object} placed - The placed city entity.
	 * @param {Object} meta - City entity metadata of the great building.
	 * @param {Object} bonus - Metadata bonus to check.
	 * @param {string} era - Era name the building is rated in.
	 * @returns {string}
	 */
	RatingGBBonusState: (placed, meta, bonus, era) => {
		const data = Productions.Rating.Data,
			level = Math.max(...Object.keys(bonus.valuesMap).map(Number)),
			{ entity, missing } = Productions.RatingGBAtLevel(placed, meta, level, bonus);

		if (missing.length > 0) return 'unknown';

		// only the bonus itself counts: no ally, and a multiplier is probed as a plain
		// boost, because its value depends on the other boosts of the city
		entity.id = 0;
		entity.bonuses.forEach(entry => entry.isBonusMultiplier = false);

		const probe = CityBuildings.createBuilding(meta, era, entity, false),
			types = Object.keys(data).filter(type => Productions.getRatingValueForType(probe, type));

		if (types.length === 0) return 'none';

		return (types.some(type => data[type].active && parseFloat(data[type].perTile) > 0) ? 'rated' : 'off');
	},


	/**
	 * Rates the great buildings of the own city on the level breakpoints of the metadata
	 * with the settings and the formula of the result list, and collects the bonuses
	 * that do not count towards the score.
	 *
	 * @returns {{building: Object, level: number, breakpoints: number[], levels: Object<number, {rating: Object, missing: Object[]}>, unrated: {bonus: Object, state: string}[]}[]}
	 */
	RatingGBLevelRows: () => {
		const withAllies = Productions.efficiencySettings.showallies,
			rows = [];

		for (const building of Productions.ratedBuildings) {
			if (building.type !== 'greatbuilding' || building.isInInventory || building.highlight) continue;

			const placed = MainParser.CityMapData[building.id],
				meta = MainParser.CityEntities[building.entityId],
				bonuses = (meta?.bonuses || []).flatMap(tier => tier.bonuses || []);
			if (!placed || bonuses.length === 0) continue;

			// level 1 is behind every placed building
			const breakpoints = [...new Set(bonuses.flatMap(bonus => Object.keys(bonus.valuesMap || {}).map(Number)))]
				.filter(level => level > 1)
				.sort((a, b) => a - b);
			const levels = {};

			for (const level of breakpoints) {
				const { entity, missing } = Productions.RatingGBAtLevel(placed, meta, level);

				levels[level] = { rating: CityBuildings.createBuilding(meta, building.eraName, entity, withAllies).rating, missing: missing };
			}

			rows.push({
				building: building,
				level: placed.level || 0,
				breakpoints: breakpoints,
				levels: levels,
				unrated: bonuses
					.map(bonus => ({ bonus: bonus, state: Productions.RatingGBBonusState(placed, meta, bonus, building.eraName) }))
					.filter(entry => entry.state !== 'rated'),
			});
		}

		return rows;
	},


	/**
	 * Display name of a great building bonus with its feature and multiplier suffix.
	 *
	 * @param {Object} bonus - Metadata bonus.
	 * @returns {string}
	 */
	RatingGBBonusName: (bonus) => GreatBuildings.BonusLabel(GreatBuildings.BonusKey(bonus)),


	/**
	 * Builds the great building level view: one row per great building of the own city
	 * with its score now and on the level breakpoints of the game data, coloured against
	 * the average of the city, plus the bonuses the score does not contain.
	 *
	 * @returns {string} HTML string.
	 */
	CalcRatingGBLevels: () => {
		const rows = (Productions.RatingHasGBLevels() ? Productions.RatingGBLevelRows() : []),
			h = [];

		Productions.RatingGBLevelData = Object.fromEntries(rows.map(row => [row.building.id, row]));

		h.push('<div class="ratingtable gb-levels">');
		h.push(Productions.RatingTabButtons(['Settings', 'Results']));

		if (rows.length === 0) {
			h.push(`<p class="gbl-empty">${i18n('Boxes.ProductionsRating.GBLevelsNoData')}</p></div>`);
			return h.join('');
		}

		rows.sort((a, b) => b.building.rating.totalScore - a.building.rating.totalScore);

		// buildings without a gold tier end on level 200, which shares the column of level 201
		const columnOf = level => (level === 200 ? 201 : level),
			columns = [...new Set(rows.flatMap(row => row.breakpoints.map(columnOf)))].sort((a, b) => a - b),
			columnName = column => [...new Set(rows.flatMap(row => row.breakpoints.filter(level => columnOf(level) === column)))].sort((a, b) => a - b).join('/'),
			average = Productions.RatingCityAverage(),
			number = value => (Math.round(value) || 0).toLocaleString(i18n('Local')),
			gbIcon = '<img class="gb-icon" alt="" src="' + srcLinks.get('/shared/gui/constructionmenu/icon_greatbuilding.png', true) + '" /> ';

		/**
		 * Score of a row as coloured cell with the breakdown as tooltip.
		 *
		 * @param {Object} row - Row of RatingGBLevelRows.
		 * @param {string|number} level - Level breakpoint or 'now' for the real building.
		 * @returns {string} HTML string.
		 */
		const scoreCell = (row, level) => {
			const step = row.levels[level],
				score = Math.round((step ? step.rating : row.building.rating).totalScore * 100),
				reached = (step !== undefined && level <= row.level);

			return `<td class="text-center${level === 'now' ? ' gbl-now' : ''}${reached ? ' gbl-reached' : ''}${score === 0 ? ' gbl-zero' : ''}" data-number="${score}">` +
				`<span class="gbl-score fh-tooltip" data-step="${Productions.RatingStep(score, average)}" data-callback_tt="Productions.RatingGBLevelTT" data-gb="${row.building.id}" data-level="${level}">` +
				`${score}${step?.missing.length > 0 ? '<sup>+</sup>' : ''}</span></td>`;
		};

		// colour scale around the city average, like the heatmap of the city overview
		const limit = deviation => number(average + Math.abs(average) * deviation),
			steps = CityMap.EfficiencyMap.Steps;

		h.push('<table class="foe-table sortable-table TSinactive exportable">');
		h.push('<thead class="sticky">');
		h.push(`<tr class="settings"><th colspan="${columns.length + 4}"><div class="options gbl-legend">`);
		h.push(`<span>&lt; ${limit(steps[0])}</span>`);
		h.push(`<span class="gbl-scale">${[-3, -2, -1, 0, 1, 2, 3].map(step => `<span data-step="${step}"></span>`).join('')}</span>`);
		h.push(`<span>&ge; ${limit(steps[steps.length - 1])}</span>`);
		h.push(`<span class="gbl-average">${i18n('Boxes.CityMap.EfficiencyMapAverage')}: ${number(average)}</span>`);
		h.push('</div></th></tr>');
		h.push('<tr class="sorter-header exportheader">');
		h.push(`<th data-type="gblevellist" class="is-number descending text-center" data-export="${i18n('Boxes.ProductionsRating.GBLevelsNow')}">${i18n('Boxes.ProductionsRating.GBLevelsNow')}</th>`);
		h.push(`<th data-type="gblevellist" data-export="${i18n('Boxes.ProductionsRating.BuildingName')}">${i18n('Boxes.ProductionsRating.BuildingName')}</th>`);
		h.push(`<th data-type="gblevellist" class="is-number text-center" data-export="${i18n('General.Level')}">${i18n('General.Level')}</th>`);
		for (const column of columns) {
			const name = i18n('General.Level') + ' ' + columnName(column);

			h.push(`<th data-type="gblevellist" class="is-number text-center" data-export="${name}">${name}</th>`);
		}
		h.push(`<th class="no-sort" data-original-title="${HTML.i18nTooltip(i18n('Boxes.ProductionsRating.GBLevelsUnratedTT'))}">${i18n('Boxes.ProductionsRating.GBLevelsUnrated')}</th>`);
		h.push('</tr></thead>');
		h.push('<tbody class="gblevellist">');

		for (const row of rows) {
			const building = row.building;

			h.push(`<tr ${HTML.ExportRow({ Building_ID: building.entityId })}>`);
			h.push(scoreCell(row, 'now'));
			h.push(`<td exportvalue="${HTML.i18nTooltip(building.name)}" data-text="${helper.str.cleanup(building.name)}">` +
				`<span class="show-all" data-original-title="${i18n('Boxes.General.ShowOnMap')}" data-name="${HTML.i18nTooltip(building.name)}"><img class="game-cursor" alt="" src="${extUrl}css/images/hud/open-eye.png"></span>` +
				gbIcon +
				`<span data-meta_id="${building.entityId}" data-eff="${building.rating.totalScore * 100}" data-era="${building.eraName === 'AllAge' ? '' : building.eraName}" data-callback_tt="Tooltips.buildingTT" class="fh-tooltip">${building.name}</span></td>`);
			h.push(`<td class="text-center" data-number="${row.level}">${row.level}</td>`);

			for (const column of columns) {
				const level = row.breakpoints.find(entry => columnOf(entry) === column);

				if (level === undefined) {
					// the building ends below this level
					h.push(`<td class="text-center gbl-none" data-number="-1" exportvalue=""><span data-original-title="${HTML.i18nTooltip(HTML.i18nReplacer(i18n('Boxes.ProductionsRating.GBLevelsMaxLevel'), { level: Math.max(...row.breakpoints) }))}">&ndash;</span></td>`);
					continue;
				}
				h.push(scoreCell(row, level));
			}

			h.push('<td class="gbl-unrated">' + row.unrated.map(entry => {
				const name = Productions.RatingGBBonusName(entry.bonus),
					title = HTML.i18nReplacer(i18n('Boxes.ProductionsRating.GBLevelsUnrated' + entry.state[0].toUpperCase() + entry.state.slice(1)), { bonus: name }),
					icon = GBBonuses.TypeIcon(entry.bonus.type, entry.bonus.targetedFeature, entry.bonus.isBonusMultiplier) || `<em>${name}</em>`;

				return `<span class="${entry.state}" data-original-title="${HTML.i18nTooltip(title)}">${icon}</span>`;
			}).join('') + '</td>');
			h.push('</tr>');
		}

		h.push('</tbody>');
		h.push(`<tfoot><tr><td colspan="${columns.length + 4}">${i18n('Boxes.ProductionsRating.GBLevelsExplainer')}</td></tr></tfoot>`);
		h.push('</table></div>');

		return h.join('');
	},


	/**
	 * Tooltip callback of a score in the great building level view: the rated values
	 * of the level with the points each one adds, and the gain over the current level.
	 *
	 * @param {Event} e - Pointer event whose currentTarget carries data-gb and data-level.
	 * @returns {string|undefined} Tooltip HTML.
	 */
	RatingGBLevelTT: (e) => {
		const { gb, level } = e?.currentTarget?.dataset || {},
			row = Productions.RatingGBLevelData[gb];
		if (!row) return;

		const data = Productions.Rating.Data,
			step = row.levels[level],
			rating = (step ? step.rating : row.building.rating),
			score = Math.round(rating.totalScore * 100),
			gain = score - Math.round(row.building.rating.totalScore * 100);

		let tt = `<div class="gbl-tt"><h2>${row.building.name} &ndash; ${i18n('General.Level')} ${step ? level : row.level}</h2><table class="foe-table">`;

		tt += `<tr><th></th><th class="text-right">${i18n('Boxes.Productions.Headings.amount')}</th><th class="text-right">${i18n('Boxes.ProductionsRating.Score')}</th></tr>`;
		for (const type of Productions.Rating.Types) {
			const perTile = parseFloat(data[type].perTile);
			if (!data[type].active || !(perTile > 0) || !rating[type]) continue;

			tt += `<tr><td>${Productions.GetTypeName(type)}</td><td class="text-right">${HTML.Format(rating[type])}</td><td class="text-right">${Math.round(rating[type + '-tile'] / perTile * 100)}</td></tr>`;
		}
		tt += `<tr class="gbl-sum"><td colspan="2">${i18n('Boxes.ProductionsRating.Score')}</td><td class="text-right">${score}</td></tr>`;
		if (step && level > row.level) {
			tt += `<tr><td colspan="2">${i18n('Boxes.ProductionsRating.GBLevelsGain')}</td><td class="text-right ${gain >= 0 ? 'gain' : 'loss'}">${gain >= 0 ? '+' : ''}${gain}</td></tr>`;
		}
		tt += '</table>';

		if (step?.missing.length > 0) {
			tt += `<p>${HTML.i18nReplacer(i18n('Boxes.ProductionsRating.GBLevelsMissing'), { bonus: step.missing.map(Productions.RatingGBBonusName).join(', ') })}</p>`;
		}

		return tt + '</div>';
	},


	/**
	 * Displays the settings for the efficiency rating box.
	 */
	RSettings: () => {
		$('#ProductionsRatingSettingsBox').html(HTML.ExportButtons('.ratingtable table', 'EfficiencyRating'));
	},
});

// Rebuild the rating when the city or the inventory changes. A shared debounce
// collapses event bursts (e.g. placing several buildings in a row) into a
// single full recalculation instead of one per event.
{
	let ratingRefreshTimer = null;
	const queueRatingRefresh = () => {
		if ($('#ProductionsRating').length === 0) return;
		clearTimeout(ratingRefreshTimer);
		ratingRefreshTimer = setTimeout(() => Productions.CalcRatingBody(), 250);
	};

	FoEproxy.addHandler('CityMapService', 'placeBuilding', queueRatingRefresh);
	FoEproxy.addHandler('CityMapService', 'removeBuilding', queueRatingRefresh);
	FoEproxy.addHandler('InventoryService', 'updateItem', queueRatingRefresh);
	FoEproxy.addHandler('InventoryService', 'useItem', queueRatingRefresh);
}
