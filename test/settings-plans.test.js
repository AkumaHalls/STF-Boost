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

test('benefícios dos planos são gerados dos dados reais, sem duplicar', () => {
    const decorator = mod.decoratePlanLadderFeatures;
    assert.equal(typeof decorator, 'function');

    const basic = decorator({ id: 'basic', name: 'Basic', price: 7.9, days: 30, accounts: 2, games: 6, features: ['30 Dias de Acesso', '2 Contas Steam', '6 Jogos Simultâneos', 'Reconexão Automática'] });
    assert.deepEqual(basic.features, [
        '30 dias de acesso',
        '2 contas Steam',
        '6 jogos simultâneos',
        'Conexão por QR Code, login e 2FA',
        'Token de sessão criptografado (sem guardar senha)',
        'Retomada automática após reinício do servidor',
        'Pausa ao jogar e retoma quando você fechar o jogo',
        'Parada automática após X horas farmadas'
    ]);
    assert.equal(basic.games, 6);
    assert.equal(basic.nameEn, 'Basic');

    // Plano sazonal mantém os dias/contas/jogos que o admin configurou.
    const christmas = decorator({ id: 'christmas', name: 'Natal', price: 89.9, days: 45, accounts: 3, games: 10, features: ['1 Ano de Acesso', '10 Contas', '33 Jogos'] });
    assert.equal(christmas.features[0], '45 dias de acesso');
    assert.equal(christmas.features[1], '3 contas Steam');
    assert.equal(christmas.features[2], '10 jogos simultâneos');
    assert.ok(!christmas.features.some(f => /^1 ano de acesso$/i.test(f)));
    assert.ok(!christmas.features.some(f => /^10 contas$/i.test(f)));
    assert.ok(!christmas.features.some(f => /^33 jogos$/i.test(f)));
    assert.equal(christmas.nameEn, 'Christmas');

    const newyear = decorator({ id: 'newyear', name: 'Ano Novo', price: 12.9, days: 15, accounts: 4, games: 12, features: [] });
    assert.equal(newyear.features[0], '15 dias de acesso');

    const ultimate = decorator({ id: 'ultimate', games: 33, features: ['Todos os Benefícios', 'Slots Dedicados'] });
    assert.equal(ultimate.games, 32);
    assert.ok(ultimate.features.includes('32 jogos simultâneos (máximo da Steam)'));
    assert.ok(!ultimate.features.includes('Slots Dedicados'));
    assert.ok(!ultimate.features.includes('Todos os Benefícios'));

    const free = decorator({ id: 'free', name: 'Gratuito', price: 0, days: 0, accounts: 1, games: 1, features: [] });
    assert.deepEqual(free.features, [
        '50 horas grátis, renováveis 1x por semana',
        '1 conta Steam',
        '1 jogo por vez',
        'Conexão por QR Code, login e 2FA',
        'Token de sessão criptografado (sem guardar senha)',
        'Retomada automática após reinício do servidor'
    ]);
    assert.equal(free.nameEn, 'Free');

    const lifetime = decorator({ id: 'lifetime', price: 249.9, days: 0, accounts: 10, games: 32, features: [] });
    assert.equal(lifetime.features[0], 'Acesso vitalício');

    // Plano criado no admin: nome e benefícios do banco nunca são reescritos.
    const platinum = decorator({ id: 'platinum', name: 'Platinum', price: 480, days: 30, accounts: 10, games: 32, features: ['Tudo do Premium', 'Suporte prioritário'] });
    assert.equal(platinum.nameEn, 'Platinum');
    assert.deepEqual(platinum.features, ['Tudo do Premium', 'Suporte prioritário']);

    // Mas basta o admin definir o nível para os recursos aparecerem.
    mod.PLAN_LEVELS.platinum = 4;
    const platinumLeveled = decorator({ id: 'platinum', name: 'Platinum', price: 480, days: 30, accounts: 10, games: 32, features: ['Suporte prioritário'] });
    assert.equal(platinumLeveled.features[0], '30 dias de acesso');
    assert.ok(platinumLeveled.features.includes('Título personalizado no jogo'));
    assert.ok(platinumLeveled.features.includes('32 jogos simultâneos (máximo da Steam)'));
    assert.ok(platinumLeveled.features.includes('Suporte prioritário'));
    delete mod.PLAN_LEVELS.platinum;
});

