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

FoEproxy.addHandler('ChestEventService', 'getOverview', (data, postData) => {

	// is activated?
	if(!Settings.GetSetting('ShowEventChest')){
		return;
	}

    let Chests = data.responseData['chests'];

    let ChestData = [];
    for (let i in Chests) {
        if (!Chests.hasOwnProperty(i)) continue;

        let CurrentChest = [];
        if (!Chests[i]['cost'] || !Chests[i]['cost']['resources']) continue;
        CurrentChest['cost'] = 0;

        for (let ResourceName in Chests[i]['cost']['resources']) {
            if (!Chests[i]['cost']['resources'].hasOwnProperty(ResourceName)) continue;
            CurrentChest['cost'] += Chests[i]['cost']['resources'][ResourceName];
        }

        if (!Chests[i]['grandPrizeContribution']) continue;
        CurrentChest['grandPrizeContribution'] = Chests[i]['grandPrizeContribution'];

        if (!Chests[i]['chest'] || !Chests[i]['chest']['possible_rewards']) continue;
        let PossibleRewards = Chests[i]['chest']['possible_rewards'];

        for (let j = 0; j < PossibleRewards.length; j++) {
            if (!PossibleRewards[j]['reward'] || !PossibleRewards[j]['reward']['flags']) continue;
            if (PossibleRewards[j]['reward']['flags'].includes('timedSpecial')) {
                CurrentChest['dailyprizename'] = PossibleRewards[j]['reward']['name'];
                if (!CurrentChest['drop_chance']) CurrentChest['drop_chance'] = 0;
                CurrentChest['drop_chance'] += PossibleRewards[j]['drop_chance'];
            }
        }

        CurrentChest['costpermainprizestep'] = CurrentChest['cost'] / CurrentChest['grandPrizeContribution'];
        CurrentChest['costperdailyprize'] = CurrentChest['cost'] * 100 / CurrentChest['drop_chance'];

        ChestData[ChestData.length] = CurrentChest;
    }

    // Ungültige Daten => Event wird nicht unterstützt => Fenster nicht anzeigen
    if (ChestData.length === 0) return;

    EventChests.Chests = ChestData;
    EventChests.Show();
});

FoEproxy.addHandler('PresentGameService', 'getOverview', (data, postData) => {

	if(!Settings.GetSetting('ShowEventChest') || !(Settings.GetSetting('EventHelperPresent') === undefined ? true : Settings.GetSetting('EventHelperPresent'))) return;
    let presents = data.responseData.presentList

    let presentData = []
    for (let present of presents) {
        presentData.push(present)
    }

    if (presentData.length === 0) return
    EventPresents.Presents = presentData

    EventPresents.Show()
});

FoEproxy.addHandler('PresentGameService', 'openPresent', (data, postData) => {

	// Presents is only filled by getOverview, which is skipped when the present helper is off
	if(!Settings.GetSetting('ShowEventChest') || !EventPresents.Presents) return
    let presents = data.responseData.updatedPresentList

    for (let present of presents) {
        EventPresents.Presents[present.presentId || 0] = present
    }

    EventPresents.Show()
});

FoEproxy.addHandler('PresentGameService', 'useBooster', (data, postData) => {

	// Presents is only filled by getOverview, which is skipped when the present helper is off
	if(!Settings.GetSetting('ShowEventChest') || !EventPresents.Presents) return
    let presents = data.responseData.updatedPresentList

    for (let present of presents) {
        EventPresents.Presents[present.presentId || 0] = present
    }

    EventPresents.Show()
});

