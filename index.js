const express = require('express');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const { MongoClient, ObjectId } = require('mongodb'); 
const crypto = require('crypto');
const https = require('https');
const bcrypt = require('bcryptjs'); 
const { MercadoPagoConfig, Preference } = require('mercadopago');
const geoip = require('geoip-lite');
const helmet = require('helmet');
const compression = require('compression');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const SteamUser = require('steam-user');
const SteamTotp = require('steam-totp');
const { LoginSession, EAuthTokenPlatformType } = require('steam-session');
const QRCode = require('qrcode');
const SteamFeatures = require('./lib/steam-features');

console.log("[SYSTEM] Inicializando módulos...");

// --- FUNÇÃO DE NOTIFICAÇÃO ---
function sendDiscordNotification(title, message, color, username, type = 'log') {
    let webhookUrl = process.env.DISCORD_WEBHOOK_LOGS || process.env.DISCORD_WEBHOOK_URL; 
    if (type === 'sale') webhookUrl = process.env.DISCORD_WEBHOOK_SALES || webhookUrl;
    if (type === 'alert') webhookUrl = process.env.DISCORD_WEBHOOK_ALERTS || webhookUrl;

    if (!webhookUrl) return;
    const safeMessage = (message || '').replace(/`/g, "'");
    const payload = JSON.stringify({ embeds: [{ title: title || '\u200b', description: safeMessage || '\u200b', color: color, fields: [{ name: "Conta", value: `\`${username || 'N/A'}\``, inline: true }], footer: { text: "STF Boost System" }, timestamp: new Date().toISOString() }] });
    try {
        const req = https.request({ hostname: new URL(webhookUrl).hostname, path: new URL(webhookUrl).pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }}, () => {});
        req.on('error', (e) => {}); req.write(payload); req.end();
    } catch (e) {}
}

// Proteção Global de Crash
process.on('uncaughtException', (err) => {
    if (err.message && (err.message.includes('Already attempting') || err.message.includes('Already logged on'))) return;
    console.error(`[CRASH PREVENIDO] Erro:`, err);
});
process.on('unhandledRejection', (err) => {
    console.error('[UNHANDLED REJECTION] Erro:', err);
});

// --- CONFIGURAÇÃO E VARIÁVEIS GLOBAIS ---
const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const ADMIN_PASSWORD = process.env.SITE_PASSWORD; 
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
const MP_WEBHOOK_SECRET = process.env.MP_WEBHOOK_SECRET;
const SITE_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) console.warn("[AVISO] SESSION_SECRET não definida! Sessões serão perdidas ao reiniciar.");

if (process.env.NODE_ENV !== 'test' && (!MONGODB_URI || !ADMIN_PASSWORD || !MP_ACCESS_TOKEN || !SITE_URL)) { 
    console.error("ERRO CRÍTICO: Variáveis de ambiente faltando! Necessário: MONGODB_URI, SITE_PASSWORD, MP_ACCESS_TOKEN"); 
    process.exit(1); 
}

app.set('trust proxy', 1);
app.disable('x-powered-by');
// Fase 1: comprime HTML/CSS/JS/JSON (gzip) — reduz o transfer e melhora LCP/FCP.
app.use(compression());
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "akuma-labs.duckdns.org", "https://*.mercadopago.com"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            fontSrc: ["'self'"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'", "https://api.mercadopago.com", "https://api.ipify.org", "akuma-labs.duckdns.org"],
            frameSrc: ["'self'", "https://*.mercadopago.com.br", "https://*.mercadopago.com"]
        }
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(cors({ origin: SITE_URL, credentials: true }));

// --- IP do cliente (NV-2): valida X-Forwarded-For para impedir bypass de rate-limit ---
// Com trust proxy ligado, req.ip ecoa o XFF sem validar; um atacante rotaciona o header
// e escapa de qualquer limiter. Aqui só aceitamos IPs sintaticamente válidos; se o XFF
// vier presente mas malformado, caímos para o IP real do socket (peer do proxy).
const IPV4_RE = /^(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}$/;
const IPV6_RE = /^[0-9a-fA-F:]{2,45}$/;
function normalizeIp(raw) {
    if (typeof raw !== 'string') return null;
    let ip = raw.trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (IPV4_RE.test(ip)) return ip;
    if (IPV6_RE.test(ip) && ip.includes(':')) return ip.toLowerCase();
    return null;
}
function getClientIp(req) {
    try {
        const headers = (req && req.headers) || {};
        const xff = headers['x-forwarded-for'];
        if (typeof xff === 'string' && xff.length) {
            const valid = xff.split(',').map(normalizeIp).filter(Boolean);
            if (valid.length) return valid[valid.length - 1];
            const sock = normalizeIp(req && req.socket && req.socket.remoteAddress);
            return sock || '127.0.0.1';
        }
        const fromReq = normalizeIp(req && req.ip);
        if (fromReq) return fromReq;
        const fromSock = normalizeIp(req && req.socket && req.socket.remoteAddress);
        return fromSock || '127.0.0.1';
    } catch (e) { return '127.0.0.1'; }
}
const makeLimiter = (opts) => rateLimit({ keyGenerator: (req) => getClientIp(req), ...opts });

const loginLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: 10, message: { message: "Muitas tentativas de login." }});
const registerLimiter = makeLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: { message: "Muitos cadastros. Aguarde." }});
const resetLimiter = makeLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: { message: "Muitas tentativas de recuperação. Aguarde." }});
const apiLimiter = makeLimiter({ windowMs: 1 * 60 * 1000, max: 300, message: { message: "Muitas requisições. Aguarde." }});
const sensitiveLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: 20, message: { message: "Muitas ações sensíveis. Aguarde." }});
const addAccountLimiter = makeLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: { message: "Muitas adições de conta por hora." }});
const steamAuthLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: 20, message: { message: "Muitas tentativas de conexão Steam. Aguarde." }});
const checkoutLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: 30, message: { message: "Muitas verificações de pagamento. Aguarde." }});
const webhookLimiter = makeLimiter({ windowMs: 1 * 60 * 1000, max: 60, message: { message: "Muitas tentativas de webhook." }});

let mpClient;
if (MP_ACCESS_TOKEN) {
    mpClient = new MercadoPagoConfig({ accessToken: MP_ACCESS_TOKEN });
    console.log("[SYSTEM] Mercado Pago configurado.");
}

const ALGORITHM = 'aes-256-gcm';
let appSecretKey; 
let steamAppListCache = { data: [{appid: 730, name: "Counter-Strike 2"}], timestamp: 0 }; 
const replyCooldowns = new Map();

const FREE_HOURS_MS = 50 * 60 * 60 * 1000; 
const REFERRAL_HOURS = 10; 
const REFERRAL_BONUS_MS = REFERRAL_HOURS * 60 * 60 * 1000;
const REFERRAL_COUPON_DISCOUNT = 15;
const REFERRAL_COUPON_DAYS = 60;
const REFERRAL_CODE_RE = /^[A-Z0-9]{8,12}$/;
const CUSTOM_PRICING_BRL = { BASE: 5.00, DAY: 0.10, ACCOUNT: 2.00, GAME: 0.10 };
const CUSTOM_PRICING_USD = { BASE: 2.00, DAY: 0.05, ACCOUNT: 1.00, GAME: 0.05 };

const PLAN_LEVELS = { 'free': 0, 'basic': 1, 'plus': 2, 'premium': 3, 'ultimate': 4, 'lifetime': 5, 'halloween': 3, 'christmas': 4, 'newyear': 4, 'custom': 1 };
// Limite prático da Steam para jogos "em uso" ao mesmo tempo.
const STEAM_MAX_GAMES = 32;
let PLAN_LIMITS = {
    'free': { accounts: 1, games: 1 },
    'basic': { accounts: 2, games: 6 },
    'plus': { accounts: 4, games: 12 },
    'premium': { accounts: 6, games: 24 },
    'ultimate': { accounts: 10, games: STEAM_MAX_GAMES },
    'lifetime': { accounts: 10, games: STEAM_MAX_GAMES },
    'halloween': { accounts: 8, games: STEAM_MAX_GAMES },
    'christmas': { accounts: 10, games: STEAM_MAX_GAMES },
    'newyear': { accounts: 10, games: STEAM_MAX_GAMES },
    'custom': { accounts: 1, games: 10 }
};

// Benefícios por NÍVEL de plano. Aqui só entra recurso que o código realmente
// libera (gates em sanitizeGatedSettingsForOwner e em /api/save-settings).
// Duração, contas e jogos NÃO ficam aqui: vêm sempre do documento do plano,
// porque planos sazonais e o plano personalizado têm valores próprios.
const PLAN_TIER_BENEFITS = [
    {
        // Nível 0 — todos os planos
        pt: [
            'Conexão por QR Code, login e 2FA',
            'Token de sessão criptografado (sem guardar senha)',
            'Retomada automática após reinício do servidor'
        ],
        en: [
            'QR Code, login and 2FA connection',
            'Encrypted session token (password not stored)',
            'Automatic resume after server restart'
        ]
    },
    {
        // Nível 1 — Basic
        pt: [
            'Pausa ao jogar e retoma quando você fechar o jogo',
            'Parada automática após X horas farmadas'
        ],
        en: [
            'Pauses when you play and resumes when you close the game',
            'Auto stop after X boosted hours'
        ]
    },
    {
        // Nível 2 — Plus
        pt: [
            'Aceitar amigos automaticamente',
            'Farm de cartas',
            'Retomar farm normal quando as cartas acabarem'
        ],
        en: [
            'Automatically accept friend requests',
            'Card farmer',
            'Resume normal boosting when cards are done'
        ]
    },
    {
        // Nível 3 — Premium
        pt: [
            'Título personalizado no jogo',
            'Mensagem automática de ausência',
            'Status da Steam: Online, Ausente ou Invisível',
            'Modo Steam: Normal, Big Picture, Celular ou Web',
            'Ocultar atividade recente (preenche os 3 últimos jogos)'
        ],
        en: [
            'Custom in-game title',
            'Custom away auto-reply',
            'Steam status: Online, Away or Invisible',
            'Steam mode: Normal, Big Picture, Mobile or Web',
            'Hide recent activity (fills the 3 latest game slots)'
        ]
    }
];

// Nome padrão de cada plano. Serve só para decidir se o nome no banco ainda é o
// original (aí pode ser traduzido) ou se o admin renomeou (aí NUNCA mexemos).
const PLAN_DEFAULT_NAMES = {
    free: 'Gratuito', basic: 'Basic', plus: 'Plus', premium: 'Premium',
    ultimate: 'Ultimate', lifetime: 'Vitalício', halloween: 'Halloween',
    christmas: 'Natal', newyear: 'Ano Novo', custom: 'Personalizado'
};
const PLAN_NAME_EN = {
    free: 'Free', basic: 'Basic', plus: 'Plus', premium: 'Premium',
    ultimate: 'Ultimate', lifetime: 'Lifetime', halloween: 'Halloween',
    christmas: 'Christmas', newyear: 'New Year', custom: 'Custom'
};

// Linhas antigas de duração/limite que duplicavam os dados reais do plano.
const LEGACY_PLAN_LINE_RE = new RegExp([
    '^\\d+\\s*dias?(\\s+de\\s+acesso)?$',
    '^\\d+\\s*horas?(\\s+renov[aá]veis)?$',
    '^\\d+\\s*contas?(\\s+steam)?$',
    '^\\d+\\s*jogos?(\\s*\\(m[aá]x\\.?\\))?$',
    '^\\d+\\s*jogos?\\s*simult[aâ]neos?(\\s*\\(m[aá]ximo da steam\\))?$',
    '^\\d+\\s*jogo\\s*por\\s*vez$',
    '^1\\s*ano\\s*de\\s*acesso$',
    '^acesso\\s+vital[ií]cio$',
    '^dura[cç][aã]o\\s+configur[aá]vel$',
    '^contas\\s+configur[aá]veis$',
    '^jogos\\s+configur[aá]veis$',
    '^configura[cç][aã]o\\s+flex[ií]vel$'
].join('|'), 'i');

// Sinônimos antigos → nome atual. Só recursos: números vêm do plano.
const PLAN_FEATURE_SYNONYMS = {
    'Reconexão Automática': 'Pausa ao jogar e retoma quando você fechar o jogo',
    'Reinício Automático': 'Pausa ao jogar e retoma quando você fechar o jogo',
    'Auto Stop': 'Parada automática após X horas farmadas',
    'Auto-Aceitar Amigos': 'Aceitar amigos automaticamente',
    'Aceitar Amigos Automaticamente': 'Aceitar amigos automaticamente',
    'Farm de Cartas': 'Farm de cartas',
    'Aparecer Offline': 'Status da Steam: Online, Ausente ou Invisível',
    'Aparência Personalizada': '',
    'Título Personalizado': 'Título personalizado no jogo',
    'Título no Jogo': 'Título personalizado no jogo',
    'Mensagem Ausente': 'Mensagem automática de ausência',
    'Mensagem Automática': 'Mensagem automática de ausência',
    'Ocultar Atividade': 'Ocultar atividade recente (preenche os 3 últimos jogos)',
    'Todos os Benefícios': '',
    'Todas as Funcionalidades': '',
    'Slots Dedicados': '',
    'Prioridade na Fila': ''
};

// Chave de comparação: ignora caixa, acento e pontuação, para não duplicar
// "Farm de Cartas" com "Farm de cartas".
function planFeatureKey(value) {
    return String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

// Tradução das linhas extras que o admin costuma manter nos planos padrão.
const PLAN_EXTRA_EN = {
    'Suporte Básico': 'Basic support',
    'Suporte 2FA': '2FA support',
    'Suporte VIP': 'VIP support',
    'Status Cósmico no Painel': 'Cosmic status in the dashboard'
};
let GLOBAL_PLANS = {}; 
const hasPlan = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(GLOBAL_PLANS, id); 
const warnedPlansWithoutLevel = new Set();

const mongoClient = new MongoClient(MONGODB_URI);
let accountsCollection, siteSettingsCollection, usersCollection, licensesCollection, plansCollection, couponsCollection, purchasesCollection, referralsCollection, fraudEventsCollection;
let liveAccounts = {};

// --- FUNÇÕES UTILITÁRIAS ---
const encrypt = (text) => {
    if (!appSecretKey) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, appSecretKey, iv);
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return `${iv.toString('hex')}:${authTag}:${encrypted}`;
};
const decrypt = (text) => {
    try {
        if (!appSecretKey || !text) return "";
        const textParts = text.split(':');
        if (textParts.length === 3) {
            const iv = Buffer.from(textParts[0], 'hex');
            const authTag = Buffer.from(textParts[1], 'hex');
            const encryptedText = Buffer.from(textParts[2], 'hex');
            const decipher = crypto.createDecipheriv(ALGORITHM, appSecretKey, iv);
            decipher.setAuthTag(authTag);
            let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
            decrypted += decipher.final('utf8');
            return decrypted;
        } else {
            const iv = Buffer.from(textParts.shift(), 'hex');
            const encryptedText = Buffer.from(textParts.join(':'), 'hex');
            const decipher = crypto.createDecipheriv('aes-256-cbc', appSecretKey, iv);
            let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
            decrypted += decipher.final('utf8');
            return decrypted;
        }
    } catch (error) {
        console.error("[CRYPTO] Erro ao descriptografar:", error.message);
        return "";
    }
};
function safeCompare(a, b) { if (typeof a !== 'string' || typeof b !== 'string') return false; const bufA = Buffer.from(a); const bufB = Buffer.from(b); return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB); }

// Settings expostos ao cliente: sharedSecret NUNCA sai do servidor.
// O cliente recebe apenas hasSharedSecret (para exibir "salvo" na UI).
function publicSettings(settings) {
    const s = { ...(settings || {}) };
    if (s.sharedSecret) { s.hasSharedSecret = true; delete s.sharedSecret; }
    return s;
}

function isEncryptedSecret(value) {
    // Formato do encrypt: iv:authTag:payload (três partes hex, sem ':' dentro de secrets Steam base32)
    return typeof value === 'string' && value.split(':').length === 3 && /^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/i.test(value);
}

function accountTotalFarmedMs(a) {
    return (a.totalFarmedMs || 0) + (a.farmedMs || 0) + (a.farmStartTime ? Math.max(0, Date.now() - a.farmStartTime) : 0);
}

// Libera cupom reservado no checkout (falha de pagamento/região/compra abandonada).
// Guardado por couponReserved:true + $unset, então nunca libera duas vezes.
async function releaseCouponReservation(purchaseId, couponCode) {
    if (!couponCode || !purchaseId) return;
    try {
        const p = await purchasesCollection.findOne({ _id: purchaseId, couponReserved: true });
        if (!p) return;
        await couponsCollection.updateOne({ code: couponCode }, { $inc: { usageCount: -1 } });
        await purchasesCollection.updateOne({ _id: purchaseId }, { $set: { couponReleased: true }, $unset: { couponReserved: "" } });
    } catch (e) { console.error("[COUPOM] Erro ao liberar reserva:", e.message); }
}

// Varredura de compras abandonadas: libera reservas de cupom com >24h pendentes.
async function releaseStaleCouponReservations() {
    try {
        const stale = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const stalePurchases = await (await purchasesCollection.find({ status: 'pending', couponReserved: true, createdAt: { $lt: stale } })).toArray();
        for (const p of stalePurchases) {
            await releaseCouponReservation(p._id, p.couponCode);
        }
    } catch (e) { console.error("[COUPOM] Erro na varredura de reservas:", e.message); }
}

// --- VALIDAÇÃO DE ENTRADA & ERROR HANDLER ASYNC (Express 4 não captura rejeições) ---
const ah = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
function apiErrorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);
    if (req.path.startsWith('/api/')) {
        console.error(`[API] ${req.method} ${req.originalUrl}:`, err.message);
        return res.status(500).json({ message: "Erro interno do servidor." });
    }
    next(err);
}
const isStr = (v, min = 1, max = 500) => typeof v === 'string' && v.length >= min && v.length <= max;
const USERNAME_RE = /^[\p{L}\p{N}_.\-]{3,32}$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const isUsername = (v) => isStr(v, 3, 32) && USERNAME_RE.test(v.trim()) && !v.trim().startsWith('__');
const isEmail = (v) => isStr(v, 5, 254) && EMAIL_RE.test(v);
const isObjId = (v) => isStr(v, 24, 24) && OBJECT_ID_RE.test(v);
const isStrArray = (v, max) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(x => isStr(x, 1, 64));

function getIpAndCountry(req) {
    try {
        const ip = getClientIp(req);
        if (!ip || ip === '127.0.0.1' || ip === '::1') return { ip: '127.0.0.1', country: 'BR' };
        const geo = geoip.lookup(ip);
        return { ip: ip, country: geo ? geo.country : 'US' };
    } catch(e) {
        return { ip: 'Desconhecido', country: 'BR' };
    }
}

function getCountryFromRequest(req) {
    return getIpAndCountry(req).country;
}

// Idioma inicial pela localização (GeoIP). O usuário pode sobrescrever via
// query `?lang=` ou cookie `stf.locale` (usado pelo seletor da interface).
function normalizeLocale(value) {
    const v = String(value || '').toLowerCase();
    if (v === 'pt' || v === 'pt-br' || v === 'pt_br') return 'pt-BR';
    if (v === 'en' || v === 'en-us' || v === 'en_us') return 'en';
    return null;
}
function getLocaleFromRequest(req) {
    const forced = normalizeLocale(req.query && req.query.lang);
    if (forced) return forced;
    const cookies = String((req.headers && req.headers.cookie) || '');
    const match = cookies.match(/(?:^|; )stf\.locale=(pt-BR|en)/);
    if (match) return match[1];
    return getIpAndCountry(req).country === 'BR' ? 'pt-BR' : 'en';
}

function getUserLimits(user) {
    const limits = (user && user.customLimits && typeof user.customLimits.accounts === 'number')
        ? user.customLimits
        : (hasPlan(user.plan) ? GLOBAL_PLANS[user.plan] : ({ ...(PLAN_LIMITS['free'] || { accounts: 1, games: 1 }) }));
    if (!limits || typeof limits !== 'object') return { accounts: 1, games: 1 };
    // A Steam não conta mais de 32 jogos como "em uso" ao mesmo tempo.
    return { ...limits, games: Math.min(Number(limits.games) || 0, STEAM_MAX_GAMES) };
}

// Rebaixa/limpa settings premium (gated) conforme o nível do usuário dono.
// Chamado no start do worker e em mudanças/rebaixamentos de plano.
async function sanitizeGatedSettingsForOwner(acc) {
    if (!acc || !acc.ownerUserID || !ObjectId.isValid(acc.ownerUserID)) return acc;
    try {
        const user = await usersCollection.findOne({ _id: new ObjectId(acc.ownerUserID) });
        if (!user) return acc;
        const level = PLAN_LEVELS[user.plan] || 0;
        const s = { ...(acc.settings || {}) };
        let dirty = false;
        if (level < 3) {
            if (s.appearOffline) { s.appearOffline = false; dirty = true; }
            if (s.customInGameTitle) { s.customInGameTitle = ''; dirty = true; }
            if (s.customAwayMessage) { s.customAwayMessage = ''; dirty = true; }
            if (s.customTitleEnabled) { s.customTitleEnabled = false; dirty = true; }
            if (s.customAwayEnabled) { s.customAwayEnabled = false; dirty = true; }
            if (s.hideRecentActivity) { s.hideRecentActivity = false; dirty = true; }
            if (s.personaState && s.personaState !== 'online') { s.personaState = 'online'; dirty = true; }
            if (s.uiMode && s.uiMode !== 'none') { s.uiMode = 'none'; dirty = true; }
        }
        if (level < 1) {
            if (s.autoRelogin) { s.autoRelogin = false; dirty = true; }
            if (s.autoStop) { s.autoStop = false; dirty = true; }
        }
        if (level < 2) {
            if (s.autoAcceptFriends) { s.autoAcceptFriends = false; dirty = true; }
            if (s.cardFarmer) { s.cardFarmer = false; dirty = true; }
            if (s.resumeAfterCards) { s.resumeAfterCards = false; dirty = true; }
        }
        if (dirty) {
            acc.settings = s;
            if (acc.username) await accountsCollection.updateOne({ username: acc.username }, { $set: { settings: s } });
        }
    } catch (e) { console.error("[PLAN] Erro sanitizeGatedSettingsForOwner:", e.message); }
    return acc;
}

