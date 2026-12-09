import { emailPlaneDe, projetoPorId, type Config } from "../config.ts";
import type { PlaneApi } from "../plane/api.ts";
import { escapar, type Resultado } from "./pegar.ts";

const TITULO_PADRAO = "Issue criada pelo Slack";

export function tituloDe(texto: string): string {
  const linha = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.replace(/[​-‍﻿]/g, "") !== "");
  return linha ? Array.from(linha).slice(0, 255).join("") : TITULO_PADRAO;
}

export function descricaoHtml(texto: string, autor: string, permalink: string): string {
  const corpo = escapar(texto).replace(/\r?\n/g, "<br>");
  const origem = permalink
    ? `<p>Criada por ${escapar(autor)}, via Slack: <a href="${escapar(permalink).replace(/"/g, "&quot;")}">mensagem original</a></p>`
    : `<p>Criada por ${escapar(autor)}, via Slack</p>`;
  return `<p>${corpo}</p>` + origem;
}

export async function criarIssueDaMensagem(
  dados: {
    projectId: string;
    titulo: string;
    texto: string;
    permalink: string;
    autor: string;
    responsavelEmailSlack?: string;
  },
  deps: { api: PlaneApi; cfg: Config; log?: (msg: string) => void }
): Promise<Resultado & { url?: string }> {
  try {
    const { api, cfg } = deps;
    const projeto = projetoPorId(cfg, dados.projectId);
    if (!projeto) throw new Error(`Projeto ${dados.projectId} fora da configuração`);

    let assignees: string[] = [];
    if (dados.responsavelEmailSlack) {
      const emailPlane = emailPlaneDe(cfg, dados.responsavelEmailSlack);
      const pessoa = (await api.membros()).find((m) => m.email?.toLowerCase() === emailPlane);
      if (pessoa) assignees = [pessoa.id];
    }
    const semResponsavel = Boolean(dados.responsavelEmailSlack) && assignees.length === 0;

    const issue = await api.criarIssue(dados.projectId, {
      name: dados.titulo,
      description_html: descricaoHtml(dados.texto, dados.autor, dados.permalink),
      assignees,
    });
    const ident = `${projeto.identificador}-${issue.sequence_id}`;
    const url = `${cfg.planeUrl}/${cfg.workspace}/browse/${ident}/`;
    const aviso = semResponsavel
      ? ` Ficou sem responsável: ${dados.responsavelEmailSlack} não tem conta no Plane.`
      : "";
    return { ok: true, mensagem: `Issue ${ident} criada: ${url}${aviso}`, url };
  } catch (e) {
    (deps.log ?? console.error)(`ponte-slack: criar issue falhou: ${String(e)}`);
    return { ok: false, mensagem: "Não consegui falar com o Plane agora. Tente de novo em instantes." };
  }
}
