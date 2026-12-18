# CLAUDE.md — fork SEMEC do Plane

Leia também o [AGENTS.md](AGENTS.md) (convenções do upstream: comandos, estilo de código, testes) e as skills em `.claude/skills/`. Não altere esses arquivos: eles vêm do upstream.

## Contexto

- Somos a equipe de TI da SEMEC (Secretaria Municipal de Economia de Porto Velho/RO), cerca de 7 pessoas.
- Estamos substituindo o Linear pelo Plane Community Edition, fork de [makeplane/plane](https://github.com/makeplane/plane).
- Hospedagem (no ar em `https://plane-semec.portovelho.ro.gov.br`): servidor da SMTI (TI da prefeitura), via Portainer, versão `v1.4.2`. A stack deriva de `deployments/cli/community/docker-compose.yml`.
- O fork existe para customizações. `web` e o backend (`api`, `worker`, `beat-worker`, `migrator`) usam as imagens do registry do Gitea (`git.portovelho.ro.gov.br/semec/plane-frontend` e `plane-backend`, tag `${SEMEC_RELEASE:-v1.4.2-semec}`); os demais serviços seguem nas imagens oficiais do Docker Hub.
- Remotes: `origin` = SEMEC-PVH/plane-custom (GitHub, segue ativo), `gitea` = <https://git.portovelho.ro.gov.br/semec/Plane-semec.git>, `upstream` = makeplane/plane. Branch de trabalho: `semec`.
- Implantação: desde 10/12/2026 a stack sobe no Portainer ligada ao Git (Gitea, `refs/heads/stack`, compose path `deployments/semec/docker-compose.yml`), com as variáveis no painel de variáveis da stack. Desde 18/12/2026 a fonte das variáveis é o projeto `plane-semec` do Infisical da SEMEC (ambiente `prod`), com Secret Sync para a stack (Auto-Sync, exclusão bloqueada): mude as variáveis no Infisical, não no painel do Portainer, que é sobrescrito na próxima sincronização. A sincronização só grava as variáveis; elas passam a valer no próximo "Pull and redeploy". A branch `stack` tem só o compose, porque o Portainer recusa clonar a `semec` (ela tem o symlink `packages/i18n/locales` do upstream); a fonte é `deployments/semec/docker-compose.yml` na `semec`: ao mudá-lo, copie para a `stack` e use "Pull and redeploy". O compose da stack é `deployments/semec/docker-compose.yml` (o oficial com duas mudanças: proxy só em HTTP na porta 8080, atrás do proxy da SMTI, e `pgsty/silo` no lugar da imagem `minio/minio`, que saiu do Docker Hub). O arquivo de variáveis, com as senhas, nunca vai para o Git.
- No arquivo de variáveis, `CERT_ACME_CA` não pode ficar vazio (o Caddy do proxy não sobe); e `DATABASE_URL`/`AMQP_URL` precisam levar as mesmas senhas de `POSTGRES_PASSWORD`/`RABBITMQ_PASSWORD`.
- Se um dia houver customização: (1) validar localmente, com a mesma stack rodando no Docker da máquina de desenvolvimento; (2) build da imagem do serviço alterado no Gitea, publicada no registry do Gitea; (3) no Portainer, trocar só a imagem desse serviço (o Portainer já acessa o registry do Gitea).

## Mapa do repositório

| App          | O que é                                                        | Dockerfile (contexto do build)            | Imagem oficial             |
| ------------ | -------------------------------------------------------------- | ----------------------------------------- | -------------------------- |
| `apps/web`   | Aplicação principal (React Router + Vite)                      | `apps/web/Dockerfile.web` (`.`)           | `makeplane/plane-frontend` |
| `apps/api`   | Backend Django/DRF; também roda worker, beat-worker e migrator | `apps/api/Dockerfile.api` (`apps/api`)    | `makeplane/plane-backend`  |
| `apps/admin` | Painel de administração da instância (`/god-mode`)             | `apps/admin/Dockerfile.admin` (`.`)       | `makeplane/plane-admin`    |
| `apps/space` | Páginas e projetos publicados (`/spaces`)                      | `apps/space/Dockerfile.space` (`.`)       | `makeplane/plane-space`    |
| `apps/live`  | Servidor de colaboração em tempo real (Hocuspocus, `/live`)    | `apps/live/Dockerfile.live` (`.`)         | `makeplane/plane-live`     |
| `apps/proxy` | Proxy reverso Caddy que roteia para os serviços acima          | `apps/proxy/Dockerfile.ce` (`apps/proxy`) | `makeplane/plane-proxy`    |

- `Dockerfile.dev` em cada app é só para desenvolvimento local.
- `packages/` contém as bibliotecas compartilhadas do monorepo (ui, editor, types, constants, services, etc.).
- Traduções: `packages/i18n/src/locales/<idioma>/*.json`. O `pt-BR` já existe; o `en` é a fonte. Antes de mexer em traduções, siga a skill `translate`.

## Regras de customização

- Integrações com sistemas da prefeitura, automações e relatórios devem ser feitos por fora, via API REST, webhooks ou o servidor MCP do Plane. Só altere o código do Plane quando não houver outro caminho.
- Toda mudança no código fica na branch `semec`, em commits pequenos e isolados, com prefixo `semec:`, para facilitar reaplicar a cada versão nova.
- Não coloque atribuição a IA nos commits nem nos PRs (nada de `Co-Authored-By: Claude` ou similar). O autor é só quem faz o commit.
- Para atualizar de versão: `git fetch upstream --tags`, depois rebase da branch `semec` sobre a nova tag (ex.: `git rebase --onto vX.Y.Z v1.4.2 semec`), resolvendo conflitos commit a commit.
- Compile, a partir do repositório no Gitea, apenas a imagem do serviço alterado, com tag `<versão>-semec` e publique no registry de containers do Gitea (ex.: `git.portovelho.ro.gov.br/semec/plane-frontend:v1.4.2-semec`; login com `docker login git.portovelho.ro.gov.br` usando um token com escopo `package`). Na stack, troque só a imagem desse serviço; os demais continuam nas imagens oficiais. Para o backend, a mesma imagem vale para api, worker, beat-worker e migrator.
- No Windows, monte as imagens com `git -c core.autocrlf=false archive --format=tar <ref> | docker build ...` (backend: `<ref>:apps/api` com `-f Dockerfile.api`; frontend: `<ref>` com `-f apps/web/Dockerfile.web`, sem `--build-arg`, para os endereços ficarem relativos). Sem o `core.autocrlf=false`, os scripts `.sh` entram com CRLF e a api não sobe (`exec ./bin/docker-entrypoint-api.sh: no such file or directory`). Antes de publicar, suba a stack de `deployments/semec` localmente com outro nome de projeto (`docker compose -p`) e confira `/api/instances/`.
- Nunca faça commit de segredos nem do arquivo `plane.env`.
- Os dados podem envolver informação sob sigilo fiscal. Não adicione telemetria, analytics ou chamadas a serviços externos.
- Licença AGPL-3.0: o código modificado precisa ficar disponível para os usuários da instância. Mantenha o fork acessível a eles e não remova os avisos de licença (`LICENSE.txt`, `COPYRIGHT.txt`, cabeçalhos dos arquivos).

## Customizações feitas

- Painel do projeto no estilo do Linear (desenho em `docs/superpowers/specs/2026-10-28-painel-projeto-design.md`). O backend fica no app Django `plane.semec` (`apps/api/plane/semec`, tabelas `semec_*`, testes em `apps/api/plane/tests/semec`); o frontend fica em `apps/web/core/**/semec/` e no namespace i18n `semec`. Nos arquivos do Plane há só pontos de encaixe, marcados com `SEMEC` ou importando de `semec/`. Imagens a gerar: `plane-backend` (api, worker, beat-worker, migrator) e `plane-frontend`.
- Identidade visual da SEMEC (desenho em `docs/superpowers/specs/2026-10-28-identidade-semec-design.md`): tokens do SDS e tema escuro preto em `packages/tailwind-config/semec.css`, Poppins em `packages/tailwind-config/fonts/` (declarada em `apps/web/styles/semec-fonts.css`), logo em `packages/propel/src/icons/brand/semec/` (servindo `PlaneLockup`/`PlaneLogo`), header e login em `apps/web/core/components/semec/brand/`, pt-BR como idioma padrão (signal e migration `semec.0003`). Imagens a gerar: `plane-frontend` e também `plane-backend` (por causa do idioma). Admin e space continuam com o visual do Plane; se um dia ganharem imagem própria, precisam importar a Poppins como o web faz em `semec-fonts.css`.
- Ponte Plane ↔ Slack em `integracoes/ponte-slack/` (serviço à parte, só webhooks e API REST do Plane, fora do workspace do pnpm; desenho em `docs/superpowers/specs/2026-12-09-slack-design.md`, configuração em `integracoes/ponte-slack/GUIA-SLACK.md`). Imagem a gerar: `git.portovelho.ro.gov.br/semec/plane-ponte-slack`.
- Login pela conta da Prefeitura, via Keycloak (desenho em `docs/superpowers/specs/2026-12-16-login-sso-prefeitura-design.md`). O backend fica em `apps/api/plane/semec/sso/`, com o comando `semec_trocar_email` para trocar o e-mail de uma conta; o botão de login fica em `apps/web/core/hooks/oauth/extended.tsx`. Variáveis da stack: `SEMEC_KEYCLOAK_ISSUER`, `SEMEC_KEYCLOAK_CLIENT_ID` e `SEMEC_KEYCLOAK_CLIENT_SECRET`; os valores ficam no projeto `plane-semec` do Infisical da SEMEC (ambiente `prod`, ligado ao repositório pelo `.infisical.json`) e chegam à stack pelo Secret Sync; nunca no Git. O client `plane-semec` do realm `servidor` foi criado pela equipe do SSO em 2026-12-17 só com o endereço de produção (`https://plane-semec.portovelho.ro.gov.br/auth/keycloak/callback/`), então o teste local contra o SSO real não funciona; teste local com um Keycloak em container. Imagens a gerar: `plane-backend` e `plane-frontend`.

## Desenvolvimento local

- Testes da API: `docker compose -f docker-compose-test.yml -f docker-compose-test.semec.yml run --rm api-tests pytest plane/tests/semec`. Stack local: `docker compose -f docker-compose-local.yml -f docker-compose-local.semec.yml up -d`. Os overrides `*.semec.yml` trocam `minio/minio` por `pgsty/silo` e, na stack local, desligam a telemetria.
- No Windows, o hook de pre-commit barra arquivos do Plane que já tinham avisos de lint antigos. Nesses casos, rode `pnpm exec oxfmt` e `pnpm exec oxlint --deny-warnings` só nos arquivos alterados e faça o commit com `--no-verify`.
