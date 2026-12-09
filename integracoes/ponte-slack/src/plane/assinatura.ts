import { createHmac, timingSafeEqual } from "node:crypto";

/** Confere X-Plane-Signature: HMAC-SHA256 em hex do corpo cru com o segredo do webhook. */
export function assinaturaValida(corpo: Buffer, assinatura: string | undefined, segredo: string): boolean {
  if (!assinatura) return false;
  const esperada = Buffer.from(createHmac("sha256", segredo).update(corpo).digest("hex"), "utf8");
  const recebida = Buffer.from(assinatura, "utf8");
  if (esperada.length !== recebida.length) return false;
  return timingSafeEqual(esperada, recebida);
}
