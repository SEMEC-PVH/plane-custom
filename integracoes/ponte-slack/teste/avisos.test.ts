import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { interpretar } from "../src/avisos.ts";
import { montarMensagem } from "../src/slack/mensagens.ts";
import type { Config } from "../src/config.ts";
import type { PayloadPlane } from "../src/plane/tipos.ts";

const PROJETO = "d23209d2-65c1-4c93-a96a-538e2b3c261b";
const ATOR = "95618799-ae30-49f9-8523-6edd4b235c10";
const ANA = "94f2ef48-fde9-4f5d-b36e-2e5d602d1156";
const BRUNO = "d198c2a2-42f4-4f5d-babf-1279bd247234";
const BOT = "bot-id";

function cfgCom(canal: string): Config {
  return {
    slackBotToken: "x",
    slackAppToken: "x",
    planeApiUrl: "http://api:8000",
    planeUrl: "https://plane.exemplo",
    workspace: "semec",
    planeApiKey: "k",
    webhookSecret: "s",
    porta: 3000,
    projetos: [{ projectId: PROJETO, identificador: "SISC", canal }],
    emails: {},
  };
}
const cfg = cfgCom("C1");
const nada = () => false;

const dir = new URL("./fixtures/", import.meta.url);
const arquivos = readdirSync(dir).filter((f) => f.endsWith(".json"));
function fixture(nome: string): PayloadPlane {
  const f = arquivos.find((a) => a.startsWith(nome));
  if (!f) throw new Error(`fixture ${nome} não encontrado`);
  return JSON.parse((JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { corpo: string }).corpo);
}
function clone(p: PayloadPlane): PayloadPlane {
  return JSON.parse(JSON.stringify(p));
}
function tipos(p: PayloadPlane, sup: (i: string, p: string) => boolean = nada) {
  return interpretar(p, cfg, BOT, sup).map((a) => a.tipo);
}

for (const origem of ["api", "app"]) {
  const pref = origem === "api" ? "api-issue-created" : "app-issue-created";
  test(`${origem}: issue criada com 2 responsáveis gera 1 issue_criada e 2 atribuido`, () => {
    assert.deepEqual(tipos(fixture(pref)), ["issue_criada", "atribuido", "atribuido"]);
  });
}

test("estado mudou (api e app)", () => {
  for (const n of ["api-issue-updated-state", "app-issue-updated-state_id"]) {
    const av = interpretar(fixture(n), cfg, BOT, nada);
    assert.equal(av.length, 1);
    assert.equal(av[0].tipo, "estado_mudou");
    if (av[0].tipo === "estado_mudou") {
      assert.equal(av[0].issue.identificador, "SISC-" + av[0].issue.identificador.split("-")[1]);
      assert.equal(av[0].issue.estado, "In Progress");
      assert.equal(av[0].quem, "pedro");
      assert.equal(typeof av[0].estadoAnteriorId, "string");
      assert.notEqual(av[0].estadoAnteriorId, "");
    }
  }
});

test("acrescentar 1 responsável a quem já tinha 1 gera só 1 atribuido, para o novo", () => {
  const p = clone(fixture("api-issue-updated-assignees-3"));
  p.activity.old_value = [ANA];
  p.activity.new_value = [BRUNO, ANA];
  const av = interpretar(p, cfg, BOT, nada);
  assert.equal(av.length, 1);
  const a = av[0];
  assert.equal(a.tipo, "atribuido");
  if (a.tipo === "atribuido") {
    assert.equal(a.emailPlane, "bruno.souza@exemplo.gov.br");
    assert.equal(a.quem, "pedro");
  }
});

test("tirar responsável gera []", () => {
  assert.deepEqual(tipos(fixture("api-issue-updated-assignees-4")), []);
  assert.deepEqual(tipos(fixture("app-issue-updated-assignee_ids-9")), []);
});

test("quem se atribui não recebe atribuido", () => {
  // o fixture acrescenta o próprio ator (pedro)
  assert.deepEqual(tipos(fixture("api-issue-updated-assignees-3")), []);
  assert.deepEqual(tipos(fixture("app-issue-updated-assignee_ids-8")), []);
});

