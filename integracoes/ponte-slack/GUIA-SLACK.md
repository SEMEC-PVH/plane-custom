# Guia de configuração do Slack da equipe

Para quem nunca usou o Slack. Siga na ordem. Desenho completo:
`docs/superpowers/specs/2026-12-09-slack-design.md`.

Duas regras valem desde o primeiro dia (veja o passo 8): **segredos só pelo Infisical** e **dado
fiscal nunca no Slack, só o link**.

## O que é cada coisa

- **Workspace**: o "espaço" da equipe no Slack, como uma sala grande.
- **Canal**: uma conversa por assunto, começa com `#`. Quem entra no canal vê todo o histórico.
- **App "SEMEC Bot"**: o robô que posta avisos do Plane e cria issues a partir de mensagens.
- **Ponte**: o serviço `ponte-slack` na stack do Portainer, que conversa com o Plane e o Slack.

## 1. Criar o workspace e os canais

1. Entre em <https://slack.com/get-started> e crie o workspace da equipe (plano gratuito).
2. Crie os canais (botão `+` ao lado de "Canais" → "Criar canal"), todos públicos:
   `#geral`, `#sisconforme`, `#trama`, `#reunioes`, `#bot-iptu`, `#semec-digital`,
   `#design-system`, `#ctbc`, `#semequinho`. Opcional: `#ferramentas` (projeto FERR, ferramentas
   internas).
3. Convide as pessoas **pelo mesmo e-mail que usam no Plane**. É por esse e-mail que a ponte
   descobre quem é quem. Quem usa e-mail diferente no Slack: avise o Pedro, que põe a exceção
   na variável `EMAILS_JSON` da stack.

## 2. Criar o app pelo manifesto

1. Abra <https://api.slack.com/apps> → **Create New App** → **From a manifest** → escolha o
   workspace → cole o conteúdo de `slack-app-manifest.yml` (nesta pasta) → **Create**.
2. Em **Install App**, clique **Install to Workspace** e autorize. Copie o **Bot User OAuth
   Token** (começa com `xoxb-`): é o `SLACK_BOT_TOKEN`.
3. Em **Basic Information → App-Level Tokens**, clique **Generate Token and Scopes**, dê o nome
   `socket`, adicione o escopo `connections:write` e gere. Copie o token (começa com `xapp-`): é
   o `SLACK_APP_TOKEN`.
4. Guarde os dois no **Infisical** e coloque também no painel de variáveis da stack no
   Portainer (`SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`). Nunca cole em chat, e-mail ou Git.
5. Convide o bot nos canais dos sistemas (`/invite @SEMEC Bot` dentro de cada canal).

Escopos do bot no manifesto: `chat:write`, `chat:write.public`, `commands` (necessário para o
atalho de mensagem), `im:write`, `users:read`, `users:read.email`, `incoming-webhook`.

O manifesto também liga a aba **Início** do app (App Home) e os eventos `team_join` e
`app_home_opened` (Event Subscriptions), usados pela apresentação do bot. Num app já criado,
ligue os dois em **App Home** (Home Tab ligada; Messages Tab ligada, mas só leitura: o bot não
lê o que escrevem para ele) e **Event Subscriptions → Subscribe to bot events** e reinstale o
app (**Install App → Reinstall**).

## 3. Criar o usuário "SEMEC Bot" no Plane

1. No Plane, convide um usuário chamado **SEMEC Bot** (um e-mail da SEMEC que não seja de
   pessoa) como membro do workspace `semec`.
2. Adicione o SEMEC Bot como **membro de todos os projetos** (inclusive os novos, quando
   surgirem; sem isso a ponte não consegue criar nem alterar issues neles).
3. Entre como SEMEC Bot → perfil → **Configurações → Tokens de acesso pessoal** → crie uma chave
   de API. É o `PLANE_API_KEY`. Guarde no Infisical e no painel de variáveis da stack.

## 4. Criar o webhook do workspace no Plane

1. Como administrador: **Configurações do workspace → Webhooks → Adicionar webhook**.
2. URL: `http://ponte-slack.internal:3000/plane/webhook`. O formulário do Plane recusa endereço
   sem ponto ("Enter a valid URL"); por isso a stack dá ao serviço o apelido
   `ponte-slack.internal`.
3. Eventos: marque **Issues** e **Comentários de issue**. Deixe projetos, ciclos e módulos
   desmarcados.
4. Copie o **segredo** que o Plane mostra ao criar: é o `PLANE_WEBHOOK_SECRET` (Infisical e
   painel de variáveis da stack).
5. O Plane bloqueia webhooks para endereços internos. A stack já libera `ponte-slack.internal`
   por padrão (`WEBHOOK_ALLOWED_HOSTS`); se essa variável estiver definida no painel, inclua
   `ponte-slack.internal` nela.

