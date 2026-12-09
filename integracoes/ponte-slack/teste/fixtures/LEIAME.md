# Fixtures de webhooks do Plane (v1.4.2)

Cada arquivo é `{ headers, corpo }`; `corpo` é o texto cru do POST (não reformate o JSON: a assinatura
depende dos bytes). Capturados do Plane local com `scripts/capturar-webhooks.ts`.

- `api-*`: eventos gerados pela API pública (`/api/v1/.../work-items/`, `X-Api-Key`), que manda
  `state` e `assignees`.
- `app-*`: eventos gerados pelo endpoint interno do app web (`/api/workspaces/<slug>/projects/<id>/issues/`,
  sessão), que manda `state_id` e `assignee_ids`.
- Nome: `<evento>-<action>-<campo|criada>-<n>`. O `action` do Plane é `created` / `updated` / `deleted`.

Limpeza (`scripts/limpar-fixtures.ts`): e-mails trocados por `@exemplo.gov.br`, o que muda o corpo;
por isso `x-plane-signature` foi recalculada (HMAC-SHA256 hex do corpo cru) com o segredo
`segredo-de-teste`, e o `content-length` foi ajustado. As descrições e comentários levam os textos
`TEXTO-SIGILOSO-DESCRICAO` e `TEXTO-SIGILOSO-COMENTARIO` para os testes provarem que nada disso vai
ao Slack.
