import { test } from "node:test";
import assert from "node:assert/strict";
import { carregarConfig, emailPlaneDe, emailSlackDe, projetoPorCanal, projetoPorId } from "../src/config.ts";

const base: NodeJS.ProcessEnv = {
  SLACK_BOT_TOKEN: "xoxb-1",
  SLACK_APP_TOKEN: "xapp-1",
  PLANE_API_URL: "http://api:8000",
  PLANE_URL: "https://plane.exemplo",
  PLANE_WORKSPACE: "semec",
  PLANE_API_KEY: "chave",
  PLANE_WEBHOOK_SECRET: "segredo",
};
const projetos = JSON.stringify([
  { projectId: "p1", identificador: "SISC", canal: "C1" },
  { projectId: "p2", identificador: "FERR", canal: "" },
]);
const ler = () => projetos;

test("falta variável obrigatória", () => {
  const env = { ...base };
  delete env.PLANE_API_KEY;
  assert.throws(() => carregarConfig(env, ler), /PLANE_API_KEY/);
});

test("PORTA ausente vira 3000", () => {
  assert.equal(carregarConfig(base, ler).porta, 3000);
  assert.equal(carregarConfig({ ...base, PORTA: "4000" }, ler).porta, 4000);
});

test("EMAILS_JSON ausente vira {}", () => {
  assert.deepEqual(carregarConfig(base, ler).emails, {});
});

test("PROJETOS_JSON padrão é ./projetos.json", () => {
  let lido = "";
  carregarConfig(base, (p) => ((lido = p), projetos));
  assert.equal(lido, "./projetos.json");
});

test("emailSlackDe usa a exceção e ignora maiúsculas", () => {
  const cfg = carregarConfig({ ...base, EMAILS_JSON: '{"Ana@gmail.com":"ana@portovelho.ro.gov.br"}' }, ler);
  assert.equal(emailSlackDe(cfg, "ana@GMAIL.com"), "ana@portovelho.ro.gov.br");
  assert.equal(emailPlaneDe(cfg, "ANA@portovelho.ro.gov.br"), "ana@gmail.com");
  assert.equal(emailSlackDe(cfg, "Outro@X.com"), "outro@x.com");
  assert.equal(emailPlaneDe(cfg, "Outro@X.com"), "outro@x.com");
});

test("projetoPorCanal e projetoPorId", () => {
  const cfg = carregarConfig(base, ler);
  assert.equal(projetoPorCanal(cfg, "")?.identificador, undefined);
  assert.equal(projetoPorCanal(cfg, "C1")?.identificador, "SISC");
  assert.equal(projetoPorId(cfg, "p2")?.identificador, "FERR");
  assert.equal(projetoPorId(cfg, "zz"), undefined);
});
