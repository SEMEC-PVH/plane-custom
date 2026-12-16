# Login no Plane com a conta da Prefeitura (SSO/Keycloak)

Data: 2026-12-16. Status: rascunho, aguardando aprovação do Pedro.

## Por que

A equipe quer entrar no Plane com o mesmo usuário e senha da Prefeitura que já usa no Portal de
Reuniões, sem senha própria do Plane. Os 4 estagiários entraram no Plane com Gmail, mas todos têm
conta no SSO da Prefeitura. Cada pessoa precisa cair **na mesma conta** que já tem, com as issues e
o histórico, e não numa conta nova.

## Como o Plane é hoje

- O Plane Community v1.4.2 só tem login externo por Google, GitHub, GitLab e Gitea. Login OIDC
  genérico (o caso do Keycloak) é recurso dos planos pagos. Não há outro caminho além de código no
  fork.
- No login externo, o Plane acha a conta **só pelo e-mail** que o provedor devolve
  (`apps/api/plane/authentication/adapter/base.py`, `complete_login_or_signup`). E-mail sem conta
  vira cadastro novo (se o cadastro estiver liberado na instância).
- O SSO é o Keycloak da Prefeitura, realm `servidor`, emissor
  `https://sso.portovelho.ro.gov.br/realms/servidor`. Para os estagiários, ele devolve o e-mail
  `@portovelho.ro.gov.br`, que eles não leem, mas que basta para o login.
- Configuração da instância em 2026-12-16 (`/api/instances/`): cadastro livre desligado
  (`enable_signup: false`), login por e-mail e senha ligado, Google, GitHub, GitLab, Gitea e link
  mágico desligados, SMTP configurado. Os estagiários entram hoje por e-mail e senha.
- A ponte-slack liga a pessoa do Plane à do Slack pelo e-mail, com a exceção `EMAILS_JSON`
  (`{"email-no-plane":"email-no-slack"}`, `integracoes/ponte-slack/src/config.ts`). No Slack, os 4
  estagiários usam o Gmail.

## Objetivo

1. Botão "Entrar com a conta da Prefeitura" na tela de login do Plane (app principal).
2. Quem entra pelo botão cai na conta do Plane que tem o mesmo e-mail que o Keycloak devolve.
3. As 4 contas de estagiário passam a ter o e-mail da Prefeitura, uma vez, no dia em que o login
   entrar no ar.

## Fora do escopo

- Páginas publicadas (`/spaces`) e painel de administração (`/god-mode`): continuam como estão.
- Sair do Keycloak ao sair do Plane: o "Sair" do Plane encerra só a sessão do Plane.
- Sincronizar nome ou foto a cada login.
- Desligar o login por e-mail e senha: fica ligado por enquanto. Se a equipe quiser desligar
  depois, é um botão no `/god-mode`, sem código (decisão minha; o Pedro pode mudar).
- Abrir o cadastro para qualquer servidor: o cadastro livre continua desligado. Servidor sem conta
  no Plane só entra pelo SSO depois de ser convidado para o workspace; o Plane já aceita cadastro de
  e-mail convidado (`__check_signup`), então não há regra nova (decisão minha).

## O que não pode acontecer

- Alguém entrar na conta de outra pessoa trocando o próprio e-mail no Keycloak. Por isso o login só
  aceita e-mail que o Keycloak marque como verificado (`email_verified = true`), como o Portal de
  Reuniões já faz (`reunioes-semec/api/src/auth.ts:283`).
- Estagiário entrar pelo SSO e cair numa conta nova e vazia.
- CPF, matrícula ou outro dado pessoal do Keycloak gravado no Plane.
- Nenhuma chamada a serviço externo além do próprio Keycloak (regra de sigilo do fork).

## Caminhos considerados

- **Escolhido: trocar o e-mail das contas antigas para o da Prefeitura e reconhecer pelo e-mail.**
  É o comportamento normal do Plane para qualquer login externo: sem tabela nova, pouca coisa para
  reaplicar a cada versão. Custo aceito: os e-mails de aviso do próprio Plane passam a ir para a
  caixa da Prefeitura, que os estagiários não leem; os avisos pelo Slack (ponte-slack) continuam,
  desde que o `EMAILS_JSON` da ponte ligue o e-mail novo ao Gmail do Slack (ver "Migração").
- Recusado: manter o Gmail e criar uma tabela `semec_*` ligando a conta do Plane ao usuário do
  Keycloak. Preserva os e-mails de aviso no Gmail, mas põe tabela, migração e lógica a mais dentro
  do login, para um ganho que o Slack já cobre.
- Recusado: identificar a pessoa por CPF ou matrícula. Obrigaria o Plane a guardar dado pessoal, e
  não se sabe se o Keycloak manda esses campos.
- Recusado: o próprio estagiário trocar o e-mail pelo Perfil do Plane. O Plane manda um código para
  o e-mail novo, e eles não leem essa caixa.
- Recusado: apontar o login do Gitea para o Keycloak (os endereços do Gitea são fixos no código) e
  pôr um proxy de autenticação na frente do Plane (o Plane continuaria pedindo o próprio login).

## Como fica

### Backend (app `plane.semec`)

- Provedor `keycloak` no molde de `apps/api/plane/authentication/provider/oauth/gitea.py`, herdando
  `OauthAdapter`. Endereços lidos do discovery do emissor
  (`/.well-known/openid-configuration`): `authorization_endpoint`, `token_endpoint`,
  `userinfo_endpoint`.
- Fluxo Authorization Code com `state` (como o Plane já faz) e PKCE S256. Escopos
  `openid email profile`.