// --- FUNÇÕES DE LIMITES E PLANOS ---
async function enforceUserLimits(userId) {
    try {
        if (!ObjectId.isValid(userId)) return;
        const user = await usersCollection.findOne({ _id: new ObjectId(userId) });
        if (!user) return;

        const limits = getUserLimits(user);
        const limitAccounts = limits.accounts;
        const limitGames = limits.games;

        let runningAccounts = [];
        for (const username in liveAccounts) {
            const s = liveAccounts[username].status;
            if (liveAccounts[username].ownerUserID === userId.toString() && (s === 'Rodando' || s.startsWith('Iniciando') || s.startsWith('Pendente'))) {
                runningAccounts.push(liveAccounts[username]);
            }
        }

        if (user.plan === 'free' && user.freeHoursRemaining <= 0 && (user.bonusHoursRemaining || 0) <= 0) {
            runningAccounts.forEach(acc => { cleanupAccount(acc); acc.status = "Tempo Esgotado"; });
            return; 
        }

        if (runningAccounts.length > limitAccounts) {
            const toStop = runningAccounts.slice(limitAccounts); 
            toStop.forEach(acc => { cleanupAccount(acc); acc.status = "Parado (Limite de Plano)"; });
        }

        const remainingRunning = runningAccounts.slice(0, limitAccounts);
        remainingRunning.forEach(acc => {
            if (acc.games.length > limitGames) { cleanupAccount(acc); acc.status = "Parado (Limite Jogos)"; }
        });
    } catch (e) { console.error(`[SYSTEM] Erro limites:`, e); }
}

async function ensureUserPlanStatus(userId) {
    try {
        if (!ObjectId.isValid(userId)) return null;
        let user = await usersCollection.findOne({ _id: new ObjectId(userId) });
        if (!user) return null;

        if (user.plan !== 'free' && user.plan !== 'lifetime' && user.planExpiresAt && new Date(user.planExpiresAt) < new Date()) {
            await usersCollection.updateOne({ _id: user._id }, { $set: { plan: 'free', planExpiresAt: null, freeHoursRemaining: 0 }, $unset: { customLimits: "" } });
            await enforceUserLimits(userId);
            for (const u in liveAccounts) {
                if(liveAccounts[u].ownerUserID === userId.toString()) { cleanupAccount(liveAccounts[u]); liveAccounts[u].status = "Plano Expirado"; }
            }
            user.plan = 'free'; user.planExpiresAt = null; user.freeHoursRemaining = 0; delete user.customLimits; 
        }
        return user;
    } catch (e) { return null; }
}


// --- LÓGICA STEAM UNIFICADA ---
// --- SISTEMA DE INDICAÇÕES (REFERRAL) ---
function generateReferralCode() {
    // 8 caracteres alfanuméricos (sem caracteres ambíguos)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 8; i++) out += alphabet[crypto.randomInt(0, alphabet.length)];
    return out;
}

async function findReferralCode() {
    // garante código único no BD (retry limitado)
    for (let i = 0; i < 5; i++) {
        const code = generateReferralCode();
        if (typeof usersCollection !== 'undefined' && usersCollection) {
            const existing = await usersCollection.findOne({ referralCode: code });
            if (!existing) return code;
        } else {
            return code;
        }
    }
    return generateReferralCode();
}

// Avalia risco de fraude de uma indicação (NV-3). Retorna { blocked, flags }.
// Regras: auto-indicação, indicador banido, mesmo IP do indicador (self-farming
// por contas do mesmo host), anel/encadeamento (IP já usado por outro indicado)
// e indicado com o mesmo IP do indicador (NAT compartilhada não é fraude, mas
// evita multiplicar bônus com contas da mesma rede).
async function evaluateReferralRisk({ referrer, ip, invitedUsername }) {
    const flags = [];
    if (!referrer || !referrer.username || referrer.username === invitedUsername) {
        return { blocked: true, flags: ['self-referral'] };
    }
    if (referrer.isBanned) flags.push('referrer-banned');
    const normIp = (ip && ip !== '127.0.0.1' && ip !== 'unknown') ? ip : null;
    if (normIp && referrer.registrationIP && referrer.registrationIP === normIp) flags.push('same-ip');
    if (normIp && referralsCollection) {
        try {
            const prior = await referralsCollection.findOne({ inviterUserId: referrer._id.toString(), ip: normIp });
            if (prior) flags.push('ring-ip');
        } catch (e) { console.error("[FRAUD] Erro na checagem de anel de IP:", e.message); }
    }
    // Indicado com IP já visto em outra indicação concluída (2+ contas do mesmo host).
    if (normIp && referralsCollection) {
        try {
            const creditedFromIp = await referralsCollection.countDocuments({ status: 'credited', ip: normIp });
            if (creditedFromIp >= 1) flags.push('shared-ip-repeat');
        } catch (e) { console.error("[FRAUD] Erro na checagem de IP repetido:", e.message); }
    }
    return { blocked: flags.length > 0, flags };
}

// Grava um evento de fraude (com dedupe por assinatura enquanto estiver aberto) e alerta no Discord.
async function emitFraudEvent({ evtSig, type, severity, message, refUser, refTarget, ip, riskFlags }) {
    if (!fraudEventsCollection) return null;
    try {
        const existing = await fraudEventsCollection.findOne({ signature: evtSig, status: 'open' });
        if (existing) return existing;
        const evt = { type, severity, message, refUser: refUser || null, refTarget: refTarget || null, ip: ip || null, riskFlags: riskFlags || [], signature: evtSig, status: 'open', createdAt: new Date() };
        let ins;
        try {
            ins = await fraudEventsCollection.insertOne(evt);
        } catch (dup) {
            // Índice único parcial { signature, status:'open' } protege contra corrida TOCTOU:
            // se outro caller inseriu o mesmo evento aberto, reutiliza o existente.
            if (dup && dup.code === 11000) {
                const race = await fraudEventsCollection.findOne({ signature: evtSig, status: 'open' });
                if (race) return race;
            }
            throw dup;
        }
        evt._id = ins.insertedId;
        sendDiscordNotification("🚨 Alerta de Fraude (Sistema)", message, 15548997, refUser || "System", "alert");
        return evt;
    } catch (e) { console.error("[FRAUD] Erro ao emitir evento:", e.message); return null; }
}

// Registra uma indicação bloqueada no ledger (status suspicious) + evento de fraude.
async function recordBlockedReferral(referrer, invitedUsername, code, ip, flags) {
    try {
        if (referralsCollection) {
            await referralsCollection.insertOne({ inviterUserId: referrer._id.toString(), referrerUsername: referrer.username, invitedUserId: null, invitedUsername, code: String(code).trim().toUpperCase(), ip: ip || null, status: 'suspicious', riskFlags: flags || [], createdAt: new Date() });
        }        await emitFraudEvent({ evtSig: `referral:${referrer.username}:${invitedUsername}`, type: 'referral', severity: 'high', message: `Indicação bloqueada: ${invitedUsername} → ${referrer.username} (${(flags || []).join(', ')})`, refUser: referrer.username, refTarget: invitedUsername, ip: ip || null, riskFlags: flags || [] });
    } catch (e) { console.error("[FRAUD] Erro ao registrar indicação bloqueada:", e.message); }
}

async function applyReferralBonus(referrerUsername, referredByCode, opts = {}) {
    // Indicador: ganha horas bônus + cupom de desconto real (após passar no anti-fraude).
    if (!isStr(referredByCode, 4, 32)) return { credited: false, riskFlags: [] };
    try {
        const referrer = await usersCollection.findOne({ referralCode: String(referredByCode).trim().toUpperCase() });
        if (!referrer) return { credited: false, riskFlags: [] };
        const invitedUsername = opts.invitedUsername || referrerUsername;
        const ip = opts.ip || '';
        const risk = opts.risk || await evaluateReferralRisk({ referrer, ip, invitedUsername });
        if (referralsCollection) {
            try {
                await referralsCollection.insertOne({ inviterUserId: referrer._id.toString(), referrerUsername: referrer.username, invitedUserId: opts.invitedUserId || null, invitedUsername, code: String(referredByCode).trim().toUpperCase(), ip: ip || null, status: risk.blocked ? 'suspicious' : 'credited', riskFlags: risk.flags, createdAt: new Date() });
            } catch (e) { console.error("[FRAUD] Erro ao gravar ledger de indicação:", e.message); }
        }
        if (risk.blocked) {
            await emitFraudEvent({ evtSig: `referral:${referrer.username}:${invitedUsername}`, type: 'referral', severity: 'high', message: `Indicação bloqueada: ${invitedUsername} → ${referrer.username} (${risk.flags.join(', ')})`, refUser: referrer.username, refTarget: invitedUsername, ip: ip || null, riskFlags: risk.flags });
            return { credited: false, riskFlags: risk.flags };
        }
        // Incremento atômico: evita corrida no contador usado no código do cupom (REF-<código>-<n>).
        // O bônus vai para bonusHoursRemaining (campo separado) — compras/rebaixamentos NÃO zeram mais.
        const updated = await usersCollection.findOneAndUpdate(
            { _id: referrer._id },
            { $inc: { referralCount: 1, bonusHoursRemaining: REFERRAL_BONUS_MS } },
            { returnDocument: 'after', includeResultMetadata: true }
        );
        const newCount = (updated && updated.value && updated.value.referralCount) ? updated.value.referralCount : ((referrer.referralCount || 0) + 1);
        // Cupom automático por indicação concluída (1 uso, 60 dias)
        const code = 'REF-' + String(referredByCode).trim().toUpperCase() + '-' + String(newCount).padStart(3, '0');
        try {
            const expiresAt = new Date(Date.now() + REFERRAL_COUPON_DAYS * 24 * 60 * 60 * 1000);
            await couponsCollection.insertOne({ code, discount: REFERRAL_COUPON_DISCOUNT, usageCount: 0, maxUses: 1, expiresAt, createdAt: new Date(), source: 'referral', ownerUserId: referrer._id.toString() });
        } catch (dup) {
            if (!dup || dup.code !== 11000) throw dup;
        }
        sendDiscordNotification("🎁 Nova Indicação", `O usuário "${referrerUsername}" se cadastrou usando o código ${String(referredByCode).trim().toUpperCase()} do(a) ${referrer.username}.\nBônus: +${REFERRAL_HOURS}h e cupom REF-${String(referredByCode).trim().toUpperCase()}-...`, 15844367, referrer.username, "log");
        return { credited: true, riskFlags: risk.flags, referralCount: newCount };
    } catch (e) { console.error("[REFERRAL] Erro ao aplicar bônus:", e.message); return { credited: false, riskFlags: [] }; }
}

// Varredura de fraude em nível de sistema (watchdog): anel de IPs e pico de indicações.
const FRAUD_IP_RING_MIN = 3;
const FRAUD_REFERRAL_BURST_MAX = 10;
let fraudScanRunning = false;
async function runFraudScan() {
    if (fraudScanRunning) return false; // evita empilhar execuções se uma varredura anterior ainda não terminou
    fraudScanRunning = true;
    try {
        if (usersCollection) {
            const all = await (await usersCollection.find({})).toArray();
            const byIp = new Map();
            for (const u of all) {
                const ip = u.registrationIP;
                if (!ip || ip === '127.0.0.1' || ip === 'unknown') continue;
                const arr = byIp.get(ip) || [];
                arr.push(u);
                byIp.set(ip, arr);
            }
            for (const [ip, users] of byIp) {
                if (users.length >= FRAUD_IP_RING_MIN) {
                    await emitFraudEvent({ evtSig: `system:ip-ring:${ip}`, type: 'system', severity: 'medium', message: `${users.length} contas criadas do mesmo IP ${ip}: ${users.map(u => u.username).join(', ')}`, refUser: users.map(u => u.username).join(', '), refTarget: null, ip, riskFlags: ['ip-ring'] });
                }
            }
        }
        if (referralsCollection) {
            const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
            const recents = await (await referralsCollection.find({ status: 'credited', createdAt: { $gte: since } })).toArray();
            const byInviter = new Map();
            for (const r of recents) {
                const key = r.referrerUsername || r.inviterUserId;
                const arr = byInviter.get(key) || [];
                arr.push(r);
                byInviter.set(key, arr);
            }
            for (const [key, list] of byInviter) {
                if (list.length >= FRAUD_REFERRAL_BURST_MAX) {
                    await emitFraudEvent({ evtSig: `system:referral-burst:${key}`, type: 'system', severity: 'medium', message: `${key} acumulou ${list.length} indicações creditadas em 24h`, refUser: key, refTarget: null, ip: null, riskFlags: ['referral-burst'] });
                }
            }
        }
        return true;
    } catch (e) { console.error("[FRAUD] Erro no scan:", e.message); return false; }
    finally { fraudScanRunning = false; }
}

function cleanupAccount(acc) {
    // acumula tempo farmado nesta sessão
    try {
        if (acc.farmStartTime) {
            const ms = Date.now() - acc.farmStartTime;
            if (ms > 0) {
                acc.farmedMs = (acc.farmedMs || 0) + ms;
                acc.totalFarmedMs = (acc.totalFarmedMs || 0) + ms;
                if (acc.ownerUserID && usersCollection) {
                    try {
                        const oid = (typeof acc.ownerUserID === 'string' && ObjectId.isValid(acc.ownerUserID)) ? new ObjectId(acc.ownerUserID) : acc.ownerUserID;
                        usersCollection.updateOne({ _id: oid }, { $inc: { totalFarmedMs: ms } }).catch(() => {});
                    } catch (e) {}
                }
            }
        }
    } catch (e) {}
    if (acc.client) {
        try { acc.client.logOff(); } catch(e){}
        acc.client.removeAllListeners();
    }
    if (acc.farmInterval) clearInterval(acc.farmInterval);
    if (acc.cardFarmerInterval) clearInterval(acc.cardFarmerInterval);
    acc.cardFarmerInterval = null;
    acc.cardFarmerBusy = false;
    acc.cardDropGames = [];
    acc.cardDropsRemaining = 0;
    if (acc.reloginTimeout) clearTimeout(acc.reloginTimeout);
    if (acc.guardTimeout) clearTimeout(acc.guardTimeout);
    acc.steamGuardCallback = null;
    acc.isLoggingIn = false;
    acc.userPlaying = false;
    acc.webCookies = null;
    acc.sessionStartTime = null;
    acc.farmStartTime = null;
}

function syncAutoStopTarget(acc) {
    const target = SteamFeatures.autoStopTarget(acc, accountTotalFarmedMs(acc));
    if (target === acc.autoStopTargetFarmedMs) return target;
    acc.autoStopTargetFarmedMs = target;
    if (accountsCollection) {
        accountsCollection.updateOne({ username: acc.username }, { $set: { autoStopTargetFarmedMs: target } }).catch(() => {});
    }
    return target;
}

function checkAutoStop(acc) {
    if (!SteamFeatures.autoStopReached(acc, accountTotalFarmedMs(acc))) return false;
    acc.autoStopTargetFarmedMs = null;
    if (accountsCollection) {
        accountsCollection.updateOne({ username: acc.username }, { $set: { autoStopTargetFarmedMs: null } }).catch(() => {});
    }
    stopWorkerForAccount(acc, 'Parado (Auto Stop)');
    sendDiscordNotification('⏱️ Auto Stop', 'Tempo configurado de farm concluído.', 16776960, acc.username, 'log');
    return true;
}

function farmGames(acc) {
    if (!acc.client || !acc.client.steamID || acc.userPlaying) return false;
    if (checkAutoStop(acc)) return false;
    const gamesToPlay = SteamFeatures.buildGamesToPlay(acc);
    try {
        acc.client.setPersona(SteamFeatures.personaStateEnum(acc.settings, SteamUser));
        if (typeof acc.client.setUIMode === 'function') acc.client.setUIMode(SteamFeatures.uiModeEnum(acc.settings, SteamUser));
        acc.client.gamesPlayed(gamesToPlay);
        return true;
    } catch (e) {
        console.error(`[${acc.username}] Erro farmGames:`, e.message);
        return false;
    }
}

// Sessão web usada somente em memória para ler as insígnias da própria conta.
// Cookies nunca são persistidos nem incluídos em logs/respostas da API.
async function steamCommunityGet(acc, path) {
    if (!acc.webCookies || acc.webCookies.length === 0) throw new Error('Sessão web indisponível');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch(`https://steamcommunity.com${path}`, {
            headers: {
                Cookie: acc.webCookies.join('; '),
                'User-Agent': 'Mozilla/5.0 (compatible; STF-Boost/1.0)',
            },
            signal: controller.signal,
            redirect: 'follow',
        });
        if (!response.ok) throw new Error(`Steam Community HTTP ${response.status}`);
        return await response.text();
    } finally {
        clearTimeout(timeout);
    }
}

async function refreshCardFarmer(acc) {
    if (acc.cardFarmerBusy || !acc.client || !acc.client.steamID || !acc.settings.cardFarmer) return;
    acc.cardFarmerBusy = true;
    try {
        const found = new Map();
        for (let page = 1; page <= 10; page++) {
            const html = await steamCommunityGet(acc, `/profiles/${acc.client.steamID.getSteamID64()}/badges/?p=${page}&l=english`);
            const drops = SteamFeatures.parseCardDrops(html);
            for (const drop of drops) found.set(drop.appid, drop.remaining);
            if (drops.length === 0 || !/badge_row/i.test(html)) break;
        }
        acc.cardDropGames = [...found.keys()];
        acc.cardDropsRemaining = [...found.values()].reduce((sum, n) => sum + n, 0);
        if (acc.cardDropGames.length === 0 && acc.settings.resumeAfterCards === false) {
            stopWorkerForAccount(acc, 'Parado (Cartas concluídas)');
            return;
        }
        farmGames(acc);
    } catch (e) {
        // Falha temporária: mantém a lista anterior e tenta no próximo ciclo.
        console.error(`[${acc.username}] Card Farmer: ${e.message}`);
    } finally {
        acc.cardFarmerBusy = false;
    }
}

function configureCardFarmer(acc) {
    if (acc.cardFarmerInterval) clearInterval(acc.cardFarmerInterval);
    acc.cardFarmerInterval = null;
    if (!acc.settings.cardFarmer || !acc.client || !acc.client.steamID) {
        acc.cardDropGames = [];
        acc.cardDropsRemaining = 0;
        return;
    }
    refreshCardFarmer(acc).catch(() => {});
    acc.cardFarmerInterval = setInterval(() => refreshCardFarmer(acc).catch(() => {}), 15 * 60 * 1000);
    if (acc.cardFarmerInterval.unref) acc.cardFarmerInterval.unref();
}

// Resolve a credencial usada pelo worker. O refresh token tem prioridade; a
// senha existe apenas como fallback legado. Centralizar isto evita que algum
// caminho de recuperação tente relogar uma conta QR procurando uma senha que
// não existe.
function resolveAccountCredentials(acc) {
    const refreshToken = acc.refreshToken || (acc.encryptedRefreshToken ? decrypt(acc.encryptedRefreshToken) : null);
    const password = refreshToken ? null : decrypt(acc.encryptedPassword);
    return { refreshToken: refreshToken || null, password: password || null };
}

// Estado desejado persistido: é o equivalente, no nosso backend, à fila de
// start/restart usada por painéis que retomam o farm depois de um reboot.
// "autoRelogin" continua como compatibilidade para documentos antigos.
function shouldAutoStartAccount(acc) {
    if (acc.desiredState === 'running') return true;
    if (acc.desiredState === 'stopped') return false;
    return !!(acc.settings && acc.settings.autoRelogin);
}

function persistAccountDesiredState(acc, desiredState) {
    acc.desiredState = desiredState;
    if (!accountsCollection) return;
    const filter = acc.ownerUserID ? { username: acc.username, ownerUserID: acc.ownerUserID } : { username: acc.username };
    const set = { desiredState };
    if (desiredState === 'running') set.lastRunningAt = new Date();
    accountsCollection.updateOne(filter, { $set: set }).catch((e) => {
        console.error(`[${acc.username}] Erro ao persistir desiredState:`, e.message);
    });
}

function stopWorkerForAccount(acc, status = 'Parado') {
    if (!acc) return;
    acc.manual_logout = true;
    persistAccountDesiredState(acc, 'stopped');
    cleanupAccount(acc);
    acc.status = status;
}

