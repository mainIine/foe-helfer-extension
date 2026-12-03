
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

FoEproxy.addHandler('RankingService', 'getRanking', (data, postData) => {
    if (data.responseData.category.value != "great_building" || $('#findGBDialog').length === 0) return;
    findGB.check(data.responseData.rankings);
});
FoEproxy.addHandler('GreatBuildingsService', 'getOtherPlayerOverview', (data, postData) => {
    if ($('#findGBDialog').length === 0) return;
    findGB.check(data.responseData);
});

let findGB = {
    list:[],
    found:[],

    init: async () => {
        await ExistenceConfirmed(() => MainParser.CityEntities != null)
        // build into a local array and assign at the end so concurrent init() calls
        // cannot fill the list twice
        let names = [];
        for (let building of Object.values(MainParser.CityEntities)) {
            if(building.type != "greatbuilding") continue;
            names.push(building.name);
        }
        findGB.list = names.sort();
    },

    ShowDialog: async () => {

		if ($('#findGBDialog').length > 0){
			HTML.CloseOpenBox('findGBDialog');

			return;
		}

        // if the box is opened before the building metadata finished loading,
        // retry populating the GB list instead of showing an empty dropdown
        if (findGB.list.length === 0) await findGB.init();

        if ($('#findGBDialog').length === 0) {
            HTML.AddCssFile('findGB');

            HTML.Box({
                id: 'findGBDialog',
                title: i18n('Boxes.findGB.Title'),
                auto_close: true,
                dragdrop: true,
                minimize: true,
                resize: true,
            });
        }

        let html = `<table class="dark-bg w-full"><tr>`;
        html += `<td><select id="GBselect">`;
        html += `<option value="" disabled selected>${i18n("Boxes.findGB.selectGB")}</option>`
        for (const i of findGB.list) {
            html += `<option value="${i}">${i}</option>`
        }
        html += `</select></td>`;
        html += `<td><input type="number" id="GBminLevel" min="0" max ="998" placeholder="${i18n("Boxes.findGB.minLvl")}"></td>`;
        html += `<td><input type="number" id="GBmaxLevel" min="1" max ="999" placeholder="${i18n("Boxes.findGB.maxLvl")}"></td></tr><tr>`;
        html += `<td><input type="checkbox" id="GBhasProgress"><label for="GBhasProgress">${i18n("Boxes.findGB.hasProgress")}</label></td>`;
        html += `<td colspan="2"><input type="button" id="findGBreset" class="btn" value="${i18n("General.Reset")}"></input></td>`;
        html += `</tr></table>`;
        html += `<table id="foundGB" class="foe-table"><thead class="sticky"><tr><th>${i18n("General.Player")}</th><th>${i18n("General.GB")}</th><th>${i18n("General.Level")}</th><th class="text-center">${i18n("Boxes.OwnpartCalculator.Tier")}</th></tr></thead>`

        for (const i of findGB.found) {
            html += findGB.row(i)
        }
        html += `</table>`

        $('#findGBDialogBody').html(html);
        $('#findGBreset').click(() => {
            findGB.found=[];
            findGB.ShowDialog();
        });
    },

    /**
     * Normalises the level filter: empty fields mean "from 0" / "up to 1000", swapped values are turned around.
     * The inputs deliver strings, so they are converted first - compared as text "80" would be greater than "100".
     *
     * @param {string|number} min Content of the "min level" field
     * @param {string|number} max Content of the "max level" field
     * @returns {number[]} [min, max] as numbers in ascending order
     */
    levelRange: (min, max) => {
        const from = min === '' || isNaN(min) ? 0 : Number(min),
            to = max === '' || isNaN(max) ? 1000 : Number(max);

        return from > to ? [to, from] : [from, to];
    },


    /**
     * Adds every GB of a ranking page or of another player's GB list that matches the filter to the result table.
     *
     * @param {Object[]} data Ranking entries or GB overview rows
     */
    check: (data) => {
        let name = $('#GBselect option:selected')[0].value;
        if (name == "") return;
        const [min, max] = findGB.levelRange($('#GBminLevel')[0].value, $('#GBmaxLevel')[0].value);
        let p = $('#GBhasProgress')[0].checked;
        for (let GB of data) {
            let progress = Math.round((((GB.points || 0) + (GB.current_progress || 0))/((GB.requiredPoints || 0) + (GB.max_progress || 0)) || 0)*100);
            if (GB.name == name && GB.level>=min && GB.level<=max && ((p && progress > 0) || !p)) {
                // multi-tier GBs: overview rows carry the tier as {value: 'copper'|'silver'|'gold'}
                let testGB = {player: GB.player.name, GB: GB.name, level: GB.level, playerID:GB.player.player_id, progress:progress, tier: GB.currentTier || null}
                if (!findGB.found.find(obj => obj.player==testGB.player && obj.GB==testGB.GB && obj.level==testGB.level)) {
                    findGB.found.push(testGB);
                    $('#foundGB').append(findGB.row(testGB));
                }
            }
        }
    },

    row: (i) => {
        let tierBadge = (typeof GreatBuildings !== 'undefined' && GreatBuildings.TierBadge) ? GreatBuildings.TierBadge(i.tier) : '';
        return `<tr><td>${MainParser.GetPlayerLink(i.playerID,i.player)}</td><td>${i.GB}</td><td class="progress" style="--p:${i.progress}%">${i.level}</td><td class="text-center">${tierBadge || '-'}</td></tr>`
    }
};

findGB.init();
