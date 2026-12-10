(function () {
    'use strict';

    const MESSAGES = {
        language: ['Idioma', 'Language'],
        home: ['Início', 'Home'],
        pricing: ['Planos', 'Pricing'],
        guide: ['Guia', 'Guide'],
        dashboard: ['Painel de Controle', 'Dashboard'],
        referrals: ['Indicações & Stats', 'Referrals & Stats'],
        myKeys: ['Minhas Chaves', 'My Keys'],
        activateLicense: ['Ativar Licença', 'Activate License'],
        changePassword: ['Mudar Senha', 'Change Password'],
        logout: ['Sair', 'Log out'],
        start: ['Iniciar', 'Start'],
        stop: ['Parar', 'Stop'],
        remove: ['Remover', 'Remove'],
        renewTime: ['Renovar Tempo', 'Renew Time'],
        addAccount: ['Adicionar Conta', 'Add Account'],
        username: ['Usuário', 'Username'],
        status: ['Status', 'Status'],
        uptime: ['Tempo Ativo', 'Uptime'],
        actions: ['Ações', 'Actions'],
        games: ['Jogos', 'Games'],
        settingsShort: ['Config', 'Settings'],
        guard: ['Guard', 'Guard'],
        noAccounts: ['Nenhuma conta adicionada.', 'No accounts added.'],
        noMonitored: ['Nenhuma conta monitorada.', 'No accounts being monitored.'],
        farming: ['Farmando', 'Boosting'],
        stoppedPlural: ['Parados', 'Stopped'],
        attention: ['Atenção', 'Attention'],
        welcome: ['Bem-vindo, {name}!', 'Welcome, {name}!'],
        plan: ['Plano: {plan}', 'Plan: {plan}'],
        timeRemaining: ['Tempo Restante: {time}', 'Time Remaining: {time}'],
        lifetimePlan: ['Plano Vitalício', 'Lifetime Plan'],
        activePlan: ['Plano Ativo', 'Active Plan'],
        expiresAt: ['Expira em: {date} [Restam: {time}]', 'Expires: {date} [{time} left]'],
        expiredAt: ['Expirado em: {date}', 'Expired: {date}'],
        networkError: ['Erro de conexão.', 'Connection error.'],
        copiedCode: ['Código copiado!', 'Code copied!'],
        copiedLink: ['Link copiado!', 'Link copied!'],

        connectSteam: ['Conectar perfil Steam', 'Connect Steam profile'],
        steamUsername: ['Usuário Steam', 'Steam username'],
        password: ['Senha', 'Password'],
        connect: ['Conectar', 'Connect'],
        or: ['OU', 'OR'],
        qrHint: ['Quem usa o aplicativo da Steam pode entrar escaneando um código QR.', 'Steam Mobile App users can sign in by scanning a QR code.'],
        showQr: ['Mostrar código QR', 'Show me a QR code'],
        securityGuide: ['Precisa de uma etapa extra de segurança?', 'Need help with the extra security step?'],
        viewGuide: ['Ver guia', 'View guide'],
        cancel: ['Cancelar', 'Cancel'],
        close: ['Fechar', 'Close'],
        waitingQr: ['Aguardando leitura do QR code', 'Waiting for QR code scan'],
        qrInstructions: ['Abra o app da Steam, toque em Steam Guard e escolha “Escanear código”.', 'Open the Steam app, tap Steam Guard and choose “Scan code”;'],
        twoFactor: ['Verificação em duas etapas', 'Two-factor verification'],
        guardCode: ['Código do Steam Guard', 'Steam Guard code'],
        guardCodeHelp: ['Digite o código do Steam Guard.', 'Enter your Steam Guard code.'],
        send: ['Enviar', 'Submit'],
        verifying: ['Verificando código...', 'Verifying code...'],
        approveSteam: ['Aprove o login no app da Steam', 'Approve the login in your Steam app'],
        connectingSteam: ['Conectando à Steam...', 'Connecting to Steam...'],
        accountConnected: ['Conta conectada com sucesso.', 'Account connected successfully.'],

        settingsTitle: ['Configurações da Conta', 'Account Settings'],
        unlockTitle: ['Desbloqueie recursos premium', 'Unlock premium features'],
        unlockSubtitle: ['Use um plano superior para liberar mais recursos', 'Upgrade your plan to unlock more features'],
        viewPlans: ['Ver planos', 'View pricing'],
        customTitle: ['Título personalizado no jogo', 'Custom in-game title'],
        customTitleHelp: ['Exibe um status personalizado, real ou fictício', 'Display a custom in-game status, real or made-up'],
        customAway: ['Mensagem automática de ausência', 'Custom away message'],
        customAwayHelp: ['Resposta automática enquanto você estiver farmando', 'Auto-reply while you are boosting'],
        appearance: ['Aparência', 'Appearance'],
        appearanceHelp: ['Escolha seu status e modo de exibição na Steam', 'Choose your Steam status and display mode'],
        online: ['Online', 'Online'],
        away: ['Ausente', 'Away'],
        invisible: ['Invisível', 'Invisible'],
        normal: ['Normal', 'Normal'],
        bigPicture: ['Big Picture', 'Big Picture'],
        mobile: ['Celular', 'Mobile'],
        web: ['Web', 'Web'],
        hideActivity: ['Ocultar atividade recente', 'Hide recent activity'],
        hideActivityHelp: ['Preenche os 3 últimos jogos do perfil com os jogos farmados; não altera sua privacidade', 'Fills the 3 recent-game slots with boosted games; does not change your privacy settings'],
        autoRestarter: ['Reinício automático', 'Auto-restarter'],
        autoRestarterHelp: ['Pausa ao abrir um jogo e retoma o farm quando você fechar', 'Pauses when you launch a game and resumes boosting when you close it'],
        autoFriend: ['Aceitar amigos', 'Auto friend'],
        autoFriendHelp: ['Aceita automaticamente novos pedidos de amizade', 'Automatically accepts incoming friend requests'],
        autoStop: ['Parada automática', 'Auto stop'],
        autoStopHelp: ['Para o plano depois de farmar a quantidade de horas definida', 'Stops the plan after boosting the selected number of hours'],
        hours: ['horas', 'hours'],
        cardFarmer: ['Farm de cartas', 'Card Farmer'],
        cardFarmerHelp: ['Lê suas insígnias e farma os drops restantes em até 32 jogos', 'Reads your badges and farms remaining drops across up to 32 games'],
        resumeAfterCards: ['Voltar ao farm normal ao concluir', 'Resume normal boosting when finished'],
        resumeAfterCardsHelp: ['Quando os drops acabarem, volta aos jogos escolhidos em vez de parar', 'Returns to your selected games when all card drops are collected'],
        sharedSecret: ['Shared Secret (2FA legado)', 'Shared Secret (legacy 2FA)'],
        sharedSecretHelp: ['Opcional: gera o código Steam Guard automaticamente em contas antigas', 'Optional: generates Steam Guard codes automatically for legacy accounts'],
        premium: ['Premium', 'Premium'],
        plus: ['Plus', 'Plus'],
        basic: ['Basic', 'Basic'],
        save: ['Salvar', 'Save'],
        settingsSaved: ['Configurações salvas.', 'Settings saved.'],

        running: ['Rodando', 'Running'],
        starting: ['Iniciando...', 'Starting...'],
        stopped: ['Parado', 'Stopped'],
        reconnectAccount: ['Reconectar conta', 'Reconnect account'],
        autoRecovering: ['Auto-Recuperando...', 'Auto-recovering...'],
        pausedGame: ['Pausado (jogo em uso)', 'Paused (game in use)'],
        stoppedAutoStop: ['Parado (Auto Stop)', 'Stopped (Auto Stop)'],
        cardsDone: ['Parado (Cartas concluídas)', 'Stopped (cards completed)'],
        guardPending: ['Pendente: Steam Guard', 'Steam Guard required'],

        landingTitle: ['Aumente suas Horas na Steam — Boost 24/7 | STF Boost', 'Boost Your Steam Hours 24/7 | STF Boost'],
        landingDescription: ['Aumente suas horas na Steam 24/7 sem deixar o PC ligado. Boost seguro e VAC-Free, com 50 horas grátis ao criar sua conta.', 'Boost your Steam hours 24/7 without keeping your PC on. Safe and VAC-Free, with 50 free hours when you sign up.'],
        navHow: ['Como Funciona', 'How it works'],
        navFaq: ['FAQ', 'FAQ'],
        navArticles: ['Artigos', 'Articles'],
        login: ['Login', 'Log in'],
        startNow: ['Começar Agora', 'Get Started'],
        serviceOnline: ['Serviço 100% online — nada de download', '100% online service — no downloads'],
        heroTitlePre: ['AUMENTE SUAS', 'BOOST YOUR'],
        heroTitleHighlight: ['HORAS STEAM', 'STEAM HOURS'],
        heroSubtitle: ['Horas reais no seu perfil sem deixar o PC ligado. Seguro, rápido e sem risco de banimento (VAC-Free).', 'Real hours on your profile without keeping your PC on. Safe, fast and ban-safe (VAC-Free).'],
        heroFreeSub: ['Ganhe 50 horas grátis ao criar sua conta.', 'Get 50 free hours when you create your account.'],
        startFree: ['Começar de Graça', 'Start for Free'],
        checkVac: ['Zero VAC', 'Zero VAC'],
        check50: ['50h Grátis', '50h Free'],
        checkSupport: ['Suporte 24/7', '24/7 support'],
        checkPayment: ['Pagamento Seguro', 'Secure payment'],
        howTitlePre: ['Como', 'How it'],
        howTitleHighlight: ['Funciona', 'Works'],
        howSubtitle: ['3 passos simples para começar a acumular horas no seu perfil Steam', '3 simple steps to start accumulating hours on your Steam profile'],
        step1Title: ['Crie sua Conta', 'Create your account'],
        step1Desc: ['Registre-se gratuitamente e ganhe 50 horas de boost sem pagar nada.', 'Sign up for free and get 50 boost hours at no cost.'],
        step2Title: ['Conecte sua Steam', 'Connect your Steam'],
        step2Desc: ['Adicione por QR Code, login e 2FA. Guardamos apenas um token de sessão criptografado.', 'Add via QR Code, login and 2FA. We store only an encrypted session token.'],
        step3Title: ['Pronto!', 'Done!'],
        step3Desc: ['Nossos servidores mantêm sua conta online 24/7. As horas acumulam na Steam automaticamente.', 'Our servers keep your account online 24/7. Hours accumulate on Steam automatically.'],
        featuresTitlePre: ['Por que escolher o', 'Why choose'],
        featuresTitleHighlight: ['STF Boost', 'STF Boost'],
        feat50Title: ['50 Horas Grátis', '50 Free Hours'],
        feat50Desc: ['Crie sua conta e receba horas renováveis para testar o boost sem custo.', 'Create your account and get renewable hours to try boosting at no cost.'],
        featVacTitle: ['Zero VAC / Seguro', 'Zero VAC / Safe'],
        featVacDesc: ['Não mexemos em arquivos de jogo nem memória. Apenas simulamos presença na Steam via protocolos oficiais.', 'We do not touch game files or memory. We only simulate Steam presence through official protocols.'],
        featPanelTitle: ['Painel Completo', 'Complete Dashboard'],
        featPanelDesc: ['Adicione jogos, ajuste status, configure cartas e acompanhe tudo pelo navegador.', 'Add games, tune status, configure cards and track everything from the browser.'],
        featLoginTitle: ['QR Code e 2FA', 'QR Code and 2FA'],
        featLoginDesc: ['Conecte pelo aplicativo da Steam ou login com código. Sem guardar sua senha.', 'Connect through the Steam app or login with a code. We never store your password.'],
        featResumeTitle: ['Retomada Automática', 'Automatic Resume'],
        featResumeTitle2: ['Retomada Automática', 'Automatic Resume'],
        featResumeDesc: ['Se o servidor reiniciar, as contas ativas voltam a farmar sozinhas.', 'If the server restarts, active accounts resume boosting on their own.'],
        featPremiumTitle: ['Recursos Premium', 'Premium Features'],
        featPremiumDesc: ['Aparência da Steam, título no jogo, mensagem automática, auto stop e farm de cartas.', 'Steam appearance, in-game title, auto-reply, auto stop and card farmer.'],
        pricingTitlePre: ['Planos', 'Simple'],
        pricingTitleHighlight: ['Simples', 'and Fair'],
        pricingTitleHighlightPt: ['e Justos', 'Plans'],
        pricingSubtitle: ['Escolha o plano ideal para você. Cancele quando quiser, sem multa.', 'Choose the right plan for you. Cancel anytime, no penalty.'],
        pricingFreeNote: ['Crie sua conta grátis', 'Create your free account'],
        pricingTitle: ['Planos Simples e Justos', 'Simple and Fair Plans'],
        pricingNoscript: ['Os planos vão de R$ 0 a R$ 480,00.', 'Plans range from R$ 0 to R$ 480.00.'],
        testimonialsTitle: ['O Que Nossos Usuários Dizem', 'What Our Users Say'],
        testimonial1Hours: ['~400 horas boostadas', '~400 hours boosted'],
        testimonial1Text: ['"Muito bom! Deixei farmando CS2 enquanto dormia e acordei com +50 horas. Funciona mesmo de verdade, sem precisar deixar o PC ligado."', '"Excellent! I left CS2 farming while I slept and woke up with +50 hours. It really works without keeping my PC on."'],
        testimonial2Hours: ['~200 horas boostadas', '~200 hours boosted'],
        testimonial2Text: ['"Desconfiei no começo mas o suporte no Discord me explicou tudo. Já estou no segundo mês e meu perfil ta lindo com +200 horas. Recomendo!"', '"I was skeptical at first, but Discord support explained everything. I am on my second month and my profile looks great with +200 hours. Recommended!"'],
        testimonial3Hours: ['~150 horas boostadas', '~150 hours boosted'],
        testimonial3Text: ['"Comprei o plano vitalício e não me arrependo. Já mandei pra 3 amigos. O painel é muito fácil de usar e a entrega por email (license key) foi instantânea."', '"I bought the lifetime plan and do not regret it. I already referred 3 friends. The dashboard is very easy and email delivery (license key) was instant."'],
        testimonialsTitlePre: ['O Que Nossos', 'What Our'],
        testimonialsTitleHighlight: ['Usuários', 'Users'],
        testimonialsTitleHighlightPt: ['Dizem', 'Say'],
        testimonialsSubtitle: ['Quem usa recomenda — e não é por acaso.', 'Users recommend us — and for good reason.'],
        faqTitle: ['Perguntas Frequentes', 'Frequently Asked Questions'],
        faqSubtitle: ['Tire suas dúvidas antes de começar', 'Get your answers before you start'],
        faqQ1: ['Posso levar banimento (VAC)?', 'Can I get a VAC ban?'],
        faqA1: ['Não. Nosso serviço não interage com arquivos do jogo nem memória. Apenas simula presença na Steam através de protocolos seguros.', 'No. Our service does not interact with game files or memory. It only simulates Steam presence through safe protocols.'],
        faqQ2: ['Preciso deixar meu PC ligado?', 'Do I need to keep my PC on?'],
        faqA2: ['Não! O boost roda 24/7 na nuvem. Você pode desligar seu PC e continuar farmando.', 'No! Boosting runs 24/7 in the cloud. You can turn off your PC and keep farming.'],
        faqQ3: ['Como funciona o boost de horas?', 'How does hour boosting work?'],
        faqA3: ['O sistema se conecta à Steam e mantém sua conta jogando os títulos escolhidos. As horas são contadas pela própria Steam.', 'The system connects to Steam and keeps your account playing the selected titles. Hours are counted by Steam itself.'],
        faqQ4: ['Posso boostar vários jogos ao mesmo tempo?', 'Can I boost multiple games at once?'],
        faqA4: ['Sim! Você pode selecionar até 32 jogos da sua biblioteca para rodar simultaneamente.', 'Yes! You can select up to 32 games from your library to run at the same time.'],
        faqQ5: ['Como funciona o Steam Guard / 2FA?', 'How does Steam Guard / 2FA work?'],
        faqA5: ['Ao adicionar a conta, se o Steam Guard estiver ativo, pedimos o código enviado ao seu e-mail ou celular. Você tem até 5 minutos para inseri-lo.', 'When adding your account, if Steam Guard is enabled, we ask for the code sent to your email or phone. You have up to 5 minutes to enter it.'],
        faqQ6: ['Quanto tempo leva para as horas aparecerem?', 'How long until hours appear?'],
        faqA6: ['O perfil Steam atualiza as horas algum tempo após o boost. Normalmente aparecem em até 24 horas.', 'Your Steam profile updates hours some time after boosting. They usually appear within 24 hours.'],
        faqQ7: ['Quais formas de pagamento?', 'Which payment methods?'],
        faqA7: ['Aceitamos PIX, cartão de crédito e boleto via Mercado Pago.', 'We accept PIX, credit card and bank slip via Mercado Pago.'],
        ctaTitle: ['Pronto para', 'Ready to'],
        ctaHighlight: ['Turbinar', 'Boost'],
        ctaHighlightPt: ['seu Perfil?', 'your Profile?'],
        ctaSubtitle: ['Crie sua conta, conecte sua Steam e comece a acumular horas hoje mesmo.', 'Create your account, connect Steam and start accumulating hours today.'],
        ctaNoCredit: ['Não precisa de cartão de crédito • cancela quando quiser', 'No credit card required • cancel anytime'],
        footerRights: ['© 2026 STF Boost. Todos os direitos reservados.', '© 2026 STF Boost. All rights reserved.'],
        footerNotAffiliated: ['Não afiliado à Valve Corporation.', 'Not affiliated with Valve Corporation.'],
        footerArticles: ['Artigos', 'Articles'],
        footerGuide: ['Guia de Uso', 'User Guide'],
        footerTerms: ['Termos de Serviço', 'Terms of Service'],
        footerPrivacy: ['Privacidade', 'Privacy'],
        footerSupport: ['Suporte', 'Support'],
        authDashboard: ['Painel de Controle', 'Dashboard'],
        planFree: ['Gratuito', 'Free'],
        priceFree: ['Grátis', 'Free'],
        planBasic: ['Basic', 'Basic'],
        planPlus: ['Plus', 'Plus'],
        planPremium: ['Premium', 'Premium'],
        planUltimate: ['Ultimate', 'Ultimate'],
        planLifetime: ['Vitalício', 'Lifetime'],
        planHalloween: ['Halloween', 'Halloween'],
        planChristmas: ['Natal', 'Christmas'],
        planNewYear: ['Ano Novo', 'New Year'],
        planCustom: ['Personalizado', 'Custom'],
        planPeriodMonth: ['/mês', '/month'],
        planPeriodOnce: ['único', 'once'],
        planCtaFree: ['Criar Conta Grátis', 'Create Free Account'],
        planCtaLifetime: ['Comprar Vitalício', 'Buy Lifetime'],
        planCtaSubscribe: ['Assinar Agora', 'Subscribe Now'],
        popularBadge: ['Mais Popular', 'Most Popular'],
        lifetimeBadge: ['Vitalício', 'Lifetime'],
        planSeeAll: ['Ver todos os recursos', 'See all features'],
        customConfigure: ['Configure do seu jeito', 'Configure it your way'],
        customDays: ['Dias', 'Days'],
        customAccounts: ['Contas', 'Accounts'],
        customGames: ['Jogos', 'Games'],
        customBuy: ['Calcular e Comprar', 'Calculate and Buy'],
        errorLoadPlans: ['Erro ao carregar planos. Tente atualizar a página.', 'Failed to load plans. Try refreshing the page.'],
    };

    const PT = 0;
    const EN = 1;
    const STORAGE_KEY = 'stf.locale';
    let manualChoice = false;
    let locale = 'pt-BR';

    function safeGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
    function safeSet(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }

    function initialLocale() {
        const saved = safeGet(STORAGE_KEY);
        if (saved === 'pt-BR' || saved === 'en') { manualChoice = true; return saved; }
        const serverLocale = document.documentElement.dataset && document.documentElement.dataset.locale;
        if (serverLocale === 'pt-BR' || serverLocale === 'en') return serverLocale;
        return String(navigator.language || '').toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
    }

    function t(key, vars) {
        const entry = MESSAGES[key];
        let text = entry ? entry[locale === 'en' ? EN : PT] : key;
        for (const [name, value] of Object.entries(vars || {})) text = text.replaceAll(`{${name}}`, String(value));
        return text;
    }

    function apply(root) {
        const scope = root || document;
        document.documentElement.lang = locale;
        scope.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
        scope.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
        scope.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
        scope.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
        const select = document.getElementById('languageSelect');
        if (select) select.value = locale;
        // A home também troca título/description para o idioma detectado.
        if (document.body && document.body.dataset && document.body.dataset.page === 'landing') {
            document.title = t('landingTitle');
            const desc = document.querySelector('meta[name="description"]');
            if (desc) desc.setAttribute('content', t('landingDescription'));
        }
    }

    function setLocale(next, manual) {
        if (next !== 'pt-BR' && next !== 'en') return;
        locale = next;
        if (manual) { manualChoice = true; safeSet(STORAGE_KEY, next); }
        apply();
        document.dispatchEvent(new CustomEvent('stf:languagechange', { detail: { locale } }));
    }

    function setCountry(country) {
        if (manualChoice) return;
        const detected = country === 'BR' ? 'pt-BR' : 'en';
        if (locale !== detected) setLocale(detected, false);
    }

    function init() {
        locale = initialLocale();
        apply();
    }

    window.STF_I18N = { t, apply, setLocale, setCountry, init, getLocale: () => locale };
})();