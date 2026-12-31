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

FoEproxy.addHandler('BoostService', 'getAllBoosts', (data, postData) => {
    Boosts.Add(data.responseData);
    if (Boosts.first) {
        Boosts.first = false;
        Boosts.InitQIAP();
        // the gold contribution boost is complete now (great buildings and research)
        MainParser.FollowArkBonusGold();
    }
});
FoEproxy.addHandler('BoostService', 'addBoost', (data,postData)=> {
    if (postData[0].requestClass == "CityMapService") return;
    if (postData[0].requestData[0]?.additionalPayload?.cityMapEntity) return;
    if (postData[0].requestData[0]?.additionalPayload?.mapEntityId) return;
	Boosts.Add([data.responseData]);
});
FoEproxy.addHandler('BoostService', 'removeBoost', (data)=> {
	Boosts.Remove([{boostId:data.responseData}]);
});
FoEproxy.addHandler('StartupService', 'getData', (data, postData) => {
    Boosts.InitLB(data.responseData.city_map.entities.filter(x=>x.type=="greatbuilding"));
    Boosts.TimeIn.add(data.responseData.city_map.entities.filter(x=>x.state.decaysAt || x.state.__class__=="ConstructionState"));
}),
FoEproxy.addHandler('CityMapService', 'placeBuilding', (data, postData) => {
    Boosts.TimeIn.add(data.responseData);
});
FoEproxy.addHandler('CityMapService', 'moveEntities', (data, postData) => {
    Boosts.TimeIn.add(data.responseData);
});
FoEproxy.addHandler('CityMapService', 'updateEntity', (data, postData) => {
    let buildings=data.responseData.filter(x=>x.type!="greatbuilding")
    Boosts.TimeIn.add(buildings);
});
FoEproxy.addHandler('CityMapService', 'removeBuilding', (data, postData) => {
    Boosts.Remove(postData[0].requestData.map(b=>({entityId:b})));
});
FoEproxy.addHandler('CityMapService', 'reset', (data, postData) => {
    Boosts.InitLB(data.responseData.filter(x=>x.type=="greatbuilding"));
    Boosts.TimeIn.add(data.responseData.filter(x=>x.type!="greatbuilding"));
});
FoEproxy.addHandler('CityMapService', 'getCityMap', (data, postData) => {
    if (data.responseData.gridId!=="guild_raids") return
    Boosts.TimeIn.add(data.responseData.entities);
});


