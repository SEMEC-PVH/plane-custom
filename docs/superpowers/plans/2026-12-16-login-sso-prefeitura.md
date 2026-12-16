# Login pela conta da Prefeitura (SSO/Keycloak) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Botão "Entrar com a conta da Prefeitura" no login do Plane, que autentica no Keycloak (realm `servidor`) e cai na conta do Plane com o mesmo e-mail; mais um comando para trocar o e-mail das 4 contas de estagiário.

**Architecture:** Provedor OIDC no app Django `plane.semec` (pasta `sso/`), herdando o `OauthAdapter` do Plane, no molde do login pelo Gitea; rotas próprias em `/auth/keycloak/`. O web ganha a opção no hook de extensão `useExtendedOAuthConfig`. Nos arquivos do Plane, só pontos de encaixe marcados `SEMEC`.

**Tech Stack:** Django/DRF (Python), `requests`, pytest + pytest-mock; React (React Router + Vite), `@plane/i18n`.

**Spec:** `docs/superpowers/specs/2026-12-16-login-sso-prefeitura-design.md`

## Global Constraints

- Commits pequenos, na branch `semec`, com prefixo `semec:`. Sem nenhuma atribuição a IA (nada de `Co-Authored-By`).
- Código novo fica em `apps/api/plane/semec/` e em arquivos web marcados `SEMEC`; em arquivo do Plane, só a linha de encaixe com comentário `# SEMEC` / `// SEMEC`.
- Variáveis de ambiente, nomes exatos: `SEMEC_KEYCLOAK_ISSUER`, `SEMEC_KEYCLOAK_CLIENT_ID`, `SEMEC_KEYCLOAK_CLIENT_SECRET`. O login só fica ligado com as três preenchidas. Lidas de `os.environ` (não da configuração de instância do god-mode).
- Emissor de produção: `https://sso.portovelho.ro.gov.br/realms/servidor`. Escopos: `openid email profile`. PKCE `S256`.
- Rotas: `/auth/keycloak/` (início) e `/auth/keycloak/callback/` (retorno). O `redirect_uri` é montado a partir de `base_host(request, is_app=True)` (vem de `WEB_URL`), nunca de `request.is_secure()`: atrás do proxy da SMTI o pedido chega em HTTP.
- Só aceita login se o `userinfo` trouxer `email_verified` igual a `True` (booleano). Caso contrário: `OAUTH_PROVIDER_UNVERIFIED_EMAIL` (5124).
- Não gravar CPF, matrícula nem outro campo do Keycloak além de `sub` (vira `provider_account_id`), e-mail, `given_name` e `family_name`.
- Nenhuma chamada externa além do Keycloak (regra de sigilo do fork).
- O mapa Gmail → e-mail da Prefeitura das 4 contas não entra no repositório (nem em teste, nem em doc).
- Traduções: siga a skill `translate` antes de mexer em `packages/i18n/src/locales/*/semec.json`.
- Testes da API: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec`.
- No Windows, se o pre-commit barrar arquivo do Plane por aviso antigo de lint: `pnpm exec oxfmt` e `pnpm exec oxlint --deny-warnings` só nos arquivos alterados, e commit com `--no-verify`.

## Review Focus

1. E-mail do Keycloak com maiúsculas (`Rafael.Peixoto@Portovelho.ro.gov.br`) tem de cair na conta migrada em minúsculas. → teste `test_login_email_maiusculo_cai_na_conta_existente` (Task 2).
2. `email_verified` ausente, `false` ou a string `"true"` tem de recusar o login, sem criar conta. → testes `test_userinfo_sem_email_verificado_recusa` parametrizado (Task 1).
3. Retorno com `state` errado ou sem o `code_verifier` na sessão (sessão expirada, aba duplicada) volta para a tela de login com erro, sem 500. → `test_callback_state_invalido_volta_com_erro` e `test_callback_sem_verifier_volta_com_erro` (Task 2).
4. Keycloak fora do ar (discovery ou token falhando) volta para a tela de login com erro, sem 500. → `test_inicio_com_discovery_fora_do_ar_volta_com_erro` (Task 2).
5. Comando de troca com e-mail novo já em uso (por exemplo, conta vazia criada por um login pelo SSO antes da migração) recusa com mensagem clara e não altera nada. → `test_recusa_email_novo_em_uso` (Task 3).

---

### Task 1: Configuração, discovery e provedor Keycloak

**Files:**

- Create: `apps/api/plane/semec/sso/__init__.py` (vazio, com cabeçalho de licença)
- Create: `apps/api/plane/semec/sso/config.py`
- Create: `apps/api/plane/semec/sso/provider.py`
- Test: `apps/api/plane/tests/semec/test_sso_provider.py`

**Interfaces:**

- Produces:
  - `config.KeycloakConfig` (dataclass frozen): `issuer: str`, `client_id: str`, `client_secret: str`.
  - `config.ler_config() -> KeycloakConfig | None` — `None` se faltar alguma das três variáveis; tira `/` do fim do `issuer`.
  - `config.keycloak_configurado() -> bool`.
  - `config.descobrir(issuer: str) -> dict` — GET `{issuer}/.well-known/openid-configuration` (timeout 10 s), exige que o campo `issuer` da resposta seja igual ao configurado e que existam `authorization_endpoint`, `token_endpoint`, `userinfo_endpoint`; guarda no cache do Django com a chave `semec:keycloak:discovery:{issuer}` por 3600 s. Qualquer falha levanta `AuthenticationException` com `OAUTH_NOT_CONFIGURED`.
  - `provider.gerar_pkce() -> tuple[str, str]` — `(code_verifier, code_challenge)`; verifier com `secrets.token_urlsafe(64)`, challenge = base64url sem `=` do SHA-256 do verifier.
  - `provider.KeycloakOAuthProvider(OauthAdapter)` com `provider = "keycloak"`, `scope = "openid email profile"`, construtor `(request, code=None, state=None, code_challenge=None, code_verifier=None, callback=None)`. Sem configuração: `AuthenticationException(OAUTH_NOT_CONFIGURED)`. `authentication_error_code()` devolve `"OAUTH_NOT_CONFIGURED"`. `redirect_uri = base_host(request=request, is_app=True).rstrip("/") + "/auth/keycloak/callback/"`. A `auth_url` leva `client_id`, `scope`, `redirect_uri`, `response_type=code`, `state`, `code_challenge`, `code_challenge_method=S256`.

- [ ] **Step 1: Escrever os testes que falham** (usar `monkeypatch.setenv` para as três variáveis, `settings.WEB_URL = "https://plane-semec.portovelho.ro.gov.br"`, `cache.clear()` num fixture, `mocker.patch("plane.semec.sso.config.requests.get")` para o discovery e `mocker.patch("plane.authentication.adapter.oauth.requests.post"/".get")` para token e userinfo):
  - `test_ler_config_sem_variaveis_devolve_none` — sem uma das três: `ler_config() is None` e `keycloak_configurado() is False`.
  - `test_descobrir_recusa_issuer_diferente` — resposta com `issuer` de outro realm levanta `AuthenticationException` com `error_code == 5104`.
  - `test_descobrir_usa_cache` — duas chamadas, um único GET.
  - `test_auth_url_tem_pkce_e_redirect_https` — com request HTTP (`RequestFactory().get(...)`), a `auth_url` contém `code_challenge_method=S256`, o `code_challenge` passado e `redirect_uri=https%3A%2F%2Fplane-semec.portovelho.ro.gov.br%2Fauth%2Fkeycloak%2Fcallback%2F`.
  - `test_gerar_pkce_challenge_confere_com_verifier` — `challenge == base64url(sha256(verifier))` sem `=`; verifier com 43 a 128 caracteres.
  - `test_token_envia_code_verifier` — o POST ao `token_endpoint` leva `grant_type=authorization_code`, `code`, `code_verifier`, `redirect_uri`, `client_id`, `client_secret`.
  - `test_userinfo_sem_email_verificado_recusa`, parametrizado com `email_verified` ausente, `False` e `"true"`: `set_user_data()` levanta `AuthenticationException` com `error_code == 5124`.
  - `test_userinfo_monta_dados_do_usuario` — com `{"sub": "abc", "email": "a@portovelho.ro.gov.br", "email_verified": True, "given_name": "Ana", "family_name": "Souza"}`: `user_data["email"] == "a@portovelho.ro.gov.br"`, `user_data["user"]["provider_id"] == "abc"`, `first_name == "Ana"`, `last_name == "Souza"`, `is_password_autoset is True`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec/test_sso_provider.py -v`
