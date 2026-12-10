# Relatório — Configurações por plano, Auto Stop, Card Farmer e multi-idioma

**Branch:** `feat/steam-qr-login`  
**Commit:** `a66fad5`  
**Situação anterior:** a árvore de trabalho local foi corrompida/perdeu arquivos não commitados; o repositório foi restaurado a partir do commit remoto `b190f13`, as dependências reinstaladas e as mudanças recriadas e versionadas.  
**Testes:** `node test/check-inline-js.js` OK · `node --test test/*.test.js` → **85/85 passando**

---

## 1. Comparação com o painel de referência

| Recurso no painel deles | Situação no STF Boost agora | Observação |
|---|---|---|
| Modal escuro com cartões por recurso | Implementado em `public/dashboard.html` | Cada grupo tem título, explicação, selo de plano e switch |
| Banner “Unlock Premium Features” | Implementado como `#upgradeBanner` | Some quando o plano é Premium ou superior |
| Título personalizado no jogo | Implementado | Toggle + campo; só envia quando Premium+ |
| Mensagem automática de ausência | Implementado | Toggle + campo; respeita o plano |
| Aparência (status e modo) | Implementado | `online`, `ausente`, `invisível`; `Normal`, `Big Picture`, `Celular`, `Web` |
| Ocultar atividade recente | Implementado como eles descrevem publicamente | Preenche os 3 últimos jogos com os jogos farmados; **não altera privacidade** |
| Reinício automático após jogar | Implementado | Pausa ao abrir jogo em outra sessão e retoma ao fechar |
| Aceitar amigos automaticamente | Implementado | Plus ou superior |
| Parar após X horas | Implementado | Conta tempo farmado e desliga sozinho |
| Farm de cartas | Implementado | Lê insígnias via sessão web em memória e farma até 32 jogos |
| Multi-idioma | Implementado | pt-BR e English, com GeoIP e seletor manual |

---

## 2. Vinculação com planos

A lógica de planos está aplicada no frontend e no backend, não só visualmente.

| Plano | Recursos liberados |
|---|---|
| Grátis | Farm básico |
| Basic | Reinício automático + Parada automática |
| Plus | Aceitar amigos + Farm de cartas |
| Premium | Aparência, título no jogo, mensagem automática e ocultar atividade |
| Ultimate / Vitalício | Tudo liberado, com limites maiores |

Backend (`index.js`):
- `autoRelogin` e `autoStop` exigem nível Basic (`currentLevel >= 1`).
- `autoAcceptFriends`, `cardFarmer` e `resumeAfterCards` exigem nível Plus (`currentLevel >= 2`).
- `customTitleEnabled`, `customAwayEnabled`, `hideRecentActivity`, `personaState` diferente de `online` e `uiMode` diferente de `none` exigem nível Premium (`currentLevel >= 3`).
- `sanitizeGatedSettingsForOwner()` rebaixa automaticamente settings não permitidos quando o plano cai.

Frontend (`public/dashboard.html`):
- `isBasicPlan()`, `isPlusPlan()` e `isPremiumPlan()` controlam os bloqueios.
- Cada cartão mostra selo `Basic`, `Plus` ou `Premium`.
- Campos bloqueados ficam esmaecidos e desabilitados.

Home e API (`/api/plans`) usam `decoratePlanLadderFeatures()`, que:
- renomeia sinônimos antigos para os novos nomes;
- acrescenta benefícios ausentes por plano;
- preserva personalizações feitas no painel admin.

---

## 3. Implementação das novas funções

### Auto Stop
- Meta persistida por conta em `autoStopTargetFarmedMs`.
- Baseada em tempo **farmado**, não em tempo de relógio.
- Ao atingir a meta, o worker para com status `Parado (Auto Stop)` e envia notificação.
- Meta é recalculada quando o usuário muda a quantidade de horas; desligar zera a meta.

