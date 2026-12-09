# Recuperação automática após queda e reboot

**Branch:** `feat/steam-qr-login`
**Problema relatado:** após reinício da VPS, a conta ficou em `Auto-Recuperando...` e não voltou a farmar sozinha.

## Diagnóstico

O watchdog fazia apenas:

```js
const pass = decrypt(acc.encryptedPassword);
if (pass) startWorkerForAccount({ ...acc, password: pass });
```

Uma conta conectada pelo novo fluxo guarda somente `refreshToken`, portanto `pass` era vazio. O watchdog marcava `Auto-Recuperando...`, não iniciava nenhum worker e repetia o mesmo estado.

Também havia dois pontos relacionados:

- o boot só retomava contas com `settings.autoRelogin`, sem persistir o estado `running/stopped` que existia antes da queda;
- `autoRelogin: false` era passado a `logOn()`, embora essa opção pertença ao construtor de `SteamUser`.

## Referência analisada

No JavaScript público do FreeHourBoost, o painel usa Socket.IO com reconexão automática e recebe eventos do servidor. Há uma ação `queued_restart` (“Queued to restart automatically shortly”), evidenciando retomada enfileirada no backend, não dependência da página aberta. O backend interno deles não é público; foi replicado o comportamento observável, não copiado código proprietário.

## Implementação

1. **`desiredState` persistente** — ao iniciar, a conta é marcada como `running`; ao parar manualmente, como `stopped`. Documentos antigos continuam usando `autoRelogin` como fallback.
2. **Autostart após reboot** — `loadAccountsIntoMemory()` retoma contas com `desiredState: running`, com intervalo de 15 s entre elas.
3. **Credencial resolvida em um só lugar** — `resolveAccountCredentials()` prioriza refresh token e usa senha somente como fallback legado.
4. **Watchdog corrigido** — chama o mesmo worker para token ou senha; se não houver credencial, marca `Reconectar conta` em vez de deixar `Auto-Recuperando...` para sempre.
5. **Refresh token do `steam-user` persistido** — o evento `refreshToken` salva o token cifrado e remove a senha antiga. Assim, após um único login manual com Guard, os próximos restarts usam token.
6. **Renovação habilitada** — `renewRefreshTokens: true`; o evento também persiste tokens renovados.
7. **Uma coordenação de reconexão** — `autoRelogin: false` agora está no construtor, deixando nosso handler/watchdog coordenar as tentativas sem competir com a reconexão interna da biblioteca.
8. **Start e bulk-start unificados** — ambos aceitam token; bulk-stop e stop gravam `desiredState: stopped`.

## Verificação

- `node --check index.js` — OK
- `node test/check-inline-js.js` — OK
- `node --test test/*.test.js` — **73/73 passando**
- Novo `test/recovery.test.js` cobre:
  - prioridade do refresh token;
  - precedência de `desiredState`;
  - conta QR sem senha sendo recuperada com `{ refreshToken }`;
  - ausência de credenciais saindo do estado `Auto-Recuperando...`;
  - migração de login antigo para token e remoção da senha;
  - gravação de `running/stopped` no banco.

## Observações para o teste em produção

- A correção não altera a `Main` nem faz deploy sozinha.
- Contas antigas sem `desiredState` continuam dependendo de `autoRelogin` na primeira carga. Depois do próximo start com esta versão, o estado passa a ser persistido.
- Se a conta estiver atualmente em `Auto-Recuperando...`, o próximo ciclo do watchdog (até 4 minutos neste cenário) deve tentar o token. Se o token tiver sido revogado pela Steam, o status correto será `Reconectar conta`; nesse caso é necessário conectar novamente pelo modal.
- O teste definitivo é: iniciar o farm, reiniciar o processo/VPS e confirmar que a conta volta para `Rodando` sem senha nem Guard. Não é necessário derrubar a produção para validar a lógica local; os testes usam stubs e não fazem conexão com a Steam.