test("suprimido não recebe atribuido", () => {
  const p = clone(fixture("api-issue-updated-assignees-3"));
  p.activity.old_value = [ANA];
  p.activity.new_value = [BRUNO, ANA];
  const chamadas: string[][] = [];
  const r = interpretar(p, cfg, BOT, (i, pessoa) => {
    chamadas.push([i, pessoa]);
    return pessoa === BRUNO;
  });
  assert.deepEqual(r, []);
  assert.equal(chamadas[0][1], BRUNO);
});

test("comentário gera comentario com ref; do bot gera []", () => {
  const p = fixture("app-issue_comment");
  const av = interpretar(p, cfg, BOT, nada);
  assert.equal(av.length, 1);
  const a = av[0];
  assert.equal(a.tipo, "comentario");
  if (a.tipo === "comentario") {
    assert.deepEqual(a.ref, { projectId: PROJETO, issueId: "6be07a2f-db40-4898-8279-30eee028d5b6" });
    assert.equal(a.quem, "pedro");
  }
  assert.deepEqual(interpretar(p, cfg, ATOR, nada), []);
});

test("projeto sem canal ou fora da lista gera []", () => {
  for (const f of arquivos) {
    const p = fixture(f);
    assert.deepEqual(interpretar(p, cfgCom(""), BOT, nada), [], f);
    assert.deepEqual(interpretar(p, { ...cfg, projetos: [] }, BOT, nada), [], f);
  }
});

test("delete e eventos desconhecidos geram []", () => {
  for (const f of ["api-issue-created", "api-issue-updated-state", "app-issue_comment"]) {
    const p = clone(fixture(f));
    p.action = "deleted";
    assert.deepEqual(interpretar(p, cfg, BOT, nada), []);
  }
  const x = clone(fixture("api-issue-updated-state"));
  x.activity.field = "priority";
  assert.deepEqual(interpretar(x, cfg, BOT, nada), []);
  const y = clone(fixture("api-issue-created"));
  y.event = "cycle";
  assert.deepEqual(interpretar(y, cfg, BOT, nada), []);
});

test("sigilo: nada de descrição ou comentário nos avisos nem nas mensagens", () => {
  const marcas = ["TEXTO-SIGILOSO-DESCRICAO", "TEXTO-SIGILOSO-COMENTARIO"];
  let total = 0;
  for (const f of arquivos) {
    const bruto = JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { corpo: string };
    const p = JSON.parse(bruto.corpo) as PayloadPlane;
    const d = p.data as unknown as Record<string, unknown>;
    const segredos = [...marcas, d.description_html, d.description_stripped, d.comment_html, d.comment_stripped].filter(
      (s): s is string => typeof s === "string" && s.length > 0
    );
    // variante em que o ator não é o responsável, para gerar também avisos de atribuição
    const v = clone(p);
    v.activity.actor = { ...v.activity.actor, id: "outra-pessoa" };
    v.activity.old_value = Array.isArray(v.activity.old_value) ? [] : v.activity.old_value;
    for (const payload of [p, v]) {
      for (const a of interpretar(payload, cfg, BOT, nada)) {
        total++;
        const resumo =
          a.tipo === "comentario"
            ? {
                ...a.ref,
                identificador: "SISC-1",
                titulo: "t",
                estado: "e",
                prioridade: "high",
                responsaveis: [],
              }
            : undefined;
        const saidas = [
          JSON.stringify(a),
          JSON.stringify(
            montarMensagem(a, cfg, { issueDoComentario: resumo, estadoAnterior: "Backlog", nomeProjeto: "Sisconforme" })
          ),
          JSON.stringify(montarMensagem(a, cfg)),
        ];
        for (const s of saidas) for (const seg of segredos) assert.ok(!s.includes(seg), `${f} vazou ${seg}`);
      }
    }
  }
  assert.ok(total > 5);
});