test('cartão de plano: chips + 4 destaques + resto em "ver todos"', () => {
    const PlanCard = require('../public/plan-card.js');

    const premium = mod.decoratePlanLadderFeatures({ id: 'premium', name: 'Premium', price: 27.9, days: 30, accounts: 6, games: 24, style: 'fire', features: ['Tudo do Premium'] });
    const data = PlanCard.cardData(premium, 'pt-BR');
    assert.deepEqual(data.chips, ['30 dias', '6 contas', '24 jogos']);
    assert.equal(data.highlights.length, 4);
    assert.ok(data.highlights.includes('Título personalizado no jogo'));
    assert.ok(data.more.includes('Modo Steam: Normal, Big Picture, Celular ou Web'));
    assert.ok(!data.more.includes('Título personalizado no jogo'));
    assert.ok(!data.more.some(f => /^\d+ jogos simultâneos$/i.test(f)));
    assert.ok(!data.more.some(f => /^\d+ contas Steam$/i.test(f)));

    const html = mod.renderPlanCardSsr(premium, 'pt-BR');
    assert.match(html, /class="plan-card premium-highlight"/);
    assert.match(html, /<details class="plan-more">/);
    assert.match(html, /R\$ 27,90/);
    assert.match(html, /\/checkout\?plan=premium/);
    assert.match(html, /Mais Popular/);

    // Free fica curto de propósito: 3 chips, 3 destaques, nada escondido.
    const free = mod.decoratePlanLadderFeatures({ id: 'free', name: 'Gratuito', price: 0, days: 0, accounts: 1, games: 1, features: [] });
    const freeData = PlanCard.cardData(free, 'pt-BR');
    assert.deepEqual(freeData.chips, ['50h/semana', '1 conta', '1 jogo por vez']);
    assert.equal(freeData.highlights.length, 3);
    assert.equal(freeData.more.length, 0);
    assert.ok(!/plan-more/.test(mod.renderPlanCardSsr(free, 'pt-BR')));

    // Plano sem nível definido: mostra o que o admin cadastrou, sem inventar gate.
    const platinum = mod.decoratePlanLadderFeatures({ id: 'platinum', name: 'Platinum', price: 480, days: 30, accounts: 10, games: 32, features: ['Suporte prioritário'] });
    const platinumData = PlanCard.cardData(platinum, 'pt-BR');
    assert.equal(platinumData.level, null);
    assert.deepEqual(platinumData.highlights, ['Suporte prioritário']);
    assert.deepEqual(platinumData.more, []);
});

test('JSON-LD dos planos usa nome e preço reais do banco', () => {
    const plans = [
        mod.decoratePlanLadderFeatures({ id: 'free', name: 'Gratuito', price: 0, days: 0, accounts: 1, games: 1, features: [] }),
        mod.decoratePlanLadderFeatures({ id: 'premium', name: 'Premium', price: 27.9, days: 30, accounts: 6, games: 24, features: [] }),
        mod.decoratePlanLadderFeatures({ id: 'platinum', name: 'Platinum', price: 480, days: 30, accounts: 10, games: 32, features: [] }),
    ];
    const html = mod.buildPlansJsonLd(plans, 'pt-BR');
    assert.match(html, /"@type":"ItemList"/);
    const json = JSON.parse(html.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, ''));
    assert.equal(json.itemListElement.length, 3);
    const offers = json.itemListElement.map((i) => i.item.offers);
    assert.deepEqual(offers.map((o) => o.price), ['0.00', '27.90', '480.00']);
    assert.ok(offers.every((o) => o.priceCurrency === 'BRL'));
    assert.match(json.itemListElement[2].item.name, /Platinum/);
});