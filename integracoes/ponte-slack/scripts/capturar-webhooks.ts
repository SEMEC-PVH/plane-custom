// Servidor que grava cada webhook do Plane em teste/fixtures/ como { headers, corpo }.
// Uso: npx tsx scripts/capturar-webhooks.ts [porta]   (padrão 3999)
// Nome: <X-Plane-Event>-<action>-<field|criada>-<n>.json; "corpo" é o texto cru recebido.
// Os fixtures commitados passaram depois por limpeza (e-mails reais -> @exemplo.gov.br) e foram
// reassinados com o segredo "segredo-de-teste" (HMAC-SHA256 hex do corpo), ver teste/fixtures/LEIAME.md.
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";

const porta = Number(process.argv[2] ?? 3999);
const pasta = new URL("../teste/fixtures/", import.meta.url);
mkdirSync(pasta, { recursive: true });
let n = 0;

createServer((req, res) => {
  const partes: Buffer[] = [];
  req.on("data", (c: Buffer) => partes.push(c));
  req.on("end", () => {
    const corpo = Buffer.concat(partes).toString("utf8");
    let acao = "x";
    let campo = "criada";
    try {
      const p = JSON.parse(corpo);
      acao = p.action ?? "x";
      campo = p.activity?.field ?? "criada";
    } catch {
      // corpo que não é JSON: grava mesmo assim
    }
    const evento = String(req.headers["x-plane-event"] ?? "desconhecido");
    n += 1;
    const nome = `${evento}-${acao}-${campo}-${n}.json`;
    writeFileSync(new URL(nome, pasta), JSON.stringify({ headers: req.headers, corpo }, null, 2) + "\n");
    console.log("gravado", nome);
    res.writeHead(200).end("ok");
  });
}).listen(porta, () => console.log(`ouvindo na porta ${porta}`));