let Boosts = {
    first:true, // until the boost service has delivered all boosts
    ListByType:{},
    CastleSystem:[],
    Ark:0,
    // raw sums behind `Sums`: additive boosts and the multiplier boosts of the prestige rework
    // ("multiplies and adds your total attack by X%": effective = floor(additive * (1 + multiplier / 100)))
    Additive: {},
    Multipliers: {},
    // features the general boosts count in as well (quantum incursion has its own boosts only)
    GeneralFeatures: ['battleground', 'guild_expedition'],
    percent: (x) => {
        return [
            "diplomacy",
            "guild_raids_action_points_collection",
            "guild_raids_goods_start",
            "guild_raids_units_start",
            "guild_raids_supplies_start",
            "guild_raids_coins_start",
            "guild_raids_action_points_capacity"
        ].includes(x) ? "" : "%"
    },
    Mapper: {
        'supplies_boost': ['supply_production'],
        'happiness': ['happiness_amount'],
        'military_boost': ['att_boost_attacker', 'def_boost_attacker'],
        'att_def_boost_attacker': ['att_boost_attacker', 'def_boost_attacker'],
        'fierce_resistance': ['att_boost_defender', 'def_boost_defender'],
        'att_def_boost_defender': ['att_boost_defender', 'def_boost_defender'],
        'att_def_boost_attacker_defender': ['att_boost_attacker', 'def_boost_attacker', 'att_boost_defender', 'def_boost_defender'],
        'advanced_tactics': ['att_boost_attacker', 'def_boost_attacker', 'att_boost_defender', 'def_boost_defender'],
        // feature specific great building boosts (e.g. Arc / Himeji / Observatory in GBG, Château / Blue Galaxy / Zeus in GE)
        'attack_boost': ['att_boost_attacker'],
        'attacker_defense_boost': ['def_boost_attacker'],
        'defender_attack_boost': ['att_boost_defender'],
        'defense_boost': ['def_boost_defender'],
        'money_boost': ['coin_production'],
    },
    Sums: {
        'att_boost_attacker': 0,
        'def_boost_attacker': 0,
        'att_boost_defender': 0,
        'def_boost_defender': 0,
        'goods_production': 0,
        'special_goods_production': 0,
        'guild_raids-att_boost_attacker': 0,
        'guild_raids-def_boost_attacker': 0,
        'guild_raids-att_boost_defender': 0,
        'guild_raids-def_boost_defender': 0,
        'guild_expedition-att_boost_attacker': 0,
        'guild_expedition-def_boost_attacker': 0,
        'guild_expedition-att_boost_defender': 0,
        'guild_expedition-def_boost_defender': 0,
        'battleground-att_boost_attacker': 0,
        'battleground-def_boost_attacker': 0,
        'battleground-att_boost_defender': 0,
        'battleground-def_boost_defender': 0,
        'critical_hit_chance': 0,
        'coin_production': 0,
        'supply_production': 0,
        'forge_points_production':0,
        'guild_goods_production':0,
        'guild_raids_action_points_collection': 0,
        'guild_raids_action_points_capacity': 0,
        'guild_raids_coins_production': 0,
        'guild_raids_coins_start': 0,
        'guild_raids_supplies_production': 0,
        'guild_raids_supplies_start': 0,
        'guild_raids_goods_start': 0,
        'guild_raids_units_start': 0,
        'contribution_boost': 0,
        'contribution_boost_gold': 0,
    },
    noSettlement: {
        'guild_raids_action_points_collection': 0,
        'guild_raids_action_points_capacity': 0,
        'guild_raids-att_boost_attacker': 0,
        'guild_raids-def_boost_attacker': 0,
        'guild_raids-att_boost_defender': 0,
        'guild_raids-def_boost_defender': 0,
        'guild_raids_coins_production': 0,
        'guild_raids_supplies_production': 0
    },
    Init:()=>{
        for (let boost of Object.keys(Boosts.Sums)) {
            Boosts.ListByType[boost] = [];
        }
    },

    InitLB: async (LBs) => {

        // MainParser.GetGBBonuses supports the classic single `bonus` field and the `bonuses`
        // array of the prestige rework and completes the targeted feature and the
        // multiplier flag from the metadata (production bonuses are no boosts)
        let boosts=LBs.filter(x=>x.player_id == ExtPlayerID).flatMap(x=>
            MainParser.GetGBBonuses(x)
                .filter(b=>b?.type && b.bonusCategory?.value !== 'productionBonus')
                .map(b=>({
                    entityId: x.entityId||x.id,
                    origin: "greatBuilding",
                    type: b.type,
                    // keep the feature (battleground / guild_expedition), otherwise getFeatureType treats it as general boost
                    targetedFeature: b.targetedFeature || "all",
                    value: b.value || 0,
                    isMultiplier: !!b.isBonusMultiplier
                }))
        )
        Boosts.Remove(boosts)
        Boosts.Add(boosts)
    },
    InitQIAP: async () => {
        await ExistenceConfirmed(() => GoodsData.guild_raids_action_points != null);
        QIActions.capacity  = (GoodsData.guild_raids_action_points?.abilities?.autoRefill?.maxAmount || 200000) - Boosts.Sums['guild_raids_action_points_capacity'];

    },
    getFeatureType: (bonus) => {
        let Type = bonus.type;
        if (Type.includes("attacker")||Type.includes("defender")) {
            feature = bonus.feature || bonus.targetedFeature || "all";
            return (feature != "all" ? feature + "-" : "") + Type;
        }
        return Type;
    },

    /**
         * Collects active boosts from the city
         *
         * @param d
         */
    Add: (AllBoosts) => {
        if (!AllBoosts || AllBoosts.length==0) return

        for (let b of AllBoosts||[]) {
            if (b.type == 'happiness') continue; // => handled in productions.js
            if (b.type == 'life_support') continue; // => handled in productions.js
            if (b.origin == "castle_system") {
                Boosts.CastleSystem.push(b)
            }

            if (b.origin === "inventory_item") {
                BoostPotions.activate(b.type,{expire:b.expireTime,target:b.targetedFeature||"all",value:b.value})
                if (b.expireTime) {
                    BoostPotions.TimeOut?.add(b)
                }
            }

            let mapped = Boosts.Mapper[b.type]?.map(x=>{
                    let a = structuredClone(b)
                    a.type = x
                    return a
                }) || [structuredClone(b)]
            for (let m of mapped) {
                m.type = Boosts.getFeatureType(m);
                // multiplier boosts (prestige rework great buildings, boost entries of the game) are kept apart
                m.isMultiplier = !!(b.isMultiplier || b.isBonusMultiplier || b.isBoostMultiplier);
                Boosts.ListByType[m.type]?.push(m);
            }
        }
        Boosts.updateSums();
    },

    /**
     * Effective total of a boost type like the game: the additive boosts multiplied by the
     * multiplier boosts ("multiplies and adds your total attack by X%").
     *
     * @param {number} additive Sum of the additive boosts
     * @param {number} multiplier Sum of the multiplier boosts in percent
     * @returns {number}
     */
    effective: (additive, multiplier) => {
        return (multiplier ? Math.floor(Math.max(0, additive) * (1 + multiplier / 100)) : additive);
    },

    /**
     * Additive sum of a boost type, optionally of a targeted feature (battleground, guild_expedition, ...).
     * Used to rate a multiplier boost by the percent it actually adds on top.
     *
     * @param {string} type e.g. 'att_boost_attacker'
     * @param {string} [feature='all']
     * @returns {number}
     */
    AdditiveSum: (type, feature = 'all') => {
        const key = Boosts.getFeatureType({ type: type, feature: feature });
        return (Boosts.Additive[key] || 0) + (Boosts.GeneralFeatures.includes(feature) ? (Boosts.Additive[type] || 0) : 0);
    },

    /**
     * Total of a boost type within a feature like the game (BoostModel._getArmyUnitsBoosts):
     * the general and the feature boosts form one pool, the multipliers of both apply to the
     * additive sum of both — not each multiplier to its own share.
     *
     * @param {string} type e.g. 'att_boost_attacker'
     * @param {string} [feature='all']
     * @returns {number}
     */
    Total: (type, feature = 'all') => {
        const key = Boosts.getFeatureType({ type: type, feature: feature });
        if (!Boosts.GeneralFeatures.includes(feature)) return Boosts.Sums[key] || 0;

        return Boosts.effective(
            (Boosts.Additive[type] || 0) + (Boosts.Additive[key] || 0),
            (Boosts.Multipliers[type] || 0) + (Boosts.Multipliers[key] || 0)
        );
    },

    updateSums: () => {
        for (let boost of Object.keys(Boosts.Sums)) {
            let additive = 0, multiplier = 0, additiveCity = 0, multiplierCity = 0;
            for (let b of Boosts.ListByType[boost]) {
                const inCity = (!b.entityId || MainParser.CityMapData[b.entityId]);
                if (b.isMultiplier) {
                    multiplier += b.value;
                    if (inCity) multiplierCity += b.value;
                }
                else {
                    additive += b.value;
                    if (inCity) additiveCity += b.value;
                }
            }
            Boosts.Additive[boost] = additive;
            Boosts.Multipliers[boost] = multiplier;
            Boosts.Sums[boost] = Boosts.effective(additive, multiplier);
            Boosts.noSettlement[boost] = Boosts.effective(additiveCity, multiplierCity);
        }

        // contribution boosts of all sources (great buildings, boost service) for the calculators
        if (typeof MainParser !== 'undefined' && MainParser.updateArkBonus) {
            MainParser.updateArkBonus(Boosts.Sums['contribution_boost'], 'Boosts');
            MainParser.updateArkBonus(Boosts.Sums['contribution_boost_gold'], 'Boosts', 'gold');
        }

        FoEproxy.triggerFoeHelperHandler("BoostsUpdated");
    },
    TimeIn: {
        list:[],
        next:null,
        id:null,
        add: async (buildings)=>{
            await StartUpDone
            let addToList = (boost)=>{
                if (!Array.isArray(boost.type)) boost.type=[boost.type]
                for (type of boost.type||[boost.type]) {
                    b=structuredClone(boost)
                    b.type = type
                    Boosts.TimeIn.list.push(b)
                }
                if (!Boosts.Timer.id || !Boosts.Timer.next || boost.startTime < Boosts.Timer.next) {
                    clearTimeout(Boosts.Timer.id)
                    Boosts.Timer.id = setTimeout(Boosts.Timer.execute, (boost.startTime - GameTime.get() + 2)*1000)
                    Boosts.Timer.next = boost.startTime
                }
                //localStorage.setItem("Boosts.TimeIn.list", JSON.stringify(Boosts.TimeIn.list.filter(x=>!MainParser.CityMapData[x.entityId])))
            }
            let boostsToAddDirectly=[]
            for (let building of buildings||[]) {
                if (!building.id) continue
                Boosts.Remove([{entityId:building.id}])
                let metaData = structuredClone(MainParser.CityEntities[building.cityentity_id])
                let era = Technologies.getEraName(building.cityentity_id, building.level)
                let NCE=CityBuildings.createBuilding(metaData, era, building)
                if (!NCE.boosts||NCE.boosts.length==0) continue
                for (let boost of NCE.boosts||[]) {
                    boost.startTime = building.state.next_state_transition_at
                    boost.entityId = building.id
                    boost.origin = "building"
                    if (metaData?.components?.AllAge?.limited) {
                        boost.expireTime = building.state.decaysAt || building.state.next_state_transition_at + metaData.components.AllAge.limited.config.expireTime
                        Boosts.TimeOut.add(boost)
                    }
                    if (building.state.__class__=="ConstructionState" && (building.state.pausedAt||boost.type=="")) {
                        addToList(boost)
                    } else if (!building.state.pausedAt) {
                        if (!Array.isArray(boost.type)) boost.type=[boost.type]
                        for (type of boost.type) {
                            let b=structuredClone(boost)
                            b.type = type
                            boostsToAddDirectly.push(b)
                        }
                    }
                }

                if (metaData?.components?.AllAge?.limited) {
                    let target = metaData.components.AllAge.limited.config.targetCityEntityId
                    let metaTarget = structuredClone(MainParser.CityEntities[target])
                    let era = Technologies.getEraName(building.cityentity_id, building.level)
                    let NCE=CityBuildings.createBuilding(metaTarget, era)
                    for (let boost of NCE.boosts||[]) {
                        boost.startTime = building.state.decaysAt || building.state.next_state_transition_at + metaData.components.AllAge.limited.config.expireTime
                        boost.entityId = building.id
                        boost.origin = "building"
                        addToList(boost)
                    }
                }
            }
            Boosts.Add(boostsToAddDirectly)
        },
    },
    TimeOut:{
        list:[],
        add:(boost)=>{
            if (!Boosts.TimeOut.id || !Boosts.Timer.next || boost.expireTime < Boosts.TimeOut.next) {
                clearTimeout(Boosts.Timer.id)
                Boosts.Timer.id = setTimeout(Boosts.Timer.execute, (boost.expireTime - GameTime.get() + 2)*1000)
                Boosts.Timer.next = boost.expireTime
            }
            Boosts.TimeOut.list.push(boost)
        },
    },
    Timer:{
        next:null,
        id:null,
        execute:()=>{

            let refTime=GameTime.get()
            let toRemove = Boosts.TimeOut.list.filter(x=>x.expireTime<=refTime)
            Boosts.TimeOut.list = Boosts.TimeOut.list.filter(x=>x.expireTime>refTime)
            Boosts.Remove(toRemove)

            let toAdd = Boosts.TimeIn.list.filter(x=>x.startTime<=refTime)
            Boosts.TimeIn.list = Boosts.TimeIn.list.filter(x=>x.startTime>refTime)
            Boosts.Add(toAdd)
            let list=[...Boosts.TimeOut.list,...Boosts.TimeIn.list].map(x=>x.startTime||x.expireTime)
            let next=Math.min(...list)
            clearTimeout(Boosts.Timer.id)
            Boosts.Timer.id=null
            if (list.length>0) Boosts.Timer.id = setTimeout(Boosts.Timer.execute, (next - GameTime.get() + 2)*1000)
        },
    },
    Remove: (boosts) => {
        if (!boosts || boosts.length==0) return
        for (b of boosts||[]) {
            for (let type of Object.keys(Boosts.ListByType)) {
                if (b.boostId) {
                    Boosts.ListByType[type] = Boosts.ListByType[type].filter(x=>x.id!=b.boostId);
                }
                if (b.entityId) {
                    Boosts.ListByType[type] = Boosts.ListByType[type].filter(x=>x.entityId!=b.entityId);
                }
            }
            if (b.entityId) {
                Boosts.TimeIn.list = Boosts.TimeIn.list.filter(x=>x.entityId!=b.entityId);
            }
        }
        Boosts.updateSums();
    },

}

Boosts.Init();