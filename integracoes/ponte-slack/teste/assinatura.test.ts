import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { assinaturaValida } from "../src/plane/assinatura.ts";
import { CAMPOS, type PayloadPlane } from "../src/plane/tipos.ts";

const SEGREDO = "segredo-de-teste";
const pasta = new URL("./fixtures/", import.meta.url);
const nomes = readdirSync(pasta).filter((n) => n.endsWith(".json"));

function fixture(nome: string): { assinatura: string | undefined; corpo: Buffer } {
  const fx = JSON.parse(readFileSync(new URL(nome, pasta), "utf8"));
  return { assinatura: fx.headers["x-plane-signature"], corpo: Buffer.from(fx.corpo, "utf8") };
}

test("há fixtures das duas origens (API pública e app web)", () => {
  assert.ok(nomes.some((n) => n.startsWith("api-")));
  assert.ok(nomes.some((n) => n.startsWith("app-")));
});

test("todo fixture gravado, com o segredo de teste, é válido", () => {
  for (const n of nomes) {
    const { assinatura, corpo } = fixture(n);
    assert.equal(assinaturaValida(corpo, assinatura, SEGREDO), true, n);
  }
});

test("segredo errado é inválido", () => {
  const { assinatura, corpo } = fixture(nomes[0]!);
  assert.equal(assinaturaValida(corpo, assinatura, "outro-segredo"), false);
});

test("um byte do corpo trocado é inválido", () => {
  const { assinatura, corpo } = fixture(nomes[0]!);
  const alterado = Buffer.from(corpo);
  alterado[alterado.length - 3] = alterado[alterado.length - 3]! ^ 1;
  assert.equal(assinaturaValida(alterado, assinatura, SEGREDO), false);
});

test("cabeçalho ausente ou vazio é inválido", () => {
  const { corpo } = fixture(nomes[0]!);
  assert.equal(assinaturaValida(corpo, undefined, SEGREDO), false);
  assert.equal(assinaturaValida(corpo, "", SEGREDO), false);
});

test("assinatura de outro tamanho é inválida, sem lançar exceção", () => {
  const { assinatura, corpo } = fixture(nomes[0]!);
  assert.equal(assinaturaValida(corpo, assinatura!.slice(0, -2), SEGREDO), false);
  assert.equal(assinaturaValida(corpo, assinatura + "00", SEGREDO), false);
  assert.equal(assinaturaValida(corpo, "não-é-hex-nem-do-tamanho", SEGREDO), false);
});

test("CAMPOS cobre os nomes que o Plane realmente mandou", () => {
  for (const n of nomes) {
    const p = JSON.parse(JSON.parse(readFileSync(new URL(n, pasta), "utf8")).corpo) as PayloadPlane;
    const campo = p.activity.field;
    if (campo === null) continue;
    const conhecidos: readonly string[] = [...CAMPOS.estado, ...CAMPOS.responsaveis];
    assert.ok(conhecidos.includes(campo), `${n}: campo ${campo} fora de CAMPOS`);
  }
  for (const c of ["state_id", "state", "assignee_ids", "assignees"]) {
    assert.ok([...CAMPOS.estado, ...CAMPOS.responsaveis].includes(c as never), c);
  }
});

test("o payload gravado traz o formato que a ponte espera", () => {
  const criada = nomes.find((n) => n.includes("issue-created"))!;
  const p = JSON.parse(JSON.parse(readFileSync(new URL(criada, pasta), "utf8")).corpo) as PayloadPlane;
  assert.equal(p.event, "issue");
  assert.equal(p.action, "created");
  assert.equal(p.workspace_slug, "semec");
});