function handleLoginError(acc, erroMsg, password) {
    acc.isLoggingIn = false;
    if (erroMsg.includes('InvalidPassword') || erroMsg.includes('AccessDenied') || erroMsg.includes('Expired')) {
        if (acc.refreshToken) {
            // Token revogado/expirado (troca de senha, "desconectar dispositivos", etc.).
            // Descarta o token e pede reconexão em vez de insistir com credencial morta.
            acc.refreshToken = null;
            acc.encryptedRefreshToken = null;
            if (accountsCollection) accountsCollection.updateOne({ username: acc.username }, { $unset: { refreshToken: "" } }).catch(() => {});
            persistAccountDesiredState(acc, 'stopped');
            acc.status = "Reconectar conta";
            return;
        }
        acc.status = "Erro: Senha Inválida";
        return;
    }
    if (erroMsg.includes('RateLimitExceeded') || erroMsg.includes('AccountLoginDeniedThrottle')) {
        acc.status = "Bloqueio Temp. (30min)";
        if (acc.reloginTimeout) clearTimeout(acc.reloginTimeout);
        acc.reloginTimeout = setTimeout(() => performLogin(acc, password), 30 * 60 * 1000);
        return;
    }
    const delay = Math.min(10000 * Math.pow(2, acc.retryCount || 0), 120000);
    acc.status = `Reconectando (${Math.ceil(delay/1000)}s)`;
    if (acc.reloginTimeout) clearTimeout(acc.reloginTimeout);
    acc.reloginTimeout = setTimeout(() => {
        acc.retryCount = (acc.retryCount || 0) + 1;
        performLogin(acc, password);
    }, delay);
}

function performLogin(acc, password) {
    if (acc.isLoggingIn || (acc.client && acc.client.steamID)) return;
    acc.isLoggingIn = true;
    // Preferência: token de sessão (steam-session). Não exige senha nem 2FA a cada reconexão.
    const logonOptions = acc.refreshToken
        ? { refreshToken: acc.refreshToken }
        : { accountName: acc.username, password: password };
    if (!acc.refreshToken && acc.sentryFileHash) logonOptions.shaSentryfile = Buffer.from(acc.sentryFileHash, 'base64');
    
    console.log(`[${acc.username}] Conectando...`);
    try { acc.client.logOn(logonOptions); } 
    catch (e) { acc.isLoggingIn = false; handleLoginError(acc, e.message, password); }
}

function setupSteamListeners(acc, password) {
    if (acc.client.listenerCount('loggedOn') > 0) return;

    acc.client.on('loggedOn', () => {
        console.log(`[${acc.username}] LOGIN: Sucesso!`);
        acc.isLoggingIn = false;
        acc.retryCount = 0;
        acc.status = "Rodando";
        acc.sessionStartTime = Date.now();
        persistAccountDesiredState(acc, 'running');
        
        sendDiscordNotification("✅ Conta Online", "Farmando.", 5763719, acc.username, "log");
        
        farmGames(acc);

        try {
            const filter = { includePlayedFreeGames: true, includeFreeSubGames: true };
            acc.client.getUserOwnedApps(acc.client.steamID, filter, (err, response) => {
                if (err) return;
                let validApps = [];
                if (Array.isArray(response)) validApps = response;
                else if (response && Array.isArray(response.apps)) validApps = response.apps;
                if (validApps.length > 0) {
                    acc.ownedGames = validApps.map(app => ({ appid: app.appid, name: app.name }));
                    accountsCollection.updateOne({ username: acc.username }, { $set: { ownedGames: acc.ownedGames } }).catch(() => {});
                }
            });
        } catch (e) {}

        if (acc.farmInterval) clearInterval(acc.farmInterval);
        acc.farmStartTime = Date.now();
        acc.farmedMs = 0;
        acc.farmInterval = setInterval(() => farmGames(acc), 5 * 60 * 1000);
        configureCardFarmer(acc);
    });

    acc.client.on('friendMessage', (steamID, message) => {
        if (SteamFeatures.hasCustomAwayMessage(acc.settings)) {
            const sid = steamID.getSteamID64();
            const now = Date.now();
            const lastReply = replyCooldowns.get(sid) || 0;
            if (now - lastReply > 300000) {
                acc.client.chatMessage(steamID, acc.settings.customAwayMessage);
                replyCooldowns.set(sid, now);
            }
        }
    });

    acc.client.on('steamGuard', (domain, callback) => {
        acc.isLoggingIn = false;
        if (acc.settings.sharedSecret) {
            try {
                const secret = decrypt(acc.settings.sharedSecret);
                if (!secret) throw new Error('decrypt-failed');
                const code = SteamTotp.generateAuthCode(secret);
                callback(code);
            } catch (e) {
                acc.status = "Erro: Secret Inválido";
                cleanupAccount(acc);
            }
        } else {
            acc.status = "Pendente: Steam Guard";
            acc.steamGuardCallback = callback;
            if (acc.guardTimeout) clearTimeout(acc.guardTimeout);
            acc.guardTimeout = setTimeout(() => {
                acc.steamGuardCallback = null;
                if (acc.status === "Pendente: Steam Guard") {
                    acc.status = "Parado (Guard Timeout)";
                    cleanupAccount(acc);
                }
            }, 5 * 60 * 1000);
            sendDiscordNotification("🛡️ Steam Guard", "Aguardando código (expira em 5min).", 16776960, acc.username, "alert");
        }
    });

    acc.client.on('error', (err) => handleLoginError(acc, err.message, password));

    acc.client.on('disconnected', (eresult, msg) => {
        console.log(`[${acc.username}] Caiu: ${msg} (${eresult})`);
        if (eresult === 5) return handleLoginError(acc, "InvalidPassword", password);
        
        if (!acc.manual_logout && shouldAutoStartAccount(acc)) {
            ensureUserPlanStatus(acc.ownerUserID).then(user => {
                const isFreeExpired = user && user.plan === 'free' && user.freeHoursRemaining <= 0 && (user.bonusHoursRemaining || 0) <= 0;
                if (!user || user.isBanned || isFreeExpired) {
                    acc.status = user?.isBanned ? "Banido" : "Tempo Esgotado";
                    acc.sessionStartTime = null;
                } else {
                    const limits = getUserLimits(user);
                    let running = 0;
                    for (const u in liveAccounts) {
                        const s = liveAccounts[u].status;
                        if (liveAccounts[u].ownerUserID === acc.ownerUserID && (s === 'Rodando' || s.startsWith('Iniciando') || s.startsWith('Pendente'))) {
                            running++;
                        }
                    }
                    if (running <= limits.accounts) handleLoginError(acc, "Disconnected", password);
                    else { acc.status = "Parado (Limite)"; acc.sessionStartTime = null; }
                }
            });
        } else {
            acc.status = "Parado";
            acc.sessionStartTime = null;
        }
    });

    // steam-user emite um refresh token tanto no login por senha quanto quando
    // renova um token próximo do vencimento. Persistir esse evento é o que
    // elimina a necessidade de senha/Guard nos próximos restarts.
    acc.client.on('refreshToken', (refreshToken) => {
        if (!refreshToken) return;
        const encrypted = encrypt(refreshToken);
        if (!encrypted) return;
        acc.refreshToken = refreshToken;
        acc.encryptedRefreshToken = encrypted;
        acc.encryptedPassword = null;
        accountsCollection.updateOne(
            { username: acc.username },
            { $set: { refreshToken: encrypted }, $unset: { password: "", sentryFileHash: "" } }
        ).catch((e) => console.error(`[${acc.username}] Erro ao salvar refreshToken:`, e.message));
    });

    // Pausa quando a pessoa abre um jogo em outra sessão e retoma ao fechar.
    // É o comportamento do "Reinício automático", separado da reconexão de rede.
    acc.client.on('playingState', (blocked) => {
        if (blocked) {
            acc.userPlaying = true;
            try { acc.client.gamesPlayed([]); } catch (e) {}
            acc.status = 'Pausado (jogo em uso)';
            return;
        }
        if (!acc.userPlaying) return;
        acc.userPlaying = false;
        if (shouldAutoStartAccount(acc)) {
            acc.status = 'Rodando';
            farmGames(acc);
        } else {
            acc.status = 'Parado';
        }
    });

    acc.client.on('webSession', (sessionID, cookies) => {
        acc.webCookies = Array.isArray(cookies) ? cookies : [];
        if (acc.settings.cardFarmer) refreshCardFarmer(acc).catch(() => {});
    });

    acc.client.on('sentry', (sentryHash) => {
        acc.sentryFileHash = sentryHash.toString('base64');
        accountsCollection.updateOne({ username: acc.username }, { $set: { sentryFileHash: acc.sentryFileHash } }).catch(() => {});
    });

    acc.client.on('friendRelationship', (steamID, relationship) => {
        if (relationship === 2 && acc.settings.autoAcceptFriends) acc.client.addFriend(steamID);
    });
}

async function startWorkerForAccount(accountData) {
    const username = accountData.username;
    const acc = liveAccounts[username];
    if (!acc) return false;

    // Resolve ANTES do cleanup, pois ele limpa estado da sessão anterior.
    const source = { ...acc, ...accountData };
    const { refreshToken, password } = resolveAccountCredentials(source);
    if (!refreshToken && !password) {
        persistAccountDesiredState(acc, 'stopped');
        acc.status = 'Reconectar conta';
        return false;
    }

    cleanupAccount(acc);
    acc.userPlaying = false;
    syncAutoStopTarget(acc);
    persistAccountDesiredState(acc, 'running');

    if (!accountData.machineId) {
        accountData.machineId = crypto.randomBytes(10).toString('hex');
        await accountsCollection.updateOne({ username: username }, { $set: { machineId: accountData.machineId } });
    }

    acc.ownerUserID = accountData.ownerUserID;
    acc.machineId = accountData.machineId;
    acc.status = "Iniciando...";
    acc.manual_logout = false;
    acc.retryCount = 0;
    acc.refreshToken = refreshToken;
    acc.encryptedRefreshToken = accountData.encryptedRefreshToken || acc.encryptedRefreshToken || null;
    // A reconexão é coordenada pelo nosso handler/watchdog (uma única fila por
    // conta). autoRelogin é opção do construtor, não de logOn().
    acc.client = new SteamUser({ enablePicsCache: false, autoRelogin: false, renewRefreshTokens: true });

    await sanitizeGatedSettingsForOwner(acc);

    setupSteamListeners(acc, password);
    performLogin(acc, password);
    return true;
}


// --- LOGIN STEAM: QR CODE, 2FA E TOKEN DE SESSÃO ---
// Usa o serviço oficial de autenticação da Steam (mesma família do SteamKit), em vez de
// guardar senha para sempre. Fluxos suportados:
//   qr          -> escaneia o QR no app da Steam (não precisa digitar senha)
//   credentials -> usuário + senha; se a conta tiver 2FA, pede código ou aprovação no celular
// Ao autenticar, guardamos somente o refresh token (cifrado), nunca a senha.
const steamAuthAttempts = new Map(); // authId -> tentativa (QR não tem usuário antes do login)

const GUARD_TYPE = { EmailCode: 2, DeviceCode: 3, DeviceConfirmation: 4 };

function classifySteamGuardActions(validActions) {
    const types = (validActions || []).map(a => Number(a.type));
    if (types.includes(GUARD_TYPE.DeviceConfirmation)) return 'confirm';
    if (types.includes(GUARD_TYPE.DeviceCode) || types.includes(GUARD_TYPE.EmailCode)) return 'code';
    return 'confirm';
}

function friendlySteamAuthError(message) {
    const m = String(message || '');
    if (/InvalidPassword/i.test(m)) return 'Senha incorreta.';
    if (/TwoFactorCodeMismatch|InvalidLoginAuthCode|InvalidCode/i.test(m)) return 'Código incorreto. Tente novamente.';
    if (/RateLimit|Throttle|TooManyRequests|TryAnotherMethod/i.test(m)) return 'Muitas tentativas na Steam. Aguarde alguns minutos.';
    if (/InvalidState|InvalidParam|Expired|NoConnection/i.test(m)) return 'Sessão expirada. Tente novamente.';
    if (/timeout/i.test(m)) return 'Tempo esgotado. Tente novamente.';
    return 'Não foi possível conectar à Steam. Tente novamente.';
}

function steamAuthPublicState(attempt) {
    return {
        authId: attempt.authId,
        state: attempt.state, // starting | qr | confirm | code | ok | timeout | error | cancelled
        mode: attempt.mode,
        username: attempt.username || null,
        qrDataUrl: attempt.qrDataUrl || null,
        actions: attempt.actions || [],
        message: attempt.message || null,
        steamId: attempt.steamId || null,
        personaName: attempt.personaName || null
    };
}

function cancelSteamAuth(authId) {
    const attempt = steamAuthAttempts.get(authId);
    if (!attempt) return false;
    try { if (attempt.session) attempt.session.cancelLoginAttempt(); } catch (e) {}
    if (attempt.state !== 'ok') attempt.state = 'cancelled';
    attempt.session = null;
    return true;
}

async function finishSteamAuthSuccess(attempt) {
    if (attempt.state === 'ok') return;
    const sessionClient = attempt.session;
    let token = null;
    try { token = sessionClient.refreshToken; } catch (e) { token = null; }
    if (!token) {
        attempt.state = 'error';
        attempt.message = 'Não foi possível obter o token da Steam. Tente novamente.';
        return;
    }
    const accountName = attempt.username || (sessionClient.accountName ? String(sessionClient.accountName) : '');
    if (!isStr(accountName, 1, 64)) {
        attempt.state = 'error';
        attempt.message = 'Não foi possível identificar a conta Steam.';
        return;
    }
    attempt.username = accountName;
    const steamId = (sessionClient.steamID && typeof sessionClient.steamID.getSteamID64 === 'function')
        ? sessionClient.steamID.getSteamID64()
        : null;
    const encToken = encrypt(token);
    if (!encToken) {
        attempt.state = 'error';
        attempt.message = 'Erro interno ao salvar o token. Tente novamente.';
        return;
    }

    // Gate de dono + escrita atômica na MESMA operação: o filtro exige que a conta
    // seja do próprio usuário (ou esteja sem dono), então um documento órfão ou uma
    // corrida de check-then-write não permitem tomada de posse da conta de outro
    // usuário. A chave é cega: se o filtro não casar, nada é escrito.
    const ownedFilter = {
        username: accountName,
        $or: [
            { ownerUserID: attempt.userId },
            { ownerUserID: null },
            { ownerUserID: { $exists: false } }
        ]
    };
    // Pré-checagem só para dar uma mensagem clara quando a conta já é de outro dono.
    const existing = await accountsCollection.findOne({ username: accountName });
    if (existing && existing.ownerUserID && existing.ownerUserID !== attempt.userId) {
        attempt.state = 'error';
        attempt.message = 'Esta conta já está vinculada a outro usuário.';
        return;
    }
    if (!existing) {
        const user = await ensureUserPlanStatus(attempt.userId);
        if (!user) { attempt.state = 'error'; attempt.message = 'Sessão inválida.'; return; }
        const count = await accountsCollection.countDocuments({ ownerUserID: attempt.userId });
        const limits = getUserLimits(user);
        if (count >= limits.accounts) {
            attempt.state = 'error';
            attempt.message = 'Limite de contas do seu plano atingido.';
            return;
        }
    }
    // O token substitui a senha: remove credenciais antigas do banco.
    // findOneAndUpdate é atômico (find + update em um único passo no servidor).
    const upsertRes = await accountsCollection.findOneAndUpdate(
        ownedFilter,
        {
            $set: { refreshToken: encToken, steamId, updatedAt: new Date(), ownerUserID: attempt.userId },
            $unset: { password: "", sentryFileHash: "" }
        },
        { upsert: true, returnDocument: 'after' }
    );
    if (!upsertRes || !upsertRes.value) {
        attempt.state = 'error';
        attempt.message = 'Não foi possível vincular a conta. Tente novamente.';
        return;
    }

    if (!liveAccounts[accountName]) {
        liveAccounts[accountName] = { username: accountName, games: [730], settings: {}, status: 'Parado', ownerUserID: attempt.userId };
    }
    liveAccounts[accountName].encryptedRefreshToken = encToken;
    liveAccounts[accountName].encryptedPassword = null;
    liveAccounts[accountName].sentryFileHash = null;
    liveAccounts[accountName].steamId = steamId;

    attempt.state = 'ok';
    attempt.steamId = steamId;
    attempt.message = 'Conta conectada com sucesso.';
    attempt.session = null;
    try { sessionClient.cancelLoginAttempt(); } catch (e) {}
    sendDiscordNotification("🔗 Conta Conectada", `Login via ${attempt.mode === 'qr' ? 'QR Code' : 'senha + 2FA'}.`, 3447003, accountName, "log");
}

async function beginSteamAuth({ userId, username, mode, password }) {
    const authId = crypto.randomBytes(16).toString('hex');
    const attempt = {
        authId, userId, username: username || null, mode, state: 'starting',
        actions: [], message: null, qrDataUrl: null, qrUrl: null,
        createdAt: Date.now(), session: null
    };
    steamAuthAttempts.set(authId, attempt);

    const sessionClient = new LoginSession(EAuthTokenPlatformType.SteamClient);
    attempt.session = sessionClient;

    sessionClient.on('authenticated', () => {
        finishSteamAuthSuccess(attempt).catch((e) => {
            console.error('[STEAM AUTH] Falha ao finalizar:', e.message);
            attempt.state = 'error';
            attempt.message = 'Erro ao finalizar o login. Tente novamente.';
        });
    });
    sessionClient.on('timeout', () => {
        if (attempt.state === 'ok') return;
        attempt.state = 'timeout';
        attempt.message = 'Tempo esgotado. Tente novamente.';
        attempt.session = null;
    });
    sessionClient.on('error', (err) => {
        if (attempt.state === 'ok') return;
        console.error(`[STEAM AUTH] ${attempt.username}:`, err && err.message);
        attempt.state = 'error';
        attempt.message = friendlySteamAuthError(err && err.message);
    });

    if (mode === 'qr') {
        const started = await sessionClient.startWithQR();
        if (!started || !started.qrChallengeUrl) throw new Error('QR indisponível');
        attempt.qrUrl = started.qrChallengeUrl;
        attempt.qrDataUrl = await QRCode.toDataURL(started.qrChallengeUrl, {
            margin: 1, width: 320, color: { dark: '#0a0a14', light: '#ffffff' }
        });
        attempt.state = 'qr';
        attempt.message = 'Escaneie com o aplicativo da Steam e aprove.';
    } else {
        const started = await sessionClient.startWithCredentials({ accountName: username, password });
        attempt.actions = (started.validActions || []).map(a => ({ type: Number(a.type), detail: a.detail || null }));
        attempt.state = started.actionRequired ? classifySteamGuardActions(started.validActions) : 'confirm';
        attempt.message = attempt.state === 'code'
            ? 'Digite o código do Steam Guard.'
            : 'Aprove o login no aplicativo da Steam.';
    }
    return attempt;
}

// Limpeza de tentativas antigas (não mantém sessões abertas para sempre).
const steamAuthJanitor = setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [key, attempt] of steamAuthAttempts.entries()) {
        if (attempt.createdAt < cutoff) {
            if (attempt.session) { try { attempt.session.cancelLoginAttempt(); } catch (e) {} }
            steamAuthAttempts.delete(key);
        }
    }
}, 60 * 1000);
if (steamAuthJanitor.unref) steamAuthJanitor.unref();

// Teto de tentativas de login Steam POR USUÁRIO. O limite por IP sozinho não
// protege o IP de saída do servidor (é a Steam que aplica bloqueio nele): quem
// rotaciona IP escapa, e vários usuários atrás do mesmo NAT dividem um orçamento.
// Aqui cada sessão autenticada tem no máximo N tentativas ativas ao mesmo tempo.
const STEAM_AUTH_MAX_PER_USER = 3;
function steamAuthPerUserOk(userId) {
    let active = 0;
    for (const attempt of steamAuthAttempts.values()) {
        if (attempt.userId === userId) active++;
        if (active >= STEAM_AUTH_MAX_PER_USER) return false;
    }
    return true;
}