let EventPresents = {
    Presents: null,

    Show: () => {
        if ($('#eventpresents').length === 0) {
            HTML.Box({
                'id': 'eventpresents',
                'title': i18n('Boxes.EventPresents.Title'),
                'auto_close': true,
                'dragdrop': true,
                'minimize': true,
                'resize': true,
			    active_maps:"main"
            });

            HTML.AddCssFile('eventchests');

            Unit.PrepareCoords();
        }

        EventPresents.BuildBox();
    },


    /**
     * Renders the rewards of the board: the ones still to get in the order of the
     * game, below them the collected ones, ticked and crossed out. The game keeps
     * collected and destroyed presents in the list until the board is shuffled.
     */
    BuildBox: () => {
        // change when needed!
        const currencies = ['arthur_event_token_common', 'arthur_event_token_rare'];
        const isUsed = present => present.status.value === 'used';
        const buildingAsset = id => MainParser.CityEntities[id]?.asset_id;
        const h = [];

        h.push('<table class="foe-table">');
        for (const present of [...EventPresents.Presents].sort((a, b) => isUsed(a) - isUsed(b))) {
            const { reward, status } = present;
            if (!reward) continue;

            let asset = reward.iconAssetName;
            let frag = '';

            if (reward.type === 'unit') {
                asset = reward.subType;
            } else if (reward.type === 'building') {
                asset = buildingAsset(reward.subType);
            } else if (asset === 'icon_fragment') {
                const assembled = reward.assembledReward;
                asset = (assembled.type === 'building' ? buildingAsset(assembled.subType) : assembled.iconAssetName);
                frag = `<span class="fragment">${srcLinks.icons('icon_tooltip_fragment')}</span>`;
            }

            const icon = `<img src="${srcLinks.getReward(asset)}" alt="">`;

            h.push(`<tr class="${status.value}">`);
            h.push(`<td class="icon">${icon.includes('antiquedealer_flag') ? '' : icon}${frag}</td>`);
            h.push(`<td>${isUsed(present) ? '<span class="collected">✓</span> ' : ''}${reward.name} `);

            // stock of the event currency, with a warning one below the cap
            if (!isUsed(present) && currencies.includes(reward.subType)) {
                const stock = ResourceStock[reward.subType];
                const cap = FHResourcesList.find(x => x.id === reward.subType)?.abilities?.resourceCap?.amount;
                if (cap) h.push(`&middot; <i${stock === cap - 1 ? ' class="danger"' : ''}>${stock}/${cap}</i>`);
            }

            if (status.value === 'visible') h.push(`<img class="visible" src="${extUrl}css/images/hud/open-eye.png" alt="">`);
            h.push('</td></tr>');
        }
        h.push('</table>');

        $('#eventpresentsBody').html(h.join(''));
    }
}


let EventChests = {
    Chests: null,

    Show: () => {
        return;
        if ($('#eventchests').length === 0) {
            HTML.Box({
                'id': 'eventchests',
                'title': i18n('Boxes.EventChests.Title'),
                'auto_close': true,
                'dragdrop': true,
                'minimize': true,
			    active_maps:"main"
            });

            HTML.AddCssFile('eventchests');
        }

        EventChests.BuildBox();
    },

    BuildBox: () => {
        EventChests.CalcBody();
    },

    CalcBody: () => {
        let h = [];

        h.push('<table class="foe-table">');
        h.push('<thead>' +
            '<tr>' +
            '<th colspan="3" class="text-center">' + i18n('Boxes.EventChests.MainPrize') + '</th>' +
            '<th colspan="3" class="text-center">' + i18n('Boxes.EventChests.MainPrizeTitle') + '</th>' +
            '</tr>' +

            '<tr>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.Cost') + '</th>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.Steps') + '</th>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.CostPerStep') + '</th>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.Chance') + '</th>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.CostPerPrize') + '</th>' +
            '<th class="text-center">' + i18n('Boxes.EventChests.Cost') + '</th>' +
            '</tr>' +

            '</thead>');

        let BestMainPrizeCost = 999999,
            BestDailyPrizeCost = 999999;

        for (let i in EventChests.Chests) {
            if (!EventChests.Chests.hasOwnProperty(i)) continue;

            BestMainPrizeCost = Math.min(BestMainPrizeCost, EventChests.Chests[i]['costpermainprizestep']);
            BestDailyPrizeCost = Math.min(BestDailyPrizeCost, EventChests.Chests[i]['costperdailyprize']);
        }

        for (let i in EventChests.Chests) {
            if (!EventChests.Chests.hasOwnProperty(i)) continue;
            let isBestDaily = EventChests.Chests[i]['costperdailyprize'] <= BestDailyPrizeCost;
            let isBestMain = EventChests.Chests[i]['costpermainprizestep'] <= BestMainPrizeCost;
            h.push('<tr>');
            h.push('<td class="text-center text-bold ' + ( isBestMain ? ' text-success' : 'text-warning') + '">' + EventChests.Chests[i]['cost'] + '</td>');

            h.push('<td class="text-center">' + EventChests.Chests[i]['grandPrizeContribution'] + '</td>');
            h.push('<td class="text-center border-right' + (isBestMain ? ' text-success text-bold' : '') + '">' + MainParser.round(EventChests.Chests[i]['costpermainprizestep'] * 10) / 10 + '</td>');

            h.push('<td class="text-center border-left">' + EventChests.Chests[i]['drop_chance'] + '%</td>');
            h.push('<td class="text-center' + ( isBestDaily? ' text-success text-bold' : '') + '">' + MainParser.round(EventChests.Chests[i]['costperdailyprize']) + '</td>');
            h.push('<td class="text-center text-bold ' + (isBestDaily ? ' text-success' : 'text-warning') + '">' + EventChests.Chests[i]['cost'] + '</td>');
            h.push('</tr>');
        }

        h.push('</table>');

        $('#eventchestsBody').html(h.join(''));
    },
};