**Se os avisos pararem de chegar:** quando a ponte fica fora do ar, o Plane tenta de novo cada
entrega 5 vezes (com intervalos de até 10 minutos) e, se todas falharem, **desativa o webhook**
sozinho. Depois de a ponte voltar (`GET /saude` responde `ok`), reative: **Configurações do
workspace → Webhooks** (`/semec/settings/webhooks`) → ligue de novo a chave ao lado do webhook
da ponte (ou abra o webhook e marque-o como ativo). Os eventos do período em que ficou
desativado não são reenviados.

Variáveis da stack para a ponte: `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `PLANE_API_KEY`,
`PLANE_WEBHOOK_SECRET`, `PLANE_WORKSPACE` (padrão `semec`), `WEB_URL` (endereço do Plane, usado
nos links), `EMAILS_JSON` (opcional) e `PONTE_SLACK_RELEASE` (versão da imagem).

## 5. Dizer à ponte qual canal é de qual projeto

O arquivo `projetos.json` (nesta pasta) liga cada projeto do Plane a um canal do Slack. Para
cada projeto, preencha `canal` com o **id** do canal (não o nome): no Slack, clique no nome do
canal → rolar até o fim da janela de detalhes → "ID do canal" (começa com `C`). Projeto com
`canal` vazio é ignorado. Depois de editar, gere uma imagem nova (veja `README.md`) e troque
`PONTE_SLACK_RELEASE` na stack.

## 6. Gitea: avisos de PR, pacote e release

O Gitea da prefeitura não deixa webhook chamar nenhum endereço (`ALLOWED_HOST_LIST` no
`app.ini`), nem o Slack nem endereço interno. Por isso quem avisa é a ponte: ela consulta a API do
Gitea a cada minuto e posta no canal do sistema (detalhes no `README.md`, seção "Avisos do Gitea").

1. No Gitea, em **Configurações → Aplicações**, gere um token com **leitura** de `repository`,
   `package`, `issue` e `organization` (nada de escrita). Guarde no Infisical e ponha na variável
   `GITEA_TOKEN` da stack. Sem o token, a ponte simplesmente não avisa nada do Gitea.
2. O arquivo `gitea.json` (nesta pasta) liga cada repositório a um canal e diz quais pacotes
   (por prefixo de nome) avisam ali. Mudou? Gere uma imagem nova, como no `projetos.json`.

| Repositório (Gitea)         | Canal            | Pacotes                |
| --------------------------- | ---------------- | ---------------------- |
| `semec/plaude-sync`         | `#reunioes`      | `reunioes-*`           |
| `semec/Plane-semec`         | `#ferramentas`   | `plane-*`              |
| `semec/sisconforme-backend` | `#sisconforme`   | `sisconforme-backend/*`|
| `semec/sisconforme-web`     | `#sisconforme`   | `sisconforme-web/*`    |
| `semec/TRAMA`               | `#trama`         |                        |
| `semec/semec-digital`       | `#semec-digital` | `semec-digital/*`      |
| `semec/Bot-IPTU`            | `#bot-iptu`      |                        |

Os demais repositórios ficam sem aviso até ganharem canal. Push não avisa (vira enxurrada).

Se um dia a SMTI liberar `hooks.slack.com` no Gitea, não ligue os webhooks nativos do Slack nos
repositórios acima: os avisos sairiam em dobro.

## 7. Liberação de rede na SMTI

O servidor precisa abrir conexões **de dentro para fora** (porta 443) para: `slack.com`,
`*.slack.com` e `wss-*.slack.com` (o Socket Mode usa WebSocket). Peça isso à SMTI. O Slack
nunca chama nada dentro da rede da prefeitura, e o Plane não é exposto à internet.

## 8. Regras de uso

1. **Segredos só pelo Infisical.** `.env`, senhas, tokens e chaves de API nunca vão para o
   Slack (nem para o WhatsApp). Precisa de um segredo? Peça acesso no Infisical.
2. **Dado fiscal nunca no Slack.** Planilhas da SEFIN, listas de notas, CNPJ/CPF de contribuinte
   e conteúdo de reunião ficam nos sistemas. No Slack vai só o **link**, que só abre na rede da
   prefeitura.

A ponte segue a mesma regra: manda ao Slack apenas identificador, título, estado, prioridade,
nomes, projeto e link; nunca a descrição da issue nem o texto dos comentários.

## Como usar no dia a dia

- Quem entra no Slack recebe do SEMEC Bot, em privado, uma apresentação do que ele faz; o mesmo
  texto fica na aba **Início** do app. Para mandar a quem já estava, veja "Apresentação do bot"
  no [README.md](README.md).
- Aviso no canal do sistema: clique em **Pegar pra mim** para assumir a issue.
- Mensagem privada do SEMEC Bot: aparece quando alguém atribui uma issue a você.
- Para transformar uma mensagem em issue: passe o mouse sobre ela → **⋮ Mais ações → Criar
  issue no Plane** → confira o projeto e o título → **Criar**.
