import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneApi } from "../src/plane/api.ts";
import { criarSupressor, pegarPraMim } from "../src/acoes/pegar.ts";
import { cfg, fetchFalso, type Chamada } from "./ajuda.ts";

const REF = { projectId: "p1", issueId: "i1" };
const ANA = { id: "ua", email: "ana@x.gov", display_name: "ana" };
const BRUNO = { id: "ub", email: "bruno@x.gov", display_name: "bruno" };
const MEMBROS = [ANA, BRUNO];
const ESTADOS = [
  { id: "s0", name: "Backlog", group: "backlog" },
  { id: "s1", name: "A fazer", group: "unstarted" },
  { id: "s2", name: "Revisando", group: "started" },
  { id: "s3", name: "Em andamento", group: "started" },
  { id: "s4", name: "Concluído", group: "completed" },
];
const QUEM = { emailSlack: "Bruno@x.gov", nome: "Bruno" };

function montar(opts: {
  grupo: string;
  assignees: unknown[];
  estados?: unknown[];
  falha?: boolean;
  semLista?: boolean;
  comentarioFalha?: boolean;
  /** Membros do projeto (project-members-lite); padrão: ANA e BRUNO ativos. */
  membrosProjeto?: unknown[];
  /** Ids que o PATCH devolve em assignees; padrão: o que foi mandado. */
  patchDevolve?: (mandados: string[]) => string[];
}) {
  const grupoNome: Record<string, string> = {
    backlog: "Backlog",
    unstarted: "A fazer",
    started: "Em andamento",
    completed: "Concluído",
  };
  const { fn, chamadas } = fetchFalso((c: Chamada) => {
    if (opts.falha) return { status: 500, corpo: {} };
    if (c.url.includes("/project-members-lite/"))
      return {
        corpo: {
          results: opts.membrosProjeto ?? [
            { ...ANA, role: 20, is_active: true },
            { ...BRUNO, role: 15, is_active: true },
          ],
          next_page_results: false,
        },
      };
    if (c.url.endsWith("/members/")) return { corpo: MEMBROS };
    if (c.url.endsWith("/states/")) return { corpo: { results: opts.estados ?? ESTADOS } };
    if (opts.comentarioFalha && c.url.endsWith("/comments/")) return { status: 500, corpo: {} };
    const atuais = (opts.assignees as { id?: string }[]).map((a) => a?.id).filter((x): x is string => !!x);
    if (c.metodo === "PATCH") {
      const mandados = (c.corpo as { assignees?: string[] }).assignees ?? atuais;
      // O PATCH da API pública devolve assignees como lista de ids.
      return { corpo: { id: "i1", sequence_id: 7, assignees: (opts.patchDevolve ?? ((x) => x))(mandados) } };
    }
    if (c.metodo === "GET")
      return {
        corpo: {
          id: "i1",
          name: "T",
          sequence_id: 7,
          project: "p1",
          priority: "none",
          state: { id: "sx", name: grupoNome[opts.grupo], group: opts.grupo },
          assignees: opts.semLista ? undefined : opts.assignees,
        },
      };
    return { corpo: {} };
  });
  const suprimidos: string[] = [];
  const logs: string[] = [];
  const api = new PlaneApi(cfg, fn);
  const deps = {
    api,
    cfg,
    log: (m: string) => void logs.push(m),
    suprimir: (i: string, p: string) => {
      suprimidos.push(`${i}:${p}@${chamadas.length}`);
    },
  };
  return { chamadas, suprimidos, deps, logs };
}
const escritas = (cs: Chamada[]) => cs.filter((c) => c.metodo !== "GET");

test("pegar sem conta no Plane", async () => {
  const m = montar({ grupo: "backlog", assignees: [] });
  const r = await pegarPraMim(REF, { emailSlack: "ninguem@x.gov", nome: "Zé" }, m.deps);
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /não tem conta no Plane/);
  assert.equal(escritas(m.chamadas).length, 0);
});

test("pegar acrescenta sem remover", async () => {
  const m = montar({ grupo: "started", assignees: [ANA] });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, true);
  const patch = m.chamadas.find((c) => c.metodo === "PATCH")!;
  assert.deepEqual(patch.corpo, { assignees: ["ua", "ub"] });
});

test("pegar issue em backlog muda para Em andamento", async () => {
  const m = montar({ grupo: "backlog", assignees: [] });
  await pegarPraMim(REF, QUEM, m.deps);
  const patch = m.chamadas.find((c) => c.metodo === "PATCH")!;
  assert.deepEqual(patch.corpo, { assignees: ["ub"], state: "s3" });
});

test("sem Em andamento usa o 1º estado started", async () => {
  const m = montar({ grupo: "unstarted", assignees: [], estados: ESTADOS.filter((e) => e.id !== "s3") });
  await pegarPraMim(REF, QUEM, m.deps);
  const patch = m.chamadas.find((c) => c.metodo === "PATCH")!;
  assert.equal((patch.corpo as { state: string }).state, "s2");
});

for (const grupo of ["started", "completed"]) {
  test(`issue já ${grupo} não manda state`, async () => {
    const m = montar({ grupo, assignees: [] });
    await pegarPraMim(REF, QUEM, m.deps);
    const patch = m.chamadas.find((c) => c.metodo === "PATCH")!;
    assert.deepEqual(patch.corpo, { assignees: ["ub"] });
  });
}