- Dados da pessoa pelo `userinfo` (chamada de servidor a servidor, com o token de acesso):
  `email`, `email_verified`, `given_name`, `family_name`, `sub`. `sub` é o `provider_id` da conta.
  Sem `email` ou com `email_verified` diferente de `true`, o login para com o código de erro que o
  Plane já tem, `OAUTH_PROVIDER_UNVERIFIED_EMAIL`.
- Rotas `auth/keycloak/` (início) e `auth/keycloak/callback/` (retorno), iguais às do Gitea
  (`apps/api/plane/authentication/views/app/gitea.py`).
- Configuração por variáveis de ambiente da stack: `SEMEC_KEYCLOAK_ISSUER`,
  `SEMEC_KEYCLOAK_CLIENT_ID`, `SEMEC_KEYCLOAK_CLIENT_SECRET`. O botão só aparece com as três
  preenchidas. O segredo fica no painel de variáveis da stack no Portainer, nunca no Git.
- O endereço de retorno registrado no Keycloak é
  `https://plane-semec.portovelho.ro.gov.br/auth/keycloak/callback/`. O Plane fica atrás do proxy da
  SMTI em HTTP; o endereço de retorno que o provedor monta tem de sair em `https`.
- Testes em `apps/api/plane/tests/semec`, com o Keycloak simulado.

### Frontend (app `web`)

- Opção "Entrar com a conta da Prefeitura" na lista de logins externos
  (`apps/web/core/hooks/oauth/core.tsx`), com o texto no namespace i18n `semec`. É ela que aparece
  primeiro.
- O web precisa saber se o login está ligado: um campo `is_keycloak_enabled` na configuração da
  instância que o web já lê.

### Migração das 4 contas

- Comando de gerenciamento do Django no app `semec` que troca o e-mail de uma conta: recebe o e-mail
  atual e o novo, recusa se o novo já estiver em uso ou se a conta não existir, e por padrão só
  mostra o que faria (troca de fato com uma opção explícita). Marca o e-mail como verificado.
- O mapa das 4 contas (Gmail → `@portovelho.ro.gov.br`) foi passado pelo Pedro em 2026-12-16 e é
  digitado na hora de rodar o comando; não vai para o repositório.
- Ordem no dia:
  1. Publicar as imagens novas, com as três variáveis `SEMEC_KEYCLOAK_*` na stack.
  2. O Pedro entra pelo botão e confere que caiu na conta dele. O Vinicius confere, na página da
     conta do Keycloak, que o e-mail é o mesmo do Plane (`vinicius.gava@…`) e entra pelo botão.
  3. Rodar o comando para as 4 contas.
  4. Na stack da ponte-slack, pôr no `EMAILS_JSON` os 4 pares (e-mail da Prefeitura → Gmail do
     Slack) e fazer o redeploy, para os avisos e o "Pegar pra mim" continuarem achando os
     estagiários.
  5. Cada estagiário entra pelo botão e confere as próprias issues.

  Antes disso, nada é trocado: com o e-mail trocado e o botão ainda fora do ar, eles teriam de
  digitar o e-mail da Prefeitura com a senha de hoje, o que confunde. No dia, o botão já existe e
  a troca acontece junto.

- A senha atual continua valendo com o e-mail novo (o login por senha segue ligado; todos entram
  hoje por senha, porque o Google está desligado na instância).

### Imagens

`plane-backend` (api, worker, beat-worker, migrator) e `plane-frontend`, tag `v1.4.2-semec`, pelo
procedimento do `CLAUDE.md`.

## Depende da equipe do SSO

Pedido de um client próprio (não reaproveitar o `reunioes-plaud`):

> Por favor, criem um client OpenID Connect confidencial chamado `plane-semec` no realm `servidor`,
> com Client authentication e Standard Flow (Authorization Code) habilitados e PKCE obrigatório com
> método `S256`. Redirect URIs exatos: `https://plane-semec.portovelho.ro.gov.br/auth/keycloak/callback/`
> e, para testes na máquina de desenvolvimento, `http://localhost:8080/auth/keycloak/callback/`.
> Web origin: `https://plane-semec.portovelho.ro.gov.br`. Escopos `openid email profile`.
>
> Duas perguntas: (1) o usuário consegue alterar o próprio e-mail pela página da conta
> (`/realms/servidor/account`)? (2) o e-mail dos usuários do realm vem com `email_verified = true`?
> O Plane só vai aceitar e-mail verificado.

Se a resposta for que o e-mail não vem verificado, o desenho volta para discussão antes de ir ao ar.

Com o redirect de `localhost`, o login real é testado na stack local (`deployments/semec`, proxy na
porta 8080) antes de publicar; os testes automáticos usam o Keycloak simulado (decisão minha).

Conferir também, antes do deploy, se os containers no servidor da SMTI alcançam
`https://sso.portovelho.ro.gov.br` (token e userinfo são chamados de servidor para servidor). Se
não alcançarem, entra um pedido de liberação de rede.

## O que fica com quem constrói

- Onde exatamente pôr o campo `is_keycloak_enabled` (na view de configuração da instância, com
  marca `SEMEC`, ou numa rota própria do `plane.semec`).
- Como garantir o `https` no endereço de retorno atrás do proxy (cabeçalho do proxy ou variável).
- Guardar o `code_verifier` do PKCE na sessão, como o `state`.
- Cache do discovery.
- Ícone do botão (pode reaproveitar o logo da SEMEC de `packages/propel/src/icons/brand/semec/`).