Expected: FAIL (`ModuleNotFoundError: plane.semec.sso`).

- [ ] **Step 3: Implementar `config.py` e `provider.py` conforme as Interfaces**

`set_token_data` e `set_user_data` seguem o molde de `apps/api/plane/authentication/provider/oauth/gitea.py`, com o token pedido com `code_verifier` e o e-mail lido direto do `userinfo` (sem a busca de e-mails do Gitea).

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo comando do Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/plane/semec/sso apps/api/plane/tests/semec/test_sso_provider.py
git commit -m "semec: provedor de login pelo Keycloak da Prefeitura"
```

### Task 2: Rotas de início e retorno, e aviso ao web

**Files:**

- Create: `apps/api/plane/semec/sso/views.py`
- Create: `apps/api/plane/semec/auth_urls.py`
- Modify: `apps/api/plane/urls.py` (uma linha, depois de `path("auth/", include("plane.authentication.urls"))`: `path("auth/", include("plane.semec.auth_urls")),  # SEMEC`)
- Modify: `apps/api/plane/license/api/views/instance.py` (junto de `data["is_gitea_enabled"]`: `data["is_keycloak_enabled"] = keycloak_configurado()  # SEMEC`, com o import marcado)
- Test: `apps/api/plane/tests/semec/test_sso_views.py`

