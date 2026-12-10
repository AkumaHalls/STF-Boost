'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/steam-features');

const SteamUser = {
    EPersonaState: { Online: 1, Away: 3, Invisible: 7 },
    EClientUIMode: { None: 0, BigPicture: 1, Mobile: 2, Web: 3 },
};

test('parser de insígnias encontra drops restantes e ignora concluídos', () => {
    const html = `
        <div class="badge_row"><a href="/gamecards/730/">CS2</a><span>3 card drops remaining</span></div>
        <div class="badge_row"><a href="/gamecards/570/">Dota</a><span>No card drops remaining</span></div>
        <div class="badge_row"><a href="/gamecards/440/">TF2</a><span>1 card drop remaining</span></div>`;
    assert.deepEqual(F.parseCardDrops(html), [{ appid: 730, remaining: 3 }, { appid: 440, remaining: 1 }]);
});

test('parser tolera HTML vazio/malformado sem inventar jogos', () => {
    assert.deepEqual(F.parseCardDrops(''), []);
    assert.deepEqual(F.parseCardDrops('<div class="badge_row">sem appid</div>'), []);
});

test('hideRecentActivity preenche os três últimos jogos sem apagar privacidade', () => {
    const games = F.buildGamesToPlay({
        games: [730],
        ownedGames: [{ appid: 570 }, { appid: 440 }],
        settings: { hideRecentActivity: true },
    });
    assert.deepEqual(games, [730, 570, 440]);
});

test('hideRecentActivity mantém título customizado e completa com jogos gratuitos', () => {
    const games = F.buildGamesToPlay({
        games: [1],
        ownedGames: [],
        settings: { hideRecentActivity: true, customTitleEnabled: true, customInGameTitle: 'STF Boost' },
    });
    assert.equal(games[0], 'STF Boost');
    assert.equal(games.length, 4);
    assert.deepEqual(games.slice(1), [730, 570, 440]);
});

test('Card Farmer usa drops primeiro; sem drops volta aos jogos normais', () => {
    const base = { games: [730], settings: { cardFarmer: true } };
    assert.deepEqual(F.buildGamesToPlay({ ...base, cardDropGames: [440, 570] }), [440, 570]);
    assert.deepEqual(F.buildGamesToPlay({ ...base, cardDropGames: [] }), [730]);
});

test('persona e UI mode mantêm compatibilidade com appearOffline legado', () => {
    assert.equal(F.personaStateEnum({ appearOffline: true }, SteamUser), 7);
    assert.equal(F.personaStateEnum({ personaState: 'away' }, SteamUser), 3);
    assert.equal(F.uiModeEnum({ uiMode: 'mobile' }, SteamUser), 2);
});

test('Auto Stop calcula meta de horas farmadas e só dispara ao atingir', () => {
    const target = F.autoStopTarget({ settings: { autoStop: true, autoStopHours: 2 }, autoStopTargetFarmedMs: null }, 1000);
    assert.equal(target, 1000 + 2 * 3600000);
    const acc = { settings: { autoStop: true, autoStopHours: 2 }, autoStopTargetFarmedMs: target };
    assert.equal(F.autoStopReached(acc, target - 1), false);
    assert.equal(F.autoStopReached(acc, target), true);
    assert.equal(F.autoStopReached({ ...acc, settings: { autoStop: false } }, target + 1), false);
});