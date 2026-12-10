# Planos e Benefícios — regra fiel ao código

**Branch:** `feat/steam-qr-login`
**Atualizado em:** 2026-12-10

Este documento descreve como a lista de benefícios é montada hoje. A regra central:

> **Duração, contas e jogos vêm SEMPRE do documento do plano no banco** (`days`, `accounts`, `games`).
> **Os recursos vêm do nível de gates** (`PLAN_LEVELS` / campo `level` do plano).
> Nada é fixo no HTML. Nome do plano também vem do banco.

---

## Por que isso importa

Antes a lista de benefícios era um texto fixo por plano. Isso gerava três erros:

1. plano sazonal com dias personalizados aparecia com os dias “padrão”;
2. linha duplicada de duração/contas/jogos (a antiga + a nova);
3. plano criado no painel admin (ex.: o de R$ 480) perdia o nome ou caía em “Basic”.

Agora só existe uma fonte: o documento do plano.

---

## Como a lista é montada

Para planos conhecidos (`free`, `basic`, `plus`, `premium`, `ultimate`, `lifetime`, `halloween`, `christmas`, `newyear`, `custom`):

1. **Duração** — `days > 0` → “X dias de acesso”; `days = 0` e `price > 0` → “Acesso vitalício”; `days = 0` e `price = 0` → “50 horas grátis, renováveis 1x por semana”.
2. **Contas** — “X conta(s) Steam” a partir de `accounts`.
3. **Jogos** — “1 jogo por vez” quando `games = 1`; senão “X jogos simultâneos”, com “(máximo da Steam)” em 32.
4. **Recursos do nível** — soma dos níveis 0 até o nível do plano:
   - nível 0: QR Code/login/2FA, token criptografado, retomada após reinício do servidor;
   - nível 1: pausa ao jogar/retoma ao fechar, Auto Stop;
   - nível 2: aceitar amigos automático, Card Farmer, retomar farm quando as cartas acabam;
   - nível 3: título no jogo, mensagem de ausência, status Steam, modo Steam, ocultar atividade recente.
5. **Extras do admin** — linhas escritas manualmente no painel são preservadas no fim.
6. **Linhas numéricas antigas do banco são descartadas** para não duplicar.

Plano `custom` mostra “Duração/Contas/Jogos configuráveis”.

---

## Níveis atuais

| Plano | Nível | Duração | Contas | Jogos |
|---|---|---|---|---|
| Gratuito | 0 | 50h renováveis (1x/semana) | 1 | 1 |
| Basic | 1 | conforme `days` do plano (padrão 30) | 2 | 6 |
| Plus | 2 | idem (padrão 30) | 4 | 12 |
| Premium | 3 | idem (padrão 30) | 6 | 24 |
| Ultimate | 4 | idem (padrão 30) | 10 | 32 |
| Vitalício | 5 | `days = 0` e preço > 0 → vitalício | 10 | 32 |
| Halloween | 3 | conforme `days` (padrão 45) | 8 | 32 |
| Natal | 4 | conforme `days` (padrão 365) | 10 | 32 |
| Ano Novo | 4 | conforme `days` (padrão 30) | 10 | 32 |
| Personalizado | 1 | configurável | configurável | configurável |

**Importante:** os dias de Natal, Ano Novo e Halloween são editáveis no admin e a home passa a mostrar exatamente o valor salvo. Nenhum dia é forçado pelo código.

---

## Planos criados no painel admin (ex.: R$ 480)

O plano mais caro da loja foi criado pelo admin, então o ID dele não está no mapa interno. Duas consequências:

- **Nome e benefícios do banco são preservados** — nada é renomeado nem regravado.
- O nível de benefícios precisa ser informado, senão os usuários ficam no nível 0 e o cartão mostra apenas os benefícios cadastrados no banco (sem destaques de nível).

No modal **Gestão de Planos → Nível de Benefícios (0-5)** escolha o nível correto.
Ao salvar, o backend grava `level` no documento do plano e o cache passa a usar esse nível para:

- montar a lista de benefícios;
- liberar/bloquear os recursos em `/api/save-settings` e no worker.

Se um plano ficar sem nível, o servidor registra um aviso no log:

```text
[PLANS] Plano "xxx" (Nome) não tem nível definido; defina 0-5 no painel admin...
```

---

## Cartão da home (anti-poluição)

A lista completa continua existindo, mas não é despejada de uma vez. Cada cartão mostra:

1. **Linha de apoio** por nível (ex.: “Cartas e amigos no automático”).
2. **3 chips** com os dados reais do plano: duração, contas e jogos.
3. **Até 4 destaques** — os recursos mais fortes do nível.
4. **“Ver todos os recursos”** (`<details>`): o restante da lista, incluindo extras do admin. Nada é removido do HTML, então o conteúdo segue rastreável.
5. **CTA** com o preço e o link de checkout do plano.

O cartão é renderizado pelo mesmo módulo no servidor e no navegador: `public/plan-card.js`.
O SSR usa `renderPlanCardSsr`; `/api/plans` devolve `benefitLevel` para o cliente montar exatamente o mesmo cartão.
As linhas numéricas do plano não se repetem dentro do “ver todos”, porque os chips já as mostram.

Plano criado no admin **sem nível definido** (`benefitLevel = null`) não inventa recursos de nível: o cartão usa como destaques os primeiros benefícios reais gravados no banco (ou o conjunto básico, se não houver nenhum).

O CSS dos cartões vive em `public/style.css` (seção 12), com classes `plan-*` próprias — não depende de classes Tailwind geradas sob demanda.

### Dados estruturados

- `<!--PLANS_JSONLD-->` é substituído em `GET /` por um `ItemList` de `Product`/`Offer` gerado a partir do banco (nome, preço e moeda reais).
- Se o banco falhar e o HTML estático for servido, o placeholder fica apenas como comentário HTML (sem schema inválido).
- O `Service` estático não repete mais `AggregateOffer` fixo, para não conflitar com os preços reais.

---

## Correspondência recurso → plano

| Recurso | Campo | Nível mínimo |
|---|---|---|
| Pausa ao jogar / retoma | `autoRelogin` | 1 |
| Auto Stop | `autoStop` | 1 |
| Aceitar amigos automático | `autoAcceptFriends` | 2 |
| Card Farmer | `cardFarmer` | 2 |
| Retomar farm após cartas | `resumeAfterCards` | 2 |
| Título no jogo | `customInGameTitle` / `customTitleEnabled` | 3 |
| Mensagem de ausência | `customAwayMessage` / `customAwayEnabled` | 3 |
| Status Steam | `personaState` | 3 |
| Modo Steam | `uiMode` | 3 |
| Ocultar atividade recente | `hideRecentActivity` | 3 |
| Invisível (legado) | `appearOffline` | 3 |

---

## Home em dois idiomas

- Idioma inicial por GeoIP: Brasil → `pt-BR`; fora → `en`.
- Sobrescrita: `?lang=pt-BR`, `?lang=en`, cookie `stf.locale` ou seletor no menu.
- Cartões de plano são renderizados no servidor já no idioma detectado.
- **Nome do plano:** o banco manda. Só é traduzido quando ainda é o nome padrão (ex.: `Natal` → `Christmas`). Se o admin renomeou, o nome é exibido como está nos dois idiomas.
- Benefícios: versão `pt` e `en` geradas do mesmo plano; extras escritos pelo admin aparecem nos dois idiomas no idioma original.

---

## Verificação

```bash
node test/check-inline-js.js
node --test test/*.test.js
```

Cobertura específica em `test/settings-plans.test.js`:

- plano sazonal com dias/contas/jogos próprios não é sobrescrito;
- nenhuma linha numérica antiga é duplicada;
- plano criado no admin mantém nome e benefícios;
- ao definir `level`, os recursos corretos aparecem.
