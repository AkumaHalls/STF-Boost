'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mod, bindCollections } = require('./loader.js');

const UID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
let sequence = 0;

function setupAccount(overrides = {}) {
    mod.__setAppSecretKey('A'.repeat(32));
    const cols = bindCollections();
    if (!cols.users.docs.some(u => String(u._id) === UID)) {
        cols.users.insertOne({ _id: UID, username: 'dono', plan: 'free', isBanned: false });
    }
    const username = `recovery-${process.pid}-${sequence++}`;
    const account = {
        username,
        ownerUserID: UID,
        games: [730],
        settings: { autoRelogin: true },
        machineId: 'machine-id-test',
        status: 'Auto-Recuperando...',
        manual_logout: false,
        refreshToken: null,
        encryptedRefreshToken: null,
        encryptedPassword: null,
        ...overrides,
    };
    cols.accounts.insertOne({ ...account });
    mod.liveAccounts[username] = account;
    return { cols, account };
}

test('credenciais: refresh token tem prioridade e dispensa senha', () => {
    mod.__setAppSecretKey('A'.repeat(32));
    const token = 'jwt.refresh.test';
    const resolved = mod.resolveAccountCredentials({
        refreshToken: null,
        encryptedRefreshToken: mod.encrypt(token),
        encryptedPassword: mod.encrypt('SenhaLegada1'),
    });
    assert.equal(resolved.refreshToken, token);
    assert.equal(resolved.password, null);
});

test('retomada: desiredState vence a configuração antiga autoRelogin', () => {
    assert.equal(mod.shouldAutoStartAccount({ desiredState: 'running', settings: { autoRelogin: false } }), true);
    assert.equal(mod.shouldAutoStartAccount({ desiredState: 'stopped', settings: { autoRelogin: true } }), false);
    assert.equal(mod.shouldAutoStartAccount({ settings: { autoRelogin: true } }), true);
    assert.equal(mod.shouldAutoStartAccount({ settings: { autoRelogin: false } }), false);
});

test('worker recupera conta QR sem senha usando refreshToken (regressão Auto-Recuperando)', async () => {
    const token = 'jwt.qr.only';
    const encryptedToken = mod.encrypt(token);
    const { account, cols } = setupAccount({ encryptedRefreshToken: encryptedToken });

    const started = await mod.startWorkerForAccount(account);
    assert.equal(started, true);
    assert.equal(account.status, 'Iniciando...');
    assert.equal(account.desiredState, 'running');
    assert.equal(account.client.logOnCalls.length, 1);
    assert.deepEqual(account.client.logOnCalls[0], { refreshToken: token });
    assert.equal(account.client.options.autoRelogin, false);
    assert.equal(account.client.options.renewRefreshTokens, true);
    assert.equal(cols.accounts.docs.find(a => a.username === account.username).desiredState, 'running');

    mod.stopWorkerForAccount(account);
    assert.equal(account.status, 'Parado');
    assert.equal(account.desiredState, 'stopped');
    assert.equal(cols.accounts.docs.find(a => a.username === account.username).desiredState, 'stopped');
});

test('worker sem token e sem senha não fica em Auto-Recuperando', async () => {
    const { account } = setupAccount();
    const started = await mod.startWorkerForAccount(account);
    assert.equal(started, false);
    assert.equal(account.status, 'Reconectar conta');
    assert.equal(account.desiredState, 'stopped');
});

test('login antigo migra para refreshToken emitido pelo steam-user e apaga senha', async () => {
    const password = 'SenhaLegada1';
    const { account, cols } = setupAccount({ encryptedPassword: mod.encrypt(password) });

    const started = await mod.startWorkerForAccount(account);
    assert.equal(started, true);
    assert.deepEqual(account.client.logOnCalls[0], { accountName: account.username, password });

    account.client.emit('refreshToken', 'jwt.novo.token');
    assert.equal(account.refreshToken, 'jwt.novo.token');
    assert.equal(mod.decrypt(account.encryptedRefreshToken), 'jwt.novo.token');
    assert.equal(account.encryptedPassword, null);

    const saved = cols.accounts.docs.find(a => a.username === account.username);
    assert.equal(mod.decrypt(saved.refreshToken), 'jwt.novo.token');
    assert.equal(saved.password, undefined);
    assert.equal(saved.sentryFileHash, undefined);

    mod.stopWorkerForAccount(account);
});
