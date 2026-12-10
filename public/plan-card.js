/* =============================================================
 * STF Boost — cartões de plano (fonte única)
 * -------------------------------------------------------------
 * Usado pelo SSR (index.js) e pelo navegador (public/index.html),
 * para que o cartão nunca divirja entre servidor e cliente.
 * Só descreve o que o código realmente libera.
 * ============================================================= */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.STFPlanCard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // Frases curtas por nível. Todos os itens existem em PLAN_TIER_BENEFITS.
    var HIGHLIGHTS = {
        0: {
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
        1: {
            pt: [
                'Pausa ao jogar e retoma quando você fechar o jogo',
                'Parada automática após X horas farmadas',
                'Conexão por QR Code, login e 2FA'
            ],
            en: [
                'Pauses when you play and resumes when you close the game',
                'Auto stop after X boosted hours',
                'QR Code, login and 2FA connection'
            ]
        },
        2: {
            pt: [
                'Farm de cartas',
                'Aceitar amigos automaticamente',
                'Retomar farm normal quando as cartas acabarem',
                'Pausa ao jogar e retoma quando você fechar o jogo'
            ],
            en: [
                'Card farmer',
                'Automatically accept friend requests',
                'Resume normal boosting when cards are done',
                'Pauses when you play and resumes when you close the game'
            ]
        },
        3: {
            pt: [
                'Título personalizado no jogo',
                'Mensagem automática de ausência',
                'Status da Steam: Online, Ausente ou Invisível',
                'Ocultar atividade recente (preenche os 3 últimos jogos)'
            ],
            en: [
                'Custom in-game title',
                'Custom away auto-reply',
                'Steam status: Online, Away or Invisible',
                'Hide recent activity (fills the 3 latest game slots)'
            ]
        },
        4: {
            pt: [
                'Título personalizado no jogo',
                'Farm de cartas',
                'Aceitar amigos automaticamente',
                'Pausa ao jogar e retoma quando você fechar o jogo'
            ],
            en: [
                'Custom in-game title',
                'Card farmer',
                'Automatically accept friend requests',
                'Pauses when you play and resumes when you close the game'
            ]
        },
        5: {
            pt: [
                'Acesso vitalício, sem mensalidade',
                'Título personalizado no jogo',
                'Farm de cartas',
                'Ocultar atividade recente (preenche os 3 últimos jogos)'
            ],
            en: [
                'Lifetime access, no monthly fee',
                'Custom in-game title',
                'Card farmer',
                'Hide recent activity (fills the 3 latest game slots)'
            ]
        }
    };

    // Linha de apoio do cartão: contexto, não promessa.
    var TAGLINES = {
        0: { pt: 'Comece grátis, sem cartão', en: 'Start free, no card' },
        1: { pt: 'Mantenha o ritmo todo dia', en: 'Keep the hours coming' },
        2: { pt: 'Cartas e amigos no automático', en: 'Cards and friends on autopilot' },
        3: { pt: 'Sua conta, do seu jeito', en: 'Your account, your way' },
        4: { pt: 'Potência máxima de farm', en: 'Maximum boosting power' },
        5: { pt: 'Pague uma vez, use para sempre', en: 'Pay once, use forever' }
    };

    // Linhas numéricas do plano: já aparecem nos chips, não repetem no "ver todos".
    var LIMIT_PATTERNS = [
        /^\d+\s*dias?(?:\s+de\s+acesso)?$/,
        /^\d+\s*days?(?:\s+of\s+access)?$/,
        /^\d+\s*contas?(?:\s+steam)?$/,
        /^\d+\s*accounts?(?:\s+steam)?$/,
        /^\d+\s*steam\s+accounts?$/,
        /^\d+\s*jogos?(?:\s+simult\w*)?$/,
        /^\d+\s*games?(?:\s+simult\w*)?$/,
        /^\d+\s*simultaneous\s+games?$/,
        /^\d+\s*jogo\s+por\s+vez$/,
        /^1\s+game\s+at\s+a\s+time$/,
        /^acesso\s+vital[ií]cio$/,
        /^lifetime\s+access$/,
        /^50\s*horas?\s+gr[áa]tis.*$/,
        /^50\s*free\s+hours.*$/,
        /^(?:dura[cç][aã]o|contas|jogos)\s+configur[áa]veis$/,
        /^(?:configurable\s+)?(?:duration|accounts|games)$/
    ];

    function normalize(value) {
        return String(value == null ? '' : value)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    function featureKey(value) {
        return normalize(value).replace(/\s+/g, ' ').replace(/[.;:!?]+$/, '').trim();
    }

    function toInt(value) {
        var n = Math.floor(Number(value));
        return isFinite(n) ? n : 0;
    }

    function isLimitLine(text) {
        var clean = String(text).trim().replace(/\s*\([^)]*\)\s*$/, '');
        var lower = normalize(clean);
        for (var i = 0; i < LIMIT_PATTERNS.length; i++) {
            if (LIMIT_PATTERNS[i].test(lower)) return true;
        }
        return false;
    }

    function cardData(plan, locale) {
        var isEn = locale === 'en';
        var rawLevel = plan ? plan.benefitLevel : null;
        var hasLevel = rawLevel !== null && rawLevel !== undefined && rawLevel !== '' && isFinite(Number(rawLevel));
        var level = hasLevel ? Math.max(0, Math.min(5, Math.floor(Number(rawLevel)))) : null;

        var price = Number(plan && plan.price);
        if (!isFinite(price) || price < 0) price = 0;
        var days = Math.max(0, toInt(plan && plan.days));
        var accounts = Math.max(1, toInt(plan && plan.accounts) || 1);
        var games = Math.max(1, toInt(plan && plan.games) || 1);
        var isFree = price === 0;
        var isLifetime = !isFree && days === 0;

        var chips = [];
        if (days > 0) chips.push(isEn ? days + ' days' : days + ' dias');
        else if (isLifetime) chips.push(isEn ? 'Lifetime' : 'Vitalício');
        else chips.push(isEn ? '50h/week' : '50h/semana');
        chips.push(accounts === 1
            ? (isEn ? '1 account' : '1 conta')
            : (isEn ? accounts + ' accounts' : accounts + ' contas'));
        chips.push(games === 1
            ? (isEn ? '1 game at a time' : '1 jogo por vez')
            : (isEn ? games + ' games' : games + ' jogos'));

        var features = (isEn && Array.isArray(plan.featuresEn) && plan.featuresEn.length)
            ? plan.featuresEn
            : (Array.isArray(plan.features) ? plan.features : []);
        var featureList = [];
        features.forEach(function (item) {
            if (typeof item !== 'string') return;
            var text = item.trim();
            if (!text || isLimitLine(text)) return;
            if (featureList.indexOf(text) === -1) featureList.push(text);
        });

        var tagline;
        var highlights;
        if (level === null) {
            // Plano sem nível: mostra o que o admin cadastrou, sem prometer gate.
            tagline = isEn ? 'What is included' : 'O que está incluído';
            highlights = featureList.slice(0, 4);
            if (!highlights.length) highlights = HIGHLIGHTS[0][isEn ? 'en' : 'pt'].slice();
        } else {
            tagline = TAGLINES[level][isEn ? 'en' : 'pt'];
            if (level === 0 && !isFree) tagline = isEn ? 'The essentials to start' : 'O essencial para começar';
            if (level === 5 && !isLifetime) tagline = isEn ? 'Every feature unlocked' : 'Todos os recursos liberados';
            highlights = HIGHLIGHTS[level][isEn ? 'en' : 'pt'].slice();
            if (level === 5 && !isLifetime) {
                highlights[0] = isEn ? 'Every feature unlocked' : 'Todos os recursos liberados';
            }
        }

        var seen = {};
        highlights.forEach(function (item) { seen[featureKey(item)] = true; });

        var more = [];
        featureList.forEach(function (text) {
            var key = featureKey(text);
            if (seen[key]) return;
            seen[key] = true;
            more.push(text);
        });

        return {
            level: level,
            price: price,
            days: days,
            accounts: accounts,
            games: games,
            isFree: isFree,
            isLifetime: isLifetime,
            tagline: tagline,
            chips: chips,
            highlights: highlights,
            more: more
        };
    }

    function defaultEscape(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function render(plan, locale, options) {
        options = options || {};
        var esc = typeof options.escape === 'function' ? options.escape : defaultEscape;
        var labels = options.labels || {};
        var isEn = locale === 'en';
        var data = cardData(plan, locale);
        var style = plan && plan.style;

        var highlightClass = '';
        var badge = '';
        var titleColor = 'text-white';
        if (style === 'fire') {
            highlightClass = 'premium-highlight';
            badge = '<span class="plan-ribbon plan-ribbon-hot">' + esc(labels.popular || '') + '</span>';
            titleColor = 'text-orange-400';
        } else if (style === 'cosmic') {
            highlightClass = 'lifetime-highlight';
            badge = '<span class="plan-ribbon plan-ribbon-lifetime">' + esc(labels.lifetime || '') + '</span>';
            titleColor = 'text-purple-400';
        } else if (style === 'halloween') {
            highlightClass = 'halloween-highlight';
            titleColor = 'text-orange-500';
        } else if (style === 'christmas') {
            highlightClass = 'christmas-highlight';
            titleColor = 'text-red-400';
        } else if (style === 'newyear') {
            highlightClass = 'newyear-highlight';
            titleColor = 'text-yellow-400';
        }

        var planName = (isEn && plan.nameEn) ? plan.nameEn : (plan.name || '');
        var priceHtml = data.isFree
            ? '<span class="plan-price-value">' + esc(labels.free || (isEn ? 'Free' : 'Grátis')) + '</span>'
            : '<span class="plan-price-value">R$ ' + data.price.toFixed(2).replace('.', ',') + '</span>' +
              (data.days > 0
                  ? '<span class="plan-price-period">' + esc(labels.month || (isEn ? '/month' : '/mês')) + '</span>'
                  : '<span class="plan-price-period plan-price-once">' + esc(labels.once || (isEn ? 'once' : 'único')) + '</span>');

        var chipsHtml = data.chips.map(function (chip) {
            return '<li class="plan-chip">' + esc(chip) + '</li>';
        }).join('');

        var highlightsHtml = data.highlights.map(function (item) {
            return '<li class="plan-highlight"><span class="plan-check" aria-hidden="true">&#10003;</span><span>' +
                esc(item) + '</span></li>';
        }).join('');

        var moreHtml = '';
        if (data.more.length) {
            moreHtml = '<details class="plan-more"><summary>' +
                esc(labels.seeAll || (isEn ? 'See all features' : 'Ver todos os recursos')) +
                '</summary><ul>' + data.more.map(function (item) {
                    return '<li>' + esc(item) + '</li>';
                }).join('') + '</ul></details>';
        }

        var ctaText = data.isFree
            ? (labels.ctaFree || (isEn ? 'Create Free Account' : 'Criar Conta Grátis'))
            : (data.days === 0
                ? (labels.ctaLifetime || (isEn ? 'Buy Lifetime' : 'Comprar Vitalício'))
                : (labels.ctaSubscribe || (isEn ? 'Subscribe Now' : 'Assinar Agora')));
        var ctaHref = data.isFree ? '/register' : '/checkout?plan=' + encodeURIComponent(plan.id);
        var ctaClass = data.isFree ? 'plan-cta plan-cta-free' : 'plan-cta plan-cta-buy';

        return '<article class="plan-card ' + highlightClass + '" data-plan="' + esc(plan.id) + '">' +
            badge +
            '<p class="plan-tagline">' + esc(data.tagline) + '</p>' +
            '<h3 class="plan-name ' + titleColor + ' tech-font">' + esc(planName) + '</h3>' +
            '<p class="plan-price">' + priceHtml + '</p>' +
            '<ul class="plan-chips">' + chipsHtml + '</ul>' +
            '<ul class="plan-highlights">' + highlightsHtml + '</ul>' +
            moreHtml +
            '<a href="' + ctaHref + '" class="' + ctaClass + '">' + esc(ctaText) + '</a>' +
            '</article>';
    }

    return {
        HIGHLIGHTS: HIGHLIGHTS,
        TAGLINES: TAGLINES,
        cardData: cardData,
        featureKey: featureKey,
        isLimitLine: isLimitLine,
        render: render
    };
});