// --- FUNÇÕES CORE DB ---
async function connectToDB() { 
    try { 
        await mongoClient.connect(); 
        console.log("[DB] Conectado ao MongoDB Atlas!"); 
        const db = mongoClient.db("stf-saas-db"); 
        accountsCollection = db.collection("accounts");
        siteSettingsCollection = db.collection("site_settings");
        usersCollection = db.collection("users"); 
        licensesCollection = db.collection("licenses"); 
        plansCollection = db.collection("plans"); 
        couponsCollection = db.collection("coupons");
        purchasesCollection = db.collection("purchases");
        referralsCollection = db.collection("referrals");
        fraudEventsCollection = db.collection("fraud_events");
        
        await usersCollection.createIndex({ username: 1 }, { unique: true });
        await usersCollection.createIndex({ email: 1 }, { unique: true });
        await licensesCollection.createIndex({ key: 1 }, { unique: true }); 
        await couponsCollection.createIndex({ code: 1 }, { unique: true }); 
        await usersCollection.createIndex({ registrationIP: 1 });
        await usersCollection.createIndex({ referralCode: 1 }, { unique: true, partialFilterExpression: { referralCode: { $type: 'string' } } });
        await purchasesCollection.createIndex({ userId: 1, status: 1 }); 
        await purchasesCollection.createIndex({ paymentId: 1 }, { sparse: true });
        // username é a chave de todas as rotas de conta: precisa de índice único
        // para impedir documentos duplicados da mesma conta Steam com donos
        // diferentes (corrida de check-then-write). Criação com unique falha se
        // já existirem duplicatas — nesse caso o startup loga e segue (o índice
        // fica apenas não-único, sem derrubar o boot).
        try {
            await accountsCollection.createIndex({ username: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
        } catch (e) {
            console.error('[DB] Não foi possível criar índice único em accounts.username:', e.message);
            try { await accountsCollection.createIndex({ username: 1 }, { collation: { locale: 'en', strength: 2 } }); } catch (e2) {}
        }
        await accountsCollection.createIndex({ ownerUserID: 1 }); 
        await referralsCollection.createIndex({ inviterUserId: 1, ip: 1 }); 
        await referralsCollection.createIndex({ status: 1, createdAt: 1 }); 
        await fraudEventsCollection.createIndex({ signature: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'open' } }); 
    } catch (e) { console.error("[DB] Erro fatal:", e); process.exit(1); } 
}

// Nível efetivo do plano. Planos conhecidos usam PLAN_LEVELS; planos criados
// no painel admin podem declarar `level` (0-5) no próprio documento.
function planBenefitLevel(id) {
    return Object.prototype.hasOwnProperty.call(PLAN_LEVELS, id) ? PLAN_LEVELS[id] : null;
}

// Monta a lista de benefícios a partir dos dados REAIS do plano:
// dias/contas/jogos saem de days/accounts/games (nada fixo), e os recursos
// saem do nível de gates. Assim plano sazonal e personalizado nunca divergem.
function buildPlanBenefitLines(plan, locale) {
    const idx = locale === 'en' ? 1 : 0;
    const lines = [];
    const days = Number(plan.days) || 0;
    const accounts = Math.max(1, Number(plan.accounts) || 1);
    const games = Math.min(Math.max(1, Number(plan.games) || 1), STEAM_MAX_GAMES);
    const price = Number(plan.price) || 0;

    if (plan.id === 'custom') {
        lines.push(idx ? 'Configurable duration' : 'Duração configurável');
        lines.push(idx ? 'Configurable accounts' : 'Contas configuráveis');
        lines.push(idx ? 'Configurable games' : 'Jogos configuráveis');
    } else {
        if (days > 0) lines.push(idx ? `${days} days of access` : `${days} dias de acesso`);
        else if (price > 0) lines.push(idx ? 'Lifetime access' : 'Acesso vitalício');
        else lines.push(idx ? '50 free hours, renewable once a week' : '50 horas grátis, renováveis 1x por semana');

        lines.push(idx
            ? `${accounts} Steam account${accounts > 1 ? 's' : ''}`
            : `${accounts} conta${accounts > 1 ? 's' : ''} Steam`);

        if (games === 1) {
            lines.push(idx ? '1 game at a time' : '1 jogo por vez');
        } else {
            const maxLabel = games >= STEAM_MAX_GAMES ? (idx ? ' (Steam maximum)' : ' (máximo da Steam)') : '';
            lines.push(idx ? `${games} simultaneous games${maxLabel}` : `${games} jogos simultâneos${maxLabel}`);
        }
    }

    const level = planBenefitLevel(plan.id);
    if (level !== null) {
        const key = idx ? 'en' : 'pt';
        for (let l = 0; l <= level; l++) {
            const tier = PLAN_TIER_BENEFITS[l];
            if (tier && Array.isArray(tier[key])) lines.push(...tier[key]);
        }
    }
    return lines;
}

async function initializePlans() {
    const defaultPlans = [
        { id: 'free', name: 'Gratuito', price: 0, price_usd: 0, days: 0, accounts: 1, games: 1, style: 'none', active: true },
        { id: 'basic', name: 'Basic', price: 7.90, price_usd: 3.99, days: 30, accounts: 2, games: 6, style: 'none', active: true },
        { id: 'plus', name: 'Plus', price: 15.90, price_usd: 6.99, days: 30, accounts: 4, games: 12, style: 'none', active: true },
        { id: 'premium', name: 'Premium', price: 27.90, price_usd: 9.99, days: 30, accounts: 6, games: 24, style: 'fire', active: true },
        { id: 'ultimate', name: 'Ultimate', price: 54.90, price_usd: 14.99, days: 30, accounts: 10, games: STEAM_MAX_GAMES, style: 'none', active: true },
        { id: 'lifetime', name: 'Vitalício', price: 249.90, price_usd: 49.99, days: 0, accounts: 10, games: STEAM_MAX_GAMES, style: 'cosmic', active: true },
        { id: 'halloween', name: 'Halloween', price: 19.90, price_usd: 7.99, days: 45, accounts: 8, games: STEAM_MAX_GAMES, style: 'halloween', active: true },
        { id: 'christmas', name: 'Natal', price: 89.90, price_usd: 29.99, days: 365, accounts: 10, games: STEAM_MAX_GAMES, style: 'christmas', active: true },
        { id: 'newyear', name: 'Ano Novo', price: 12.90, price_usd: 5.99, days: 30, accounts: 10, games: STEAM_MAX_GAMES, style: 'newyear', active: true },
        { id: 'custom', name: 'Personalizado', price: 15.00, price_usd: 5.00, days: 30, accounts: 1, games: 10, style: 'none', active: true }
    ];
    for (const plan of defaultPlans) {
        // $setOnInsert: nunca sobrescreve nome, preço, dias ou benefícios que o
        // admin já ajustou no banco.
        await plansCollection.updateOne(
            { id: plan.id },
            { $setOnInsert: { ...plan, features: buildPlanBenefitLines(plan, 'pt') } },
            { upsert: true }
        );
    }
    await refreshPlansCache();
}

// Entrega a lista final usada na home e em /api/plans. Regras:
// - nome do banco é a verdade; só traduz se ainda for o nome padrão;
// - planos conhecidos: duração/contas/jogos vêm do plano + recursos do nível;
// - planos criados no admin sem nível definido: mantém exatamente o banco;
// - extras escritos pelo admin são preservados (sem linhas numéricas antigas).
function decoratePlanLadderFeatures(p) {
    if (!p || typeof p.id !== 'string') return p;

    const decorated = { ...p };
    decorated.nameEn = (PLAN_DEFAULT_NAMES[p.id] && p.name === PLAN_DEFAULT_NAMES[p.id] && PLAN_NAME_EN[p.id])
        ? PLAN_NAME_EN[p.id]
        : (p.name || '');

    const level = planBenefitLevel(p.id);
    let features = [];
    let extras = [];
    if (level !== null) {
        features = buildPlanBenefitLines(p, 'pt');
        const seen = new Set(features.map(planFeatureKey));
        for (const raw of (Array.isArray(p.features) ? p.features : [])) {
            if (typeof raw !== 'string') continue;
            const trimmed = raw.trim();
            if (!trimmed) continue;
            // Linhas numéricas antigas (inclusive "45 Dias (Promo)") são descartadas.
            if (LEGACY_PLAN_LINE_RE.test(trimmed.replace(/\s*\([^)]*\)\s*$/, ''))) continue;
            let normalized = trimmed;
            if (Object.prototype.hasOwnProperty.call(PLAN_FEATURE_SYNONYMS, trimmed)) {
                normalized = PLAN_FEATURE_SYNONYMS[trimmed];
            }
            if (!normalized) continue;
            const key = planFeatureKey(normalized);
            if (seen.has(key)) continue;
            seen.add(key);
            extras.push(normalized);
        }
        features = features.concat(extras);
    } else {
        features = Array.isArray(p.features) ? p.features.filter(f => typeof f === 'string') : [];
    }
    decorated.features = features;
    decorated.featuresEn = level !== null
        ? buildPlanBenefitLines(p, 'en').concat(extras.map(e => PLAN_EXTRA_EN[e] || e))
        : (Array.isArray(p.featuresEn) && p.featuresEn.length ? [...p.featuresEn] : [...features]);

    // Não promete mais de 32 jogos, mas não inventa valor onde o plano não tem.
    if (p.games !== undefined && p.games !== null) {
        decorated.games = Math.min(Number(p.games) || 0, STEAM_MAX_GAMES);
    }
    return decorated;
}

async function refreshPlansCache() {
    try {
        const plans = await plansCollection.find({}).toArray();
        GLOBAL_PLANS = {};
        plans.forEach(p => {
            if (!p || typeof p.id !== 'string' || !/^[a-z0-9_\-]{1,32}$/.test(p.id) || p.id === '__proto__') return;
            GLOBAL_PLANS[p.id] = p;
            PLAN_LIMITS[p.id] = { accounts: p.accounts, games: p.games };
            // Planos criados no admin podem declarar o nível de benefícios.
            if (Number.isInteger(p.level) && p.level >= 0 && p.level <= 5) PLAN_LEVELS[p.id] = p.level;
            // Avisa uma única vez: plano fora do padrão sem nível = usuários
            // ficam no nível 0 (sem recursos pagos).
            if (!Object.prototype.hasOwnProperty.call(PLAN_LEVELS, p.id) && !warnedPlansWithoutLevel.has(p.id)) {
                warnedPlansWithoutLevel.add(p.id);
                console.warn(`[PLANS] Plano "${p.id}" (${p.name}) não tem nível definido; defina 0-5 no painel admin para liberar os recursos corretos.`);
            }
        });
    } catch (e) { console.error("[PLANS] Erro ao atualizar cache:", e.message); }
}

async function initializeMasterKey() {
    let settings = await siteSettingsCollection.findOne({ _id: 'config' });
    if (!settings || !settings.appSecret) {
        const newSecret = crypto.randomBytes(32).toString('hex');
        appSecretKey = crypto.createHash('sha256').update(newSecret).digest('base64').substr(0, 32);
        await siteSettingsCollection.updateOne( { _id: 'config' }, { $set: { appSecret: newSecret } }, { upsert: true } );
    } else {
        appSecretKey = crypto.createHash('sha256').update(settings.appSecret).digest('base64').substr(0, 32);
    }
}

async function getSteamAppList() {
    if (Date.now() - steamAppListCache.timestamp < 24 * 60 * 60 * 1000 && steamAppListCache.data.length > 1) return steamAppListCache.data;
    try { const response = await fetch('https://steamspy.com/api.php?request=all', { headers: { 'User-Agent': 'Mozilla/5.0' } }); if (response.ok) { const jsonData = await response.json(); steamAppListCache = { data: Object.values(jsonData), timestamp: Date.now() }; return steamAppListCache.data; } } catch (e) {}
    try { const response = await fetch('https://api.steampowered.com/ISteamApps/GetAppList/v0002/', { headers: { 'User-Agent': 'Mozilla/5.0' } }); if (response.ok) { const jsonData = await response.json(); if (jsonData.applist && jsonData.applist.apps) { steamAppListCache = { data: jsonData.applist.apps, timestamp: Date.now() }; return steamAppListCache.data; } } } catch (e) {}
    return steamAppListCache.data;
}

async function deductFreeTime() {
    const updates = new Set();
    for (const u in liveAccounts) { if (liveAccounts[u].status === 'Rodando' || liveAccounts[u].status.startsWith('Iniciando') || liveAccounts[u].status.startsWith('Pendente')) { updates.add(liveAccounts[u].ownerUserID); } }
    if (updates.size === 0) return;
    const ids = Array.from(updates).map(id => new ObjectId(id));
    try {
        // Consome bônus apenas de quem JÁ esgotou as horas grátis ANTES desta rodada;
        // depois decrementa o grátis de quem ainda tem. Ordem impede duplo consumo no mesmo minuto.
        await usersCollection.updateMany({ _id: { $in: ids }, plan: 'free', freeHoursRemaining: { $lte: 0 }, bonusHoursRemaining: { $gt: 0 } }, { $inc: { bonusHoursRemaining: -60000 } });
        await usersCollection.updateMany({ _id: { $in: ids }, plan: 'free', freeHoursRemaining: { $gt: 0 } }, { $inc: { freeHoursRemaining: -60000 } });
        const expired = await (await usersCollection.find({ _id: { $in: ids }, plan: 'free', freeHoursRemaining: { $lte: 0 }, bonusHoursRemaining: { $lte: 0 } })).toArray();
        expired.forEach(u => { enforceUserLimits(u._id.toString()); });
    } catch(e) { console.error("[SYSTEM] Erro deductFreeTime:", e.message); }
}

async function checkExpiredPlans() {
    const now = new Date();
    try {
        const expired = await usersCollection.find({ plan: { $ne: 'free', $ne: 'lifetime' }, planExpiresAt: { $lt: now } }).toArray();
        for (const u of expired) {
            await usersCollection.updateOne({ _id: u._id }, { $set: { plan: 'free', planExpiresAt: null, freeHoursRemaining: 0 }, $unset: { customLimits: "" }});
            const accs = await accountsCollection.find({ ownerUserID: u._id.toString() }).toArray();
            for (const a of accs) {
                const s = { ...(a.settings || {}) };
                let dirty = false;
                if (s.appearOffline) { s.appearOffline = false; dirty = true; }
                if (s.customInGameTitle) { s.customInGameTitle = ''; dirty = true; }
                if (s.customAwayMessage) { s.customAwayMessage = ''; dirty = true; }
if (s.autoAcceptFriends) { s.autoAcceptFriends = false; dirty = true; }
                if (s.cardFarmer) { s.cardFarmer = false; dirty = true; }
                if (dirty) {
                    await accountsCollection.updateOne({ _id: a._id }, { $set: { settings: s } });
                    if (liveAccounts[a.username]) liveAccounts[a.username].settings = s;
                }
            }
            await enforceUserLimits(u._id.toString());
        }
    } catch(e) { console.error("[SYSTEM] Erro checkExpiredPlans:", e.message); }
}

async function loadAccountsIntoMemory() {
    const savedAccounts = await accountsCollection.find({}).toArray();
    savedAccounts.forEach((acc) => {
        const settings = { ...(acc.settings || {}) };
        // Migração preguiçosa: secrets legados em texto puro passam a ser cifrados.
        if (settings.sharedSecret && !isEncryptedSecret(settings.sharedSecret)) {
            const encSecret = encrypt(settings.sharedSecret);
            if (encSecret) {
                settings.sharedSecret = encSecret;
                accountsCollection.updateOne({ username: acc.username }, { $set: { settings } }).catch(() => {});
            }
        }
        liveAccounts[acc.username] = { ...acc, refreshToken: null, encryptedPassword: acc.password, encryptedRefreshToken: acc.refreshToken || null, desiredState: acc.desiredState || (settings.autoRelogin ? 'running' : 'stopped'), settings, status: 'Parado', sessionStartTime: null, manual_logout: false, ownedGames: acc.ownedGames || [], machineId: acc.machineId };
    });
    console.log(`[SYSTEM] ${savedAccounts.length} contas carregadas.`);

    // Retoma quem estava marcado como "running" no banco quando o processo
    // morreu. Documentos antigos sem desiredState continuam usando autoRelogin.
    const autoStartAccounts = savedAccounts.filter(shouldAutoStartAccount);
    for (const [i, acc] of autoStartAccounts.entries()) {
        const delay = i * 15000;
        setTimeout(() => {
            const live = liveAccounts[acc.username];
            if (live) {
                startWorkerForAccount(live).catch((e) => {
                    console.error(`[${acc.username}] Falha no autostart:`, e.message);
                    live.status = 'Reconectar conta';
                    persistAccountDesiredState(live, 'stopped');
                });
            }
        }, delay);
    }
}

