import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConfigGitea } from "../src/config.ts";
import {
  criarVigiaGitea,
  numeroDoPr,
  textoDeRelease,
  textosDePacotes,
  type AtividadeGitea,
  type PacoteGitea,
} from "../src/gitea.ts";
import { fetchFalso, type Resposta } from "./ajuda.ts";

const cfg: ConfigGitea = {
  url: "https://git.exemplo",
  token: "tok",
  intervaloMs: 60_000,
  repos: [
    { repo: "semec/app", canal: "C1", pacotes: ["app-"] },
    { repo: "semec/outro", canal: "C2" },
  ],
};

const ana = { login: "ana", full_name: "Ana Souza" };

function montar(rotas: Record<string, () => Resposta>) {
  const { fn, chamadas } = fetchFalso((c) => {
    const caminho = c.url.replace("https://git.exemplo/api/v1", "").split("?")[0];
    const r = rotas[caminho];
    return r ? r() : { status: 404, corpo: { message: "não encontrado" } };
  });
  const enviados: { canal: string; texto: string }[] = [];
  const logs: string[] = [];
  const vigia = criarVigiaGitea({
    cfg,
    fetchFn: fn,
    enviar: async (canal, texto) => {
      enviados.push({ canal, texto });
    },
    log: (m) => logs.push(m),
  });
  return { vigia, enviados, logs, chamadas };
}

test("numeroDoPr lê só o número antes do primeiro |", () => {
  assert.equal(numeroDoPr({ id: 1, op_type: "comment_pull", content: "7|## texto | com barra" }), 7);
  assert.equal(numeroDoPr({ id: 1, op_type: "comment_pull", content: "" }), undefined);
  assert.equal(numeroDoPr({ id: 1, op_type: "comment_pull" }), undefined);
});

test("primeira rodada só marca onde parar; a segunda avisa o PR novo com título e link da API", async () => {
  let feed: AtividadeGitea[] = [{ id: 10, op_type: "create_pull_request", content: "1|antigo", act_user: ana }];
  const { vigia, enviados, chamadas } = montar({
    "/repos/semec/app/activities/feeds": () => ({ corpo: feed }),
    "/repos/semec/outro/activities/feeds": () => ({ corpo: [] }),
    "/repos/semec/app/pulls/2": () => ({
      corpo: { number: 2, title: "Tela <nova> & melhor", html_url: "https://git.exemplo/semec/app/pulls/2" },
    }),
    "/packages/semec": () => ({ corpo: [] }),
  });

  await vigia.rodada();
  assert.deepEqual(enviados, []);
  assert.equal(chamadas[0].headers.Authorization, "token tok");

  feed = [{ id: 11, op_type: "create_pull_request", content: "2|título do feed", act_user: ana }, ...feed];
  await vigia.rodada();
  assert.deepEqual(enviados, [
    {
      canal: "C1",
      texto:
        "*Ana Souza* abriu o PR <https://git.exemplo/semec/app/pulls/2|#2 Tela &lt;nova&gt; &amp; melhor> em semec/app",
    },
  ]);

  await vigia.rodada();
  assert.equal(enviados.length, 1, "a mesma atividade não é avisada de novo");
});

test("comentário e revisão nunca levam o texto do feed; commit é ignorado", async () => {
  let feed: AtividadeGitea[] = [];
  const { vigia, enviados } = montar({
    "/repos/semec/app/activities/feeds": () => ({ corpo: feed }),
    "/repos/semec/outro/activities/feeds": () => ({ corpo: [] }),
    "/repos/semec/app/pulls/7": () => ({
      corpo: { number: 7, title: "Recadastro", html_url: "https://git.exemplo/semec/app/pulls/7" },
    }),
    "/packages/semec": () => ({ corpo: [] }),
  });
  await vigia.rodada();
  feed = [
    { id: 23, op_type: "reject_pull_request", content: "7|TEXTO-SIGILOSO-REVISAO", act_user: { login: "bia" } },
    { id: 22, op_type: "commit_repo", content: '{"Commits":[]}', act_user: ana },
    { id: 21, op_type: "comment_pull", content: "7|TEXTO-SIGILOSO-COMENTARIO", act_user: ana },
  ];
  await vigia.rodada();
  assert.deepEqual(
    enviados.map((e) => e.texto),
    [
      "*Ana Souza* comentou no PR <https://git.exemplo/semec/app/pulls/7|#7 Recadastro> em semec/app",
      "*bia* pediu mudanças no PR <https://git.exemplo/semec/app/pulls/7|#7 Recadastro> em semec/app",
    ]
  );
  assert.ok(enviados.every((e) => !e.texto.includes("SIGILOSO")));
});

