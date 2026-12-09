import { test } from "node:test";
import assert from "node:assert/strict";
import { formularioCriarIssue } from "../src/slack/formulario.ts";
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
  projetos: [
    { projectId: "p1", identificador: "SISC", canal: "C1" },
    { projectId: "p2", identificador: "TRAMA", canal: "C2" },
    { projectId: "p3", identificador: "SEMD", canal: "" },
  ],
  emails: {},
};

// biome-ignore lint: acesso solto à estrutura de blocos do Slack
type Bloco = any;

function blocos(canal: string): Bloco[] {
  return formularioCriarIssue(cfg, {
    textoInicial: "\n  Primeira linha\nsegunda",
    canal,
    permalink: "https://s/p",
    ts: "1.2",
  }).blocks as Bloco[];
}

test("modal: callback_id, título inicial, limite de 255 e responsável opcional", () => {
  const v = formularioCriarIssue(cfg, {
    textoInicial: "Primeira linha\nsegunda",
    canal: "C1",
    permalink: "https://s/p",
  });
  assert.equal(v.type, "modal");
  assert.equal((v as { callback_id?: string }).callback_id, "criar_issue_modal");
  const [, titulo, resp] = v.blocks as Bloco[];
  assert.equal(titulo.element.type, "plain_text_input");
  assert.equal(titulo.element.max_length, 255);
  assert.equal(titulo.element.initial_value, "Primeira linha");
  assert.equal(resp.element.type, "users_select");
  assert.equal(resp.optional, true);
});

test("projeto: só projetos com canal, pré-selecionado pelo canal da mensagem", () => {
  const [projeto] = blocos("C2");
  assert.equal(projeto.element.type, "static_select");
  assert.deepEqual(
    projeto.element.options.map((o: Bloco) => o.value),
    ["p1", "p2"]
  );
  assert.equal(projeto.element.initial_option.value, "p2");
  assert.equal(blocos("C-outro")[0].element.initial_option, undefined);
});

test("private_metadata devolve texto, permalink, canal e ts", () => {
  const v = formularioCriarIssue(cfg, { textoInicial: "oi", canal: "C1", permalink: "https://s/p", ts: "9.9" });
  assert.deepEqual(JSON.parse((v as { private_metadata: string }).private_metadata), {
    texto: "oi",
    permalink: "https://s/p",
    canal: "C1",
    ts: "9.9",
  });
});

test("texto longo: private_metadata cabe em 3000 e leva a marca de corte", () => {
  const texto = 'linha "com aspas"\n😀 acentuação\n'.repeat(250).slice(0, 5000);
  const v = formularioCriarIssue(cfg, { textoInicial: texto, canal: "C1", permalink: "https://s/p", ts: "1.2" });
  const bruto = (v as { private_metadata: string }).private_metadata;
  assert.ok(bruto.length <= 3000);
  const m = JSON.parse(bruto) as { texto: string; permalink: string; canal: string; ts: string };
  assert.ok(m.texto.endsWith("[texto cortado; veja a mensagem original]"));
  assert.ok(m.texto.startsWith('linha "com aspas"\n'));
  assert.ok(texto.startsWith(m.texto.slice(0, 100)));
  assert.equal(m.canal, "C1");
  assert.equal(m.ts, "1.2");
});

test("texto curto não leva a marca de corte", () => {
  const v = formularioCriarIssue(cfg, { textoInicial: "curto", canal: "C1", permalink: "x" });
  assert.equal(JSON.parse((v as { private_metadata: string }).private_metadata).texto, "curto");
});
