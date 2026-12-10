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