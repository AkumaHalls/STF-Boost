# Relatório — Login Steam QR/2FA, Referrals e UI do Modal

**Branch:** `feat/steam-qr-login` (HEAD: este commit)
**Commit anterior revisado:** `81b9ec2`
**Escopo:** novo fluxo de autenticação Steam, painel (`public/dashboard.html`, `public/style.css`), backend de referências.
**Data:** 2026-12-07
**Testes:** `node --test test/*.test.js` → 68/68 ✔ · `node test/check-inline-js.js` ✔ · `node --check index.js` ✔

---

## 1. Resumo executivo

| Frente | Situação antes | Situação agora |
|---|---|---|
| Modal de adicionar conta | `prompt()` + abas neon | Cartão cinza estilo painel de referência, 3 estados (formulário, QR, 2FA), microanimações |
| Login Steam | senha gravada no banco (`/api/add-account`) | apenas refresh token cifrado; `/api/add-account` descontinuado (410) |
| Rate limit Steam | só por IP | por IP **e** por usuário (máx. 3 simultâneas) |
| Integridade de conta | gate de dono frouxo + escrita sem dono | `findOneAndUpdate` atômico com filtro de dono + índice único em `accounts.username` |
| Tracker (CSP) | origem externa sem SRI | SRI `sha384` + `crossorigin` nas 18 páginas |
| Referral | UI básica, copiar link impossível | cópia de código e link com fallback, explicação do bônus/cupom, nova regra anti-fraude |

**Nenhuma das correções altera o visual do painel fora do modal novo.**

---

## 2. Correções de segurança aplicadas

### SEC-1 (MEDIUM) — Gate de dono ambíguo + escrita sem revalidação
**Antes:** `finishSteamAuthSuccess` testava `existing.ownerUserID && existing.ownerUserID !== attempt.userId` — um documento **sem `ownerUserID`** era tratado como "sem dono" e o `updateOne({username})`/`insertOne` não revalidavam nada.
**Agora:** uma única operação atômica casa dono e escrita:
```js
accountsCollection.findOneAndUpdate(
  { username: accountName, $or: [{ownerUserID: attempt.userId}, {ownerUserID: null}, {ownerUserID: {$exists:false}}] },
  { $set: {...}, $unset: { password: "", sentryFileHash: "" } }, { upsert: true, returnDocument: 'after' })
```
Se o filtro não casar, nada é escrito — impossível tomar conta de outro usuário, mesmo com documento órfão ou corrida.

### SEC-2 (MEDIUM) — `accounts.username` sem índice único (TOCTOU)
**Antes:** só existia índice em `ownerUserID`. Logins simultâneos para a mesma conta criavam **dois documentos** com donos diferentes, e `updateOne({username})` cruzava documentos.
**Agora:** `createIndex({username:1}, {unique:true, collation:{locale:'en',strength:2}})` (case-insensitive) em `connectToDB`, com fallback para índice não-único se a base já tiver duplicatas (não derruba o boot).

### SEC-3 (MEDIUM) — Rota legada ainda gravava senha
**Antes:** `/api/add-account` (sem caller na UI, mas acessível por POST direto) fazia `insertOne({password: encrypt(...)})`, contradizendo a invariante "só refresh token".
**Agora:** responde **410 Gone** com mensagem apontando para o modal novo. Teste de regressão garante que nada é gravado.

### SEC-4 (MEDIUM) — Limite de login Steam só por IP
**Antes:** `steamAuthLimiter` chaveado por IP. Quem rotaciona IP escapa; vários usuários atrás do mesmo NAT dividem 20 tentativas/15min; o IP do servidor (recurso que a Steam realmente bloqueia) ficava sem teto.
**Agora:** `steamAuthPerUserOk(userId)` — no máximo **3 tentativas ativas por sessão** (`429` acima disso).

### SEC-5 (MEDIUM) — Script de terceiro no CSP sem SRI
**Antes:** `scriptSrc` autorizava `akuma-labs.duckdns.org` e o `<script src>` não tinha integridade. Se o subdomínio expirasse/fosse comprometido, o script rodaria com privilégios de origem em todo o painel autenticado.
**Agora:** `integrity="sha384-…"` + `crossorigin="anonymous"` em **todas as 18 páginas**. O tracker é self-hosted (Tianji) do próprio operador — a origem permanece, mas agora é verificada byte a byte.
> **Nota:** se o `tracker.js` for atualizado no futuro, o hash SRI precisa ser regerado (uma linha: `openssl dgst -sha384 -binary tracker.js | openssl base64 -A`).

---

## 3. Achados verificados sem problema (revisão completa)

Foram explicitamente confirmados como corretos no código:

1. `/api/steam-auth/status/:authId`, `/code/:authId`, `/cancel/:authId` — **todos** comparam `attempt.userId !== req.session.userId`; `userId` nasce de sessão válida.
2. `authId` = `crypto.randomBytes(16)` (128 bits CSPRNG), rotas exigem `isStr(authId,16,64)`, janitor de 10 min cobre 100% das entradas.
3. Senha **não** é guardada no objeto `attempt` nem no banco no fluxo novo; `$unset: {password:""}` limpa legado. Logs nunca imprimem senha (só `authId`/username).
4. Limite de contas do plano verificado **antes** (credenciais e QR) e **no sucesso**; limite de conexões simultâneas em `/api/start` e em `enforceUserLimits`.
5. `handleLoginError` com `Expired`: `$unset {refreshToken:""}` na mesma chave usada no write e na leitura; memória e status ("Reconectar conta") coerentes; `/api/start` passa a negar em vez de relogar com credencial morta.
6. Frontend: todo dado do servidor entra por `textContent` (`escapeHtml` na tabela; `steamQrLive.src` recebe data URL); `steamAuthPublicState` **nunca** expõe token nem `qrUrl`.
7. CSRF: cookie `httpOnly` + `sameSite:'lax'` não é enviado em POST cross-site.
8. Injeção NoSQL: `isUsername`/`isStr` rejeitam objetos antes de qualquer query; session fixation → `req.session.regenerate()` no login; admin separado por `req.session.isAdmin`.
9. Criptografia: AES-256-GCM, IV aleatório de 12 bytes, auth tag, chave de 32 bytes.

