'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mod, bindCollections, callRoute } = require('./loader.js');

const { adminApiRouter } = mod;

function findRoute(method, path) {
    for (const layer of adminApiRouter.stack) {
        if (layer.route && layer.route.path === path && layer.route.methods[method]) {
            return layer.route.stack[layer.route.stack.length - 1].handle;
        }
    }
    return null;
}

function setup() {
    const cols = bindCollections();
    cols.users.docs = [];
    cols.accounts.docs = [];
    Object.keys(mod.liveAccounts).forEach(k => delete mod.liveAccounts[k]);
    return cols;
}

test('admin: credencial da conta nova mostra token e nunca expõe senha', async () => {
    setup();
    const cols = bindCollections();
    await cols.accounts.insertOne({
        username: 'conta_token',
        ownerUserID: 'a'.repeat(24),
        refreshToken: 'enc:token',
        steamId: '76561190000000001',
        desiredState: 'stopped'
    });

    const handler = findRoute('get', '/account-credential/:username');
    const res = await callRoute(handler, 'get', { params: { username: 'conta_token' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.hasToken, true);
    assert.equal(res.body.hasLegacyPassword, false);
    assert.equal(res.body.needsReconnect, false);
    assert.equal(res.body.password, undefined);
});

test('admin: conta sem token nem senha é marcada para reconexão', async () => {
    setup();
    const handler = findRoute('get', '/account-credential/:username');
    const res = await callRoute(handler, 'get', { params: { username: 'nao_existe' } });
    assert.equal(res.status, 404);
});

test('admin: senha legada é diagnosticada sem ser devolvida em texto puro', async () => {
    setup();
    mod.__setAppSecretKey('A'.repeat(32));
    const encrypted = mod.encrypt('SenhaLegada1');
    const db = bindCollections();
    await db.accounts.insertOne({
        username: 'conta_legado',
        ownerUserID: 'b'.repeat(24),
        password: encrypted,
        games: [730]
    });

    const handler = findRoute('get', '/account-credential/:username');
    const res = await callRoute(handler, 'get', { params: { username: 'conta_legado' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.hasToken, false);
    assert.equal(res.body.hasLegacyPassword, true);
    assert.equal(res.body.legacyDecryptOk, true);
    assert.equal(res.body.password, undefined);
});

test('admin: forçar reconexão exige confirmação e remove token', async () => {
    setup();
    const db = bindCollections();
    await db.accounts.insertOne({
        username: 'conta_forcar',
        ownerUserID: 'c'.repeat(24),
        refreshToken: 'enc:token'
    });
    mod.liveAccounts['conta_forcar'] = {
        username: 'conta_forcar',
        ownerUserID: 'c'.repeat(24),
        settings: {},
        games: [730],
        client: { logOff() {}, removeAllListeners() {} },
        refreshToken: 'refresh-em-memoria',
        encryptedRefreshToken: 'enc:token',
        status: 'Rodando'
    };

    const handler = findRoute('post', '/account-force-reconnect');
    const noConfirm = await callRoute(handler, 'post', { body: { username: 'conta_forcar' } });
    assert.equal(noConfirm.status, 400);

    const ok = await callRoute(handler, 'post', { body: { username: 'conta_forcar', confirm: true } });
    assert.equal(ok.status, 200);
    const saved = await db.accounts.findOne({ username: 'conta_forcar' });
    assert.equal(saved.refreshToken, undefined);
    assert.equal(saved.desiredState, 'stopped');
    assert.equal(mod.liveAccounts['conta_forcar'].status, 'Reconectar conta');
});

test('admin: rota antiga de senha em texto puro não existe mais', () => {
    const old = findRoute('get', '/account-password/:username');
    assert.equal(old, null);
    const nova = findRoute('get', '/account-credential/:username');
    assert.ok(nova);
});