test("PR que não abre na API vira só número e link", async () => {
  let feed: AtividadeGitea[] = [];
  const { vigia, enviados } = montar({
    "/repos/semec/app/activities/feeds": () => ({ corpo: feed }),
    "/repos/semec/outro/activities/feeds": () => ({ corpo: [] }),
    "/packages/semec": () => ({ corpo: [] }),
  });
  await vigia.rodada();
  feed = [{ id: 5, op_type: "merge_pull_request", content: "3|x", act_user: ana }];
  await vigia.rodada();
  assert.equal(enviados[0].texto, "*Ana Souza* mesclou o PR <https://git.exemplo/semec/app/pulls/3|#3> em semec/app");
});

test("erro num repositório não impede os outros, e vai para o log", async () => {
  let feed: AtividadeGitea[] = [];
  const { vigia, enviados, logs } = montar({
    "/repos/semec/app/activities/feeds": () => ({ status: 500, corpo: {} }),
    "/repos/semec/outro/activities/feeds": () => ({ corpo: feed }),
    "/repos/semec/outro/pulls/1": () => ({
      corpo: { number: 1, title: "Ok", html_url: "https://git.exemplo/semec/outro/pulls/1" },
    }),
    "/packages/semec": () => ({ corpo: [] }),
  });
  await vigia.rodada();
  feed = [{ id: 3, op_type: "close_pull_request", content: "1|", act_user: ana }];
  await vigia.rodada();
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].canal, "C2");
  assert.match(enviados[0].texto, /fechou sem mesclar o PR/);
  assert.ok(logs.some((l) => l.includes("semec/app") && l.includes("500")));
});

test("falha ao postar no Slack vai para o log e não para a rodada", async () => {
  let feed: AtividadeGitea[] = [];
  const { fn } = fetchFalso((c) =>
    c.url.includes("/repos/semec/app/activities/feeds")
      ? { corpo: feed }
      : c.url.includes("/pulls/")
        ? { corpo: { number: 1, title: "T", html_url: "u" } }
        : { corpo: [] }
  );
  const logs: string[] = [];
  const vigia = criarVigiaGitea({
    cfg,
    fetchFn: fn,
    enviar: async () => {
      throw new Error("channel_not_found");
    },
    log: (m) => logs.push(m),
  });
  await vigia.rodada();
  feed = [{ id: 2, op_type: "create_pull_request", content: "1|T", act_user: ana }];
  await vigia.rodada();
  assert.ok(logs.some((l) => l.includes("channel_not_found")));
});

test("release: tag, título e link para a página da tag", () => {
  const t = textoDeRelease(
    { id: 1, op_type: "publish_release", ref_name: "refs/tags/v1.2.0", content: "Versão de dezembro", act_user: ana },
    "semec/app",
    "https://git.exemplo"
  );
  assert.equal(
    t,
    "*Ana Souza* publicou a release <https://git.exemplo/semec/app/releases/tag/v1.2.0|v1.2.0 Versão de dezembro> em semec/app"
  );
});

test("pacotes: agrupa por canal e versão, ignora latest e nomes sem dono", () => {
  const novos: PacoteGitea[] = [
    { id: 1, type: "container", name: "app-api", version: "latest", html_url: "h/api/latest" },
    { id: 2, type: "container", name: "app-api", version: "abc123", html_url: "h/api/abc123" },
    { id: 3, type: "container", name: "app-web", version: "abc123", html_url: "h/web/abc123" },
    { id: 4, type: "container", name: "estranho", version: "abc123" },
  ];
  assert.deepEqual(textosDePacotes(novos, cfg.repos), [
    { canal: "C1", texto: "Pacotes publicados: <h/api/abc123|app-api>, <h/web/abc123|app-web> (versão abc123)" },
  ]);
});

test("pacotes novos só depois da primeira rodada", async () => {
  let pacotes: PacoteGitea[] = [{ id: 50, type: "container", name: "app-web", version: "v1" }];
  const { vigia, enviados } = montar({
    "/repos/semec/app/activities/feeds": () => ({ corpo: [] }),
    "/repos/semec/outro/activities/feeds": () => ({ corpo: [] }),
    "/packages/semec": () => ({ corpo: pacotes }),
  });
  await vigia.rodada();
  assert.deepEqual(enviados, []);
  pacotes = [{ id: 51, type: "container", name: "app-web", version: "v2" }, ...pacotes];
  await vigia.rodada();
  assert.deepEqual(enviados, [{ canal: "C1", texto: "Pacote publicado: app-web (versão v2)" }]);
});
