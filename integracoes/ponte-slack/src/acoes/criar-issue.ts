import { emailPlaneDe, projetoPorId, type Config } from "../config.ts";
import type { IssueGravada, PlaneApi } from "../plane/api.ts";
import { escapar, type Resultado } from "./pegar.ts";

const TITULO_PADRAO = "Issue criada pelo Slack";

export function tituloDe(texto: string): string {
  const linha = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.replace(/[\u200B-\u200D\uFEFF]/g, "") !== "");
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
    /** A pessoa escolhida no Slack não tem e-mail legível (bot, ou falta escopo): cria sem responsável. */
    responsavelSemEmail?: boolean;
  },
  deps: { api: PlaneApi; cfg: Config; log?: (msg: string) => void }
): Promise<Resultado & { url?: string }> {
  const { api, cfg } = deps;
  const log = deps.log ?? console.error;
  let identificador: string;
  let assignees: string[] = [];
  let issue: IssueGravada;
  // Só o que vem antes da issue existir pode terminar em "tente de novo".
  try {
    const projeto = projetoPorId(cfg, dados.projectId);
    if (!projeto) throw new Error(`Projeto ${dados.projectId} fora da configuração`);
    identificador = projeto.identificador;

    if (dados.responsavelEmailSlack) {
      const emailPlane = emailPlaneDe(cfg, dados.responsavelEmailSlack);
      const pessoa = (await api.membros()).find((m) => m.email?.toLowerCase() === emailPlane);
      if (pessoa) assignees = [pessoa.id];
    }

    issue = await api.criarIssue(dados.projectId, {
      name: dados.titulo,
      description_html: descricaoHtml(dados.texto, dados.autor, dados.permalink),
      assignees,
    });
  } catch (e) {
    log(`ponte-slack: criar issue falhou: ${String(e)}`);
    return { ok: false, mensagem: "Não consegui falar com o Plane agora. Tente de novo em instantes." };
  }

  // A issue existe: daqui em diante nada lança nem pede para tentar de novo.
  const ident = issue.sequence_id === undefined ? undefined : `${identificador}-${issue.sequence_id}`;
  const url = ident
    ? `${cfg.planeUrl}/${cfg.workspace}/browse/${ident}/`
    : `${cfg.planeUrl}/${cfg.workspace}/projects/${dados.projectId}/issues/${issue.id}`;
  let aviso = "";
  if (dados.responsavelSemEmail) {
    aviso = " Ficou sem responsável: não consegui o e-mail da pessoa escolhida no Slack (é um bot?).";
  } else if (dados.responsavelEmailSlack && assignees.length === 0) {
    aviso = ` Ficou sem responsável: ${dados.responsavelEmailSlack} não tem conta no Plane.`;
  } else if (assignees.length > 0 && !(issue.assignees ?? []).includes(assignees[0])) {
    // O Plane descarta, sem erro, responsável que não é membro ativo do projeto.
    log(`ponte-slack: o Plane não gravou ${assignees[0]} como responsável da issue ${issue.id}`);
    aviso = ` Ficou sem responsável: ${dados.responsavelEmailSlack} não é membro do projeto ${identificador} no Plane.`;
  }
  return { ok: true, mensagem: `Issue ${ident ?? "nova"} criada: ${url}${aviso}`, url };
}