**Interfaces:**

- Consumes: `ler_config`, `keycloak_configurado`, `descobrir`, `gerar_pkce`, `KeycloakOAuthProvider` (Task 1).
- Produces:
  - `KeycloakInitiateEndpoint(View)` (nome de rota `semec-keycloak-initiate`) e `KeycloakCallbackEndpoint(View)` (nome `semec-keycloak-callback`), com o mesmo comportamento de `GiteaOauthInitiateEndpoint` / `GiteaCallbackEndpoint` (`apps/api/plane/authentication/views/app/gitea.py`), mais: o início gera o PKCE e guarda o verifier na sessão em `semec_keycloak_verifier`; o retorno exige o verifier na sessão, apaga-o depois de usar e passa-o ao provedor. Erro de state, code ou verifier: `OAUTH_NOT_CONFIGURED`.
  - Campo `is_keycloak_enabled: bool` em `GET /api/instances/` → `config`.

- [ ] **Step 1: Escrever os testes que falham** (fixture `setup_instance` igual ao de `apps/api/plane/tests/contract/app/test_authentication.py`; `django.test.Client`; discovery, token e userinfo mockados como na Task 1; `mocker.patch` em `plane.authentication.utils.user_auth_workflow.post_user_auth_workflow` se precisar):
  - `test_inicio_redireciona_para_keycloak_e_guarda_verifier` — `GET /auth/keycloak/` → 302 para o `authorization_endpoint`; sessão com `state` e `semec_keycloak_verifier`.
  - `test_inicio_sem_configuracao_volta_com_erro` — sem as variáveis: 302 para a raiz do app com `error_code=5104`.
  - `test_inicio_com_discovery_fora_do_ar_volta_com_erro` — GET do discovery levanta `requests.ConnectionError`: 302 com `error_code=5104`, sem 500.
  - `test_callback_state_invalido_volta_com_erro` — `state` diferente do da sessão: 302 com `error_code=5104`.
  - `test_callback_sem_verifier_volta_com_erro` — sessão sem `semec_keycloak_verifier`: 302 com `error_code=5104`.
  - `test_login_cai_na_conta_existente` — usuário `ana@portovelho.ro.gov.br` existe; depois do retorno: usuário autenticado na sessão, nenhum `User` novo, um `Account(provider="keycloak", provider_account_id=<sub>)` ligado a ele.
  - `test_login_email_maiusculo_cai_na_conta_existente` — `userinfo` com `Ana@Portovelho.ro.gov.br`: mesma conta, nenhum `User` novo.
  - `test_login_sem_conta_e_cadastro_fechado_recusa` — `ENABLE_SIGNUP=0` e sem convite: 302 com `error_code=5015` (`SIGNUP_DISABLED`), nenhum `User` criado.
  - `test_instances_informa_keycloak` — `GET /api/instances/` traz `config.is_keycloak_enabled` `True` com as variáveis e `False` sem elas.

- [ ] **Step 2: Rodar e ver falhar**

