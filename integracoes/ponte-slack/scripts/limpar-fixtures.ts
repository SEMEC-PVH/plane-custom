// Limpa e reassina os fixtures capturados por capturar-webhooks.ts:
//  1. troca e-mails (@semec.local do Plane local; num webhook real, troque o domínio no regex) por
//     @exemplo.gov.br, o que muda o corpo;
//  2. reassina o corpo limpo com "segredo-de-teste" (HMAC-SHA256 hex) e ajusta content-length.
// O webhook local de captura já usava o segredo "segredo-de-teste"; a assinatura original bateu com o
// corpo cru (conferido antes da limpeza), então o esquema é o mesmo.
// Uso: npx tsx scripts/limpar-fixtures.ts   (idempotente: só mexe no que ainda tem e-mail real)
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const SEGREDO_TESTE = "segredo-de-teste";
const pasta = new URL("../teste/fixtures/", import.meta.url);
const assina = (corpo: string) => createHmac("sha256", SEGREDO_TESTE).update(corpo).digest("hex");

for (const nome of readdirSync(pasta).filter((n) => n.endsWith(".json"))) {
  const url = new URL(nome, pasta);
  const fx = JSON.parse(readFileSync(url, "utf8")) as { headers: Record<string, string>; corpo: string };
  const limpo = fx.corpo.replace(/[\w.+-]+@semec\.local/g, (e) => `${e.split("@")[0]}@exemplo.gov.br`);
  if (limpo === fx.corpo && fx.headers["x-plane-signature"] === assina(fx.corpo)) continue;
  fx.corpo = limpo;
  fx.headers["x-plane-signature"] = assina(limpo);
  fx.headers["content-length"] = String(Buffer.byteLength(limpo));
  writeFileSync(url, JSON.stringify(fx, null, 2) + "\n");
  console.log("limpo e reassinado", nome);
}
