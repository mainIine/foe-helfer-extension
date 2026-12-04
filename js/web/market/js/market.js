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

// Market
FoEproxy.addHandler('TradeService', 'getTradeOffers', (data, postData) => {
    let requestMethod = postData[0]['requestMethod'];

    if (requestMethod === 'getTradeOffers' || requestMethod === 'acceptOfferById') {
        Market.Trades = data.responseData;

        if ($('#market-Btn').hasClass('hud-btn-red')) {
            $('#market-Btn').removeClass('hud-btn-red');
            $('#market-Btn-closed').remove();
        }

        if (Settings.GetSetting('ShowMarketFilter') || $('#Market').length > 0) {
            Market.Show();
        }
    }
});


/**
 * Market function
 *
 * Filters of the market box; they are kept between visits (see Market.FilterKeys).
 */
let Market = {
    Trades: [],
    Offer: 0,
    Need: 0,
    MinQuantity: 1,
    MaxResults: 100,
    OnlyAffordable: false,
    NeededForResearch: false,

    TradePartnerNeighbor: true,
    TradePartnerGuild: true,
    TradePartnerFriend: true,
    ShowOwnOffers: false,

    TradeForHigher: true,
    TradeForEqual: true,
    TradeForLower: true,

    TradeAdvantage: true,
    TradeFairStock: true,
    TradeFair: true,
    TradeDisadvantage: false,

    ScrollPositions: [],

    /** @type {string[]} filter settings kept in localStorage 'MarketFilters' */
    FilterKeys: ['Offer', 'Need', 'MinQuantity', 'MaxResults', 'OnlyAffordable', 'NeededForResearch',
        'TradePartnerNeighbor', 'TradePartnerGuild', 'TradePartnerFriend', 'ShowOwnOffers',
        'TradeForHigher', 'TradeForEqual', 'TradeForLower',
        'TradeAdvantage', 'TradeFairStock', 'TradeFair', 'TradeDisadvantage'],

    /** @type {?Object} filter settings as shipped, restored by Market.ResetFilters */
    FilterDefaults: null,


	/**
	 * Takes over the filter settings saved on the last visit; remembers the shipped ones on the first call.
	 */
    LoadFilters: () => {
        if (!Market.FilterDefaults) Market.FilterDefaults = Object.fromEntries(Market.FilterKeys.map(k => [k, Market[k]]));

        let saved = {};
        try {
            saved = JSON.parse(localStorage.getItem('MarketFilters') || '{}') || {};
        }
        catch (e) { /* broken entry: keep the defaults */ }

        for (const k of Market.FilterKeys) {
            if (typeof saved[k] === typeof Market.FilterDefaults[k]) Market[k] = saved[k];
        }
    },


	/**
	 * Saves the current filter settings.
	 */
    SaveFilters: () => {
        localStorage.setItem('MarketFilters', JSON.stringify(Object.fromEntries(Market.FilterKeys.map(k => [k, Market[k]]))));
    },


	/**
	 * Puts every filter back to the shipped setting.
	 */
    ResetFilters: () => {
        Object.assign(Market, Market.FilterDefaults);
        Market.CalcBody();
    },


	/**
	 * Create a div-box for the DOM + Eventlistener
	 */
    Show: (event = true)=> {
        if ($('#Market').length === 0)
        {
            HTML.Box({
                id: 'Market',
                title: i18n('Boxes.Market.Title'),
                auto_close: true,
                dragdrop: true,
                minimize: true,
                resize: true,
                settings: () => Market.ShowSettingsButton()
            });

            // add css to DOM
            HTML.AddCssFile('market');


            $('#Market').on('click', '.custom-option', function(){
                let func = $(this).closest('.custom-options').data('function');

                Market.ScrollPositions[func] = $(this).closest('.custom-options').scrollTop();
                Market[func] = parseInt($(this).data('value'));
                Market.CalcBody();
            });

            $('#Market').on('blur', '#minquantity', function () {
                Market.MinQuantity = parseFloat($('#minquantity').val());
                Market.CalcBody();
            });

            $('#Market').on('blur', '#maxresults', function () {
                Market.MaxResults = parseFloat($('#maxresults').val());
                Market.CalcBody();
            });

            $('#Market').on('change', 'input[data-filter]', function () {
                Market[this.dataset.filter] = this.checked;
                Market.CalcBody();
            });

            $('#Market').on('click', '#marketResetFilters', Market.ResetFilters);
        }
        else if (event) {
            Market.CalcBody();
        }
		else {
			HTML.CloseOpenBox('Market');
			return;
		}

        Market.CalcBody();
    },


	/**
	 * Main function for all the data
	 */
    CalcBody: () => {
        let h = [];

        // goods the research still needs, read by TestFilter
        Market._NeededResearchGoodsCache = Market.NeededForResearch
            ? Technologies.GetNeededResearchGoods()
            : null;

        Market.SaveFilters();

        // Filters
        const check = (key, label, tooltip = '') => `<label class="game-cursor"><input data-filter="${key}" class="game-cursor" ${Market[key] ? 'checked' : ''} type="checkbox"${tooltip ? ` title="${HTML.i18nTooltip(i18n(tooltip))}"` : ''}>${i18n(label)}</label>`;

        h.push('<div class="dark-bg" style="margin-bottom: 3px;">');
        h.push('<div style="float:right" class="text-right p5"><span class="btn" onclick="MarketOffers.Show(false)">'+i18n('Boxes.MarketOffers.Title')+'</span><br>');
        h.push('<span class="btn my-5" onclick="MarketOffers.ShowEvents(false)">'+i18n('Boxes.MarketOffers.Events') +'</span></div>');
        h.push('<table class="filters">');
        h.push('<thead class="sticky">');
        h.push('<tr>');
        h.push(`<th colspan="2" class="text-left"><span class="btn btn-slim" id="marketResetFilters" title="${HTML.i18nTooltip(i18n('Boxes.Market.ResetFiltersTT'))}">${i18n('Boxes.Market.ResetFilters')}</span></th>`);
        h.push('<th class="text-left">' + i18n('Boxes.Market.TradePartner') + '</th>');
        h.push('<th class="text-left">' + i18n('Boxes.Market.TradeForGoods') + '</th>');
        h.push('<th class="text-left">' + i18n('Boxes.Market.Rating') + '</th>');
        h.push('</tr>');
        h.push('</thead>');

        h.push('<tr>');
        h.push(`<td>${i18n('Boxes.Market.Offer')}</td><td>${Market.GoodSelect('Offer')}</td>`);
        h.push(`<td>${check('TradePartnerNeighbor', 'Boxes.Market.TradePartnerNeighbor')}</td>`);
        h.push(`<td>${check('TradeForHigher', 'Boxes.Market.TradeForHigher')}</td>`);
        h.push(`<td>${check('TradeAdvantage', 'Boxes.Market.TradeAdvantage')}</td>`);
        h.push('</tr>');

        h.push('<tr>');
        h.push(`<td>${i18n('Boxes.Market.Need')}</td><td>${Market.GoodSelect('Need')}</td>`);
        h.push(`<td>${check('TradePartnerGuild', 'Boxes.Market.TradePartnerGuild')}</td>`);
        h.push(`<td>${check('TradeForEqual', 'Boxes.Market.TradeForEqual')}</td>`);
        h.push(`<td>${check('TradeFairStock', 'Boxes.Market.TradeFairStock', 'Boxes.Market.TradeFairStockTT')}</td>`);
        h.push('</tr>');

        h.push('<tr>');
        h.push('<td><label class="game-cursor" for="minquantity">' + i18n('Boxes.Market.MinQuantity') + '</label></td>');
        h.push('<td title="' + HTML.i18nTooltip(i18n('Boxes.Market.TTMinQuantity')) + '"><input type="number" id="minquantity" step="1" min="0" max="1000000" value="' + Market.MinQuantity + '"></td>');
        h.push(`<td>${check('TradePartnerFriend', 'Boxes.Market.TradePartnerFriend')}</td>`);
        h.push(`<td>${check('TradeForLower', 'Boxes.Market.TradeForLower')}</td>`);
        h.push(`<td>${check('TradeFair', 'Boxes.Market.TradeFair')}</td>`);
        h.push('</tr>');

        h.push('<tr>');
        h.push('<td><label class="game-cursor" for="maxresults">' + i18n('Boxes.Market.MaxResults') + '</label></td>');
        h.push('<td><input type="number" id="maxresults" step="1" min="1" max="1000000" value="' + Market.MaxResults + '"></td>');
        h.push(`<td>${check('ShowOwnOffers', 'Boxes.Market.ShowOwnOffers')}</td>`);
        h.push('<td></td>');
        h.push(`<td>${check('TradeDisadvantage', 'Boxes.Market.TradeDisadvantage')}</td>`);
        h.push('</tr>');

        h.push('<tr>');
        h.push(`<td colspan="2">${check('OnlyAffordable', 'Boxes.Market.OnlyAffordable')}</td>`);
        h.push(`<td colspan="3">${check('NeededForResearch', 'Boxes.Market.NeededForResearch', 'Boxes.Market.NeededForResearchTT')}</td>`);
        h.push('</tr>');

        h.push('</table>');
        h.push('</div>');

        // Table
        h.push('<table class="foe-table exportable">');

        h.push('<thead class="sticky">');
        h.push('<tr>');
        h.push('<th data-export2="Offered goods" data-export3="Offered amount" colspan="3">' + i18n('Boxes.Market.OfferColumn') + '</th>');
        h.push('<th data-export2="Requested goods" data-export3="Requested amount" colspan="3">' + i18n('Boxes.Market.NeedColumn') + '</th>');
        h.push('<th data-export="Rate">' + i18n('Boxes.Market.RateColumn') + '</th>');
        h.push('<th data-export="Player">' + i18n('Boxes.Market.PlayerColumn') + '</th>');
        h.push('<th>' + i18n('Boxes.Market.PageColumn') + '</th>');
        h.push('</tr>');
        h.push('</thead>');

        let Counter = 0;
        let Pos = 0,
            OwnPos = 0;
        for (let i = 0; i < Market.Trades.length; i++)
        {
            if (Counter >= Market.MaxResults) break;

            let Trade = Market.Trades[i];
            if (Market.TestFilter(Trade)) {
                let OfferGoodID = Trade['offer']['good_id'],
                    NeedGoodID = Trade['need']['good_id'],
                    OfferEra = Technologies.Eras[GoodsData[OfferGoodID]['era']],
                    NeedEra = Technologies.Eras[GoodsData[NeedGoodID]['era']],
                    OfferTT = HTML.i18nReplacer(i18n('Boxes.Market.OfferTT'), { 'era': i18n('Eras.' + OfferEra), 'stock': HTML.Format(ResourceStock[OfferGoodID]) }),
                    NeedTT = HTML.i18nReplacer(i18n('Boxes.Market.NeedTT'), { 'era': i18n('Eras.' + NeedEra), 'stock': HTML.Format(ResourceStock[NeedGoodID]) }),
                    CurrentPos = (Trade['merchant']['is_self'] ? OwnPos : Pos);

                h.push('<tr>');
                h.push('<td class="goods-image"><span class="goods-sprite sprite-35 ' + GoodsData[OfferGoodID]['id'] +'"></span></td>');
                h.push('<td><strong class="td-tooltip" title="' + HTML.i18nTooltip(OfferTT) + '">' + GoodsData[OfferGoodID]['name'] + '</strong></td>');
                h.push('<td><strong class="td-tooltip" title="' + HTML.i18nTooltip(OfferTT) + '">' + Trade['offer']['value'] + '</strong></td>');
                h.push('<td class="goods-image"><span class="goods-sprite sprite-35 ' + GoodsData[NeedGoodID]['id'] +'"></span></td>');
                h.push('<td><strong class="td-tooltip" title="' + HTML.i18nTooltip(NeedTT) + '">' + GoodsData[NeedGoodID]['name'] + '</strong></td>');
                h.push('<td><strong class="td-tooltip" title="' + HTML.i18nTooltip(NeedTT) + '">' + Trade['need']['value'] + '</strong></td>');
                h.push('<td class="text-center">' + HTML.Format(MainParser.round(Trade['offer']['value'] / Trade['need']['value'] * 100) / 100) + '</td>');
                h.push('<td>' + Trade['merchant']['name'] + '</td>');
                h.push('<td class="text-center">' + (Math.floor(CurrentPos / 10 + 1)) + '-' + (CurrentPos % 10 + 1) + '</td>');
                h.push('</tr>');

                Counter += 1;
            }

            if (Trade['merchant']['is_self']) { //Eigene Handel rausfiltern
                OwnPos += 1;
            }
            else {
                Pos += 1;
            }
        }

        h.push('</table>');

		$('#MarketBody').html(h.join('')).promise().done(function(){
            HTML.Dropdown();

            $('#Market').find('.custom-options').each(function () {
                let func = $(this).data('function');
                let ScrollPos = Market.ScrollPositions[func];
                if (ScrollPos) $(this).scrollTop(ScrollPos);
            });

		});

        $('.td-tooltip').tooltip({
            html: true,
            container: '#Market'
        });

    },


	/**
	 * Dropdown of all goods, grouped by era, for the offer or the need filter.
	 *
	 * @param {'Offer'|'Need'} func filter the dropdown sets
	 * @returns {string} html
	 */
    GoodSelect: (func) => {
        const options = [];
        let ID = 0,
            label = i18n('Boxes.Market.AllGoods');

        const option = (text, cls = '') => {
            if (ID === Market[func]) label = text;
            options.push(`<span class="custom-option${cls}${ID === Market[func] ? ' selected' : ''}" data-value="${ID}">${text}</span>`);
            ID++;
        };

        option(i18n('Boxes.Market.AllGoods'));
        for (let era = 0; era < Technologies.Eras.NextEra - Technologies.Eras.BronzeAge; era++) {
            if (GoodsList.length < 5 * (era + 1)) break; // era does not exist yet

            option(i18n('Eras.' + (era + Technologies.Eras.BronzeAge)), ' era');
            for (let i = 0; i < 5; i++) option(GoodsList[5 * era + i]['name']);
        }

        return `<div class="custom-select-wrapper">
            <div class="custom-select">
                <div class="custom-select__trigger"><span class="trigger">${label}</span><div class="arrow"></div></div>
                <div class="custom-options" data-function="${func}">${options.join('')}</div>
            </div>
        </div>`;
    },


	/**
	 * Filter function
	 *
	 * @param Trade
	 * @returns {boolean}
	 */
    TestFilter: (Trade) => {
        if (Trade['id'] < 0) { // 10:1 Händler immer ausblenden
            return false;
        }

        //Offer
        if (!Market.TestGoodFilter(Trade['offer']['good_id'], Market.Offer)) {
            return false;
        }

        //Need
        if (!Market.TestGoodFilter(Trade['need']['good_id'], Market.Need)) {
            return false;
        }

        //MinQuantity
        if(!(Trade['merchant']['is_guild_member'] || Trade['offer']['value'] >= Market.MinQuantity)) { //ignore MinQuanity for guild members
            return false;
        }

        // only Affordable
        if (Market.OnlyAffordable && Trade.need.value > (ResourceStock[Trade.need.good_id] || 0)) {
            return false;
        }

        // nur Angebote, deren angebotenes Gut für die Forschung (gemäß
        // Technologies-Ansicht) noch benötigt wird
        if (Market._NeededResearchGoodsCache && !Market._NeededResearchGoodsCache.has(Trade['offer']['good_id'])) {
            return false;
        }

        //Tradepartner
        let IsOwnOffer = Trade['merchant']['is_self'];
        if (IsOwnOffer) {
            if (!Market.ShowOwnOffers) {
                return false;
            }
        }
        else { //Not self
            if (!((Market.TradePartnerNeighbor && Trade['merchant']['is_neighbor']) || (Market.TradePartnerGuild && Trade['merchant']['is_guild_member']) || (Market.TradePartnerFriend && Trade['merchant']['is_friend']))) {
                return false;
            }
        }

        let OfferGoodID = Trade['offer']['good_id'],
            NeedGoodID = Trade['need']['good_id'],
            OfferEra = Technologies.Eras[GoodsData[OfferGoodID]['era']],
            NeedEra = Technologies.Eras[GoodsData[NeedGoodID]['era']],
            EraDiff = OfferEra - NeedEra;

        if (EraDiff > 0 && !Market.TradeForHigher) {
            return false;
        }
        if (EraDiff === 0 && !Market.TradeForEqual) {
            return false;
        }
        if (EraDiff < 0 && !Market.TradeForLower) {
            return false;
        }

        let Rate = Trade['offer']['value'] / Trade['need']['value'];
        let Rating = Rate * Math.pow(2, EraDiff);

        let CurrentTradeAdvantage = (IsOwnOffer ? Market.TradeDisadvantage : Market.TradeAdvantage);
        if (Rating > 1 && !CurrentTradeAdvantage) {
            return false;
        }

        if (Rating === 1) { // Fair
            let CurrentOfferValue = (IsOwnOffer ? Trade['need']['value'] : Trade['offer']['value']),
                CurrentNeedValue = (IsOwnOffer ? Trade['offer']['value'] : Trade['need']['value']);

            if (ResourceStock[OfferGoodID] + CurrentOfferValue/2 < ResourceStock[NeedGoodID] - CurrentNeedValue/2) { //Stock is higher
                if (!Market.TradeFairStock) {
                    return false;
                }
            }
            else { // Stock is lower or equal
                if (!Market.TradeFair) {
                    return false;
                }
            }
        }

        let CurrentTradeDisdvantage = (IsOwnOffer ? Market.TradeAdvantage : Market.TradeDisadvantage);
        if (Rating < 1 && !CurrentTradeDisdvantage) {
            return false;
        }

        return true;
    },


	/**
	 * Filter function
	 *
	 * @param TradeGood
	 * @param GoodCode
	 * @returns {boolean}
	 */
    TestGoodFilter: (TradeGood, GoodCode) => {
        if (GoodCode === 0) return true;

        GoodCode -= 1;

        let EraIndex = Math.floor(GoodCode / 6);
        let ID = GoodCode % 6;

        let AllowedGoods = [];
        if (ID === 0) {
            for (let i = 0; i < 5; i++) {
                AllowedGoods.push(GoodsList[EraIndex * 5 + i]['id']);
            }
        }
        else {
            AllowedGoods.push(GoodsList[EraIndex * 5 + ID - 1]['id']);
        }

        for (let i = 0; i < AllowedGoods.length; i++) {
            if (TradeGood === AllowedGoods[i]) return true;
        }
        return false
    },

    /**
    *
    */
    ShowSettingsButton: () => {
		let autoOpen = Settings.GetSetting('ShowMarketFilter');

        let h = [];
        h.push(`${i18n('Boxes.General.Export')}: <span class="btn-group"><button class="btn" onclick="HTML.ExportTable($('#MarketBody').find('.foe-table.exportable'), 'csv', 'Market')">CSV</button>`);
        h.push(`<button class="btn" onclick="HTML.ExportTable($('#MarketBody').find('.foe-table.exportable'), 'json', 'Market')">JSON</button></span>`);
        h.push(`<p><input id="autoStartMarket" name="autoStartMarket" value="1" type="checkbox" ${(autoOpen === true) ? ' checked="checked"' : ''} /> <label for="autoStartMarket">${i18n('Boxes.Market.Settings.Autostart')}</label></p>`);

        h.push(`<p><button onclick="Market.SaveSettings()" id="save-market-settings" class="btn" style="width:100%">${i18n('Boxes.Settings.Save')}</button></p>`);

        $('#MarketSettingsBox').html(h.join(''));
    },

    /**
    *
    */
    SaveSettings: () => {
        let value = false;
		if ($("#autoStartMarket").is(':checked'))
			value = true;

		localStorage.setItem('ShowMarketFilter', value);
		$(`#MarketSettingsBox`).remove();
    },
};

Market.LoadFilters();