### Pausa/retomada ao jogar
- Evento `playingState` do `steam-user`.
- Quando outra sessão abre um jogo, o farm pausa (`Pausado (jogo em uso)`).
- Ao fechar, se o plano permitir reinício automático, volta a farmar.

### Aparência Steam
- `setPersona()` recebe `Online`, `Away` ou `Invisible`.
- `setUIMode()` recebe `None`, `BigPicture`, `Mobile` ou `Web`.
- Compatibilidade mantida com `appearOffline` legado.

### Ocultar atividade recente
- Segue a abordagem pública descrita pelo FreeHourBoost: ocupa os três slots de atividade recente com jogos farmados.
- Não mexe nas configurações de privacidade da Steam.
- Fecha três jogos reais usando biblioteca própria e, se necessário, jogos gratuitos populares.

### Card Farmer
- Usa o evento `webSession` do `steam-user` para obter cookies **somente em memória**.
- Lê a página de insígnias com `l=english` para manter o parser estável.
- Procura até 10 páginas de `badge_row`.
- Encontra `appid` e `N card drops remaining`; ignora `No card drops remaining`.
- Farma até 32 jogos ao mesmo tempo.
- Revalida a cada 15 minutos.
- Se não houver drops e `resumeAfterCards` estiver desligado, para com `Parado (Cartas concluídas)`.
- Se `resumeAfterCards` estiver ligado, volta aos jogos selecionados.

---

## 4. Multi-idioma (pt-BR e English)

- Novo arquivo: `public/i18n.js`.
- Idioma inicial: pt-BR por padrão.
- Detecção por país: `/api/user-info` agora devolve `country`, e o frontend chama `window.STF_I18N.setCountry(data.country)`.
- Seletor manual na barra lateral com `id="languageSelect"`.
- Preferência manual é salva em `localStorage` (`stf.locale`).
- Evento `stf:languagechange` re-renderiza status e info do usuário.
- Estado da conta traduzido: `Rodando`, `Parado`, `Auto-Recuperando...`, `Pausado (jogo em uso)`, `Parado (Auto Stop)`, `Parado (Cartas concluídas)` etc.
- CSS do modal e do seletor adicionado em `public/style.css`.

---

## 5. Segurança e privacidade

- Senha continua proibida: o fluxo novo guarda apenas refresh token cifrado.
- Cookies do Card Farmer nunca são persistidos, logados ou retornados pela API.
- `webCookies` é zerado em `cleanupAccount()`.
- Card Farmer usa a própria sessão autenticada da conta; não há acesso cruzado entre usuários.
- Configurações continuam filtradas por `ownerUserID`.
- Nenhum endpoint novo expõe cookies, tokens ou shared secret.

---

## 6. Testes adicionados

`test/steam-features.test.js`
- parser de insígnias com drops restantes e concluídos;
- parser tolerante a HTML vazio/malformado;
- ocultar atividade preenchendo 3 jogos;
- Card Farmer usando drops primeiro;
- persona e UI mode;
- cálculo e disparo do Auto Stop.

`test/settings-plans.test.js`
- Grátis não libera reinício automático, auto stop ou aparência;
- Basic libera reinício automático e auto stop;
- Plus libera amigos automáticos e Farm de cartas;
- Premium libera aparência e ocultar atividade;
- escada de benefícios renomeia sinônimos e preserva personalizações.

Resultado final: **85 testes, 0 falhas**.

---

## 7. O que ainda precisa de teste real

- Testar uma conta Steam real com Card Farmer ligado para confirmar parsing das insígnias.
- Testar Auto Stop com valor pequeno (ex.: 0,1 h) em conta real.
- Testar troca de idioma no painel em pt-BR e English.
- Testar pausa ao abrir um jogo em outro cliente Steam.

---

## 8. Deploy

Nada foi feito em produção.  
Tudo está apenas na branch `feat/steam-qr-login`, commit `a66fad5`.  
A `Main` continua intacta.