async function generateLicenseForPurchase(purchase, userId) {
    try {
        const planId = purchase.planId;
        const planDetails = hasPlan(planId) ? GLOBAL_PLANS[planId] : null;
        const durationDays = planDetails && planDetails.days > 0 ? planDetails.days : (purchase.customConfig ? purchase.customConfig.days : 30);
        const key = `${planId.toUpperCase()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        await licensesCollection.insertOne({
            key,
            plan: planId,
            durationDays,
            isUsed: false,
            assignedTo: new ObjectId(userId),
            createdAt: new Date()
        });
        return key;
    } catch (e) {
        console.error("[LICENSE] Erro ao gerar chave:", e.message);
        return null;
    }
}

// --- FUNÇÃO DE ATIVAÇÃO DE PLANO ---
async function activateUserPlan(userId, planId, customConfig) {
    try {
        const planDetails = hasPlan(planId) ? GLOBAL_PLANS[planId] : null;
        const user = await usersCollection.findOne({ _id: new ObjectId(userId) });
        let newExpiry = null;
        const isSamePlan = user && user.plan === planId && user.planExpiresAt && new Date(user.planExpiresAt) > new Date();
        if (planId === 'lifetime') {
            // Vitalício: sem expiração
        } else if (planId === 'custom' && customConfig) {
            const days = customConfig.days || 30;
            const base = isSamePlan && new Date(user.planExpiresAt) > new Date() ? new Date(user.planExpiresAt) : new Date();
            base.setDate(base.getDate() + days); newExpiry = base;
        } else if (planDetails && planDetails.days > 0) {
            const base = isSamePlan ? new Date(user.planExpiresAt) : new Date();
            base.setDate(base.getDate() + planDetails.days); newExpiry = base;
        }

        const updateData = {
            plan: planId,
            planExpiresAt: newExpiry,
            freeHoursRemaining: 0,
            customLimits: null
        };

        const validLifetime = planId === 'lifetime';
        const validCustom = planId === 'custom' && customConfig;
        if (!validLifetime && !validCustom && newExpiry === null) {
            console.error(`[PAGAMENTO] Plano sem duração válida (deletado/days<=0): ${planId}. Ativação bloqueada.`);
            return false;
        }

        if (planId === 'custom' && customConfig) {
            updateData.customLimits = {
                accounts: customConfig.accounts || 1,
                games: customConfig.games || 10
            };
        }

        await usersCollection.updateOne(
            { _id: new ObjectId(userId) },
            { $set: updateData }
        );
        await enforceUserLimits(userId);
        return true;
    } catch (e) {
        console.error("[PAGAMENTO] Erro ao ativar plano:", e);
        return false;
    }
}

// Claim atômico de compra pendente — evita double-activation em webhook + polling concorrentes.
// Regra: o primeiro findOneAndUpdate em status 'pending' ganha; concorrentes não casam mais
// (status vira 'processing'), e nunca re-claim de um processing fresco — só stalled >10min.
async function claimPendingPurchase(userId, preferenceId, paymentId) {
    const staleAt = new Date(Date.now() - 10 * 60 * 1000);
    const now = new Date();

    const tryClaim = async (filter, sort) => {
        const res = await purchasesCollection.findOneAndUpdate(
            filter,
            { $set: { status: 'processing', claimedAt: now, paymentId: paymentId || null } },
            { returnDocument: 'after', sort, includeResultMetadata: true }
        );
        return (res && res.value) ? res.value : null;
    };

    // 1º: claim atômico em 'pending', priorizando a preferência correta
    let purchase = await tryClaim(
        preferenceId
            ? { userId: userId, status: 'pending', preferenceId: preferenceId }
            : { userId: userId, status: 'pending' },
        { createdAt: 1 }
    );
    if (purchase) return purchase;

    // 2º: fallback para purchases legadas sem preferenceId (só pendente)
    if (preferenceId) {
        purchase = await tryClaim({ userId: userId, status: 'pending' }, { createdAt: 1 });
        if (purchase) return purchase;
    }

    // 3º: recupera compra travada em 'processing' há >10min (crash/rede) — nunca um claim fresco
    return tryClaim({ userId: userId, status: 'processing', claimedAt: { $lt: staleAt } }, { claimedAt: 1 });
}

// --- WEBHOOK MERCADO PAGO ---
function verifyMpSignature(req, bodyRaw) {
    try {
        const signature = req.headers['x-signature'];
        const requestId = req.headers['x-request-id'];
        if (!signature || !requestId || !bodyRaw || !bodyRaw.data) return false;

        const parts = {};
        signature.split(',').forEach(p => {
            const [k, v] = p.split('=');
            parts[k.trim()] = v.trim();
        });

        if (!parts.ts || !parts.v1) return false;

        // Frescor: recusa assinaturas com mais de 10 minutos (anti-replay).
        const ts = parseInt(parts.ts, 10);
        if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 600) return false;

        const manifest = `id:${bodyRaw.data.id};request-id:${requestId};ts:${parts.ts};`;
        const secret = MP_WEBHOOK_SECRET || MP_ACCESS_TOKEN;
        const hmac = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
        return safeCompare(hmac, parts.v1);
    } catch (e) {
        return false;
    }
}

app.post('/api/mercadopago-webhook', webhookLimiter, express.json(), ah(async (req, res) => {
    res.status(200).send('OK');

    try {
        const { type, data } = req.body || {};
        if (type !== 'payment' || !data || !data.id) return;
        if (!isStr(data.id, 1, 32) || !/^\d+$/.test(data.id)) return;

        if (MP_WEBHOOK_SECRET) {
            if (!verifyMpSignature(req, req.body)) {
                console.warn("[WEBHOOK MP] Assinatura inválida. Evento descartado.");
                return;
            }
        } else if (!verifyMpSignature(req, req.body)) {
            console.warn("[WEBHOOK MP] Sem MP_WEBHOOK_SECRET configurado — validando pagamento via API MP...");
        }

        const paymentId = data.id;

        const alreadyProcessed = await purchasesCollection.findOne({ paymentId: paymentId, status: 'completed' });
        if (alreadyProcessed) return;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const response = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
            headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
            signal: controller.signal
        });
        clearTimeout(timeout);
        const payment = await response.json();

        if (payment.status === 'approved' && payment.external_reference) {
            const userId = payment.external_reference;
            const purchase = await claimPendingPurchase(userId, payment.preference_id, paymentId);

            if (purchase) {
                console.log(`[WEBHOOK MP] Pagamento aprovado userId: ${userId}, plano: ${purchase.planId}`);

                const expected = typeof purchase.price === 'number' ? purchase.price : 0;
                const paid = typeof payment.transaction_amount === 'number' ? payment.transaction_amount : 0;
                if (paid + 0.01 < expected) {
                    console.warn(`[WEBHOOK MP] Valor divergente: esperado ${expected}, recebido ${paid}. Marcando como failed.`);
                    await purchasesCollection.updateOne({ _id: purchase._id }, { $set: { status: 'failed', paymentId: paymentId, paidAt: new Date() } });
                    await releaseCouponReservation(purchase._id, purchase.couponCode);
                    sendDiscordNotification("⚠️ Pagamento com valor divergente", `MP ID: ${paymentId}\nEsperado: R$ ${expected}\nRecebido: R$ ${paid}`, 16753920, "System", "alert");
                    return;
                }

                let completed = false;

                if (purchase.deliveryMethod === 'email') {
                    const key = await generateLicenseForPurchase(purchase, userId);
                    completed = !!key;
                    if (key) {
                        sendDiscordNotification(
                            "📧 Licença Gerada (Email)",
                            `Usuário: ${purchase.username || userId}\nPlano: ${purchase.planId}\nChave: ${key}\nMP ID: ${paymentId}`,
                            16753920, "System", "sale"
                        );
                    }
                } else {
                    const activated = await activateUserPlan(
                        userId,
                        purchase.planId,
                        purchase.customConfig
                    );
                    completed = activated;
                }

                if (completed && purchase.couponCode && !purchase.couponReserved) {
                    await couponsCollection.updateOne(
                        { code: purchase.couponCode },
                        { $inc: { usageCount: 1 } }
                    );
                }

                await purchasesCollection.updateOne(
                    { _id: purchase._id },
                    {
                        $set: {
                            status: completed ? 'completed' : 'processing',
                            claimedAt: new Date(),
                            paymentId: paymentId,
                            paidAt: new Date(),
                            paymentDetail: {
                                status: payment.status,
                                payment_method: payment.payment_method_id,
                                transaction_amount: payment.transaction_amount
                            }
                        }
                    }
                );

                if (completed) {
                    sendDiscordNotification(
                        "✅ Pagamento Aprovado",
                        `Usuário: ${purchase.username || userId}\nPlano: ${purchase.planId}\nValor: R$ ${payment.transaction_amount}\nMP ID: ${paymentId}`,
                        5763719, "System", "sale"
                    );
                }
            }
        }
    } catch (e) {
        console.error("[WEBHOOK MP] Erro ao processar:", e);
    }
}));

// --- EXPRESS MIDDLEWARES E ROTAS ---
app.use(express.json()); 
app.use(express.urlencoded({ extended: true })); 
app.use(session({ secret: SESSION_SECRET, resave: false, saveUninitialized: false, store: MongoStore.create({ mongoUrl: MONGODB_URI, dbName: 'stf-saas-db' }), cookie: { secure: 'auto', httpOnly: true, maxAge: 24 * 60 * 60 * 1000, sameSite: 'lax' } })); 
async function isAuthenticated(req, res, next) { 
    const isApiReq = req.baseUrl.startsWith('/api') || req.originalUrl.startsWith('/api/');
    if (req.session.userId && ObjectId.isValid(req.session.userId)) { 
        try {
            const user = await usersCollection.findOne({ _id: new ObjectId(req.session.userId) });
            if (user) {
                if (user.isBanned) return req.session.destroy(() => { if (isApiReq) return res.status(401).json({ message: 'unauthorized' }); res.redirect('/banned'); });
                // NV-1: invalida sessões abertas antes da última troca de senha.
                const changedAt = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : null;
                if (!req.session.pwdIssuedAt) {
                    // Sessão anterior a este deploy não tem snapshot. Ancoramos em createdAt (nunca em
                    // passwordChangedAt) para que uma troca de senha feita antes do deploy ainda invalide.
                    req.session.pwdIssuedAt = user.createdAt ? new Date(user.createdAt).getTime() : (changedAt || Date.now());
                }
                if (changedAt && req.session.pwdIssuedAt && changedAt > req.session.pwdIssuedAt) {
                    return req.session.destroy(() => { if (isApiReq) return res.status(401).json({ message: 'unauthorized' }); res.redirect('/login?error=unauthorized'); });
                }
                return next();
            }
        } catch (e) { console.error("[AUTH] Erro isAuthenticated:", e.message); }
    } 
    if (isApiReq) return res.status(401).json({ message: 'unauthorized' });
    res.redirect('/login?error=unauthorized'); 
}
const isAdminAuthenticated = (req, res, next) => { 
    const denied = () => { if (req.baseUrl.startsWith('/api') || req.originalUrl.startsWith('/api/')) return res.status(401).json({ message: 'unauthorized' }); return res.redirect('/admin/login?error=unauthorized'); };
    if (!req.session.isAdmin) return denied();
    const now = Date.now();
    if (req.session.adminLastActivity && (now - req.session.adminLastActivity) > 30 * 60 * 1000) {
        return req.session.destroy(() => denied());
    }
    req.session.adminLastActivity = now;
    next(); 
};

async function isMaintenanceMode() {
    try {
        const setting = await siteSettingsCollection.findOne({ _id: 'maintenance' });
        return setting && setting.active === true;
    } catch (e) { return false; }
}

// Maintenance middleware — BEFORE static files to catch index.html
app.use(async (req, res, next) => {
    if (req.path.startsWith('/admin/') || req.path.startsWith('/api/admin/')) return next();
    if (req.path === '/maintenance' || req.path === '/maintenance.html' || req.path === '/health') return next();
    if (req.path === '/robots.txt' || req.path === '/sitemap.xml' || req.path === '/llms.txt') return next();
    if (req.path === '/api/global-alert' || req.path === '/api/auth-status' || req.path === '/api/geo-status') return next();
    // Let static assets through so maintenance page can load images/css
    if (/\.(png|jpg|jpeg|gif|ico|svg|css|js|woff2?|ttf|eot)$/i.test(req.path)) return next();
    const m = await isMaintenanceMode();
    if (m) {
        if (req.path.startsWith('/api/')) return res.status(503).json({ message: 'maintenance' });
        return res.sendFile(path.join(__dirname, 'public', 'maintenance.html'));
    }
    next();
});

// Bloqueia acesso direto a páginas autenticadas via static (authz só nas rotas protegidas)
const PROTECTED_PUBLIC_PAGES = {
    '/dashboard.html': '/dashboard',
    '/checkout.html': '/checkout',
    '/tutorial.html': '/tutorial',
    '/admin/dashboard.html': '/admin/dashboard'
};
app.use((req, res, next) => {
    let raw = req.path;
    try { raw = decodeURIComponent(raw); } catch (e) { /* mantém raw se inválido */ }
    const normalizedPath = path.posix.normalize(raw).replace(/\/+/g, '/');
    if (PROTECTED_PUBLIC_PAGES[normalizedPath]) return res.redirect(PROTECTED_PUBLIC_PAGES[normalizedPath]);
    next();
});

// Páginas de conteúdo (cluster SEO) — URL limpa -> arquivo em public/
const SEO_PAGES = {
    '/artigos': 'artigos.html',
    '/como-aumentar-horas-na-steam': 'como-aumentar-horas-na-steam.html',
    '/boost-de-horas-e-seguro': 'boost-de-horas-e-seguro.html',
    '/steam-guard-no-boost': 'steam-guard-no-boost.html',
    '/quanto-tempo-horas-aparecem-steam': 'quanto-tempo-horas-aparecem-steam.html',
    '/boost-vs-idle-master': 'boost-vs-idle-master.html',
    '/melhores-jogos-para-farmar-horas': 'melhores-jogos-para-farmar-horas.html',
    '/boas-praticas-boost': 'boas-praticas-boost.html'
};

// Redireciona .html para a URL limpa (301) — evita conteúdo duplicado no índice
const HTML_REDIRECTS = {
    '/index.html': '/',
    '/login.html': '/login',
    '/register.html': '/register',
    '/terms.html': '/terms',
    '/tutorial.html': '/tutorial',
    '/guia.html': '/guia',
    '/privacidade.html': '/privacidade',
    '/banned.html': '/banned',
    '/checkout.html': '/checkout',
    '/dashboard.html': '/dashboard',
    '/maintenance.html': '/maintenance',
    '/admin/login.html': '/admin/login',
    '/admin/dashboard.html': '/admin/dashboard'
};
// Espelha as páginas de conteúdo: /artigo.html -> /artigo (301)
for (const [route, file] of Object.entries(SEO_PAGES)) {
    HTML_REDIRECTS['/' + file] = route;
}
app.use((req, res, next) => {
    let raw = req.path;
    try { raw = decodeURIComponent(raw); } catch (e) { /* mantém raw se inválido */ }
    const key = path.posix.normalize(raw).replace(/\/+/g, '/');
    const target = HTML_REDIRECTS[key];
    if (target) {
        const qs = req.originalUrl.includes('?') ? '?' + req.originalUrl.split('?')[1] : '';
        return res.redirect(301, target + qs);
    }
    next();
});

// Cabeçalho de não-indexação para páginas privadas/operacionais
app.use((req, res, next) => {
    const p = req.path;
    if (
        p === '/login' || p === '/register' || p === '/banned' || p === '/maintenance' ||
        p === '/checkout' || p === '/tutorial' || p === '/dashboard' ||
        p.startsWith('/admin') || p.startsWith('/api/')
    ) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
});

app.use(express.static(path.join(__dirname, 'public'), {
    index: false,
    setHeaders: (res, filePath) => {
        if (/[\\/]fonts[\\/][^\\/]+\.woff2?$/i.test(filePath)) {
            // fonte imutável: 1 ano de cache
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(css|js|woff2?|ttf|eot)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800');
        } else if (/\.(png|jpe?g|gif|svg|webp|avif)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=2592000');
        } else if (/\.ico$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800');
        }
    }
}));

// Health check público para uptime/lb (cron-job.org, Render, etc.)
app.get('/health', async (req, res) => {
    let dbOk = false;
    try {
        await mongoClient.db("stf-saas-db").command({ ping: 1 });
        dbOk = true;
    } catch (e) { dbOk = false; }
    if (!dbOk) return res.status(503).json({ status: 'degraded', uptime: process.uptime(), mongo: false });
    res.json({ status: 'ok', uptime: process.uptime(), mongo: true });
});

// --- SSR dos planos na home (conteúdo indexável sem depender de JS) ---
let indexHtmlTemplate = null;
function getIndexHtml() {
    if (indexHtmlTemplate === null) {
        indexHtmlTemplate = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    }
    return indexHtmlTemplate;
}
function escapeHtmlServer(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function renderPlanCardSsr(p, locale = 'pt-BR') {
    const isEn = locale === 'en';
    let highlightClass = 'bg-gray-800 border border-gray-700';
    let badge = '';
    let titleColor = 'text-white';

    if (p.style === 'fire') {
        highlightClass = 'premium-highlight bg-gray-800 relative transform transition-transform';
        badge = '<span class="absolute -top-3 left-1/2 -translate-x-1/2 bg-gradient-to-r from-orange-500 to-red-600 text-white text-xs font-bold px-3 py-1 rounded-full tracking-wider uppercase">' + (isEn ? 'Most Popular' : 'Mais Popular') + '</span>';
        titleColor = 'text-orange-400';
    } else if (p.style === 'cosmic') {
        highlightClass = 'lifetime-highlight bg-gray-800 relative transform transition-transform';
        badge = '<span class="absolute -top-3 left-1/2 -translate-x-1/2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-xs font-bold px-3 py-1 rounded-full tracking-wider uppercase">' + (isEn ? 'Lifetime' : 'Vital&iacute;cio') + '</span>';
        titleColor = 'text-purple-400';
    } else if (p.style === 'halloween') {
        highlightClass = 'halloween-highlight bg-gray-800 relative';
        titleColor = 'text-orange-500';
    } else if (p.style === 'christmas') {
        highlightClass = 'christmas-highlight bg-gray-800 relative';
        titleColor = 'text-red-400';
    } else if (p.style === 'newyear') {
        highlightClass = 'newyear-highlight bg-gray-800 relative';
        titleColor = 'text-yellow-400';
    }

    const planPrice = (typeof p.price === 'number' && isFinite(p.price)) ? p.price : 0;
    const priceDisplay = planPrice === 0 ? (isEn ? 'Free' : 'Gr&aacute;tis') : 'R$ ' + planPrice.toFixed(2).replace('.', ',');
    const periodDisplay = planPrice === 0 ? '' : (p.days > 0 ? (isEn ? '/month' : '/m&ecirc;s') : '<span class="text-xs align-top">' + (isEn ? 'once' : '&Uacute;nico') + '</span>');
    const buttonText = planPrice === 0 ? (isEn ? 'Create Free Account' : 'Criar Conta Gr&aacute;tis') : (p.days === 0 ? (isEn ? 'Buy Lifetime' : 'Comprar Vital&iacute;cio') : (isEn ? 'Subscribe Now' : 'Assinar Agora'));
    const buttonLink = planPrice === 0 ? '/register' : '/checkout?plan=' + encodeURIComponent(p.id);
    const buttonClass = planPrice === 0
        ? 'bg-gray-700 hover:bg-gray-600 text-gray-200'
        : 'bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-900/30';

    const features = isEn && Array.isArray(p.featuresEn) ? p.featuresEn : p.features;
    let featuresHtml = '';
    if (Array.isArray(features)) {
        features.forEach((f) => {
            featuresHtml += '<li class="flex items-start gap-3 text-sm text-gray-300"><span class="text-green-400 mt-0.5 font-bold">&#10003;</span> ' + escapeHtmlServer(f) + '</li>';
        });
    }

    const planName = (isEn && p.nameEn) ? p.nameEn : (p.name || '');

    return '<div class="' + highlightClass + ' p-6 rounded-xl flex flex-col h-full relative">' +
        badge +
        '<h3 class="text-2xl font-bold text-center mb-2 ' + titleColor + ' tech-font mt-2">' + escapeHtmlServer(planName) + '</h3>' +
        '<div class="text-center my-6">' +
        '<span class="text-4xl font-bold text-white">' + priceDisplay + '</span>' +
        '<span class="text-gray-400 font-medium">' + periodDisplay + '</span>' +
        '</div>' +
        '<ul class="space-y-4 mb-8 flex-grow border-t border-gray-700 pt-6">' + featuresHtml + '</ul>' +
        '<a href="' + buttonLink + '" class="mt-auto w-full block text-center py-3 rounded-lg font-bold transition-all transform active:scale-95 ' + buttonClass + '">' + buttonText + '</a>' +
        '</div>';
}

app.get('/', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=0, must-revalidate');
    const locale = getLocaleFromRequest(req);
    // Guarda a escolha explícita para os próximos acessos.
    if (req.query && req.query.lang) {
        res.cookie('stf.locale', locale, { maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: false });
    }
    try {
        const plans = await plansCollection.find({ active: true }).toArray();
        plans.sort((a, b) => (a.id === 'free' ? -1 : b.id === 'free' ? 1 : a.price - b.price));
        const cards = plans.filter((p) => p.id !== 'custom').map(decoratePlanLadderFeatures).map((p) => renderPlanCardSsr(p, locale)).join('\n');
        let html = getIndexHtml().replace('<!--PLANS_SSR-->', cards);
        html = html.replace(/<html lang="[^"]*"/i, `<html lang="${locale}" data-locale="${locale}"`);
        return res.type('html').send(html);
    } catch (e) {
        console.error('[SSR] Falha ao renderizar a home, enviando HTML estático:', e.message);
        return res.sendFile(path.join(__dirname, 'public', 'index.html'));
    }
});
app.get('/login', (req, res) => req.session.userId ? res.redirect('/dashboard') : res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/register', (req, res) => req.session.userId ? res.redirect('/dashboard') : res.sendFile(path.join(__dirname, 'public', 'register.html')));
app.get('/dashboard', isAuthenticated, (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/checkout', isAuthenticated, (req, res) => res.sendFile(path.join(__dirname, 'public', 'checkout.html')));
app.get('/terms', (req, res) => res.sendFile(path.join(__dirname, 'public', 'terms.html')));
app.get('/guia', (req, res) => res.sendFile(path.join(__dirname, 'public', 'guia.html')));
app.get('/privacidade', (req, res) => res.sendFile(path.join(__dirname, 'public', 'privacidade.html')));
app.get('/tutorial', isAuthenticated, (req, res) => res.sendFile(path.join(__dirname, 'public', 'tutorial.html')));
app.get('/banned', (req, res) => res.sendFile(path.join(__dirname, 'public', 'banned.html')));

// --- Páginas de conteúdo (cluster SEO, URLs limpas) ---
for (const [route, file] of Object.entries(SEO_PAGES)) {
    app.get(route, (req, res) => res.sendFile(path.join(__dirname, 'public', file)));
}

app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));
app.get('/admin', (req, res) => res.redirect('/admin/dashboard'));
app.get('/admin/login', (req, res) => req.session.isAdmin ? res.redirect('/admin/dashboard') : res.sendFile(path.join(__dirname, 'public', 'admin', 'login.html')));
app.post('/admin/login', loginLimiter, ah(async (req, res) => { const pw = req.body && req.body.password; if (safeCompare(pw, ADMIN_PASSWORD)) { req.session.regenerate((err) => { if (err) return res.redirect('/admin/login?error=invalid'); req.session.isAdmin = true; res.redirect('/admin/dashboard'); }); } else { res.redirect('/admin/login?error=invalid'); } }));
app.get('/admin/dashboard', isAdminAuthenticated, (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin', 'dashboard.html')));
app.get('/admin/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

// --- 404 personalizado (ignora /api; os routers da API são montados no startServer) ---
app.use((req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

// --- ROTA DE VERIFICAÇÃO PÓS-COMPRA (registrada DEPOIS do middleware de sessão) ---
app.get('/api/checkout-success', checkoutLimiter, isAuthenticated, ah(async (req, res) => {
    const { payment_id } = req.query;
    const uid = req.session.userId;

    const paymentIdOk = payment_id === undefined || (isStr(payment_id, 1, 32) && /^\d+$/.test(payment_id));
    if (!paymentIdOk) return res.json({ success: false, message: "Pagamento inválido." });

    let payment = null;
    if (payment_id && MP_ACCESS_TOKEN) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            const response = await fetch(`https://api.mercadopago.com/v1/payments/${payment_id}`, {
                headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
                signal: controller.signal
            });
            clearTimeout(timeout);
            if (response.ok) payment = await response.json();
        } catch (e) {
            console.error("[CHECKOUT] Erro ao verificar pagamento:", e.message);
        }
    }

    const paymentApproved = payment && payment.status === 'approved' && payment.external_reference === uid;

    if (!paymentApproved) {
        const completed = await purchasesCollection.findOne({ userId: uid, status: 'completed' });
        if (completed) return res.json({ success: true, message: "Plano já ativado anteriormente." });
        return res.json({ success: false, message: "Nenhuma compra pendente encontrada. Se você pagou, aguarde a confirmação automática (pode levar alguns minutos)." });
    }

    const purchase = await claimPendingPurchase(uid, payment && payment.preference_id, payment_id ? String(payment_id) : null);

    if (!purchase) {
        const completed = await purchasesCollection.findOne({ userId: uid, status: 'completed' });
        if (completed) return res.json({ success: true, message: "Plano já ativado anteriormente." });
        return res.json({ success: false, message: "Nenhuma compra pendente encontrada." });
    }

    const expected = typeof purchase.price === 'number' ? purchase.price : 0;
    const paid = typeof payment.transaction_amount === 'number' ? payment.transaction_amount : 0;
    if (paid + 0.01 < expected) {
        await purchasesCollection.updateOne({ _id: purchase._id }, { $set: { status: 'failed', paymentId: String(payment_id), paidAt: new Date() } });
        await releaseCouponReservation(purchase._id, purchase.couponCode);
        return res.json({ success: false, message: "Valor do pagamento não corresponde à compra." });
    }

    let completed = false;
    if (purchase.deliveryMethod === 'email') {
        const key = await generateLicenseForPurchase(purchase, uid);
        completed = !!key;
    } else {
        completed = await activateUserPlan(uid, purchase.planId, purchase.customConfig);
    }

    if (completed && purchase.couponCode && !purchase.couponReserved) {
        await couponsCollection.updateOne({ code: purchase.couponCode }, { $inc: { usageCount: 1 } });
    }

    await purchasesCollection.updateOne(
        { _id: purchase._id },
        { $set: { status: completed ? 'completed' : 'processing', paymentId: String(payment_id), paidAt: new Date() } }
    );

    if (completed) return res.json({ success: true, message: purchase.deliveryMethod === 'email' ? "Licença gerada! O admin enviará a chave por email em breve." : "Plano ativado com sucesso!" });
    res.json({ success: false, message: "Erro ao ativar plano. Contate o suporte." });
}));

// === API ===
const apiRouter = express.Router();
const adminApiRouter = express.Router();