Run: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec/test_sso_views.py -v`
Expected: FAIL (404 em `/auth/keycloak/`).

- [ ] **Step 3: Implementar views, `auth_urls.py` e as duas linhas de encaixe**

- [ ] **Step 4: Rodar a suíte SEMEC inteira e ver passar**

Run: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec -v`
Expected: PASS (inclusive os testes antigos do painel e do idioma).

- [ ] **Step 5: Commit**

```bash
git add apps/api/plane/semec/sso/views.py apps/api/plane/semec/auth_urls.py apps/api/plane/urls.py apps/api/plane/license/api/views/instance.py apps/api/plane/tests/semec/test_sso_views.py
git commit -m "semec: rotas do login pela conta da Prefeitura"
```

### Task 3: Comando para trocar o e-mail de uma conta

**Files:**

- Create: `apps/api/plane/semec/management/__init__.py`, `apps/api/plane/semec/management/commands/__init__.py`
- Create: `apps/api/plane/semec/management/commands/semec_trocar_email.py`
- Test: `apps/api/plane/tests/semec/test_trocar_email.py`

**Interfaces:**

- Produces: `python manage.py semec_trocar_email <email_atual> <email_novo> [--aplicar]`. Compara e-mails em minúsculas e sem espaços. Sem `--aplicar`, só escreve o que faria e não grava. Com `--aplicar`, grava `email = <novo>` e `is_email_verified = True`. Recusa (levanta `CommandError`, sem gravar) se a conta atual não existir, se o e-mail novo for inválido ou se já pertencer a outra conta.

- [ ] **Step 1: Escrever os testes que falham** (`call_command` e `pytest.raises(CommandError)`; e-mails fictícios `@exemplo.test` e `@portovelho.ro.gov.br`, nunca os reais):
  - `test_sem_aplicar_nao_grava` — e-mail continua o antigo; saída menciona o antigo e o novo.
  - `test_aplicar_troca_e_marca_verificado` — e-mail novo gravado, `is_email_verified is True`, mesmo `id`.
  - `test_aplicar_normaliza_maiusculas` — `"  Ana@Portovelho.ro.gov.br "` grava `ana@portovelho.ro.gov.br`.
  - `test_recusa_conta_inexistente`.
  - `test_recusa_email_novo_invalido`.
  - `test_recusa_email_novo_em_uso` — outro `User` com o e-mail novo: `CommandError` e nenhuma das duas contas muda.

- [ ] **Step 2: Rodar e ver falhar**

Run: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec/test_trocar_email.py -v`
Expected: FAIL (`Unknown command: 'semec_trocar_email'`).

- [ ] **Step 3: Implementar o comando**

- [ ] **Step 4: Rodar e ver passar** (mesmo comando). Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/plane/semec/management apps/api/plane/tests/semec/test_trocar_email.py
git commit -m "semec: comando para trocar o e-mail de uma conta"
```

### Task 4: Botão no login do web

**Files:**

- Modify: `packages/types/src/instance/base.ts` (depois de `is_gitea_enabled`: `is_keycloak_enabled?: boolean; // SEMEC`)
- Modify: `apps/web/core/hooks/oauth/extended.tsx` (arquivo de extensão do CE; vira a opção da SEMEC)
- Modify: `apps/web/helpers/authentication.helper.tsx` (código `OAUTH_PROVIDER_UNVERIFIED_EMAIL = "5124"` no enum, mensagem e lista de banner, cada linha com `// SEMEC`)
- Modify: `packages/i18n/src/locales/*/semec.json` (chave `semec.auth.sso_button`)

**Interfaces:**

- Consumes: `config.is_keycloak_enabled` de `GET /api/instances/` (Task 2); rota `/auth/keycloak/` (Task 2).
- Produces: `useExtendedOAuthConfig(_oauthActionText)` devolve `isOAuthEnabled = !!config?.is_keycloak_enabled` e uma opção `{ id: "keycloak", text: t("semec.auth.sso_button"), icon: <SemecEmblem> de 18 px (de `@plane/propel/icons`), onClick: window.location.assign(`${API_BASE_URL}/auth/keycloak/`+`?next_path=` quando houver), enabled: config?.is_keycloak_enabled }`, no mesmo molde das opções de `core.tsx`.

