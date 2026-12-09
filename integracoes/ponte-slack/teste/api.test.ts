import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneApi } from "../src/plane/api.ts";
import { cfg, fetchFalso } from "./ajuda.ts";

const MEMBROS = [{ id: "u1", email: "ana@x.gov", display_name: "ana", role: 20 }];

test("api manda X-Api-Key e usa /api/v1/workspaces/semec/...", async () => {
  const { fn, chamadas } = fetchFalso(() => ({ corpo: MEMBROS }));
  await new PlaneApi(cfg, fn).membros();
  assert.equal(chamadas[0].url, "http://api:8000/api/v1/workspaces/semec/members/");
  assert.equal(chamadas[0].headers["X-Api-Key"], "chave-bot");
});

test("membros usa o cache na 2ª chamada e renova depois de 10 min", async () => {
  const { fn, chamadas } = fetchFalso(() => ({ corpo: MEMBROS }));
  let t = 0;
  const api = new PlaneApi(cfg, fn, () => t);
  await api.membros();
  t = 9 * 60_000;
  assert.equal((await api.membros())[0].id, "u1");
  assert.equal(chamadas.length, 1);
  t = 10 * 60_000 + 1;
  await api.membros();
  assert.equal(chamadas.length, 2);
});

test("membros aceita resposta paginada", async () => {
  const { fn } = fetchFalso(() => ({ corpo: { results: MEMBROS } }));
  assert.equal((await new PlaneApi(cfg, fn).membros()).length, 1);
});

test("estados lê results e usa cache por projeto", async () => {
  const { fn, chamadas } = fetchFalso(() => ({
    corpo: { results: [{ id: "s1", name: "A fazer", group: "unstarted" }] },
  }));
  const api = new PlaneApi(cfg, fn);
  await api.estados("p1");
  const e = await api.estados("p1");
  assert.equal(e[0].name, "A fazer");
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, "http://api:8000/api/v1/workspaces/semec/projects/p1/states/");
});

test("issue pede expand de assignees e state; resumo monta o resumo", async () => {
  const { fn, chamadas } = fetchFalso(() => ({
    corpo: {
      id: "i1",
      name: "Titulo",
      sequence_id: 42,
      project: "p1",
      priority: "high",
      state: { id: "s1", name: "Em andamento", group: "started" },
      assignees: [{ id: "u1", email: "ana@x.gov", display_name: "ana" }],
    },
  }));
  const api = new PlaneApi(cfg, fn);
  const r = await api.resumo({ projectId: "p1", issueId: "i1" });
  assert.match(chamadas[0].url, /\/projects\/p1\/issues\/i1\/\?expand=assignees(,|%2C)state$/);
  assert.deepEqual(r, {
    projectId: "p1",
    issueId: "i1",
    identificador: "SISC-42",
    titulo: "Titulo",
    estado: "Em andamento",
    prioridade: "high",
    responsaveis: ["ana"],
  });
});

test("não 2xx lança erro", async () => {
  const { fn } = fetchFalso(() => ({ status: 500, corpo: { error: "x" } }));
  await assert.rejects(new PlaneApi(cfg, fn).membros(), /500/);
});

test("criarIssue, atualizarIssue e comentar usam os métodos e corpos certos", async () => {
  const issue = {
    id: "i1",
    name: "T",
    sequence_id: 1,
    project: "p1",
    priority: "none",
    state: { id: "s", name: "x", group: "backlog" },
    assignees: [],
  };
  const { fn, chamadas } = fetchFalso(() => ({ corpo: issue }));
  const api = new PlaneApi(cfg, fn);
  await api.criarIssue("p1", { name: "T", description_html: "<p>d</p>", assignees: ["u1"] });
  await api.atualizarIssue({ projectId: "p1", issueId: "i1" }, { assignees: ["u1", "u2"], state: "s2" });
  await api.comentar({ projectId: "p1", issueId: "i1" }, "<p>oi</p>");
  const post = chamadas.find((c) => c.metodo === "POST" && c.url.endsWith("/projects/p1/issues/"))!;
  assert.deepEqual(post.corpo, { name: "T", description_html: "<p>d</p>", assignees: ["u1"] });
  const p = chamadas.find((c) => c.metodo === "PATCH")!;
  assert.ok(p.url.endsWith("/projects/p1/issues/i1/"));
  assert.deepEqual(p.corpo, { assignees: ["u1", "u2"], state: "s2" });
  const c = chamadas.find((x) => x.url.endsWith("/issues/i1/comments/"))!;
  assert.equal(c.metodo, "POST");
  assert.deepEqual(c.corpo, { comment_html: "<p>oi</p>" });
});