apiRouter.get('/global-alert', ah(async (req, res) => { try { const alert = await siteSettingsCollection.findOne({ _id: 'global_alert' }); res.json(alert || { active: false }); } catch (e) { res.status(500).json({}); } }));
apiRouter.get('/account-games/:username', isAuthenticated, ah(async (req, res) => { const u = req.params.username; if (!isStr(u, 1, 64)) return res.json([]); const acc = liveAccounts[u]; if (acc && acc.ownerUserID === req.session.userId) { res.json(acc.ownedGames || []); } else { const dbAcc = await accountsCollection.findOne({ username: u, ownerUserID: req.session.userId }); res.json(dbAcc ? (dbAcc.ownedGames || []) : []); } }));

apiRouter.post('/login', loginLimiter, ah(async (req, res) => { const { username, password } = req.body || {}; if (!isStr(username, 1, 64) || !isStr(password, 1, 128)) return res.status(401).json({ message: "Credenciais inválidas." }); const user = await usersCollection.findOne({ username: username.trim() }); if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ message: "Credenciais inválidas." }); if (user.isBanned) return res.status(403).json({ message: "Conta banida." }); req.session.regenerate((err) => { if (err) return res.status(500).json({ message: "Erro interno." }); req.session.userId = user._id.toString(); req.session.username = user.username; req.session.pwdIssuedAt = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : (user.createdAt ? new Date(user.createdAt).getTime() : Date.now()); res.json({ message: "Login OK" }); }); }));
apiRouter.get('/auth-status', ah(async (req, res) => { if (req.session.userId) { if (!req.session.username) { try { const user = await usersCollection.findOne({ _id: new ObjectId(req.session.userId) }); if (user) req.session.username = user.username; } catch(e) {} } res.json({ loggedIn: true, username: req.session.username || 'Usuário' }); } else { res.json({ loggedIn: false }); }}));
apiRouter.get('/geo-status', (req, res) => { const country = getCountryFromRequest(req); res.json({ country: country, currency: country === 'BR' ? 'BRL' : 'USD' });});
apiRouter.get('/plans', async (req, res) => { try { const plans = await plansCollection.find({ active: true }).toArray(); plans.sort((a, b) => (a.id === 'free' ? -1 : b.id === 'free' ? 1 : a.price - b.price)); res.json(plans.map(decoratePlanLadderFeatures)); } catch(e) { res.status(500).json([]); }});

// ATUALIZAÇÃO NO REGISTER (Gera a chave)
function validatePasswordStrength(password) {
    if (typeof password !== 'string' || password.length < 8) return "Senha deve ter no mínimo 8 caracteres.";
    if (password.length > 128) return "Senha muito longa (máx. 128 caracteres).";
    if (!/[A-Z]/.test(password)) return "Senha deve conter pelo menos uma letra maiúscula.";
    if (!/[0-9]/.test(password)) return "Senha deve conter pelo menos um número.";
    return null;
}

apiRouter.post('/register', registerLimiter, ah(async (req, res) => { 
    const { username, email, password, ref } = req.body || {}; 
    if (!isUsername(username)) return res.status(400).json({ message: "Usuário deve ter 3-32 caracteres (letras, números, . _ -)." }); 
    if (!isEmail(email)) return res.status(400).json({ message: "E-mail válido é obrigatório." }); 
    const pwError = validatePasswordStrength(password);
    if (pwError) return res.status(400).json({ message: pwError });
    if (ref !== undefined && ref !== null && ref !== '' && !REFERRAL_CODE_RE.test(String(ref).trim().toUpperCase())) return res.status(400).json({ message: "Código de indicação inválido." });
    const ip = getClientIp(req); 
    const accountsFromIP = await usersCollection.countDocuments({ registrationIP: ip }); 
    if (accountsFromIP >= 5) return res.status(429).json({ message: "Limite atingido." }); 
    try { 
        const hash = await bcrypt.hash(password, 10); 
        const recoveryKey = 'STF-' + crypto.randomBytes(8).toString('hex').toUpperCase(); 
        const referralCode = await findReferralCode();
        const invitedBy = (ref !== undefined && ref !== null && ref !== '') ? String(ref).trim().toUpperCase() : null;
        let referrer = null;
        let referrerValid = false;
        if (invitedBy) {
            referrer = await usersCollection.findOne({ referralCode: invitedBy });
            if (referrer && referrer.username !== username.trim()) referrerValid = true;
        }
        // NV-3: anti-fraude — auto-indicação, mesmo IP, anel de IP e indicador banido não rendem bônus.
        let bonusHours = 0;
        let referralRisk = null;
        if (referrerValid && referrer) {
            referralRisk = await evaluateReferralRisk({ referrer, ip, invitedUsername: username.trim() });
            if (!referralRisk.blocked) bonusHours = REFERRAL_HOURS;
        }
        const inserted = await usersCollection.insertOne({ username: username.trim(), email: email.trim().toLowerCase(), password: hash, recoveryKey, plan: 'free', freeHoursRemaining: FREE_HOURS_MS, bonusHoursRemaining: (bonusHours > 0 ? REFERRAL_BONUS_MS : 0), referralCode, referredBy: invitedBy, referralCount: 0, isBanned: false, planExpiresAt: null, createdAt: new Date(), registrationIP: ip }); 
        const newUserId = inserted && inserted.insertedId ? String(inserted.insertedId) : null;
        if (referrerValid && referrer) {
            if (referralRisk && referralRisk.blocked) {
                await recordBlockedReferral(referrer, username.trim(), invitedBy, ip, referralRisk.flags);
            } else {
                await applyReferralBonus(username.trim(), invitedBy, { ip, invitedUsername: username.trim(), invitedUserId: newUserId, risk: referralRisk });
            }
        }
        sendDiscordNotification("👤 Novo Registo", `User: ${username.trim()}\nIP: ${ip}${bonusHours > 0 ? `\nIndicado por: ${invitedBy}` : ''}`, 3447003, username.trim(), "log"); 
        res.status(201).json({ message: "Conta criada!", recoveryKey, referralCode, bonusHours }); 
    } catch (e) { res.status(409).json({ message: "Erro ao criar conta. Tente outro nome ou email." }); }
}));

apiRouter.post('/validate-coupon', apiLimiter, ah(async (req, res) => { const { code } = req.body || {}; if (!isStr(code, 1, 64)) return res.status(400).json({ valid: false }); try { const coupon = await couponsCollection.findOne({ code: code.toUpperCase() }); if (coupon) { const expired = coupon.expiresAt && new Date(coupon.expiresAt) < new Date(); const exhausted = coupon.maxUses && (coupon.usageCount || 0) >= coupon.maxUses; if (coupon.ownerUserId && coupon.ownerUserId !== (req.session.userId || '')) return res.json({ valid: false, message: "Este cupom não é seu." }); if (expired || exhausted) return res.json({ valid: false, message: "Cupom expirado ou esgotado." }); res.json({ valid: true, discount: coupon.discount }); } else { res.json({ valid: false, message: "Cupom inválido." }); } } catch (e) { res.status(500).json({ valid: false }); }}));

// NOVA ROTA DE RECUPERAÇÃO COM CHAVE
apiRouter.post('/recover-password', resetLimiter, ah(async (req, res) => {
    const { username, recoveryKey, newPassword } = req.body || {};
    if (!isStr(username, 3, 64) || !isStr(recoveryKey, 8, 64)) return res.status(400).json({ message: "Dados inválidos." });
    const pwError = validatePasswordStrength(newPassword);
    if (pwError) return res.status(400).json({ message: pwError });
    
    const user = await usersCollection.findOne({ username: username.trim(), recoveryKey: recoveryKey.toUpperCase().trim() });
    if (!user) return res.status(401).json({ message: "Usuário ou Chave de Recuperação inválidos." });
    
    const hash = await bcrypt.hash(newPassword, 10);
    const newKey = 'STF-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    await usersCollection.updateOne({ _id: user._id }, { $set: { password: hash, passwordChangedAt: new Date(), recoveryKey: newKey } });
    
    sendDiscordNotification("🔄 Senha Alterada (Recovery Key)", `User: ${username} recuperou a conta. Nova chave de recuperação gerada.`, 16753920, username, "log");
    res.json({ message: "Senha alterada com sucesso! Você já pode fazer login.", recoveryKey: newKey });
}));

apiRouter.use(isAuthenticated);
apiRouter.use(apiLimiter);
apiRouter.post('/renew-free-time', ah(async (req, res) => { const uid = req.session.userId; const user = await usersCollection.findOne({ _id: new ObjectId(uid) }); if (!user) return res.status(401).json({ message: "Sessão inválida." }); if (user.plan !== 'free') return res.status(400).json({ message: "Renovação disponível apenas no plano Gratuito." }); if (user.lastFreeRenew && (Date.now() - new Date(user.lastFreeRenew).getTime()) < 7 * 24 * 60 * 60 * 1000) { return res.status(429).json({ message: "Renovação disponível 1x por semana." }); } await usersCollection.updateOne({ _id: new ObjectId(uid) }, { $set: { freeHoursRemaining: FREE_HOURS_MS, lastFreeRenew: new Date() } }); res.json({ message: "Renovado" });}));
apiRouter.post('/create-checkout', ah(async (req, res) => {
    if (!mpClient) return res.status(500).json({ message: "Pagamento indisponível." });
    const { planId, customConfig, couponCode, deliveryMethod } = req.body || {};
    if (!isStr(planId, 1, 32)) return res.status(400).json({ message: "Plano inválido." });
    if (deliveryMethod && deliveryMethod !== 'direct' && deliveryMethod !== 'email') return res.status(400).json({ message: "Entrega inválida." });
    const delivery = deliveryMethod || 'direct';
    const userId = req.session.userId;
    const username = req.session.username;
    const isBrazil = getCountryFromRequest(req) === 'BR';
    let price = 0;
    let title = "";
    let metadata = {};
    let purchaseCustomConfig = null;
    if (planId === 'custom') {
        if (typeof customConfig !== 'object' || customConfig === null) return res.status(400).json({ message: "Config inválida." });
        let d = parseInt(customConfig.days, 10);
        let a = parseInt(customConfig.accounts, 10);
        let g = parseInt(customConfig.games, 10);
        if (isNaN(d) || d < 1 || d > 365 || isNaN(a) || a < 1 || a > 50 || isNaN(g) || g < 1 || g > 100) return res.status(400).json({ message: "Config inválida." });
        const PRICING = isBrazil ? CUSTOM_PRICING_BRL : CUSTOM_PRICING_USD;
        price = PRICING.BASE + (d * PRICING.DAY) + (a * PRICING.ACCOUNT) + (g * PRICING.GAME);
        if (price < (isBrazil ? 5.00 : 2.00)) return res.status(400).json({ message: "Abaixo do mínimo." });
        title = `STF Boost - Custom (${d}d/${a}c/${g}j)`;
        purchaseCustomConfig = { days: d, accounts: a, games: g };
        metadata = { plan_id: 'custom', custom_days: d, custom_accounts: a, custom_games: g };
    } else if (planId === 'free') {
        return res.status(400).json({ message: "Plano inválido." });
} else {
        const plan = hasPlan(planId) ? GLOBAL_PLANS[planId] : null;
        if (!plan || !plan.active) return res.status(400).json({ message: "Plano inválido." });
        price = isBrazil ? plan.price : (plan.price_usd || plan.price);
        if (typeof price !== 'number' || !isFinite(price) || price <= 0) return res.status(400).json({ message: "Plano inválido." });
        title = `STF Boost - ${plan.name}`;
        metadata = { plan_id: planId };
    }
let appliedCoupon = null;
    if (couponCode) {
        if (!isStr(couponCode, 1, 64)) return res.status(400).json({ message: "Cupom inválido." });
        const normalized = couponCode.toUpperCase().trim();
        const now = new Date();
        // Reserva atômica no checkout (corrida de usos encerrada): só casa se NÃO expirou,
        // NÃO excedeu maxUses e NÃO foi esgotado por outro checkout concorrente.
        const reserveRes = await couponsCollection.findOneAndUpdate(
            {
                code: normalized,
                $expr: {
                    $and: [
                        { $or: [ { $eq: [{ $ifNull: ['$expiresAt', null] }, null] }, { $gt: ['$expiresAt', now] } ] },
                        { $or: [ { $eq: [{ $ifNull: ['$maxUses', null] }, null] }, { $lt: [ { $ifNull: ['$usageCount', 0] }, '$maxUses' ] } ] }
                    ]
                }
            },
            { $inc: { usageCount: 1 } },
            { returnDocument: 'after', includeResultMetadata: true }
        );
        const coupon = (reserveRes && reserveRes.value) ? reserveRes.value : null;
        if (!coupon) return res.status(400).json({ message: "Cupom expirado, esgotado ou não disponível." });
        if (coupon.ownerUserId && coupon.ownerUserId !== userId) {
            await couponsCollection.updateOne({ code: normalized }, { $inc: { usageCount: -1 } });
            return res.status(400).json({ message: "Cupom não é seu." });
        }
        let discount = coupon.discount;
        if (typeof discount !== 'number' || !isFinite(discount)) discount = 0;
        discount = Math.min(100, Math.max(0, discount));
        price = Math.max(0, price - ((price * discount) / 100));
        appliedCoupon = normalized;
        metadata.coupon_code = normalized;
    }
    metadata.delivery_method = delivery;
const purchase = { userId, username, planId, price: parseFloat(price.toFixed(2)), deliveryMethod: delivery, couponCode: appliedCoupon, couponReserved: !!appliedCoupon, customConfig: purchaseCustomConfig, status: 'pending', preferenceId: null, paymentId: null, createdAt: new Date() };
    let purchaseResult;
    try {
        purchaseResult = await purchasesCollection.insertOne(purchase);
    } catch (e) {
        // Reserva foi incrementada, mas não há purchase registrada para liberar depois — reverte já.
        if (appliedCoupon) await couponsCollection.updateOne({ code: appliedCoupon }, { $inc: { usageCount: -1 } }).catch(() => {});
        throw e;
    }
    const userDoc = await usersCollection.findOne({ _id: new ObjectId(userId) });
    const userEmail = (userDoc && userDoc.email) ? userDoc.email : username + "@stfboost.com";
    if (isBrazil && mpClient) {
        const preference = new Preference(mpClient);
        const result = await preference.create({ body: { items: [{ title: title, quantity: 1, unit_price: purchase.price, currency_id: 'BRL' }], payer: { email: userEmail }, back_urls: { success: `${SITE_URL}/dashboard`, failure: `${SITE_URL}/checkout` }, auto_return: "approved", notification_url: `${SITE_URL}/api/mercadopago-webhook`, external_reference: userId, metadata: metadata } });
        await purchasesCollection.updateOne({ _id: purchaseResult.insertedId }, { $set: { preferenceId: result.id } });
        res.json({ url: result.init_point, provider: 'mercadopago' });
} else {
        await purchasesCollection.updateOne({ _id: purchaseResult.insertedId }, { $set: { status: 'failed' } });
        if (appliedCoupon) await releaseCouponReservation(purchaseResult.insertedId, appliedCoupon);
        res.status(400).json({ message: "Método de pagamento não disponível para sua região." });
    }
}));apiRouter.get('/user-info', ah(async (req, res) => { const user = await ensureUserPlanStatus(req.session.userId); if (!user) return res.status(404).json({ message: "Erro." }); let fh = user.plan === 'free' ? Math.ceil((user.freeHoursRemaining + (user.bonusHoursRemaining || 0)) / 60000) : 0; const limits = getUserLimits(user); const planDoc = GLOBAL_PLANS[user.plan]; res.json({ username: user.username, plan: user.plan, planName: (planDoc && planDoc.name) || user.plan, planLevel: PLAN_LEVELS[user.plan] || 0, freeHoursRemaining: fh, planExpiresAt: user.planExpiresAt, gameLimit: limits.games, accountLimit: limits.accounts, currentIP: getIpAndCountry(req).ip, country: getCountryFromRequest(req) }); }));
apiRouter.get('/status', (req, res) => { const accs = {}; for(const u in liveAccounts) { if(liveAccounts[u].ownerUserID === req.session.userId) { const a = liveAccounts[u]; accs[u] = { username: a.username, status: a.status, games: a.games, settings: publicSettings(a.settings), uptime: a.sessionStartTime ? Date.now() - a.sessionStartTime : 0, hasToken: !!a.encryptedRefreshToken, steamId: a.steamId || null, cardDropsRemaining: a.cardDropsRemaining || 0 }; } } res.json({ accounts: accs }); });
// Fluxo antigo (usuário + senha salva): descontinuado. A senha não pode ser
// persistida — o novo fluxo guarda apenas o refresh token (POST /api/steam-auth/start).
apiRouter.post('/add-account', addAccountLimiter, ah(async (req, res) => {
    return res.status(410).json({ message: "Use o botão \"Adicionar Conta\" e conecte pelo modal (QR Code ou login com 2FA)." });
}));
apiRouter.post('/start/:username', ah(async (req, res) => { const u = req.params.username; if (!isStr(u, 1, 64)) return res.status(404).json({ message: "Erro." }); const acc = liveAccounts[u]; if (!acc || acc.ownerUserID !== req.session.userId) return res.status(404).json({ message: "Erro." }); const user = await ensureUserPlanStatus(req.session.userId); if (!user) return res.status(401).json({ message: "Sessão inválida." }); if (user.plan === 'free' && user.freeHoursRemaining <= 0 && (user.bonusHoursRemaining || 0) <= 0) return res.status(403).json({ message: "Sem tempo." }); const limits = getUserLimits(user); if (acc.games.length > limits.games) return res.status(403).json({ message: "Limite jogos." }); let activeCount = 0; for (const k in liveAccounts) { const s = liveAccounts[k].status; if (liveAccounts[k].ownerUserID === req.session.userId && (s === 'Rodando' || s.startsWith('Iniciando') || s.startsWith('Pendente'))) activeCount++; } if (activeCount >= limits.accounts) return res.status(403).json({ message: "Limite contas online." }); try { const started = await startWorkerForAccount(acc); if (started) res.json({ message: "OK" }); else res.status(500).json({ message: "Conta sem credencial válida. Reconecte a conta." }); } catch (e) { res.status(500).json({ message: "Erro interno." }); } }));
apiRouter.post('/stop/:username', (req, res) => { const u = req.params.username; if (!isStr(u, 1, 64)) return res.status(404).json({ message: "Erro." }); const acc = liveAccounts[u]; if (acc && acc.ownerUserID === req.session.userId) { stopWorkerForAccount(acc); res.json({ message: "OK" }); } else res.status(404).json({ message: "Erro." }); });
apiRouter.delete('/remove-account/:username', ah(async (req, res) => { const u = req.params.username; if (!isStr(u, 1, 64)) return res.status(404).json({ message: "Erro." }); for (const [authId, pending] of steamAuthAttempts.entries()) { if (pending.userId === req.session.userId && pending.username === u) { cancelSteamAuth(authId); steamAuthAttempts.delete(authId); } } if (liveAccounts[u] && liveAccounts[u].ownerUserID === req.session.userId) { liveAccounts[u].manual_logout = true; cleanupAccount(liveAccounts[u]); delete liveAccounts[u]; } await accountsCollection.deleteOne({ username: u, ownerUserID: req.session.userId }); res.json({ message: "OK" }); }));