- [ ] **Step 1: Textos.** Seguindo a skill `translate`: `pt-BR` = `"Entrar com a conta da Prefeitura"`, `en` = `"Sign in with the City Hall account"`, demais idiomas conforme a skill. Mensagem do 5124 no helper (o helper é todo em inglês): título `E-mail not verified`, mensagem `Your e-mail is not verified in the City Hall login. Please contact your administrator.`

- [ ] **Step 2: Implementar tipo, hook e helper**

- [ ] **Step 3: Checar tipos, lint e formato**

Run: `pnpm --filter web check:types` e `pnpm exec oxlint --deny-warnings apps/web/core/hooks/oauth/extended.tsx apps/web/helpers/authentication.helper.tsx packages/types/src/instance/base.ts` e `pnpm exec oxfmt --check` nos mesmos arquivos e nos `semec.json`.
Expected: sem erros.

- [ ] **Step 4: Commit**

```bash
git add packages/types/src/instance/base.ts apps/web/core/hooks/oauth/extended.tsx apps/web/helpers/authentication.helper.tsx packages/i18n/src/locales
git commit -m "semec: botão de login pela conta da Prefeitura"
```

### Task 5: Stack, documentação e teste de ponta a ponta local

**Files:**

- Modify: `deployments/semec/docker-compose.yml` (no bloco `x-app-env`, com comentário `# SEMEC: login pela conta da Prefeitura`: `SEMEC_KEYCLOAK_ISSUER: ${SEMEC_KEYCLOAK_ISSUER:-}`, `SEMEC_KEYCLOAK_CLIENT_ID: ${SEMEC_KEYCLOAK_CLIENT_ID:-}`, `SEMEC_KEYCLOAK_CLIENT_SECRET: ${SEMEC_KEYCLOAK_CLIENT_SECRET:-}`)
- Modify: `CLAUDE.md` (seção "Customizações feitas": item do login pela conta da Prefeitura, com o caminho do desenho, as três variáveis e as imagens a gerar `plane-backend` e `plane-frontend`)

- [ ] **Step 1: Editar o compose e o `CLAUDE.md`**

- [ ] **Step 2: Conferir o compose**

Run: `docker compose -f deployments/semec/docker-compose.yml config --quiet`
Expected: sem erro.

- [ ] **Step 3: Commit**

```bash
git add deployments/semec/docker-compose.yml CLAUDE.md
git commit -m "semec: variáveis do login pela conta da Prefeitura na stack"
```

- [ ] **Step 4: Ponta a ponta local (só depois que a equipe do SSO criar o client `plane-semec` com o redirect de `localhost:8080`)**

Montar as imagens pelo procedimento do `CLAUDE.md` (`git -c core.autocrlf=false archive ... | docker build ...`), subir `deployments/semec` com `docker compose -p plane-sso-teste`, `WEB_URL=http://localhost:8080` e as três variáveis lidas do Infisical SEMEC (nunca em arquivo). Conferir: `/api/instances/` com `is_keycloak_enabled: true`; o botão aparece na tela de login; entrar com a conta do Pedro cai na conta certa; com `email_verified` falso aparece o aviso do 5124.

### Task 6: No dia de ir ao ar (com o Pedro)

Roteiro do desenho (seção "Migração das 4 contas"), sem código novo:

- [ ] Antes: a equipe do SSO respondeu que o e-mail vem verificado e não é editável pelo usuário (senão, o desenho volta para conversa), e o servidor da SMTI alcança `https://sso.portovelho.ro.gov.br` (por exemplo, `curl` do discovery a partir de um container da stack, feito pelo Pedro).
- [ ] Copiar `deployments/semec/docker-compose.yml` para a branch `stack`; pôr as três variáveis no painel da stack no Portainer; publicar `plane-backend` e `plane-frontend` `v1.4.2-semec` no registry do Gitea; "Pull and redeploy".
- [ ] Pedro entra pelo botão; Vinicius confere o e-mail na conta do Keycloak e entra pelo botão.
- [ ] No container `api`, rodar `python manage.py semec_trocar_email <gmail> <email da Prefeitura>` sem `--aplicar` para as 4 contas, conferir a saída e repetir com `--aplicar`.
- [ ] Na stack da ponte-slack, pôr os 4 pares (e-mail da Prefeitura → Gmail do Slack) no `EMAILS_JSON` e fazer o redeploy.
- [ ] Cada estagiário entra pelo botão e confere as próprias issues.
