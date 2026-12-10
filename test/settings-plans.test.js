'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mod, bindCollections, callRoute } = require('./loader.js');

function findRoute(method, path) {
    for (const layer of mod.apiRouter.stack) {
        if (layer.route && layer.route.path === path && layer.route.methods[method]) {
            return layer.route.stack[layer.route.stack.length - 1].handle;
        }
    }
    return null;
}

const UID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

async function setup(plan) {
    const db = bindCollections();
    db.users.docs = [];
    db.accounts.docs = [];
    Object.keys(mod.liveAccounts).forEach(k => delete mod.liveAccounts[k]);
    db.users.insertOne({ _id: UID, username: 'dono_' + plan, plan, isBanned: false });
    const username = 'conta_' + plan;
    db.accounts.insertOne({ username, ownerUserID: UID, games: [730], settings: {} });
    mod.liveAccounts[username] = { username, ownerUserID: UID, games: [730], settings: {}, autoStopTargetFarmedMs: null };
    return { db, username };
}

function save(username, settings) {
    return callRoute(findRoute('post', '/save-settings/:username'), 'post', {
        params: { username },
        body: { settings },
        session: { userId: UID },
    });
}

test('plano Free não libera reinício automático nem auto stop', async () => {
    const { username } = await setup('free');
    const auto = await save(username, { autoRelogin: true });
    assert.equal(auto.status, 403);
    assert.match(String(auto.body.message), /Basic/i);

    const stop = await save(username, { autoStop: true, autoStopHours: 10 });
    assert.equal(stop.status, 403);
    assert.match(String(stop.body.message), /Basic/i);

    const premium = await save(username, { personaState: 'away' });
    assert.equal(premium.status, 403);
});

test('plano Basic libera reinício automático e auto stop', async () => {
    const { username } = await setup('basic');
    const res = await save(username, { autoRelogin: true, autoStop: true, autoStopHours: 10 });
    assert.equal(res.status, 200);
    const acc = mod.liveAccounts[username];
    assert.equal(acc.settings.autoRelogin, true);
    assert.equal(acc.settings.autoStop, true);
    assert.equal(acc.settings.autoStopHours, 10);
    assert.notEqual(acc.autoStopTargetFarmedMs, null);
});

test('plano Plus libera amigos automáticos e farm de cartas', async () => {
    const { username } = await setup('plus');
    const auto = await save(username, { autoAcceptFriends: true, cardFarmer: true, resumeAfterCards: true });
    assert.equal(auto.status, 200);
    assert.equal(mod.liveAccounts[username].settings.cardFarmer, true);

    const resumeless = await save(username, { resumeAfterCards: false });
    assert.equal(resumeless.status, 200);
    assert.equal(mod.liveAccounts[username].settings.resumeAfterCards, false);
});

test('plano Premium libera aparência e ocultar atividade', async () => {
    const { username } = await setup('premium');
    const res = await save(username, { personaState: 'offline', uiMode: 'big_picture', hideRecentActivity: true, customInGameTitle: 'STF Boost' });
    assert.equal(res.status, 200);
    const acc = mod.liveAccounts[username];
    assert.equal(acc.settings.personaState, 'offline');
    assert.equal(acc.settings.uiMode, 'big_picture');
    assert.equal(acc.settings.hideRecentActivity, true);
    assert.equal(acc.settings.customInGameTitle, 'STF Boost');
});

test('escada de benefícios é fiel aos gates e limpa itens antigos', () => {
    const decorator = mod.decoratePlanLadderFeatures;
    assert.equal(typeof decorator, 'function');

    const basicFresh = decorator({ id: 'basic', games: 6, features: [] });
    assert.deepEqual(basicFresh.features, [
        '30 dias de acesso',
        '2 contas Steam',
        '6 jogos simultâneos',
        'Conexão por QR Code, login e 2FA',
        'Token de sessão criptografado (sem guardar senha)',
        'Retomada automática após reinício do servidor',
        'Pausa ao jogar e retoma quando você fechar o jogo',
        'Parada automática após X horas farmadas'
    ]);
    assert.equal(basicFresh.games, 6);

    const basic = decorator({ id: 'basic', games: 6, features: ['30 Dias de Acesso', 'Reconexão Automática'] });
    assert.deepEqual(basic.features, [
        '30 dias de acesso',
        'Pausa ao jogar e retoma quando você fechar o jogo',
        '2 contas Steam',
        '6 jogos simultâneos',
        'Conexão por QR Code, login e 2FA',
        'Token de sessão criptografado (sem guardar senha)',
        'Retomada automática após reinício do servidor',
        'Parada automática após X horas farmadas'
    ]);
    assert.equal(basic.games, 6);

    const ultimate = decorator({ id: 'ultimate', games: 33, features: ['Todos os Benefícios', 'Suporte VIP', 'Slots Dedicados'] });
    assert.equal(ultimate.games, 32);
    assert.ok(ultimate.features.includes('Tudo do plano Premium'));
    assert.ok(ultimate.features.includes('32 jogos simultâneos (máximo da Steam)'));
    assert.ok(!ultimate.features.includes('Slots Dedicados'));
    assert.ok(!ultimate.features.includes('Suporte VIP'));

    const plus = decorator({ id: 'plus', features: ['Bônus personalizado', 'Auto-Aceitar Amigos'] });
    assert.ok(plus.features.includes('Bônus personalizado'));
    assert.ok(plus.features.includes('Aceitar amigos automaticamente'));
    assert.ok(plus.features.includes('Farm de cartas com até 32 jogos'));

    const premium = decorator({ id: 'premium', features: ['Aparecer Offline'] });
    assert.ok(premium.features.includes('Status da Steam: Online, Ausente ou Invisível'));
    assert.ok(premium.features.includes('Ocultar atividade recente (preenche os 3 últimos jogos)'));

    const free = decorator({ id: 'free', features: ['Sem benefícios pagos'] });
    assert.deepEqual(free.features, [
        'Sem benefícios pagos',
        '50 horas renováveis',
        '1 conta Steam',
        '1 jogo por vez',
        'Conexão por QR Code, login e 2FA',
        'Token de sessão criptografado (sem guardar senha)',
        'Retomada automática após reinício do servidor'
    ]);
});