import { test } from "node:test";
import assert from "node:assert/strict";
import { montarMensagem } from "../src/slack/mensagens.ts";
import type { Aviso, ResumoIssue } from "../src/avisos.ts";
import type { Config } from "../src/config.ts";

const cfg: Config = {
  slackBotToken: "x",
  slackAppToken: "x",
  planeApiUrl: "http://api:8000",
  planeUrl: "https://plane.exemplo",
  workspace: "semec",
  planeApiKey: "k",
  webhookSecret: "s",
  porta: 3000,
  projetos: [{ projectId: "p1", identificador: "SISC", canal: "C1" }],
  emails: {},
};
const projeto = cfg.projetos[0];
const issue: ResumoIssue = {
  projectId: "p1",
  issueId: "i1",
  identificador: "SISC-42",
  titulo: "Corrigir <script> & cia",
  estado: "In Progress",
  prioridade: "high",
  responsaveis: ["ana.silva"],
};

function botoes(m: { blocks: unknown[] }) {
  const acoes = (m.blocks as { type: string; elements?: { action_id: string; value: string }[] }[]).filter(
    (b) => b.type === "actions"
  );
  return acoes.flatMap((a) => a.elements ?? []);
}

test("issue_criada tem identificador, título escapado, link e botão", () => {
  const m = montarMensagem({ tipo: "issue_criada", projeto, issue }, cfg);
  const j = JSON.stringify(m);
  assert.ok(j.includes("SISC-42"));
  assert.ok(j.includes("Corrigir &lt;script&gt; &amp; cia"));
  assert.ok(!j.includes("<script>"));
  assert.ok(j.includes("https://plane.exemplo/semec/browse/SISC-42/"));
  const b = botoes(m).find((e) => e.action_id === "pegar_pra_mim");
  assert.ok(b);
  assert.deepEqual(JSON.parse(b.value), { projectId: "p1", issueId: "i1" });
  assert.ok(m.text.includes("SISC-42"));
});

test("estado_mudou e atribuido mencionam quem e o estado", () => {
  const e = montarMensagem({ tipo: "estado_mudou", projeto, issue, quem: "pedro" }, cfg);
  assert.ok(JSON.stringify(e).includes("pedro"));
  assert.ok(JSON.stringify(e).includes("In Progress"));
  const a = montarMensagem({ tipo: "atribuido", projeto, issue, emailPlane: "a@x", quem: "pedro" }, cfg);
  assert.ok(JSON.stringify(a).includes("SISC-42"));
  assert.ok(botoes(a).length === 0 || botoes(a).every((x) => x.action_id === "pegar_pra_mim"));
});

test("comentario com resumo: quem comentou e link; sem resumo: link por projeto/id", () => {
  const av: Aviso = {
    tipo: "comentario",
    projeto,
    ref: { projectId: "p1", issueId: "i1" },
    quem: "pedro",
    comentarioId: "c1",
  };
  const com = JSON.stringify(montarMensagem(av, cfg, { issueDoComentario: issue }));
  assert.ok(com.includes("pedro") && com.includes("https://plane.exemplo/semec/browse/SISC-42/"));
  const sem = JSON.stringify(montarMensagem(av, cfg));
  assert.ok(sem.includes("pedro") && sem.includes("https://plane.exemplo/semec/projects/p1/issues/i1"));
});

test("sem nome de quem fez a ação, a mensagem diz Alguém", () => {
  const e = montarMensagem({ tipo: "estado_mudou", projeto, issue, quem: "" }, cfg);
  assert.ok(e.text.startsWith("Alguém mudou"));
  assert.ok(JSON.stringify(e.blocks).includes("Alguém mudou o estado"));
  const a = montarMensagem({ tipo: "atribuido", projeto, issue, emailPlane: "a@x", quem: "" }, cfg);
  assert.ok(a.text.startsWith("Alguém atribuiu"));
  const c = montarMensagem(
    { tipo: "comentario", projeto, ref: { projectId: "p1", issueId: "i1" }, quem: "", comentarioId: "c" },
    cfg
  );
  assert.ok(c.text.startsWith("Alguém comentou"));
});

test("estado_mudou com o anterior resolvido: anterior → novo; sem ele, só o novo", () => {
  const com = montarMensagem({ tipo: "estado_mudou", projeto, issue, quem: "pedro" }, cfg, {
    estadoAnterior: "Backlog",
  });
  assert.equal(com.text, "pedro mudou SISC-42: Backlog → In Progress");
  assert.ok(JSON.stringify(com.blocks).includes("*Backlog* → *In Progress*"));
  const sem = montarMensagem({ tipo: "estado_mudou", projeto, issue, quem: "pedro" }, cfg);
  assert.equal(sem.text, "pedro mudou SISC-42 para In Progress");
  assert.ok(!JSON.stringify(sem.blocks).includes("→"));
});

test("atribuido: projeto (nome e identificador) e botão Pegar pra mim", () => {
  const a = montarMensagem({ tipo: "atribuido", projeto, issue, emailPlane: "a@x", quem: "pedro" }, cfg, {
    nomeProjeto: "Sisconforme <novo>",
  });
  const j = JSON.stringify(a.blocks);
  assert.ok(j.includes("Projeto: Sisconforme &lt;novo&gt; (SISC)"));
  const b = botoes(a).find((e) => e.action_id === "pegar_pra_mim");
  assert.ok(b);
  assert.deepEqual(JSON.parse(b.value), { projectId: "p1", issueId: "i1" });
  const semNome = JSON.stringify(
    montarMensagem({ tipo: "atribuido", projeto, issue, emailPlane: "a@x", quem: "pedro" }, cfg)
  );
  assert.ok(semNome.includes("Projeto: SISC"));
});
