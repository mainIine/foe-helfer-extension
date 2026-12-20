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

// collections, moves etc.: keep an open box in sync with the city
FoEproxy.addFoeHelperHandler('CityMapUpdated', () => {
	if ($('#Productions').length === 0) return

	clearTimeout(Productions.RefreshTimer)
	Productions.RefreshTimer = setTimeout(Productions.Refresh, 1500)
})


let Productions = {

	CombinedCityMapData: {},
	BuildingsAll: [],
	BuildingsProducts: [],
	BuildingsProductsGroups: [],
	ShowDaily: false,
	ActiveTab: 1,
	ViewState: {},
	ShownType: null,
	RefreshTimer: null,

	Tabs: [],
	TabsContent: [],

	Types: [
		'strategy_points',			// Forge Points
		'forge_points_production', 	// FP Boost
		'goods',					// Regular goods
		'goods_production',			// Goods Boost
		'special_goods', 			// *special* goods
		'special_goods_production',	// Special goods Boost
		'items',					// Fragments, blueprints, boosts etc
		'money',					// Coins
		'coin_production', 			// Coin Boost
		'supplies',
		'supply_production', 		// Supply Boost
		'medals',
		'premium',					// Diamonds
		'population',
		'happiness',
		'units',
		'att_boost_attacker',
		'def_boost_attacker',
		'att_boost_defender',
		'def_boost_defender',
		'clan_goods',
		'guild_goods_production',	// Guild goods Boost
		'guild_raids'
	],
	FSPqualifiedResources: ["strategy_points","clan_goods","goods-previous","goods-current","goods-next"],

	// production types with a boost view: a button in the table head opens the hidden tab of the boost type
	BoostViews: {
		strategy_points: 'forge_points_production',
		goods: 'goods_production',
		special_goods: 'special_goods_production',
		money: 'coin_production',
		supplies: 'supply_production',
		clan_goods: 'guild_goods_production'
	},
	// boost types listed by source, with a switch between them: boost type => i18n key of the boosted production
	SourceBoosts: {
		goods_production: 'Boxes.Productions.Headings.goods',
		special_goods_production: 'Boxes.GBBonuses.Type.special_goods',
		guild_goods_production: 'Boxes.Productions.GuildGoods'
	},
	// boost origins that reuse an existing translation, all others: Boxes.Productions.BoostSource.<origin>
	BoostOrigins: {
		building: 'Boxes.BlueGalaxy.Building',
		building_set_adjacency: 'Boxes.BlueGalaxy.Building',
		building_chain_links: 'Boxes.BlueGalaxy.Building',
		greatBuilding: 'General.GB',
		ally: 'Boxes.AllyList.Ally',
		castle_system: 'Boxes.Castle.Title'
	},

	HappinessBoost: 0,
	PopulationSum: 0,
	HappinessSum: 0,
	Boosts: [],

	Buildings: [
		'greatbuilding',
		'production',
		'random_production',
		'residential',
		'decoration',
		'street',
		'goods',
		'culture',
		'main_building',
		'off_grid',
		'generic_building'
	],


	fragmentsSet: new Set(),


	/**
	 * Initializes the Productions module, sets up building data, and toggles the box.
	 */
	init: () => {
		if (ActiveMap === 'OtherPlayer') return

		Productions.ViewState = {}
		Productions.ReadData()
		Productions.showBox()
	},


	/**
	 * Re-renders the open box with the current city data, e.g. after a collection:
	 * the current productions and timers would stay stale otherwise. Keeps the active tab and view,
	 * the search terms, the list/group view, the sort order and the scroll position.
	 */
	Refresh: () => {
		if ($('#Productions').length === 0 || ActiveMap === 'OtherPlayer') return

		Productions.ReadData()

		const $tabs = $('#Productions .production-tabs > ul > li')
		Productions.ActiveTab = Math.max(1, $tabs.index($tabs.filter('.active')) + 1)
		Productions.CaptureViewState()
		Productions.CalcBody()
	},


	/**
	 * Remembers the search terms, the list/group view and the sort order of every rendered tab
	 * as well as the shown view and the scroll position, so a re-render does not reset them.
	 */
	CaptureViewState: () => {
		const state = { tabs: {}, shownType: Productions.ShownType, scrollTop: $('#Productions #ProductionsBody').scrollTop() || 0 }

		$('#Productions #ProductionsBody .content').each(function () {
			const $tables = $(this).children('table.sortable-table')
			if ($tables.length === 0) return

			state.tabs[this.id] = {
				filters: $(this).find('input.filterCurrentList').map(function () { return $(this).val() }).get(),
				activeTable: $tables.index($tables.filter('.active')),
				// only columns the user sorted, the pre-marked default headers are left alone
				sorts: $tables.get().map(table => {
					const column = $(table).data('sortedColumn')
					if (column === undefined) return null

					const $th = $(table).find('tr.sorter-header').first().children('th').eq(column)
					if (!($th.hasClass('ascending') || $th.hasClass('descending'))) return null

					return { column: column, ascending: $th.hasClass('ascending') }
				})
			}
		})

		Productions.ViewState = state
	},


	/**
	 * Re-applies the remembered search terms, list/group view and sort order to a freshly rendered tab.
	 *
	 * @param {string} type Production type (= id of the tab content)
	 */
	RestoreViewState: (type) => {
		const tabState = Productions.ViewState?.tabs?.[type]
		if (!tabState) return

		delete Productions.ViewState.tabs[type]

		const $content = $('#Productions #' + type),
			$tables = $content.children('table.sortable-table')

		if (tabState.activeTable > -1 && tabState.activeTable < $tables.length) {
			$tables.removeClass('active').css('display', '')
			$tables.eq(tabState.activeTable).addClass('active')
		}

		// replay the sort with a click on the header; table-sorter derives the direction from the header class
		;(tabState.sorts || []).forEach((sort, i) => {
			if (!sort || i >= $tables.length) return

			const $th = $tables.eq(i).find('tr.sorter-header').first().children('th').eq(sort.column)
			if ($th.length === 0 || $th.hasClass('no-sort')) return

			const numeric = $th.hasClass('is-number')
			$th.removeClass('ascending descending')
			if (numeric && sort.ascending) $th.addClass('descending')
			if (!numeric && !sort.ascending) $th.addClass('ascending')
			$th.trigger('click')
			$tables.eq(i).data('sortedColumn', sort.column)
		})

		$content.find('input.filterCurrentList').each(function (i) {
			if (tabState.filters[i]) $(this).val(tabState.filters[i]).trigger('keyup')
		})
	},


	/**
	 * Calculates the daily production sums (forge points, units, goods and guild goods)
	 * for the player profile without rendering the production overview box.
	 */
	calcDailyProduction: () => {
		if (ActiveMap === 'OtherPlayer') return

		MainParser.CityBuildingsData = CityBuildings.createBuildings(Object.values(MainParser.CityMapData))
		Productions.CombinedCityMapData = MainParser.CityBuildingsData

		if (CityMap.EraOutpost.data) {
			Productions.CombinedCityMapData = Object.assign({}, Productions.CombinedCityMapData, CityMap.EraOutpost.data)
		}

		Productions.BuildingsAll = Object.values(Productions.CombinedCityMapData)
		Productions.setChainsAndSets(Productions.BuildingsAll)

		let fpSum = 0,
			unitSum = 0,
			guildGoodsSum = 0,
			goodsTotal = {}

		for (const building of Productions.BuildingsAll) {
			if (building.player_id !== ExtPlayerID || building.chainBuilding?.type === "linked") continue

			const fpProd = Productions.getBuildingProductionByCategory(false, building, 'strategy_points')
			let fp = parseFloat(fpProd.amount)
			if (building.isBoostable)
				fp = Math.round(fp + (fp * Boosts.Sums.forge_points_production / 100))
			fpSum += fp + Math.round(fpProd.packageFP)

			unitSum += parseFloat(Productions.getBuildingProductionByCategory(false, building, 'units').amount)

			const goods = CityBuildings.getBuildingGoodsByEra(false, building, true)
			for (const [era, value] of Object.entries(goods?.eras || {})) {
				goodsTotal[era] = (goodsTotal[era] || 0) + value
			}

			const guildGoods = CityBuildings.getBuildingGuildGoodsByEra(false, building, true)
			for (const value of Object.values(guildGoods?.eras || {})) {
				guildGoodsSum += value
			}
		}

		Profile.fpProduction = fpSum
		Profile.units = unitSum
		Profile.goods = goodsTotal
		Profile.guildGoods = guildGoodsSum
	},


	/**
	 * Processes the city building data: builds the building list, resets the product
	 * groups and calculates the population and happiness sums.
	 */
	ReadData: ()=> {
		MainParser.CityBuildingsData = CityBuildings.createBuildings(Object.values(MainParser.CityMapData))
		Productions.CombinedCityMapData = MainParser.CityBuildingsData

		if (CityMap.EraOutpost.data) {
			Productions.CombinedCityMapData = Object.assign({}, Productions.CombinedCityMapData, CityMap.EraOutpost.data)
		}

		// Create empty arrays
		for (const type of Productions.Types) {
			Productions.BuildingsProducts[type] = []
			if (type !== 'goods') Productions.BuildingsProductsGroups[type] = []
		}

		Productions.BuildingsAll = Object.values(Productions.CombinedCityMapData)
		Productions.setChainsAndSets(Productions.BuildingsAll)

		Productions.PopulationSum = 0,
		Productions.HappinessSum = 0

		Productions.BuildingsAll.forEach(building => {
			if (building.happiness)
				Productions.HappinessSum += building.happiness
			if (building.population && building.population > 0)
				Productions.PopulationSum += building.population
		})

		let ProdBonus = 0
		if (Productions.HappinessSum < Productions.PopulationSum)
			ProdBonus = -0.5
		else if (Productions.HappinessSum < 1.4 * Productions.PopulationSum)
			ProdBonus = 0
		else
			ProdBonus = 0.2

		Productions.HappinessBoost = ProdBonus
		Productions.Boosts['money'] += ProdBonus
		Productions.Boosts['supplies'] += ProdBonus
	},


	/**
	 * Displays the main production overview box.
	 */
	showBox: () => {

		if ($('#Productions').length > 0){
			HTML.CloseOpenBox('Productions');

			return;
		}

		HTML.AddCssFile('productions');

		HTML.Box({
			id: 'Productions',
			title: i18n('Boxes.Productions.Title'),
			auto_close: true,
			dragdrop: true,
			minimize: true,
			resize: true,
			popout: () => MainParser.PopOut('Productions', 1100, 580),
        	settings: () => Productions.ShowSettings()
		});

		Productions.ActiveTab = 1;
		Productions.CalcBody();

		Productions.SwitchFunction()
	},


	/**
	 * Calculates and generates the content for the production overview box, including tabs and tables.
	 */
	CalcBody: () => {
		Productions.Tabs = [];
		Productions.TabsContent = [];

		let h = [];

		h.push('<div class="production-tabs tabs">');

		Productions.BuildingsAll.forEach(building => {
			let boosts = Object.keys(Boosts.Sums)
			let saveBuilding = {id: building.id, entityId: building.entityId}

			boosts.forEach(boost => {
				Productions.getBoost(building, boost, function(result) {
					if (result !== undefined) {
						if (Productions.BuildingsProducts[boost]) {
							if (Productions.BuildingsProducts[boost].find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts[boost].push(saveBuilding)
						}
						if (boost.includes('guild_raids')) {
							if (Productions.BuildingsProducts.guild_raids.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts.guild_raids.push(saveBuilding)
						}
					}
				})
			})

			if (building.production) {
				building.production.forEach(production => {
					if (production.type === "guildResources") {
						if (Productions.BuildingsProducts.clan_goods.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts["clan_goods"].push(saveBuilding)
					}
					if (production.type === "unit") {
						if (Productions.BuildingsProducts.units.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts["units"].push(saveBuilding)
					}
					if (production.type === "random") {
						production.resources.forEach(resource => {
							if (resource.type === "unit") {
								if (Productions.BuildingsProducts.units.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["units"].push(saveBuilding)
							}
							if (resource.fp || resource.type === "forgepoint_package" || resource.subType === "forgepoint_package") { // e.g. grilling grove
								if (Productions.BuildingsProducts.strategy_points.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["strategy_points"].push(saveBuilding)
							}
							if (resource.type === "consumable" || resource.type.includes("chest")) {
								if (Productions.BuildingsProducts.items.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["items"].push(saveBuilding)
							}
							if (resource.type === "resources" && resource.subType === "strategy_points") {
								if (Productions.BuildingsProducts.strategy_points.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["strategy_points"].push(saveBuilding)
							}
							if (resource.type === "resources" && resource.subType === "money") {
								if (Productions.BuildingsProducts.money.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["money"].push(saveBuilding)
							}
							if (resource.type === "resources" && resource.subType === "supplies") {
								if (Productions.BuildingsProducts.supplies.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["supplies"].push(saveBuilding)
							}
							if (resource.type === "resources" && resource.subType === "medals") {
								if (Productions.BuildingsProducts.medals.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["medals"].push(saveBuilding)
							}
							if (resource.type.includes("good") && !resource.type.includes("guild")) {
								if (Productions.BuildingsProducts.goods.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["goods"].push(saveBuilding)
							}
							if (resource.type.includes("good") && resource.type.includes("guild")) {
								if (Productions.BuildingsProducts.clan_goods.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts.clan_goods.push(saveBuilding)
							}
						})
					}
					if (production.type === 'special_goods') {
						if (Productions.BuildingsProducts.special_goods.find(x => x.id === building.id) === undefined) {
							Productions.BuildingsProducts["special_goods"].push(saveBuilding)}
					}
					if (production.type === "resources") {
						let types = Object.keys(production.resources)
						if (production.resources.money) {
							if (Productions.BuildingsProducts.money.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts["money"].push(saveBuilding)
						}
						if (production.resources.supplies) {
							if (Productions.BuildingsProducts.supplies.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts["supplies"].push(saveBuilding)
						}
						if (production.resources.medals) {
							if (Productions.BuildingsProducts.medals.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts["medals"].push(saveBuilding)
						}
						if (production.resources.premium) {
							Productions.BuildingsProducts["premium"].push(saveBuilding)
						}
						if (production.resources.strategy_points) {
							if (Productions.BuildingsProducts.strategy_points.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts["strategy_points"].push(saveBuilding)
						}
						if (types.find(x => x.includes('random_good_of_') || x.includes('all_goods_of_'))) {
							if (Productions.BuildingsProducts.goods.find(x => x.id === building.id) === undefined)
								Productions.BuildingsProducts["goods"].push(saveBuilding)
						}
					}
					if (production.resources?.type === "consumable") {
						if (Productions.BuildingsProducts.items.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts["items"].push(saveBuilding)
					}
					if (production.type === "genericReward" && production.resources?.fp) { // fixed forge point packages
						if (Productions.BuildingsProducts.strategy_points.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts["strategy_points"].push(saveBuilding)
					}
				})
			}
			if (building.state.production) {
				building.state.production.forEach(production => {
					if (production.type === "guildResources") {
						if (Productions.BuildingsProducts.clan_goods.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.clan_goods.push(saveBuilding)
					}
					if (production.type === "unit") {
						if (Productions.BuildingsProducts.units.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.units.push(saveBuilding)
					}
					if (production.type === "genericReward" || production.type === "random") {
						if (Productions.BuildingsProducts.items.find(x => x.id === building.id) === undefined) {
							Productions.BuildingsProducts.items.push(saveBuilding)
						}
					}
					if (production.type === "resources") {
						if (production.resources.money) {
							if (Productions.BuildingsProducts.money.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.money.push(saveBuilding)
						}
						if (production.resources.supplies) {
							if (Productions.BuildingsProducts.supplies.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.supplies.push(saveBuilding)
						}
						if (production.resources.medals) {
							if (Productions.BuildingsProducts.medals.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.medals.push(saveBuilding)
						}
						if (production.resources.premium) {
							if (Productions.BuildingsProducts.premium.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.premium.push(saveBuilding)
						}
						if (production.resources.strategy_points) {
							if (Productions.BuildingsProducts.strategy_points.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts.strategy_points.push(saveBuilding)
						}
						Object.keys(production.resources).forEach(name => {
							let good = GoodsList.find(x => x.id === name)
							if (good !== undefined) {
								if (Productions.BuildingsProducts.goods.find(x => x.id === building.id) === undefined)
									Productions.BuildingsProducts["goods"].push(saveBuilding)
							}
						})
					}
					if (production.resources?.icon === "next_age_goods") {
						if (Productions.BuildingsProducts.goods.find(x => x.id === building.id) === undefined)
							Productions.BuildingsProducts["goods"].push(saveBuilding)
					}
				})
			}

			if (building.happiness !== 0) {
				Productions.BuildingsProducts["happiness"].push(saveBuilding)
			}
			if (building.population !== 0) {
				Productions.BuildingsProducts["population"].push(saveBuilding)
			}
		})

		Productions.Types.forEach(type => {
			Productions.SetTabs(type)
			Productions.SetTabContent(type, "") // empty content, fill later
		})

		h.push( Productions.GetTabs() );
		h.push( Productions.GetTabContent() );

		h.push('</div>');

		$('#Productions').find('#ProductionsBody').html(h.join('')).promise().done(function () {
			// fill first table
			let type = Productions.Types[0]
			let firstTabContent = Productions.buildTableByType(type)
			$("#Productions #"+type).html(firstTabContent)
			Productions.ShownType = type

			// fill other tables on demand
			$('.production-tabs li').click(function() {
				Productions.ShowType($("a", this).attr("href").replace("#",""))
			});

			// extra functionality
			$('.production-tabs').tabslet({ active: Productions.ActiveTab })
			$('.TSinactive').tableSorter()
			$('.TSinactive').removeClass('TSinactive')
			HTML.FilterTable('#Productions .filterCurrentList')
			Productions.RestoreViewState(type)

			// re-render (refresh, settings): only the first table is filled above, fill the restored tab as well
			if (Productions.ActiveTab > 1) $('.production-tabs li').eq(Productions.ActiveTab - 1).trigger('click')

			// a view without a visible tab (e.g. a boost view) was open: show it again
			if (Productions.ViewState?.shownType) {
				Productions.ShowType(Productions.ViewState.shownType)
				Productions.ViewState.shownType = null
			}

			if (Productions.ViewState?.scrollTop) {
				$('#Productions #ProductionsBody').scrollTop(Productions.ViewState.scrollTop)
				Productions.ViewState.scrollTop = 0
			}

			// remember the column the user sorted by, so a refresh can restore it
			$('#Productions').off('click.productionsSort').on('click.productionsSort', 'tr.sorter-header th:not(.no-sort)', function () {
				$(this).closest('table').data('sortedColumn', $(this).index())
			})

			// buttons inside the tables open the views without a visible tab (boosts, special goods)
			$('#Productions').off('click.productionsType').on('click.productionsType', '.typeBoost', function (e) {
				e.preventDefault()
				Productions.ShowType($('a', this).attr('href').replace('#', ''))
			})

			// mark a building in the city, fall back to the city map box if unsupported
			$('#Productions').off('click', '.foe-table .show-entity').on('click', '.foe-table .show-entity', async function () {
				const id = $(this).data('id');

				if (!await BuildingMarker.show(id)) {
					Productions.ShowOnMap(id);
				}
			});
		});
	},


	/**
	 * Shows the content of a production type, the table is built on first use.
	 *
	 * @param {string} type Production type (= id of the tab content)
	 */
	ShowType: (type) => {
		const $content = $('#Productions #' + type)

		if ($content.html().length === 0) {
			$content.html(Productions.buildTableByType(type))
			$('.TSinactive').tableSorter()
			$('.TSinactive').removeClass('TSinactive')
			HTML.FilterTable('#Productions .filterCurrentList')
			Productions.RestoreViewState(type)
		}

		$('#Productions .content').css('display', 'none')
		$content.css('display', 'block')
		Productions.ShownType = type
	},


	/**
	 * Calculates and updates set and chain bonuses for buildings.
	 * Identifies adjacent set buildings and processes chained building links.
	 *
	 * @param {Array} [buildings] - Optional array of buildings to process. Defaults to all city buildings.
	 */
	setChainsAndSets(buildings) {
		if (buildings === undefined) buildings = Object.values(MainParser.CityBuildingsData)
		let idsToRemove = [];

		for (const building of buildings) {
			if (building?.setBuilding !== undefined) {
				let adjacentIds = CityBuildings.findAdjacentSetBuildingByCoords(building);
				let uniqueAdjacentEntities = new Set();
				for (let id of adjacentIds) {
					let adjB = CityBuildings.getBuildingById(id);
					if (adjB) uniqueAdjacentEntities.add(adjB.entityId);
				}
				building.setBuilding.uniqueAdjacentCount = uniqueAdjacentEntities.size;
			}
			else if (building?.chainBuilding !== undefined && building?.chainBuilding?.type === "start") {

				let linkedBuildings = CityBuildings.hasLinks(building);
				if (linkedBuildings.length > 1) {
					CityBuildings.createChainedBuilding(linkedBuildings);

					for (const link of linkedBuildings) {
						if (link.chainBuilding.type === 'linked') {
							idsToRemove.push(link.id);
						}
					}
				}
			}
		}

		if (idsToRemove.length > 0) {
			Productions.BuildingsAll = Productions.BuildingsAll.filter(b => !idsToRemove.includes(b.id));
		}
	},


	/**
	 * Calculates production values for a building based on the specified category.
	 *
	 * @param {boolean} [current=false] - If true, calculates based on current production state; otherwise, base production.
	 * @param {Object} building - The building object to analyze.
	 * @param {string} category - The production category (e.g., "strategy_points", "clan_goods", "units").
	 * @returns {Object} An object containing production amount, type, and unit details;
	 *     doubledAmount is the part of amount that motivation doubles, packageFP the average forge points
	 *     from forge point packages (items, not part of amount and not boosted).
	 */
	getBuildingProductionByCategory(current = false, building, category) {
		let prod = {
			amount: 0,
			type: null, // units
			units: [],
			hasRandomProductions: false,
			doubleWhenMotivated: false,
			doubledAmount: 0,
			packageFP: 0
		}
		let productions = (current ? building.state.production : building.production);

		if (building.type === "production" && !current) {
			productions = [productions[productions?.length-1]];
		}

		if (productions) {
			for (let production of productions) {
				if (production === undefined) continue;

				if (production.type === 'random') {
					production.resources.forEach(resource => {
						if (resource.type+"s" === category) { // units
							prod.amount += resource.amount * resource.dropChance
							prod.hasRandomProductions = true
							let Uera = Technologies.Eras[building.eraName]
							Uera = Uera + (resource.name.includes("next") && Uera<Technologies.getMaxEra() ? 1 : 0)
							let Utype=resource.name
							prod.units.push({type:Utype.replace(/next./,""),amount:0,random:resource.amount * resource.dropChance,era:Utype==="rogue"?0:Uera})
						}
						if (resource.type === "guild_goods" && category === "clan_goods"
							|| resource.subType === "strategy_points" && category === "strategy_points"
							|| resource.subType === "money" && category === "money"
							|| resource.subType === "supplies" && category === "supplies"
							|| resource.subType === "medals" && category === "medals") {
							prod.amount += resource.amount * resource.dropChance;
							prod.hasRandomProductions = true;
						}
						if (resource.fp && category === "strategy_points") {
							prod.packageFP += resource.fp * resource.dropChance;
							prod.hasRandomProductions = true;
						}
					})
				}

				// forge point packages of fixed or already rolled productions
				if (production.type === "genericReward" && production.resources?.fp && category === "strategy_points") {
					prod.packageFP += production.resources.fp
				}

				if (production.type === "resources" && category !== "goods") {
					if (production.resources[category]) {
						prod.amount += production.resources[category]
						if (production.doubleWhenMotivated) {
							prod.doubleWhenMotivated = true
							prod.doubledAmount += production.resources[category]
						}
					}
				}

				if (production.type === "special_goods" && category === "special_goods") {
					const boost = Boosts.Sums.special_goods_production || 0
					for (const value of Object.values(production.resources)) {
						prod.amount += value + Math.round(value * boost / 100)
					}
				}

				if (production.type+"s" === category) { // units
					let Utype = Object.keys(production.resources)[0]
					let UAmount = production.resources[Utype]
					let Uera = Technologies.Eras[building.eraName]
					if (!current && building.type === "main_building") Utype = "random" //does not work... why???
					Uera = Uera + (Utype.includes("next") && Uera<Technologies.getMaxEra() ? 1 : 0)
					prod.amount += UAmount

					if (!current && building.type === "greatbuilding") {
						let m = Object.values(MainParser.CityMapData).filter(x => x.type === "military")
						let RAmount = UAmount/m.length
						m.forEach (x => {
							let Rtype = MainParser.CityEntities[x.cityentity_id].available_products[0].unit_class
							if (MainParser.CityEntities[x.cityentity_id].available_products[0].unit_type_id === "rogue") Rtype="rogue"   //Banners + Drummers???
							let Rera = Technologies.Eras[MainParser.CityEntities[x.cityentity_id].requirements.min_era]
							prod.units.push({type:Rtype.replace(/next./,""),amount:0,random:RAmount,era:Rtype === "rogue"?0:Rera})
						})
					}
					else {
						prod.units.push({type:Utype.replace(/next./,""),amount:UAmount,random:0,era:building.type === "greatbuilding" || Utype === "rogue" ?0:Uera})
					}

					if (current === true && building.type !== "main_building" && building.type !== "greatbuilding")
						prod.type = Utype
					else
						prod.type = null
				}
				// guild goods: every listed good counts and several productions add up - the gold tier
				// of the Observatory pays goods of the adjacent eras with their own amounts on top;
				// some buildings (e.g. Air Corps Hangar) pay random goods of their era instead of all goods
				if (category === "clan_goods" && production.type === "guildResources" && production.resources !== undefined) {
					const eraGoods = production.resources.all_goods_of_age || production.resources.random_good_of_age
					if (eraGoods) {
						prod.amount += eraGoods
					}
					else {
						for (const [id, amount] of Object.entries(production.resources)) {
							if (GoodsList.some(good => good.id === id)) prod.amount += amount
						}
					}
				}
			}
		}

		if (building.population && category === "population") {
			prod.amount += building.population
		}
		if (building.happiness && category === "happiness") {
			prod.amount += building.happiness
		}

		if (category === "goods") {
			return CityBuildings.getBuildingGoodsByEra(current, building, true);
		}
		if (category === "forge_points_production" || category === "coin_production" || category === "supply_production") {
			// sum all sources (base boost + set/chain bonuses), skip set bonuses without enough neighbours
			prod.amount = (building.boosts || [])
				.filter(boost => boost.type.includes(category))
				.filter(boost => !(boost.needsLink && building.setBuilding !== undefined && boost.requiredLinks > (building.setBuilding.uniqueAdjacentCount || 0)))
				.reduce((sum, boost) => sum + boost.value, 0)
		}
		return prod
	},


	/**
	 * Gathers and returns HTML representations of items and units produced by a building.
	 *
	 * @param {boolean} [current=false] - Whether to use current state or base production.
	 * @param {Object} building - The building object.
	 * @returns {Array} Array containing HTML strings for items, units, and raw item data.
	 */
	showBuildingItems(current = false, building) {
		let allItems = '',
			allUnits = '',
			itemArray = [];

		// random productions (chests, "20 %: 10x ..."): listed with their average per collection
		const addRandom = (resources) => {
			for (const resource of (Array.isArray(resources) ? resources : [])) {
				if (resource.type.includes("good") || resource.type === "resources") continue;

				let frag = resource.subType === "fragment"
				let amount = parseFloat(Math.round(resource.amount*resource.dropChance * 100) / 100)
				if (resource.type === "unit") {
					allUnits += "Ø " + amount + "x " + (frag ? "🧩 " : "" ) + `<img src='${srcLinks.get("/shared/icons/"+resource.name.replace(/next./,"").replace("random","random_production")+".png",true)}'>` + "<br>"
				} else {
					allItems += "<span>Ø " + amount + "x " + (frag ? "🧩 " : "" ) + resource.name + "</span><br>"
					itemArray.push({fragment:frag,name:resource.name,amount:0,random:amount})
				}
			}
		}

		// current item production
		if (current && (building.state?.isPolivated === true || building.state?.isPolivated === undefined) && Array.isArray(building.state?.production)) {
			for (const production of building.state?.production) {
				if (production.type === "random") {
					addRandom(production.resources)
					continue
				}
				if (production.type !== "genericReward") continue;
				if (production.resources?.icon?.includes("good")) return false;

				// rolled random production: the result the server has already determined for this collection
				let frag = production.resources.subType === "fragment";
				let rolled = production.isRandom === true;
				allItems += `<span${rolled ? ` title="${i18n('Boxes.Productions.RandomRoll')}"` : ''}>` + (rolled ? "🎲 " : "") + production.resources.amount + "x " + (frag ? "🧩 " : "" ) + production.resources.name + "</span><br>";
				itemArray.push({fragment:frag,name:production.resources.name,amount:production.resources.amount,random:0,rolled:rolled});
			}
		}
		// general item production
		else {
			if (building.production) {
				for (const production of building.production) {
					if (production.type === "random") {
						addRandom(production.resources)
					}
					if (production.type === "unit") {
						for (let u of Object.keys(production.resources)) {
							allUnits += production.resources[u] + "x " + `<img src='${srcLinks.get("/shared/icons/"+u.replace(/next./,"").replace("random","random_production")+".png",true)}'>` + "<br>"
						}
					}
					if (production.resources?.type === "consumable") {
						let itemId = production.resources.id.split('#')[1]
						itemId = (itemId === undefined) ? '' : itemId
						let frag = production.resources.subType === "fragment"
						allItems += `<span class="'${itemId}'">`+production.resources.amount + "x " + (frag ? "🧩 " : "" ) + production.resources.name.replace(/^\d+/, "") + "</span><br>"
						itemArray.push({fragment:frag,name:production.resources.name,amount:production.resources.amount,random:0})
					}
				}
			}
		}
		return [allItems,allUnits,itemArray];
	},


	/**
	 * Determines the specific sub-type of production data.
	 *
	 * @param {Object} d - The data object to analyze.
	 * @returns {string} The identified production sub-type.
	 */
    readType: (d) => {
	   // Boost ausrechnen und bereitstellen falls noch nicht initialisiert
	   if (Productions.Boosts['money'] === undefined) Productions.Boosts['money'] = ((Boosts.Sums['coin_production'] + 100) / 100);
	   if (Productions.Boosts['supplies'] === undefined) Productions.Boosts['supplies'] = ((Boosts.Sums['supply_production'] + 100) / 100);
	   if (Productions.Boosts['fp'] === undefined) Productions.Boosts['fp'] = ((Boosts.Sums['forge_points_production'] + 100) / 100);
   },


	/**
	 * Sets the active tab ID.
	 *
	 * @param {number|string} id - The ID of the tab to set as active.
	 */
	SetTabs: (id)=> {
		Productions.Tabs.push('<li class="' + id + '" id="prod-' + id + '"><a href="#' + id + '"><span>&nbsp;</span></a></li>');
	},


	/**
	 * Retrieves the current active tab ID.
	 *
	 * @returns {number|string} The active tab ID.
	 */
	GetTabs: ()=> {
		return '<ul class="horizontal dark-bg clickable">' + Productions.Tabs.join('') + '</ul>';
	},


	/**
	 * Adds content to a specific tab.
	 *
	 * @param {number|string} id - The ID of the tab.
	 * @param {string} content - The HTML content for the tab.
	 */
	SetTabContent: (id, content)=> {
		// ab dem zweiten Eintrag verstecken
		let style = Productions.TabsContent.length > 0 ? ' style="display:none"' : '';

		Productions.TabsContent.push('<div class="content" id="' + id + '"' + style + '>' + content + '</div>');
	},


	/**
	 * Retrieves all tab content.
	 *
	 * @returns {Array} Array of tab content strings.
	 */
	GetTabContent: ()=> {
		return Productions.TabsContent.join('');
	},


	/**
	 * Initializes or refreshes the tab switching functionality and event handlers.
	 */
	SwitchFunction: ()=>{
		$('#Productions').on('click', '.change-view', function() {
			let activeTable = $(this).parents('table'),
				hiddenTable = activeTable.next('table')

			if (hiddenTable.length === 0) hiddenTable = activeTable.siblings('table').first();

			activeTable.fadeOut(400, function(){
				hiddenTable.fadeIn(400)
				activeTable.removeClass('active')
				hiddenTable.addClass('active')
			});
		});
	},


	/**
	 * Checks if a specific production type has any production from buildings.
	 *
	 * @param {string} Type - The production type to check.
	 * @returns {boolean} True if there is production for the type, false otherwise.
	 */
	TypeHasProduction: (Type) => {
		if (Type === 'population' || Type === 'happiness' || Type === 'att_boost_attacker' || Type === 'att_boost_defender' || Type === 'def_boost_attacker' || Type === 'def_boost_defender') {
			return false;
		}
		else {
			return true;
        }
    },


	/**
	 * Highlights buildings on the city map based on their IDs and centers the
	 * map view on them once they are rendered: a single building ends up in the
	 * middle of the viewport, a group is centered on its common bounding box.
	 *
	 * @param {Array|number|string} ids - One building ID or an array of building IDs to highlight.
	 */
	ShowOnMap: (ids) => {
		const idList = (Array.isArray(ids) ? ids : [ids]);

		if ($('#citymap-main').length < 1) CityMap.init(null);

		$('#grid-outer').removeClass('desaturate');
		$('[data-id]').removeClass('highlighted');

		// the map may still be rendering, so retry until the entities exist
		const waitForEntities = (attempt = 0) => {
			const targets = idList
				.map(id => document.querySelector(`.entity[data-id="${id}"]`))
				.filter(Boolean);

			if (targets.length === 0) {
				if (attempt < 20) setTimeout(() => waitForEntities(attempt + 1), 250);
				return;
			}

			$('#grid-outer').addClass('desaturate');
			targets.forEach(target => target.classList.add('highlighted'));
			CityMap.FocusEntities(targets);
		};

		setTimeout(waitForEntities, 300);
	},


	/**
	 * Highlights buildings on the city map based on their name and centers the
	 * map view on the matched group.
	 *
	 * @param {string} name - The name (or partial name) of buildings to highlight.
	 */
	ShowSearchOnMap: (name) => {
		if ($('#citymap-main').length < 1) CityMap.init(null);

		$('#grid-outer').removeClass('desaturate');

		// the map may still be rendering, so retry until the entities exist
		const waitForEntities = (attempt = 0) => {
			if ($('.entity').length === 0) {
				if (attempt < 20) setTimeout(() => waitForEntities(attempt + 1), 250);
				return;
			}

			CityMap.filterBuildings(name);
			$('#BuildingsFilter').attr('value', name);
			CityMap.FocusEntities($('.entity.highlighted').toArray());
		};

		setTimeout(waitForEntities, 300);
	},


	/**
	 * Returns a translated name for a given good type or era-specific good.
	 *
	 * @param {string} GoodType - The good type identifier.
	 * @returns {string} The localized name of the good type.
	 */
	GetTypeName: (GoodType) => {
		// army boost columns exist in several contexts (base, GE, GBG, QI); include the
		// context in the name so every column gets a unique label — otherwise the
		// export overwrites one column with the other (#3503)
		let BoostContext = '';
		if (GoodType.includes('-guild_expedition')) {
			BoostContext = ' (' + i18n('Boxes.General.Guild_Expedition') + ')';
		}
		else if (GoodType.includes('-battleground')) {
			BoostContext = ' (' + i18n('Boxes.General.Guild_Battlegrounds') + ')';
		}
		else if (GoodType.includes('-guild_raids')) {
			BoostContext = ' (' + i18n('Boxes.General.Quantum_Incursion') + ')';
		}

		if (GoodType.includes('att_boost_attacker')) {
			return i18n('Boxes.Productions.att_boost_attacker') + BoostContext;
		}
		else if (GoodType.includes('att_boost_defender')) {
			return i18n('Boxes.Productions.att_boost_defender') + BoostContext;
		}
		else if (GoodType.includes('def_boost_attacker')) {
			return i18n('Boxes.Productions.def_boost_attacker') + BoostContext;
		}
		else if (GoodType.includes('def_boost_defender')) {
			return i18n('Boxes.Productions.def_boost_defender') + BoostContext;
		}

		if (GoodType.includes('happiness')) {
			return i18n('Boxes.Productions.Happiness');
		}
		else if (GoodType === 'guild_raids_action_points_collection') {
			return i18n('Boxes.BoostList.guild_raids_action_points_collection');
        }
		else if (GoodType === 'guild_raids_units_start') {
			return i18n('Boxes.BoostList.guild_raids_units_start');
        }
		else if (GoodType === 'guild_raids_goods_start') {
			return i18n('Boxes.BoostList.guild_raids_goods_start');
        }
		else if (GoodType === 'guild_raids_coins_start') {
			return i18n('Boxes.BoostList.guild_raids_coins_start');
        }
		else if (GoodType === 'guild_raids_coins_production') {
			return i18n('Boxes.BoostList.guild_raids_coins_production');
        }
		else if (GoodType === 'guild_raids_supplies_start') {
			return i18n('Boxes.BoostList.guild_raids_supplies_start');
        }
		else if (GoodType === 'guild_raids_supplies_production') {
			return i18n('Boxes.BoostList.guild_raids_supplies_production');
        }
		else if (GoodType === 'clan_power') {
			return i18n('Boxes.Productions.GuildPower');
		}
		else if (GoodType === 'clan_goods') {
			return i18n('Boxes.Productions.GuildGoods');
        }
		else if (GoodType.includes('units')) {
			return i18n('Boxes.Productions.Units');
		}
		else if (GoodType.includes('battleground')) {
			return i18n('Boxes.General.Guild_Battlegrounds');
		}
		else if (GoodType.includes('guild_expedition')) {
			return i18n('Boxes.General.Guild_Expedition');
		}
		else if (GoodType.includes('goods-next')) {
			return i18n('Boxes.Productions.goods_next');
        }
		else if (GoodType === 'goods-current') {
			return i18n('Boxes.Productions.goods_current');
        }
		else if (GoodType === 'goods-previous') {
			return i18n('Boxes.Productions.goods_previous');
        }
		else if (GoodType === 'goods-older') {
			return i18n('Boxes.Productions.goods_older');
		}
		else if (GoodType === 'items') {
			return i18n('Boxes.Productions.fragments');
        }
		else if (GoodType === 'fsp') {
			return i18n('Boxes.Productions.FSP');
        }
		else if (GoodType === 'forge_points_production') {
			return i18n('Boxes.Productions.fp_boost');
        }
		else if (GoodType === 'goods_production') {
			return i18n('Boxes.Productions.goods_boost');
        }
		else if (GoodType === 'coin_production') {
			return i18n('Boxes.Productions.coin_boost');
        }
		else if (GoodType === 'supply_production') {
			return i18n('Boxes.Productions.supply_boost');
        }
		else {
			// prefer own translations for base resources - GoodsData names follow
			// the world language instead of the extension language
			const i18nKey = 'Boxes.General.Resource.' + GoodType;
			const translated = i18n(i18nKey);
			if (translated !== i18nKey) {
				return translated;
			}
			if (GoodType && GoodsData[GoodType]) {
				return GoodsData[GoodType]['name'];
			}
			return GoodType;
		}
	},


	/**
	 * Retrieves a boost value for a building and executes a callback with the result.
	 *
	 * @param {Object} building - The building object.
	 * @param {string} boostName - The name of the boost to retrieve.
	 * @param {Function} callback - Callback function receiving the boost value object or undefined.
	 */
	getBoost: (building, boostName, callback) => {
		building.boosts?.forEach(boost => {
			let type = boost.type.find(x => x === boostName)
			if (!boostName.includes('-')) {
				if (type !== undefined) {
					const value = { feature: boost.feature, value: boost.value }
					callback(value)
				}
			}
			callback(undefined)
		})
	},


	/**
	 * Displays the settings for the production overview box.
	 */
	ShowSettings: () => {
        let showRelativeProductionTime = JSON.parse(localStorage.getItem('productionsShowRelativeTime')||"false")
        let showAMPMTime = JSON.parse(localStorage.getItem('productionsShowAMPMTime')||"false")
        let show24Time = (showAMPMTime === false && showRelativeProductionTime === false)

        let h = []
        h.push(`<p><input id="productionsShowRelativeTime" name="productionTime" value="1" type="radio" ${(showRelativeProductionTime === true) ? ' checked="checked"' : ''} /> <label for="productionsShowRelativeTime">${i18n('Boxes.Productions.RelativeTime')}</label><br>`)
        h.push(`<input id="productionsShowAMPMTime" name="productionTime" value="1" type="radio" ${(showAMPMTime === true) ? ' checked="checked"' : ''} /> <label for="productionsShowAMPMTime">${i18n('Boxes.Productions.AMPMTime')}</label><br>`)
        h.push(`<input id="productionsShow24Time" name="productionTime" value="1" type="radio" ${(show24Time === true) ? ' checked="checked"' : ''} /> <label for="productionsShow24Time">${i18n('Boxes.Productions.Time24')}</label></p>`)
		h.push(`<p><button onclick="Productions.SaveSettings()" id="save-productions-settings" class="btn" style="width:100%">${i18n('Boxes.Settings.Save')}</button></p>`)

		let activeTable = $('#ProductionsBody .horizontal li.active').attr('id').replace('prod-','');

		/* needs more thought put into it: only relevant on an unmotivated city, having to download so many tables is weird, without id you cannot create a large table from it etc
		h.push(`<hr><p>${i18n('Boxes.General.Export')}: <span class="btn-group"><button class="btn" onclick="HTML.ExportTable($('#ProductionsBody #${activeTable}-list'),'csv','City-${activeTable}')" title="${HTML.i18nTooltip(i18n('Boxes.General.ExportCSV'))}">CSV</button>`);
		h.push(`<button class="btn" onclick="HTML.ExportTable($('#ProductionsBody #${activeTable}-list'),'json','City-${activeTable}')" title="${HTML.i18nTooltip(i18n('Boxes.General.ExportJSON'))}">JSON</button></span></p>`);
		*/

        $('#ProductionsSettingsBox').html(h.join(''))
    },


	/**
	 * Saves the settings for the production overview box.
	 */
	SaveSettings: () => {
        let showRelativeProductionTime = false
		if ($("#productionsShowRelativeTime").is(':checked')) showRelativeProductionTime = true
		localStorage.setItem('productionsShowRelativeTime', showRelativeProductionTime)

        let showAMPMTime = false
		if ($("#productionsShowAMPMTime").is(':checked')) showAMPMTime = true
		localStorage.setItem('productionsShowAMPMTime', showAMPMTime)

		if ($("#productionsShow24Time").is(':checked')) {
			localStorage.setItem('productionsShowAMPMTime', false)
			localStorage.setItem('productionsShowRelativeTime', false)
		}

		Productions.Refresh()

		$(`#ProductionsSettingsBox`).remove()
	},


	/**
	 * Displays a modal box containing a list of item sources.
	 *
	 * If the modal box with the ID "ItemSources" does not already exist, it creates
	 * one with customizable attributes such as auto_close, dragdrop, minimize, and resize.
	 *
	 * The item sources list is retrieved from the `Productions.buildingItemList` method and
	 * rendered in a sortable and filterable table format. Each item can be clicked to update
	 * item sources through the `Productions.updateItemSources` method.
	 *
	 * Functionality includes:
	 * - Dynamically rendering a table of item sources with item icons and names.
	 * - A filter input to narrow down visible items in the list.
	 * - Making table rows sortable using the `tableSorter` function.
	 * - Adding an interactive sub-table for each item toggled by a click event.
	 */
	showItemSources:()=>{
		if ( $('#ItemSources').length === 0 ) {
			HTML.Box({
				id: 'ItemSources',
				title: i18n('Boxes.ItemSources.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true
			});
		}

		let items = Productions.buildingItemList()

        let h = `<div>
					<table class="foe-table sortable-table">
						<thead class="sticky">
							<tr class="sorter-header"><th data-type="itemSourcesList"><input type="text" class="filterTable" placeholder="${i18n('Boxes.General.FilterItems')}" /> ${i18n('General.Items')}</th></tr>
						</thead>
						<tbody class="itemSourcesList">`
							for (let item of Object.values(items)) {
								h += `<tr><td onclick="Productions.updateItemSources(${JSON.stringify(item).replaceAll('"',"'")})" data-text="${helper.str.cleanup(item.name)}">${srcLinks.icons(item.icon)} ${item.name}<div class="innerTable" id="item-${helper.str.cleanup(item.name)}"></div></td></tr>`
							}
        			h +=`</tbody>
					</table>
				</div>`
        $('#ItemSourcesBody').html(h)
        $('#ItemSourcesBody .sortable-table').tableSorter()
		HTML.FilterTable('#ItemSourcesBody .filterTable')
	},


	/**
	 * Generates a list of building items by parsing city entities data and filtering specific attributes.
	 *
	 * The function processes city entities to extract details about items associated with buildings.
	 * It generates an object containing item information such as `id`, `name`, `icon`, and
	 * the buildings where they are utilized. It filters out irrelevant items such as fragments, icons,
	 * or those matching the goods list.
	 *
	 * Steps performed by this function:
	 * 1. Parses `MainParser.CityEntities` to retrieve relevant building entities that have IDs starting with "W".
	 * 2. Extracts item data (id, name, icon) from JSON formatted data using regex patterns.
	 * 3. Cleans the extracted data, normalizing IDs and names by removing fragments or numeric sequences.
	 * 4. Filters out items based on their inclusion in `GoodsList` or matching specific conditions.
	 * 5. Consolidates item information into an object where each item is mapped by its `id`,
	 *    including relevant details and the buildings it is associated with.
	 *
	 * @returns {Object} An object where each key is an item `id` and the value is an object containing:
	 *                   - `name` (String): The name of the item.
	 *                   - `buildings` (Array): A list of building IDs where the item is utilized.
	 *                   - `id` (String): The unique identifier of the item.
	 *                   - `icon` (String): The icon asset name associated with the item.
	 */
	buildingItemList: () => {
		let temp = Object.assign({},...Object.values(MainParser.CityEntities).filter(b=>b.id[0]==="W").map(x=>({[x.id]:[...JSON.stringify(x).matchAll(/"id":"([^"]*?)"[^()[\]{}]*?"name":"([^"]*?)"[^()[\]{}]*?"iconAssetName":"([^"]*?)"[^{}]*?"__class__":"(GenericReward|TimedReward)"/gm)].map(a=>({id:a[1],name:a[2],icon:a[3]}))})))

		let gl = Object.values(GoodsList).map(g=>g.id)
		let items = {}

		for (let [building,list] of Object.entries(temp)) {
			for (let item of list) {
				if (gl.includes(item.icon))
					continue

				if (["","icon_fragment"].includes(item.icon))
					continue

				if (/#\d+/.test(item.id)) {
					item.id=item.id.replaceAll(/#\d+/g,'')
					item.name=item.name.replaceAll(/\s?\d+\s?/g,'')
				}
				if (items[item.id]) {
					if (!items[item.id].buildings.includes(building)) items[item.id].buildings.push(building)
				} else {
					items[item.id] = {name:item.name,buildings:[building],id:item.id,icon:item.icon}
				}
			}
		}
		return items
	},


	/**
	 * Retrieves a list of city buildings categorized by specific boost types.
	 *
	 * This method filters city entities based on their id, specifically those that start with "W",
	 * and then evaluates their boost components to determine if they provide any of the specified boosts.
	 *
	 * Buildings that match the specified boosts are grouped and returned in a categorized object,
	 * where each key is a boost type and the value is an array of buildings providing that boost.
	 *
	 * Special cases:
	 * - Buildings tied to guild raid activities (identified by ids containing 'GuildRaids') are excluded
	 *   for boosts that include 'guild_raids'.
	 *
	 * @param {string[]} [boostArray=[]] - An array of boost types to search for.
	 * @returns {Object} An object where each key is a boost type from the input array, and the value is
	 *                   an array of objects containing the name and entityId of the matching buildings.
	 *                   Example structure:
	 *                   {
	 *                      "boost1": [{ name: "Building1", entityId: "W123" }],
	 *                      "boost2": [{ name: "Building2", entityId: "W456" }]
	 *                   }
	 */
	getBuildingsByBoosts: (boostArray = []) => {
		let buildings = Object.values(MainParser.CityEntities).filter(b=>b.id[0]==="W")
		let boostList = {};
		boostArray.forEach(boost => boostList[boost] = [])
		for (let building of buildings) {
			let buildingAABoost = building.components?.AllAge?.boosts?.boosts;
			let buildingCABoost = building.components?.[CurrentEra]?.boosts?.boosts;
			if (buildingAABoost === undefined && buildingCABoost === undefined) continue;

			for (let boost of boostArray) {
				let foundAllABoost = buildingAABoost?.find(x => x.type === boost);
				let foundCurrentABoost = buildingCABoost?.find(x => x.type === boost);

				if (foundAllABoost === undefined && foundCurrentABoost === undefined) continue;

				if (boost.includes('guild_raids') && building.id.includes('GuildRaids')) continue;

				boostList[boost].push({
					name: building.name,
					entityId: building.id
				});
			}
		}
		return boostList;
	},


	/**
	 * Creates a list of buildings providing the specified boosts and displays it.
	 *
	 * @param {Array} [boostArray=[]] - Array of boost types to filter buildings by.
	 */
	createBuildingBoostList: (boostArray = []) => {
		if ( $('#BoostList').length === 0 ) {
			HTML.Box({
				id: 'BoostList',
				title: i18n('Boxes.BoostList.Title'),
				auto_close: true,
				dragdrop: true,
				minimize: true,
				resize: true
			});
		}

		let groupedBuildings = Productions.getBuildingsByBoosts(boostArray);

        let h = `<div>
					<table class="foe-table sortable-table">
						<thead class="sticky">
							<tr class="sorter-header"><th data-type="boostList"><input type="text" class="filterTable" placeholder="${i18n('Boxes.General.FilterItems')}" /> Boosts</th></tr>
						</thead>
						<tbody>`
							for (let [group, buildings] of Object.entries(groupedBuildings)) {
								h += '<tr><td><h2><span class="boost '+group+'"></span> '+i18n('Boxes.BoostList.'+group)+'</h2><ul>'
								for (let building of buildings) {
									h += '<li class="fh-tooltip" data-era="'+CurrentEra+'" data-callback_tt="Tooltips.buildingTT" data-meta_id="'+building.entityId+'">'+building.name+'</li>'
								}
								h += '</ul></td></tr>';
							}
        			h +=`</tbody>
					</table>
				</div>`
        $('#BoostListBody').html(h)
        $('#BoostListBody .sortable-table').tableSorter()
		HTML.FilterTable('#BoostListBody .filterTable')
	},


	/**
	 * Updates the sources of a given item and toggles its display state in the UI.
	 *
	 * This function adjusts the content and visibility of a specific HTML element corresponding
	 * to the provided item. It either clears the element's content or populates it with a list
	 * of buildings associated with the item. Additionally, it toggles a CSS class to change
	 * the appearance of the parent element.
	 *
	 * @param {Object} item - The item object containing information to render the sources.
	 * @param {string} item.name - The name of the item used to identify the target element.
	 * @param {Array<string>} item.buildings - An array of building IDs associated with the item,
	 * which are used to generate a list of building information.
	 */
	updateItemSources:(item)=>{
		let itemId = '#item-'+helper.str.cleanup(item.name)
		$(itemId).parent('td').toggleClass('open')
		if ($(itemId).html() !== '') {
			$(itemId).html('')
			return
		}
		let h=`<ul class="foe-table">`
		for (let b of item.buildings) {
			h+=`<li class="fh-tooltip" data-era=${CurrentEra} data-callback_tt="Tooltips.buildingTT" data-meta_id="${b}">${MainParser.CityEntities[b].name}</li>`
		}
		h+=`</ul>`
		$(itemId).html(h)
	},
};