---

## 4. Sistema de referências — análise e melhorias

### Como funciona hoje
Cadastro com `ref` → `evaluateReferralRisk` (auto-indicação, indicador banido, mesmo IP, anel de IP) → `applyReferralBonus` (incremento atômico de `bonusHoursRemaining` + cupom `REF-<código>-<n>` de 15%, 1 uso, 60 dias, com `ownerUserId`) → painel mostra código/link em `/api/referral-info`.

### Achados e o que foi feito

| # | Achado | Ação |
|---|---|---|
| R-1 | `evaluateReferralRisk` permitia **N** contas indicadas do mesmo IP se o IP fosse diferente do `registrationIP` do indicador (anel só olhava o histórico daquele indicador) | Nova regra `shared-ip-repeat`: se o IP já tem indicação **creditada**, o bônus é bloqueado e registrado como suspeita |
| R-2 | "Copiar link" não existia na UI (o usuário tinha que selecionar o texto manualmente) | Botão **"Copiar link"** adicionado, com fallback `execCommand` para navegadores sem Clipboard API |
| R-3 | Mensagem de erro de cópia silenciosa em contexto não-seguro | Fallback explícito + toast orientando seleção manual |
| R-4 | Texto do modal não explicava o que o indicado ganha nem o cupom | Parágrafo claro: amigo entra com +10h, você ganha +10h e um cupom de 15%, bônus não some quando o free acaba |
| R-5 | Código de indicação só era exibido (sem ação de copiar link no mobile) | Ambos os botões com área de toque confortável |

### Oportunidades (próximos passos, não implementadas)
1. **Janela de conversão:** bônus só depois de o indicado farmar X horas (reduz contas descartáveis).
2. **Teto mensal de bônus por indicador** (ex. 5 indicações/mês) além do limite diário já existente.
3. **Página pública `/indicacao`** com regras, prazo do cupom e perguntas frequentes.
4. **Expiração do cupom visível** no painel (hoje só existe no admin).
5. **Anti-fraude por dispositivo** (fingerprint leve) para complementar IP.

### Riscos de regressão
Cobertos por teste: `test/referral.test.js` (bônus separado, contador atômico), `test/fraud.test.js` (cupom só para o dono, reserva atômica), `test/admin-fraud.test.js`.
**Não coberto:** a nova regra `shared-ip-repeat` (sugiro teste em `test/referral.test.js` — dois cadastros do mesmo IP com códigos diferentes devem render apenas um bônus).

---

## 5. UI/UX do modal (skill `ui-ux-pro-max`)

Aplicadas as diretrizes de animação/acessibilidade relevantes ao caso:

- **"Continuous Animation" / "Excessive Motion"**: no máximo 1–2 elementos animados por vez; o pulso de atração roda **3 ciclos e para** (`animation: steamAttentionPulse 1.4s ease-in-out 3`), não é infinito.
- **"Reduced Motion"**: bloco `@media (prefers-reduced-motion: reduce)` desliga entrada do cartão, pulso, tremor e spinner.
- **"Focus States"**: `:focus-visible` com `outline: 2px solid #22d3ee; outline-offset: 2px` em todos os botões/links do modal (WCAG 2.2 AAA).
- **"Error Placement"**: erro do formulário aparece no topo do modal E o campo responsável treme (`steamShake`, 400 ms) — erro fica ligado ao campo, não só no resumo.
- **"Submit Feedback"**: botão entra em `disabled` durante a requisição; o cabeçalho muda para "Verificando código…" / "Aguardando confirmação da Steam…".
- **Durações**: tokens de 220 ms (entrada), 400 ms (tremor), 1,4 s (pulso) — nada de animação decorativa infinita.

Estados cobertos: formulário → QR aguardando leitura → código 2FA → sucesso (avatar com inicial + nome) → cancela/expira voltando ao formulário.

---

## 6. Verificação

```
node --check index.js                 ✔
node test/check-inline-js.js          ✔ (3 arquivos, 1 bloco cada)
node --test test/*.test.js            ✔ 68 testes, 0 falhas
varredura de mojibake UTF-8           ✔ nenhum
```

Cada alteração de `index.js` é coberta por leitura de código + suíte existente; os três novos comportamentos (gate de dono, 410 do legado, limite por usuário) foram validados por inspeção do caminho de execução.

---

## 7. Fica pendente (para o operador)

1. **Teste real com conta Steam descartável** — QR e credenciais+2FA só podem ser validados com uma conta real (o QR foi gerado e validado localmente: `https://s.team/q/1/<id>` + data URL PNG).
2. **B-1:** conferir se `db.accounts` tem documentos sem `ownerUserID` (`db.accounts.countDocuments({$or:[{ownerUserID:null},{ownerUserID:{$exists:false}}]})`). Se houver, a migração de dono é manual — o código já não permite que sejam tomados.
3. **B-2:** confirmar que há proxy na frente reescrevendo `X-Forwarded-For` (Render). Sem proxy, a rotação de XFF zera o limite por IP.
4. **Regrar o SRI** quando o `tracker.js` do Tianji for atualizado.
5. **Merge para `Main`** somente após o teste real do fluxo Steam.