const SETTINGS_SCHEMA = {
    appearOffline: 'bool', autoAcceptFriends: 'bool', autoRelogin: 'bool',
    customInGameTitle: 'str', customAwayMessage: 'str', customTitleEnabled: 'bool', customAwayEnabled: 'bool',
    sharedSecret: 'str', cardFarmer: 'bool', resumeAfterCards: 'bool',
    personaState: 'str', uiMode: 'str', hideRecentActivity: 'bool',
    autoStop: 'bool', autoStopHours: 'number'
};
apiRouter.post('/save-settings/:username', ah(async (req, res) => {
    const u = req.params.username;
    const { settings } = req.body || {};
    if (!isStr(u, 1, 64) || typeof settings !== 'object' || settings === null || Array.isArray(settings)) return res.status(400).json({ message: "Dados inválidos." });
    const uid = req.session.userId;
    const user = await usersCollection.findOne({ _id: new ObjectId(uid) });
    if (!user) return res.status(401).json({ message: "Sessão inválida." });
    const currentLevel = PLAN_LEVELS[user.plan] || 0;
    for (const key of Object.keys(settings)) { if (!Object.prototype.hasOwnProperty.call(SETTINGS_SCHEMA, key)) return res.status(400).json({ message: "Configuração desconhecida." }); }
    const sanitized = {};
    if ('appearOffline' in settings) { if (typeof settings.appearOffline !== 'boolean') return res.status(400).json({ message: "appearOffline deve ser booleano." }); if (settings.appearOffline && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.appearOffline = settings.appearOffline; }
    if ('autoAcceptFriends' in settings) { if (typeof settings.autoAcceptFriends !== 'boolean') return res.status(400).json({ message: "autoAcceptFriends deve ser booleano." }); if (settings.autoAcceptFriends && currentLevel < 2) return res.status(403).json({ message: "Requer Plano Plus." }); sanitized.autoAcceptFriends = settings.autoAcceptFriends; }
    if ('autoRelogin' in settings) { if (typeof settings.autoRelogin !== 'boolean') return res.status(400).json({ message: "autoRelogin deve ser booleano." }); if (settings.autoRelogin && currentLevel < 1) return res.status(403).json({ message: "Requer Plano Basic." }); sanitized.autoRelogin = settings.autoRelogin; }
    if ('resumeAfterCards' in settings) { if (typeof settings.resumeAfterCards !== 'boolean') return res.status(400).json({ message: "resumeAfterCards deve ser booleano." }); if (settings.resumeAfterCards && currentLevel < 2) return res.status(403).json({ message: "Requer Plano Plus ou superior." }); sanitized.resumeAfterCards = settings.resumeAfterCards; }
    if ('customTitleEnabled' in settings) { if (typeof settings.customTitleEnabled !== 'boolean') return res.status(400).json({ message: "customTitleEnabled deve ser booleano." }); if (settings.customTitleEnabled && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.customTitleEnabled = settings.customTitleEnabled; }
    if ('customAwayEnabled' in settings) { if (typeof settings.customAwayEnabled !== 'boolean') return res.status(400).json({ message: "customAwayEnabled deve ser booleano." }); if (settings.customAwayEnabled && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.customAwayEnabled = settings.customAwayEnabled; }
    if ('cardFarmer' in settings) { if (typeof settings.cardFarmer !== 'boolean') return res.status(400).json({ message: "cardFarmer deve ser booleano." }); if (settings.cardFarmer && currentLevel < 2) return res.status(403).json({ message: "Requer Plano Plus ou superior." }); sanitized.cardFarmer = settings.cardFarmer; }
    if ('customInGameTitle' in settings) { if (typeof settings.customInGameTitle !== 'string' || settings.customInGameTitle.length > 128) return res.status(400).json({ message: "Título inválido." }); if (settings.customInGameTitle.trim().length > 0 && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.customInGameTitle = settings.customInGameTitle; }
    if ('customAwayMessage' in settings) { if (typeof settings.customAwayMessage !== 'string' || settings.customAwayMessage.length > 128) return res.status(400).json({ message: "Mensagem inválida." }); if (settings.customAwayMessage.trim().length > 0 && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.customAwayMessage = settings.customAwayMessage; }
    if ('personaState' in settings) { if (!['online', 'away', 'offline'].includes(settings.personaState)) return res.status(400).json({ message: "Status Steam inválido." }); if (settings.personaState !== 'online' && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.personaState = settings.personaState; }
    if ('uiMode' in settings) { if (!['none', 'big_picture', 'mobile', 'web'].includes(settings.uiMode)) return res.status(400).json({ message: "Modo Steam inválido." }); if (settings.uiMode !== 'none' && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.uiMode = settings.uiMode; }
    if ('hideRecentActivity' in settings) { if (typeof settings.hideRecentActivity !== 'boolean') return res.status(400).json({ message: "hideRecentActivity deve ser booleano." }); if (settings.hideRecentActivity && currentLevel < 3) return res.status(403).json({ message: "Requer Plano Premium." }); sanitized.hideRecentActivity = settings.hideRecentActivity; }
    if ('autoStop' in settings) { if (typeof settings.autoStop !== 'boolean') return res.status(400).json({ message: "autoStop deve ser booleano." }); if (settings.autoStop && currentLevel < 1) return res.status(403).json({ message: "Requer Plano Basic." }); sanitized.autoStop = settings.autoStop; }
    if ('autoStopHours' in settings) { if (typeof settings.autoStopHours !== 'number' || !Number.isFinite(settings.autoStopHours) || settings.autoStopHours < 0.1 || settings.autoStopHours > 10000) return res.status(400).json({ message: "Horas do Auto Stop devem ficar entre 0,1 e 10000." }); sanitized.autoStopHours = settings.autoStopHours; }
    if ('sharedSecret' in settings) {
        if (settings.sharedSecret !== '' && (typeof settings.sharedSecret !== 'string' || settings.sharedSecret.length < 8 || settings.sharedSecret.length > 64)) return res.status(400).json({ message: "Shared Secret inválido." });
        // Cifra antes de persistir; string vazia = manter o secret existente (não entra no $set).
        if (settings.sharedSecret !== '') sanitized.sharedSecret = encrypt(settings.sharedSecret) || settings.sharedSecret;
    }
    if (liveAccounts[u] && liveAccounts[u].ownerUserID === uid) {
        const previous = liveAccounts[u].settings || {};
        const merged = { ...previous, ...sanitized };
        if (merged.autoStop && !(Number(merged.autoStopHours) > 0)) return res.status(400).json({ message: "Informe após quantas horas o Auto Stop deve desligar." });
        if (merged.autoStop && (!previous.autoStop || previous.autoStopHours !== merged.autoStopHours)) liveAccounts[u].autoStopTargetFarmedMs = null;
        if (!merged.autoStop) liveAccounts[u].autoStopTargetFarmedMs = null;
        liveAccounts[u].settings = merged;
        syncAutoStopTarget(liveAccounts[u]);
        await accountsCollection.updateOne({ username: u, ownerUserID: uid }, { $set: { settings: merged } });
        configureCardFarmer(liveAccounts[u]);
        farmGames(liveAccounts[u]);
        res.json({ message: "OK" });
    } else res.status(404).json({ message: "Erro." });
}));
apiRouter.post('/set-games/:username', ah(async (req, res) => {
    const u = req.params.username;
    const { games } = req.body || {};
    if (!isStr(u, 1, 64)) return res.status(404).json({ message: "Erro." });
    if (!Array.isArray(games) || games.length === 0 || games.length > 100) return res.status(400).json({ message: "Lista de jogos inválida." });
    if (!games.every(g => Number.isInteger(g) && g > 0 && g < 2147483647)) return res.status(400).json({ message: "Jogo inválido." });
    const uid = req.session.userId;
    const user = await usersCollection.findOne({ _id: new ObjectId(uid) });
    if (!user) return res.status(401).json({ message: "Sessão inválida." });
    const limits = getUserLimits(user);
    const unique = [...new Set(games)];
    if (unique.length > limits.games) return res.status(403).json({ message: "Limite excedido." });
    if (liveAccounts[u] && liveAccounts[u].ownerUserID === uid) { await accountsCollection.updateOne({ username: u, ownerUserID: uid }, { $set: { games: unique } }); liveAccounts[u].games = unique; farmGames(liveAccounts[u]); res.json({ message: "OK" }); } else res.status(404).json({ message: "Erro." });
}));
apiRouter.post('/submit-guard/:username', (req, res) => { const u = req.params.username; const code = req.body && req.body.code; if (!isStr(u, 1, 64) || !isStr(code, 1, 32)) return res.status(400).json({ message: "Dados inválidos." }); const acc = liveAccounts[u]; if (acc && acc.ownerUserID === req.session.userId) { if (acc.steamGuardCallback) { acc.steamGuardCallback(String(code).trim()); acc.steamGuardCallback = null; } res.json({ message: "OK" }); } else res.status(404).json({ message: "Erro." }); });

// --- Conexão Steam (QR / senha + 2FA) ---
// O QR não revela o nome da conta antes do login, então a tentativa é identificada
// por um authId aleatório devolvido ao cliente.
apiRouter.post('/steam-auth/start', steamAuthLimiter, ah(async (req, res) => {
    const { username, password, mode } = req.body || {};
    const authMode = mode === 'qr' ? 'qr' : 'credentials';
    const uid = req.session.userId;
    const user = await ensureUserPlanStatus(uid);
    if (!user) return res.status(401).json({ message: "Sessão inválida." });
    if (user.isBanned) return res.status(403).json({ message: "Conta banida." });
    if (!steamAuthPerUserOk(uid)) return res.status(429).json({ message: "Você já tem conexões Steam em andamento. Aguarde concluir ou cancelar." });

    let uname = null;
    if (authMode === 'credentials') {
        if (!isUsername(username)) return res.status(400).json({ message: "Usuário Steam inválido." });
        if (!isStr(password, 1, 128)) return res.status(400).json({ message: "Informe a senha." });
        uname = username.trim();
        const existing = await accountsCollection.findOne({ username: uname });
        if (existing && existing.ownerUserID && existing.ownerUserID !== uid) return res.status(409).json({ message: "Esta conta Steam já está vinculada a outro usuário." });
        if (!existing) {
            const count = await accountsCollection.countDocuments({ ownerUserID: uid });
            const limits = getUserLimits(user);
            if (count >= limits.accounts) return res.status(403).json({ message: "Limite de contas do seu plano atingido." });
        }
    } else {
        // Limite também barra o QR antes de abrir a sessão com a Steam.
        const count = await accountsCollection.countDocuments({ ownerUserID: uid });
        const limits = getUserLimits(user);
        if (count >= limits.accounts) return res.status(403).json({ message: "Limite de contas do seu plano atingido." });
    }

    try {
        const attempt = await beginSteamAuth({ userId: uid, username: uname, mode: authMode, password });
        return res.json(steamAuthPublicState(attempt));
    } catch (e) {
        console.error(`[STEAM AUTH] Falha ao iniciar (${uname || authMode}):`, e.message);
        const msg = friendlySteamAuthError(e.message);
        return res.status(400).json({ authId: null, state: 'error', mode: authMode, message: msg });
    }
}));

apiRouter.get('/steam-auth/status/:authId', (req, res) => {
    const authId = req.params.authId;
    if (!isStr(authId, 16, 64)) return res.status(404).json({ message: "Erro." });
    const attempt = steamAuthAttempts.get(authId);
    if (!attempt || attempt.userId !== req.session.userId) return res.status(404).json({ message: "Nenhuma tentativa em andamento." });
    res.json(steamAuthPublicState(attempt));
});

apiRouter.post('/steam-auth/code/:authId', ah(async (req, res) => {
    const authId = req.params.authId;
    const code = req.body && req.body.code;
    if (!isStr(authId, 16, 64) || !isStr(code, 1, 32)) return res.status(400).json({ message: "Código inválido." });
    const attempt = steamAuthAttempts.get(authId);
    if (!attempt || attempt.userId !== req.session.userId || !attempt.session) return res.status(409).json({ message: "Sessão de login expirada. Tente novamente." });
    attempt.state = 'confirm';
    attempt.message = 'Verificando código...';
    try {
        await attempt.session.submitSteamGuardCode(String(code).trim());
        res.json({ message: "OK" });
    } catch (e) {
        console.error(`[STEAM AUTH] Código rejeitado (${attempt.username || authId}):`, e.message);
        attempt.state = 'code';
        attempt.message = friendlySteamAuthError(e.message);
        res.status(400).json({ message: attempt.message });
    }
}));

apiRouter.post('/steam-auth/cancel/:authId', (req, res) => {
    const authId = req.params.authId;
    if (!isStr(authId, 16, 64)) return res.status(404).json({ message: "Erro." });
    const attempt = steamAuthAttempts.get(authId);
    if (!attempt || attempt.userId !== req.session.userId) return res.status(404).json({ message: "Nenhuma tentativa em andamento." });
    cancelSteamAuth(authId);
    steamAuthAttempts.delete(authId);
    res.json({ message: "OK" });
});
apiRouter.get('/search-game', ah(async (req, res) => { const q = String(req.query.q || '').toLowerCase(); if (!isStr(q, 2, 100)) return res.json([]); const l = await getSteamAppList(); res.json(l.filter(a => String(a.name || '').toLowerCase().includes(q)).slice(0, 50)); }));
apiRouter.post('/activate-license', ah(async (req, res) => {
    const { licenseKey } = req.body || {};
    if (!isStr(licenseKey, 8, 64)) return res.status(400).json({ message: "Chave inválida." });
    const uid = req.session.userId;
    const key = await licensesCollection.findOne({ key: licenseKey.toUpperCase().trim() });
    if (!key || key.isUsed) return res.status(400).json({ message: "Inválida" });
    if (key.assignedTo && key.assignedTo.toString() !== uid) return res.status(403).json({ message: "Não é sua" });
    let exp = null; const duration = key.durationDays || (hasPlan(key.plan) ? GLOBAL_PLANS[key.plan].days : 30);
    if (duration > 0) { exp = new Date(); exp.setDate(exp.getDate() + duration); }
    const claimed = await licensesCollection.updateOne({ _id: key._id, isUsed: false }, { $set: { isUsed: true, usedBy: new ObjectId(uid), activatedAt: new Date() } });
    if (claimed.modifiedCount !== 1) return res.status(400).json({ message: "Chave já utilizada." });
    await usersCollection.updateOne({ _id: new ObjectId(uid) }, { $set: { plan: key.plan, planExpiresAt: exp, freeHoursRemaining: 0, customLimits: null } });
    await enforceUserLimits(uid);
    sendDiscordNotification("🔑 Chave Ativada", `User: ${uid} | Plano: ${key.plan}`, 3447003, "System", "sale");
    res.json({ message: "Ativado" });
}));
apiRouter.get('/my-keys', ah(async (req, res) => { const k = await licensesCollection.find({ assignedTo: new ObjectId(req.session.userId), isUsed: false }).toArray(); res.json(k); }));
apiRouter.get('/referral-info', ah(async (req, res) => {
    const uid = req.session.userId;
    if (!uid) return res.status(401).json({ message: "Sessão inválida." });
    const user = await usersCollection.findOne({ _id: new ObjectId(uid) });
    if (!user) return res.status(404).json({ message: "Erro." });
    const code = user.referralCode || (await findReferralCode());
    if (!user.referralCode) {
        await usersCollection.updateOne({ _id: user._id }, { $set: { referralCode: code } });
    }
    const referralUrl = `${SITE_URL}/register?ref=${encodeURIComponent(code)}`;
    const bonusHours = REFERRAL_HOURS;
    res.json({ code, referralUrl, bonusHours, referralCount: user.referralCount || 0, bonusHoursTotalMs: user.bonusHoursRemaining || 0 });
}));
apiRouter.get('/stats', ah(async (req, res) => {
    const uid = req.session.userId;
    const user = await usersCollection.findOne({ _id: new ObjectId(uid) });
    if (!user) return res.status(401).json({ message: "Sessão inválida." });
    const stats = {};
    let liveUnflushed = 0;
    for (const u in liveAccounts) {
        if (liveAccounts[u].ownerUserID === uid) {
            const a = liveAccounts[u];
            stats[a.username] = {
                username: a.username,
                uptime: a.sessionStartTime ? Date.now() - a.sessionStartTime : 0,
                farmedMs: a.farmedMs || 0,
                totalFarmedMs: accountTotalFarmedMs(a)
            };
            if (a.farmStartTime) liveUnflushed += Math.max(0, Date.now() - a.farmStartTime);
        }
    }
    // totalFarmedMs do usuário já guarda as sessões encerradas; soma a sessão ativa ainda não persistida.
    res.json({ accounts: stats, totalFarmedMs: (user.totalFarmedMs || 0) + liveUnflushed });
}));
apiRouter.post('/change-password', sensitiveLimiter, ah(async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    if (!isStr(currentPassword, 1, 128)) return res.status(400).json({ message: "Senha atual é obrigatória." });
    const pwError = validatePasswordStrength(newPassword);
    if (pwError) return res.status(400).json({ message: pwError });
    if (newPassword !== confirmPassword) return res.status(400).json({ message: "Senhas não conferem." });
    const user = await usersCollection.findOne({ _id: new ObjectId(req.session.userId) });
    if (!user || !(await bcrypt.compare(currentPassword, user.password))) return res.status(401).json({ message: "Senha atual incorreta." });
    const h = await bcrypt.hash(newPassword, 10);
    const newKey = 'STF-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    // NV-1: grava o instante exato da troca e realinha a sessão atual p/ que ela sobreviva,
    // enquanto todas as outras sessões (pwdIssuedAt anterior) são invalidadas no isAuthenticated.
    const changedAtMs = Date.now();
    await usersCollection.updateOne({ _id: new ObjectId(req.session.userId) }, { $set: { password: h, passwordChangedAt: new Date(changedAtMs), recoveryKey: newKey } });
    req.session.pwdIssuedAt = changedAtMs;
    res.json({ message: "Senha alterada com sucesso.", recoveryKey: newKey });
}));
apiRouter.post('/bulk-start', ah(async (req, res) => {
    const { usernames } = req.body || {};
    if (!isStrArray(usernames, 50)) return res.status(400).json({ message: "Lista inválida." });
    const uid = req.session.userId;
    const user = await ensureUserPlanStatus(uid);
    if (!user) return res.status(401).json({ message: "Sessão inválida." });
    if (user.plan === 'free' && user.freeHoursRemaining <= 0 && (user.bonusHoursRemaining || 0) <= 0) return res.status(403).json({ message: "Sem horas." });
    const limits = getUserLimits(user);
    let active = 0;
    for (const k in liveAccounts) { if (liveAccounts[k].ownerUserID === uid && (liveAccounts[k].status === 'Rodando' || liveAccounts[k].status.startsWith('Iniciando') || liveAccounts[k].status.startsWith('Pendente'))) active++; }
    let c = 0;
    for (const uname of usernames) {
        if (active >= limits.accounts) break;
        const acc = liveAccounts[uname];
        if (acc && acc.ownerUserID === uid && acc.games.length > 0 && acc.games.length <= limits.games && (acc.status === 'Parado' || acc.status === 'Reconectar conta' || acc.status.includes('Esgotado') || acc.status.includes('Expirado'))) {
            const started = await startWorkerForAccount(acc);
            if (started) { c++; active++; }
        }
    }
    res.json({ message: `${c} iniciadas.` });
}));
apiRouter.post('/bulk-stop', (req, res) => {
    const { usernames } = req.body || {};
    if (!isStrArray(usernames, 50)) return res.status(400).json({ message: "Lista inválida." });
    usernames.forEach(u => { const acc = liveAccounts[u]; if (acc && acc.ownerUserID === req.session.userId) { stopWorkerForAccount(acc); } });
    res.json({ message: "Paradas." });
});
apiRouter.post('/bulk-remove', ah(async (req, res) => {
    const { usernames } = req.body || {};
    if (!isStrArray(usernames, 50)) return res.status(400).json({ message: "Lista inválida." });
    usernames.forEach(u => { const acc = liveAccounts[u]; if (acc && acc.ownerUserID === req.session.userId) { cleanupAccount(acc); delete liveAccounts[u]; } });
    await accountsCollection.deleteMany({ username: { $in: usernames }, ownerUserID: req.session.userId });
    res.json({ message: "Removidas." });
}));

apiRouter.use(apiErrorHandler);

// API Admin
adminApiRouter.use(isAdminAuthenticated);
adminApiRouter.get('/users', ah(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter = search ? { username: { $regex: escapeRegex(search), $options: 'i' } } : {};

    const total = await usersCollection.countDocuments(filter);
    const users = await usersCollection.aggregate([
        { $match: filter },
        { $sort: { _id: -1 } },
        { $skip: skip },
        { $limit: limit },
        { $addFields: { userIdStr: { $toString: "$_id" } } },
        {
            $lookup: {
                from: "accounts",
                let: { ownerId: "$userIdStr" },
                pipeline: [
                    { $match: { $expr: { $eq: ["$ownerUserID", "$$ownerId"] } } },
                    {
                        $project: {
                            username: 1,
                            steamId: 1,
                            desiredState: 1,
                            lastRunningAt: 1,
                            updatedAt: 1,
                            hasToken: { $cond: [{ $ifNull: ["$refreshToken", false] }, true, false] },
                            hasLegacyPassword: { $cond: [{ $ifNull: ["$password", false] }, true, false] },
                            hasSharedSecret: {
                                $cond: [{ $ifNull: ["$settings.sharedSecret", false] }, true, false]
                            },
                            gamesCount: { $size: { $ifNull: ["$games", []] } }
                        }
                    },
                    { $sort: { username: 1 } },
                    { $limit: 200 }
                ],
                as: "steamAccounts"
            }
        },
        {
            $project: {
                username: 1,
                email: 1,
                plan: 1,
                isBanned: 1,
                recoveryKey: 1,
                freeHoursRemaining: 1,
                planExpiresAt: 1,
                createdAt: 1,
                registrationIP: 1,
                referralCount: 1,
                referredBy: 1,
                steamAccounts: 1
            }
        }
    ]).toArray();

    res.json({
        users,
        total,
        page,
        limit,
        search,
        totalPages: Math.max(1, Math.ceil(total / limit))
    });
}));

// Admin: progressão de indicações por indicador (ledger) — lista paginada.
adminApiRouter.get('/referrals', ah(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    if (req.query.status && ['pending', 'credited', 'suspicious'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const total = await referralsCollection.countDocuments(filter);
    let items = [];
    try {
        items = await (await referralsCollection.find(filter)).toArray();
        items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        items = items.slice(skip, skip + limit);
    } catch (e) { console.error("[ADMIN] Erro ao listar indicações:", e.message); }
    res.json({ referrals: items, total, page, limit, totalPages: Math.ceil(total / limit) || 1 });
}));

// Admin: estatísticas agregadas de indicações (top indicadores + contagens por status).
adminApiRouter.get('/referrals/stats', ah(async (req, res) => {
    let all = [];
    try { all = await (await referralsCollection.find({})).toArray(); } catch (e) { console.error("[ADMIN] Erro nas estatísticas de indicações:", e.message); }
    const byStatus = { pending: 0, credited: 0, suspicious: 0 };
    const byInviter = new Map();
    for (const r of all) {
        const st = r.status || 'pending';
        if (byStatus[st] !== undefined) byStatus[st]++;
        const key = r.referrerUsername || r.inviterUserId || 'desconhecido';
        byInviter.set(key, (byInviter.get(key) || 0) + 1);
    }
    const topReferrers = Array.from(byInviter.entries())
        .map(([username, count]) => ({ username, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);
    res.json({ total: all.length, pending: byStatus.pending, credited: byStatus.credited, suspicious: byStatus.suspicious, byStatus, topReferrers });
}));

// Admin: eventos de fraude (open + histórico ack), mais recentes primeiro.
adminApiRouter.get('/fraud-alerts', ah(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    let all = [];
    try { all = await (await fraudEventsCollection.find({})).toArray(); } catch (e) { console.error("[ADMIN] Erro ao listar alertas de fraude:", e.message); }
    all.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const totalOpen = all.filter(e => e.status === 'open').length;
    const totalAcked = all.filter(e => e.status === 'acked').length;
    const items = all.slice(skip, skip + limit);
    res.json({ alerts: items, total: all.length, totalOpen, totalAcked, page, limit });
}));

// Admin: reconhece (ack) um alerta de fraude.
adminApiRouter.post('/fraud-alerts/:id/ack', ah(async (req, res) => {
    if (!isObjId(req.params.id)) return res.status(400).json({ message: "Alerta inválido." });
    const updated = await fraudEventsCollection.updateOne({ _id: new ObjectId(req.params.id) }, { $set: { status: 'acked', ackedAt: new Date(), ackedBy: req.session.username || 'admin' } });
    if (updated.matchedCount === 0) return res.status(404).json({ message: "Alerta não encontrado." });
    res.json({ message: "Alerta reconhecido." });
}));

// NOVA ROTA: Reset da Key pelo Admin
adminApiRouter.post('/reset-user-key', ah(async (req, res) => {
    const { userId } = req.body || {};
    if (!isObjId(userId)) return res.status(400).json({ message: "Usuário inválido." });
    const newKey = 'STF-' + crypto.randomBytes(8).toString('hex').toUpperCase();
    const updated = await usersCollection.updateOne({ _id: new ObjectId(userId) }, { $set: { recoveryKey: newKey } });
    if (updated.modifiedCount !== 1 && updated.matchedCount !== 1) return res.status(404).json({ message: "Usuário não encontrado." });
    res.json({ message: "Nova chave gerada com sucesso: " + newKey, newKey });
}));

adminApiRouter.get('/all-plans', ah(async (req, res) => res.json(await plansCollection.find({}).sort({ price: 1 }).toArray())));
adminApiRouter.get('/licenses', ah(async (req, res) => { 
    const licenses = await licensesCollection.find({}).sort({ createdAt: -1 }).toArray();
    for (let k of licenses) {
        if (k.isUsed && k.usedBy) {
            const u = await usersCollection.findOne({ _id: k.usedBy });
            if (u) k.usedByUsername = u.username;
        }
    }
    res.json(licenses);
}));
adminApiRouter.get('/coupons', ah(async (req, res) => res.json(await couponsCollection.find({}).toArray())));
adminApiRouter.post('/generate-keys', ah(async (req, res) => { const { plan, quantity, durationDays } = req.body || {}; if (!isStr(plan, 1, 32) || !hasPlan(plan)) return res.status(400).json({ message: "Plano inválido." }); const qty = Math.min(100, Math.max(1, parseInt(quantity) || 1)); if (!Number.isInteger(qty)) return res.status(400).json({ message: "Quantidade inválida." }); let days = parseInt(durationDays, 10); if (isNaN(days)) days = null; else if (days < 0 || days > 3650) return res.status(400).json({ message: "Duração inválida." }); const keys = []; for (let i = 0; i < qty; i++) { const key = `${plan.toUpperCase()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`; await licensesCollection.insertOne({ key, plan, durationDays: days, isUsed: false, createdAt: new Date() }); keys.push(key); } res.json({ keys, message: "Gerado." }); }));
adminApiRouter.post('/ban-user', ah(async (req, res) => { if (req.body.confirm !== true && req.body.confirm !== 'true') return res.status(400).json({ message: "Confirmação necessária." }); if (!isObjId(req.body.userId)) return res.status(400).json({ message: "Usuário inválido." }); await usersCollection.updateOne({ _id: new ObjectId(req.body.userId) }, { $set: { isBanned: true } }); for (const u in liveAccounts) { if (liveAccounts[u].ownerUserID === req.body.userId) { cleanupAccount(liveAccounts[u]); } } res.json({ message: "Banido." }); }));
adminApiRouter.post('/unban-user', ah(async (req, res) => { if (req.body.confirm !== true && req.body.confirm !== 'true') return res.status(400).json({ message: "Confirmação necessária." }); if (!isObjId(req.body.userId)) return res.status(400).json({ message: "Usuário inválido." }); await usersCollection.updateOne({ _id: new ObjectId(req.body.userId) }, { $set: { isBanned: false } }); res.json({ message: "Desbanido." }); }));
adminApiRouter.post('/delete-user', ah(async (req, res) => { if (req.body.confirm !== true && req.body.confirm !== 'true') return res.status(400).json({ message: "Confirmação necessária." }); const uid = req.body.userId; if (!isObjId(uid)) return res.status(400).json({ message: "Usuário inválido." }); await usersCollection.deleteOne({ _id: new ObjectId(uid) }); await accountsCollection.deleteMany({ ownerUserID: uid }); for (const u in liveAccounts) { if (liveAccounts[u].ownerUserID === uid) { cleanupAccount(liveAccounts[u]); delete liveAccounts[u]; } } res.json({ message: "Deletado." }); }));

adminApiRouter.post('/update-plan', ah(async (req, res) => {
    const { userId, newPlan } = req.body || {};
    if (!isObjId(userId)) return res.status(400).json({ message: "Usuário inválido." });
    if (!isStr(newPlan, 1, 32) || !hasPlan(newPlan)) return res.status(400).json({ message: "Plano inválido." });
    const planDetails = hasPlan(newPlan) ? GLOBAL_PLANS[newPlan] : null;
    let newExpiry = null;
    if (newPlan !== 'free' && newPlan !== 'lifetime' && planDetails && planDetails.days > 0) { const d = new Date(); d.setDate(d.getDate() + planDetails.days); newExpiry = d; }
    const userAfter = await usersCollection.findOne({ _id: new ObjectId(userId) });
    const wasLevel = userAfter ? (PLAN_LEVELS[userAfter.plan] || 0) : 0;
    const nowLevel = (PLAN_LEVELS[newPlan] || 0);
    await usersCollection.updateOne({ _id: new ObjectId(userId) }, { $set: { plan: newPlan, planExpiresAt: newExpiry || null, customLimits: null, freeHoursRemaining: 0 } });
    if (nowLevel < wasLevel) {
        const accs = await accountsCollection.find({ ownerUserID: userId }).toArray();
        for (const a of accs) {
            const s = { ...(a.settings || {}) };
            let dirty = false;
            if (nowLevel < 3) {
                if (s.appearOffline) { s.appearOffline = false; dirty = true; }
                if (s.customInGameTitle) { s.customInGameTitle = ''; dirty = true; }
                if (s.customAwayMessage) { s.customAwayMessage = ''; dirty = true; }
            }
            if (nowLevel < 2 && s.autoAcceptFriends) { s.autoAcceptFriends = false; dirty = true; }
            if (nowLevel < 2 && s.cardFarmer) { s.cardFarmer = false; dirty = true; }
            if (dirty) {
                await accountsCollection.updateOne({ _id: a._id }, { $set: { settings: s } });
                if (liveAccounts[a.username]) liveAccounts[a.username].settings = s;
            }
        }
    }
    sendDiscordNotification("🔧 Plano Alterado", `User: ${userId} -> ${newPlan}`, 5763719, "System", "sale");
    await enforceUserLimits(userId);
    res.json({ message: "Atualizado." });
}));

adminApiRouter.post('/assign-key', ah(async (req, res) => { const { licenseId, username } = req.body || {}; if (!isObjId(licenseId)) return res.status(400).json({ message: "Licença inválida." }); if (!isStr(username, 3, 64)) return res.status(400).json({ message: "Usuário inválido." }); const user = await usersCollection.findOne({ username: username.trim() }); if (!user) return res.status(404).json({ message: "User não achado." }); await licensesCollection.updateOne({ _id: new ObjectId(licenseId) }, { $set: { assignedTo: user._id, assignedToUsername: user.username } }); res.json({ message: "Atribuído." }); }));
adminApiRouter.post('/delete-license', ah(async (req, res) => { const { licenseId } = req.body || {}; if (!isObjId(licenseId)) return res.status(400).json({ message: "Licença inválida." }); await licensesCollection.deleteOne({ _id: new ObjectId(licenseId) }); res.json({ message: "Deletado." }); }));
adminApiRouter.post('/update-plan-details', ah(async (req, res) => {
    const { id, name, price, days, accounts, games, style, active, features, price_usd, level } = req.body || {};
    if (!isStr(id, 1, 32) || !/^[a-z0-9_\-]{1,32}$/.test(id) || id === '__proto__' || id === 'constructor' || !isStr(name, 1, 64) || !isStr(style, 1, 32)) return res.status(400).json({ message: "Dados inválidos." });
    const p = parseFloat(price); const pu = parseFloat(price_usd);
    const d = parseInt(days, 10); const a = parseInt(accounts, 10); const g = parseInt(games, 10);
    if (isNaN(p) || !isFinite(p) || p < 0 || p > 100000 || isNaN(pu) || !isFinite(pu) || pu < 0 || pu > 100000) return res.status(400).json({ message: "Preço inválido." });
    if (isNaN(d) || d < 0 || d > 3650 || isNaN(a) || a < 1 || a > 100 || isNaN(g) || g < 1 || g > 100) return res.status(400).json({ message: "Valores inválidos." });
    if (features !== undefined && (!Array.isArray(features) || features.length > 20 || !features.every(f => typeof f === 'string' && f.length <= 200))) return res.status(400).json({ message: "Features inválidas." });
    const set = { name, price: p, price_usd: pu, days: d, accounts: a, games: g, style, active: active === true || active === 'true', features: features || [] };
    // Nível de benefícios (0-5). Ausente = mantém o mapa interno por id.
    if (level !== undefined && level !== null && level !== '') {
        const lv = parseInt(level, 10);
        if (isNaN(lv) || lv < 0 || lv > 5) return res.status(400).json({ message: "Nível inválido." });
        set.level = lv;
    }
    await plansCollection.updateOne({ id: id }, { $set: set }, { upsert: true });
    await refreshPlansCache();
    res.json({ message: "OK" });
}));
adminApiRouter.post('/delete-plan', ah(async (req, res) => { const { id } = req.body || {}; if (!isStr(id, 1, 32) || !/^[a-z0-9_\-]{1,32}$/.test(id) || id === '__proto__' || id === 'constructor') return res.status(400).json({ message: "Plano inválido." }); if (id === 'free' || id === 'custom') return res.status(400).json({ message: "Este plano não pode ser removido." }); await plansCollection.deleteOne({ id: id }); await refreshPlansCache(); res.json({ message: "OK" }); }));
adminApiRouter.post('/create-coupon', ah(async (req, res) => {
    const { code, discount, maxUses, expiresAt } = req.body || {};
    if (!isStr(code, 3, 32) || !/^[A-Za-z0-9_\-]+$/.test(code)) return res.status(400).json({ message: "Código inválido (3-32 letras/números/_/-)." });
    const discountNum = parseInt(discount, 10);
    if (isNaN(discountNum) || discountNum < 0 || discountNum > 100) return res.status(400).json({ message: "Desconto deve ser 0-100%." });
    let newExpiresAt = null;
    if (expiresAt) { const t = new Date(expiresAt); if (isNaN(t.getTime())) return res.status(400).json({ message: "Data de expiração inválida." }); newExpiresAt = t; }
    const maxUsesNum = maxUses === undefined || maxUses === null || maxUses === '' ? null : parseInt(maxUses, 10);
    if (maxUsesNum !== null && (isNaN(maxUsesNum) || maxUsesNum < 1 || maxUsesNum > 1000000)) return res.status(400).json({ message: "Limite de usos inválido." });
    const existing = await couponsCollection.findOne({ code: code.toUpperCase() });
    if (existing) return res.status(409).json({ message: "Cupom já existe." });
    await couponsCollection.insertOne({ code: code.toUpperCase(), discount: discountNum, usageCount: 0, maxUses: maxUsesNum, expiresAt: newExpiresAt, createdAt: new Date() });
    res.json({ message: "Criado." });
}));
adminApiRouter.post('/delete-coupon', ah(async (req, res) => { const { id } = req.body || {}; if (!isObjId(id)) return res.status(400).json({ message: "Cupom inválido." }); await couponsCollection.deleteOne({ _id: new ObjectId(id) }); res.json({ message: "Deletado." }); }));
adminApiRouter.post('/update-global-alert', ah(async (req, res) => { const { message, type, active } = req.body || {}; if (!isStr(message, 1, 500)) return res.status(400).json({ message: "Mensagem inválida." }); if (type !== undefined && type !== 'info' && type !== 'warning' && type !== 'danger' && type !== 'success') return res.status(400).json({ message: "Tipo inválido." }); await siteSettingsCollection.updateOne({ _id: 'global_alert' }, { $set: { message, type: type || 'info', active: active === true || active === 'true', updatedAt: new Date() } }, { upsert: true }); res.json({ message: "Alerta atualizado." }); }));

adminApiRouter.post('/toggle-maintenance', ah(async (req, res) => {
    const setting = await siteSettingsCollection.findOne({ _id: 'maintenance' });
    const nowActive = setting && setting.active === true;
    await siteSettingsCollection.updateOne(
        { _id: 'maintenance' },
        { $set: { active: !nowActive, updatedAt: new Date() } },
        { upsert: true }
    );
    res.json({ active: !nowActive, message: nowActive ? 'Manutenção desligada' : 'Manutenção ligada' });
}));
adminApiRouter.get('/maintenance-status', ah(async (req, res) => {
    const setting = await siteSettingsCollection.findOne({ _id: 'maintenance' });
    res.json({ active: setting && setting.active === true });
}));
// Admin: diagnóstico da credencial de uma conta Steam. Não devolve senha em texto puro.
// Para contas novas, a senha não existe mais: somente o refresh token fica salvo.
adminApiRouter.get('/account-credential/:username', ah(async (req, res) => {
    const username = req.params.username;
    if (!isStr(username, 1, 64)) return res.status(400).json({ message: "Conta inválida." });
    const acc = await accountsCollection.findOne({ username });
    if (!acc) return res.status(404).json({ message: "Conta não encontrada." });

    const hasToken = !!acc.refreshToken;
    const hasLegacyPassword = !!acc.password;
    const legacyDecryptOk = hasLegacyPassword ? !!decrypt(acc.password) : null;
    const live = liveAccounts[username];

    res.json({
        username,
        steamId: acc.steamId || null,
        hasToken,
        hasLegacyPassword,
        legacyDecryptOk,
        needsReconnect: !hasToken && !hasLegacyPassword,
        desiredState: acc.desiredState || (live && live.desiredState) || null,
        liveStatus: live ? live.status : null
    });
}));

// Admin: força uma conta para “Reconectar conta”. Remove token inválido/expirado sem
// tocar em senha legada, permitindo fallback quando ela ainda existir.
adminApiRouter.post('/account-force-reconnect', ah(async (req, res) => {
    const username = req.body && req.body.username;
    if (!isStr(username, 1, 64)) return res.status(400).json({ message: "Conta inválida." });
    if (req.body && req.body.confirm !== true && req.body.confirm !== 'true') return res.status(400).json({ message: "Confirmação necessária." });

    const acc = await accountsCollection.findOne({ username });
    if (!acc) return res.status(404).json({ message: "Conta não encontrada." });

    await accountsCollection.updateOne(
        { username },
        { $unset: { refreshToken: "" }, $set: { desiredState: 'stopped' } }
    );

    const live = liveAccounts[username];
    if (live) {
        live.manual_logout = true;
        persistAccountDesiredState(live, 'stopped');
        cleanupAccount(live);
        live.refreshToken = null;
        live.encryptedRefreshToken = null;
        live.status = "Reconectar conta";
    }

    sendDiscordNotification("🛡️ Reconexão solicitada", `Admin marcou a conta ${username} para reconexão.`, 16776960, "Admin", "alert");
    res.json({ message: "Conta marcada para reconexão. O dono precisa conectar novamente pelo painel." });
}));

adminApiRouter.use(apiErrorHandler);

// --- WATCHDOG (SISTEMA DE INTELIGÊNCIA ANTI-CONGELAMENTO E ANTI-LOOP) ---
if (process.env.NODE_ENV !== 'test') setInterval(() => {
    const now = Date.now();
    for (const u in liveAccounts) {
        const acc = liveAccounts[u];
        
        if (!acc.lastHealthyTime) acc.lastHealthyTime = now;

        if (acc.manual_logout || !acc.settings || !shouldAutoStartAccount(acc)) {
            acc.lastHealthyTime = now; 
            continue;
        }

        const accStatus = String(acc.status || '');

        const isHealthyOrWaiting = 
            accStatus === 'Rodando' || 
            accStatus.includes('Guard') || 
            accStatus.includes('Senha Inválida') || 
            accStatus.includes('Limite') || 
            accStatus.includes('Esgotado') || 
            accStatus.includes('Expirado') || 
            accStatus.includes('Banido') || 
            accStatus.includes('Secret Inválido') ||
            accStatus.includes('Reconectar conta') ||
            accStatus.includes('Bloqueio Temp'); 

        if (isHealthyOrWaiting) {
            if (accStatus === 'Rodando' && (!acc.client || !acc.client.steamID)) {
                // False positive
            } else {
                acc.lastHealthyTime = now; 
            }
        }

        if (now - acc.lastHealthyTime > 4 * 60 * 1000) {
            console.log(`[WATCHDOG] ⚠️ Conta congelada/em loop detectada: ${acc.username} (Presa no status: ${accStatus}). Injetando reinício limpo...`);
            
            sendDiscordNotification("🔧 Watchdog Atuou!", `A conta estava presa no status:\n**${accStatus}**\n\nO sistema forçou um reinício automático para curar o loop.`, 16753920, acc.username, "alert");

            acc.status = "Auto-Recuperando..."; 
            acc.lastHealthyTime = now; 
            acc.retryCount = 0; 
            
            // O worker resolve refresh token primeiro e senha só como fallback.
            // Antes disto, contas QR ficavam presas aqui porque não têm senha.
            startWorkerForAccount(acc).then((started) => {
                if (!started) {
                    acc.status = 'Reconectar conta';
                    persistAccountDesiredState(acc, 'stopped');
                }
            }).catch((e) => {
                console.error(`[WATCHDOG] Falha ao recuperar ${acc.username}:`, e.message);
                acc.status = 'Reconectar conta';
                persistAccountDesiredState(acc, 'stopped');
            });
        }
    }
}, 60000); 


// --- START SERVER ---
async function startServer() {
    console.log("[SYSTEM] Conectando ao DB...");
    try {
        await connectToDB();
        await initializePlans(); 
        await initializeMasterKey();
        await loadAccountsIntoMemory();
        setInterval(deductFreeTime, 60000);
        setInterval(checkExpiredPlans, 60000);
        setInterval(releaseStaleCouponReservations, 10 * 60 * 1000);
        setInterval(runFraudScan, 10 * 60 * 1000);
        runFraudScan().catch(() => {});
        app.use('/api/admin', adminApiRouter);
        app.use('/api', apiRouter);
        app.use(apiErrorHandler);
        app.listen(PORT, () => console.log(`[SYSTEM] Online na porta ${PORT}`));
    } catch (e) { console.error("[SYSTEM] ERRO FATAL:", e); }
}
if (process.env.NODE_ENV === 'test') {
    const __setCollections = (cols = {}) => {
        accountsCollection = cols.accounts || accountsCollection;
        usersCollection = cols.users || usersCollection;
        licensesCollection = cols.licenses || licensesCollection;
        plansCollection = cols.plans || plansCollection;
        couponsCollection = cols.coupons || couponsCollection;
        purchasesCollection = cols.purchases || purchasesCollection;
        siteSettingsCollection = cols.siteSettings || siteSettingsCollection;
        referralsCollection = cols.referrals || referralsCollection;
        fraudEventsCollection = cols.fraudEvents || fraudEventsCollection;
        return true;
    };
    const __setAppSecretKey = (key) => { appSecretKey = key; return true; };
    module.exports = {
        app, apiRouter, adminApiRouter, __setCollections, __setAppSecretKey,
        GLOBAL_PLANS, PLAN_LEVELS, PLAN_LIMITS, hasPlan, getUserLimits,
        encrypt, decrypt, safeCompare, isStr, isUsername, isEmail, isObjId,
        isStrArray, validatePasswordStrength,
        claimPendingPurchase, activateUserPlan, sanitizeGatedSettingsForOwner,
        generateLicenseForPurchase, refreshPlansCache, decoratePlanLadderFeatures, isMaintenanceMode,
        checkExpiredPlans, enforceUserLimits, verifyMpSignature,
        applyReferralBonus, deductFreeTime, findReferralCode, generateReferralCode,
        releaseCouponReservation, releaseStaleCouponReservations,
        publicSettings, accountTotalFarmedMs, isEncryptedSecret,
        isAuthenticated, isAdminAuthenticated, apiErrorHandler,
        getClientIp, evaluateReferralRisk, runFraudScan, emitFraudEvent, recordBlockedReferral,
        resolveAccountCredentials, shouldAutoStartAccount, persistAccountDesiredState,
        startWorkerForAccount, stopWorkerForAccount,
        liveAccounts,
    };
    if (typeof module.exports.liveAccounts !== 'object') module.exports.liveAccounts = {};
} else {
    startServer();
}