test("quem já é responsável e issue já em andamento: nenhum PATCH", async () => {
  const m = montar({ grupo: "started", assignees: [BRUNO] });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.deepEqual(r.ok, true);
  assert.match(r.mensagem, /já estava com você/);
  assert.equal(escritas(m.chamadas).length, 0);
  assert.equal(m.suprimidos.length, 0);
});

test("pegar comenta e suprime antes do PATCH", async () => {
  const m = montar({ grupo: "started", assignees: [] });
  await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(m.suprimidos.length, 1);
  assert.match(m.suprimidos[0], /^i1:ub@/);
  const idxPatch = m.chamadas.findIndex((c) => c.metodo === "PATCH");
  assert.equal(Number(m.suprimidos[0].split("@")[1]), idxPatch);
  const com = m.chamadas.find((c) => c.url.endsWith("/issues/i1/comments/"))!;
  assert.equal(com.metodo, "POST");
  assert.match((com.corpo as { comment_html: string }).comment_html, /Bruno pegou esta issue pelo Slack\./);
});

test("Plane responde 500: ok false sem lançar", async () => {
  const m = montar({ grupo: "started", assignees: [], falha: true });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /Não consegui falar com o Plane/);
});

test("supressor expira depois de 120 s", () => {
  let t = 1000;
  const s = criarSupressor(() => t);
  s.suprimir("i1", "u1");
  assert.equal(s.suprimido("i1", "u1"), true);
  assert.equal(s.suprimido("i1", "u2"), false);
  t += 119_999;
  assert.equal(s.suprimido("i1", "u1"), true);
  t += 2;
  assert.equal(s.suprimido("i1", "u1"), false);
});

test("assignees ausente ou sem id: falha fechado, sem escrita", async () => {
  const m = montar({ grupo: "started", assignees: [], semLista: true });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /Não consegui falar com o Plane/);
  assert.equal(escritas(m.chamadas).length, 0);
  const m2 = montar({ grupo: "started", assignees: [{ email: "x" }] });
  const r2 = await pegarPraMim(REF, QUEM, m2.deps);
  assert.equal(r2.ok, false);
  assert.equal(escritas(m2.chamadas).length, 0);
});

test("PATCH ok e comentário 500: ok true, sem reler a issue", async () => {
  const m = montar({ grupo: "started", assignees: [], comentarioFalha: true });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, true);
  assert.match(r.mensagem, /Pronto/);
  assert.equal(m.logs.length, 1);
  const iPatch = m.chamadas.findIndex((c) => c.metodo === "PATCH");
  assert.equal(m.chamadas.slice(iPatch + 1).filter((c) => c.metodo === "GET").length, 0);
});

test("fetch lança: ok false, erro só no log", async () => {
  const logs: string[] = [];
  const api = new PlaneApi(cfg, (async () => {
    throw new Error("segredo-interno");
  }) as typeof fetch);
  const r = await pegarPraMim(REF, QUEM, { api, cfg, suprimir: () => {}, log: (x) => void logs.push(x) });
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.mensagem, /segredo-interno/);
  assert.match(logs[0], /segredo-interno/);
});

test("nome é escapado no comentário", async () => {
  const m = montar({ grupo: "started", assignees: [] });
  await pegarPraMim(REF, { emailSlack: "bruno@x.gov", nome: "<b>&" }, m.deps);
  const com = m.chamadas.find((c) => c.url.endsWith("/comments/"))!;
  assert.match((com.corpo as { comment_html: string }).comment_html, /&lt;b&gt;&amp; pegou/);
});

test("quem não é membro ativo do projeto: nada é escrito e a mensagem pede para adicionar", async () => {
  for (const membrosProjeto of [
    [{ ...ANA, role: 20, is_active: true }],
    [{ ...BRUNO, role: 15, is_active: false }],
    [{ ...BRUNO, role: 5, is_active: true }],
  ]) {
    const m = montar({ grupo: "backlog", assignees: [ANA], membrosProjeto });
    // oxlint-disable-next-line no-await-in-loop -- um caso por vez, para ler o erro
    const r = await pegarPraMim(REF, QUEM, m.deps);
    assert.equal(r.ok, false);
    assert.equal(r.mensagem, "Você não é membro do projeto SISC no Plane; peça para te adicionarem.");
    assert.equal(escritas(m.chamadas).length, 0);
    assert.equal(m.suprimidos.length, 0);
    assert.ok(m.chamadas.some((c) => c.url.includes("/projects/p1/project-members-lite/")));
  }
});

test("PATCH devolve responsáveis sem quem clicou: ok false, sem Pronto e sem comentário", async () => {
  const m = montar({ grupo: "backlog", assignees: [ANA], patchDevolve: (x) => x.filter((id) => id !== "ub") });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.mensagem, /Pronto/);
  assert.match(r.mensagem, /não registrou você como responsável/);
  assert.equal(m.chamadas.filter((c) => c.url.endsWith("/comments/")).length, 0);
  assert.ok(m.logs.some((l) => /não ficou entre os responsáveis/.test(l)));
});

test("PATCH derruba um colega: segue ok e registra no log", async () => {
  const m = montar({ grupo: "started", assignees: [ANA], patchDevolve: (x) => x.filter((id) => id !== "ua") });
  const r = await pegarPraMim(REF, QUEM, m.deps);
  assert.equal(r.ok, true);
  assert.ok(m.logs.some((l) => /ua/.test(l) && /tirou/.test(l)));
});
