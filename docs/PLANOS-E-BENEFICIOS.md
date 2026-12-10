# Planos e Benefícios — matriz fiel ao código

**Branch:** `feat/steam-qr-login`  
**Atualizado em:** 2026-12-10  
**Regra:** estes benefícios saem de `PLAN_BENEFIT_LADDER` e são os mesmos usados na home, na API `/plans` e nos gates reais de `/api/save-settings`.

---

## Benefícios base (todos os planos)

- Boost de horas na nuvem 24/7.
- Conexão da conta Steam por **QR Code**, login e **2FA**.
- **Token de sessão criptografado**; a senha não é guardada no novo fluxo.
- **Retomada automática após reinício do servidor** para contas marcadas como ativas.
- Painel para adicionar jogos, iniciar/parar e acompanhar status.

Observação importante: a Steam conta no máximo **32 jogos** como “em uso” ao mesmo tempo. Por isso nenhum plano anuncia 33 jogos.

---

## Grátis

**Limites:** 1 conta Steam · 1 jogo por vez · 50 horas renováveis

**Benefícios:**

- 50 horas renováveis
- 1 conta Steam
- 1 jogo por vez
- Conexão por QR Code, login e 2FA
- Token de sessão criptografado
- Retomada automática após reinício do servidor

**Não inclui:** pausa/retomada ao fechar jogo, Auto Stop, Aceitar amigos, Card Farmer, aparência, título no jogo, mensagem automática ou ocultar atividade.

---

## Basic

**Limites:** 30 dias · 2 contas Steam · 6 jogos simultâneos

**Benefícios:**

- Tudo do plano Grátis
- 30 dias de acesso
- 2 contas Steam
- 6 jogos simultâneos
- Pausa ao jogar e retoma quando você fechar o jogo
- Parada automática após X horas farmadas

---

## Plus

**Limites:** 30 dias · 4 contas Steam · 12 jogos simultâneos

**Benefícios:**

- Tudo do plano Basic
- 30 dias de acesso
- 4 contas Steam
- 12 jogos simultâneos
- Aceitar amigos automaticamente
- Farm de cartas com até 32 jogos
- Retomar farm normal quando as cartas acabarem

---

## Premium

**Limites:** 30 dias · 6 contas Steam · 24 jogos simultâneos

**Benefícios:**

- Tudo do plano Plus
- 30 dias de acesso
- 6 contas Steam
- 24 jogos simultâneos
- Título personalizado no jogo
- Mensagem automática de ausência
- Status da Steam: Online, Ausente ou Invisível
- Modo Steam: Normal, Big Picture, Celular ou Web
- Ocultar atividade recente (preenche os 3 últimos jogos)

---

## Ultimate

**Limites:** 30 dias · 10 contas Steam · 32 jogos simultâneos

**Benefícios:**

- Tudo do plano Premium
- 30 dias de acesso
- 10 contas Steam
- 32 jogos simultâneos (máximo da Steam)

---

## Vitalício

**Limites:** acesso vitalício · 10 contas Steam · 32 jogos simultâneos

**Benefícios:**

- Tudo do plano Premium
- Acesso vitalício
- 10 contas Steam
- 32 jogos simultâneos (máximo da Steam)

---

## Planos promocionais

| Plano | Nível de benefícios | Limites |
|---|---|---|
| Halloween | Tudo do Premium | 45 dias · 8 contas · 32 jogos |
| Natal | Tudo do Premium | 365 dias · 10 contas · 32 jogos |
| Ano Novo | Tudo do Premium | 30 dias · 10 contas · 32 jogos |

---

## Personalizado

**Nível de benefícios:** Basic

**Limites:** configuráveis no checkout.

**Benefícios:**

- Duração configurável
- Contas configuráveis
- Jogos configuráveis
- Tudo do plano Basic

---

## Como isso fica fiel ao código

| Recurso | Plano que libera |
|---|---|
| QR Code, login e 2FA | Todos |
| Token criptografado | Todos |
| Retomada após reinício do servidor | Todos |
| Pausa/retomada ao fechar jogo (`autoRelogin`) | Basic ou superior |
| Parada automática (`autoStop`) | Basic ou superior |
| Aceitar amigos (`autoAcceptFriends`) | Plus ou superior |
| Farm de cartas (`cardFarmer`) | Plus ou superior |
| Retomar farm após cartas (`resumeAfterCards`) | Plus ou superior |
| Título no jogo (`customInGameTitle`) | Premium ou superior |
| Mensagem automática (`customAwayMessage`) | Premium ou superior |
| Status/modo Steam (`personaState`, `uiMode`) | Premium ou superior |
| Ocultar atividade recente (`hideRecentActivity`) | Premium ou superior |

---

## Home em dois idiomas

A página inicial agora funciona em **pt-BR** e **English**.

- Idioma inicial detectado pelo país da conexão (GeoIP).
- Brasil → pt-BR.
- Fora do Brasil → English.
| Forma de sobrescrever | Como |
|---|---|
| Query | `/?lang=pt-BR` ou `/?lang=en` |
| Cookie | `stf.locale=pt-BR` ou `stf.locale=en` |
| Seletor na home | dropdown “Idioma” no menu |

Ao trocar o idioma, a preferência é salva e a home recarrega já servida no idioma correto.