'use strict';

const FREE_GAME_FALLBACKS = [730, 570, 440]; // CS2, Dota 2 e Team Fortress 2 (gratuitos)

function hasCustomTitle(settings) {
    const s = settings || {};
    return s.customTitleEnabled !== false && typeof s.customInGameTitle === 'string' && s.customInGameTitle.trim().length > 0;
}

function hasCustomAwayMessage(settings) {
    const s = settings || {};
    return s.customAwayEnabled !== false && typeof s.customAwayMessage === 'string' && s.customAwayMessage.trim().length > 0;
}

function personaStateValue(settings) {
    const s = settings || {};
    if (s.personaState) return s.personaState;
    return s.appearOffline ? 'offline' : 'online';
}

function personaStateEnum(settings, SteamUser) {
    const states = {
        online: SteamUser.EPersonaState.Online,
        away: SteamUser.EPersonaState.Away,
        offline: SteamUser.EPersonaState.Invisible,
    };
    return states[personaStateValue(settings)] || states.online;
}

function uiModeEnum(settings, SteamUser) {
    const modes = {
        none: SteamUser.EClientUIMode.None,
        big_picture: SteamUser.EClientUIMode.BigPicture,
        mobile: SteamUser.EClientUIMode.Mobile,
        web: SteamUser.EClientUIMode.Web,
    };
    return modes[(settings && settings.uiMode) || 'none'] || modes.none;
}

function uniqueAppIds(values) {
    const out = [];
    const seen = new Set();
    for (const value of values || []) {
        const appid = Number.parseInt(value, 10);
        if (!Number.isInteger(appid) || appid <= 0 || appid >= 2147483647 || seen.has(appid)) continue;
        seen.add(appid);
        out.push(appid);
    }
    return out;
}

// Monta os jogos exibidos como "em uso" na Steam. Quando hideRecentActivity
// está ativo, garante 3 jogos reais para preencher os três cartões de atividade
// recente do perfil — sem alterar as configurações de privacidade da conta.
function buildGamesToPlay(acc) {
    const settings = (acc && acc.settings) || {};
    let games;
    if (settings.cardFarmer && Array.isArray(acc.cardDropGames) && acc.cardDropGames.length > 0) {
        games = uniqueAppIds(acc.cardDropGames);
    } else if (hasCustomTitle(settings)) {
        games = [settings.customInGameTitle.trim()];
    } else {
        games = uniqueAppIds(acc.games);
    }

    if (settings.hideRecentActivity) {
        const customTitle = games.find(g => typeof g === 'string');
        const ids = uniqueAppIds(games);
        const owned = uniqueAppIds((acc.ownedGames || []).map(g => g && g.appid));
        for (const appid of [...owned, ...FREE_GAME_FALLBACKS]) {
            if (ids.length >= 3) break;
            if (!ids.includes(appid)) ids.push(appid);
        }
        games = customTitle ? [customTitle, ...ids] : ids;
    }

    return games.slice(0, 32);
}

// Parser da página pública de insígnias. l=english é usado na requisição para
// manter os textos "card drop(s) remaining" estáveis.
function parseCardDrops(html) {
    const drops = new Map();
    const rows = String(html || '').split(/class=["']badge_row["']/i).slice(1);
    for (const row of rows) {
        if (/No card drops remaining/i.test(row)) continue;
        const appMatch = row.match(/\/gamecards\/(\d+)/i) || row.match(/\/badges\/(\d+)/i);
        const remainingMatch = row.match(/(\d+)\s+card drops?\s+remaining/i);
        if (!appMatch || !remainingMatch) continue;
        const appid = Number.parseInt(appMatch[1], 10);
        const remaining = Number.parseInt(remainingMatch[1], 10);
        if (appid > 0 && remaining > 0) drops.set(appid, remaining);
    }
    return [...drops.entries()].map(([appid, remaining]) => ({ appid, remaining }));
}

function autoStopHours(settings) {
    const hours = Number(settings && settings.autoStopHours);
    return Number.isFinite(hours) && hours > 0 ? hours : null;
}

function autoStopTarget(acc, currentFarmedMs) {
    const settings = (acc && acc.settings) || {};
    if (!settings.autoStop) return null;
    const hours = autoStopHours(settings);
    if (!hours) return null;
    const existing = Number(acc.autoStopTargetFarmedMs);
    if (Number.isFinite(existing) && existing > currentFarmedMs) return existing;
    return currentFarmedMs + Math.round(hours * 60 * 60 * 1000);
}

function autoStopReached(acc, currentFarmedMs) {
    if (!(acc && acc.settings && acc.settings.autoStop)) return false;
    const target = Number(acc.autoStopTargetFarmedMs);
    return Number.isFinite(target) && target > 0 && currentFarmedMs >= target;
}

module.exports = {
    FREE_GAME_FALLBACKS,
    hasCustomTitle,
    hasCustomAwayMessage,
    personaStateValue,
    personaStateEnum,
    uiModeEnum,
    uniqueAppIds,
    buildGamesToPlay,
    parseCardDrops,
    autoStopHours,
    autoStopTarget,
    autoStopReached,
};