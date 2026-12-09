import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneApi } from "../src/plane/api.ts";
import { criarIssueDaMensagem, descricaoHtml, tituloDe } from "../src/acoes/criar-issue.ts";
import { cfg, fetchFalso, type Chamada } from "./ajuda.ts";

const ANA = { id: "ua", email: "ana@x.gov", display_name: "ana" };

test("tituloDe: corta em 255, usa 1ª linha não vazia, padrão", () => {
  assert.equal(tituloDe("a".repeat(300)).length, 255);
  assert.equal(tituloDe("\n\n  oi  \nresto"), "oi");
  assert.equal(tituloDe(""), "Issue criada pelo Slack");
  assert.equal(tituloDe("  \n "), "Issue criada pelo Slack");
});

test("tituloDe corta por code point, sem deixar surrogate solto", () => {
  assert.equal(Array.from(tituloDe("😀".repeat(300))).length, 255);
  const t = tituloDe("a".repeat(254) + "😀😀");
  assert.equal(Array.from(t).length, 255);
  assert.equal(t.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ""), "a".repeat(254));
});

test("tituloDe: linha só de zero-width conta como vazia", () => {
  assert.equal(tituloDe("​﻿‍\nreal"), "real");
  assert.equal(tituloDe("​‌"), "Issue criada pelo Slack");
});

test("descricaoHtml: aspas no permalink e autor escapados", () => {
  const h = descricaoHtml("x", "<b>Ana&Co", 'https://s/"onclick="x');
  assert.ok(h.includes('href="https://s/&quot;onclick=&quot;x"'));
  assert.ok(h.includes("Criada por &lt;b&gt;Ana&amp;Co, via Slack"));
});

test("descricaoHtml escapa texto e permalink, quebras viram <br>", () => {
  const h = descricaoHtml("<script>&\nlinha2", "Ana", "https://s/x?a=1&b=2");
  assert.ok(h.includes("<p>&lt;script&gt;&amp;<br>linha2</p>"));
  assert.ok(h.includes('<p>Criada por Ana, via Slack: <a href="https://s/x?a=1&amp;b=2">mensagem original</a></p>'));
});

function montar(opts: { falha?: boolean; membros?: unknown[] }) {
  const { fn, chamadas } = fetchFalso((c: Chamada) => {
    if (opts.falha) return { status: 500, corpo: {} };
    if (c.url.endsWith("/members/")) return { corpo: opts.membros ?? [ANA] };
    if (c.metodo === "POST") return { corpo: { id: "i9" } };
    return {
      corpo: {
        id: "i9",
        name: "t",
        sequence_id: 42,
        project: "p1",
        priority: "none",
        state: { id: "s", name: "x", group: "backlog" },
        assignees: [],
      },
    };
  });
  return { api: new PlaneApi(cfg, fn), chamadas };
}
const DADOS = { projectId: "p1", titulo: "T", texto: "corpo", permalink: "https://s/p", autor: "Ana" };

test("responsável com conta: assignees [id] e mensagem com URL", async () => {
  const { api, chamadas } = montar({});
  const r = await criarIssueDaMensagem({ ...DADOS, responsavelEmailSlack: "Ana@x.gov" }, { api, cfg });
  assert.equal(r.ok, true);
  const post = chamadas.find((c) => c.metodo === "POST")!;
  assert.deepEqual((post.corpo as { assignees: string[] }).assignees, ["ua"]);
  assert.equal(r.ok && r.url, "https://plane.exemplo/semec/browse/SISC-42/");
  assert.equal(r.mensagem, "Issue SISC-42 criada: https://plane.exemplo/semec/browse/SISC-42/");
});

test("responsável sem conta: cria sem responsável e avisa", async () => {
  const { api, chamadas } = montar({});
  const r = await criarIssueDaMensagem({ ...DADOS, responsavelEmailSlack: "zé@x.gov" }, { api, cfg });
  assert.equal(r.ok, true);
  const post = chamadas.find((c) => c.metodo === "POST")!;
  assert.deepEqual((post.corpo as { assignees: string[] }).assignees, []);
  assert.match(r.mensagem, /sem responsável/);
  assert.match(r.mensagem, /SISC-42/);
});

test("sem responsável informado: sem aviso extra", async () => {
  const { api } = montar({});
  const r = await criarIssueDaMensagem(DADOS, { api, cfg });
  assert.equal(r.mensagem, "Issue SISC-42 criada: https://plane.exemplo/semec/browse/SISC-42/");
});

test("Plane fora: ok false sem vazar erro", async () => {
  const { api } = montar({ falha: true });
  const logs: string[] = [];
  const r = await criarIssueDaMensagem(DADOS, { api, cfg, log: (m) => logs.push(m) });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /Não consegui falar com o Plane/);
  assert.equal(logs.length, 1);
});

test("descricaoHtml sem permalink: linha de origem sem link", () => {
  const h = descricaoHtml("x", "Ana", "");
  assert.ok(h.includes("<p>Criada por Ana, via Slack</p>"));
  assert.ok(!h.includes("<a "));
});
