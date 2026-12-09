import type { Aviso, RefIssue, ResumoIssue } from "../avisos.ts";
import type { Config } from "../config.ts";

/** Escapa o que o Slack interpreta em mrkdwn. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const PRIORIDADES: Record<string, string> = {
  urgent: "Urgente",
  high: "Alta",
  medium: "Média",
  low: "Baixa",
  none: "Sem prioridade",
};

function linkIssue(cfg: Config, i: ResumoIssue): string {
  return `${cfg.planeUrl}/${cfg.workspace}/browse/${i.identificador}/`;
}

function citacao(cfg: Config, i: ResumoIssue): string {
  return `<${linkIssue(cfg, i)}|${esc(i.identificador)}> ${esc(i.titulo)}`;
}

function detalhes(i: ResumoIssue): string {
  const quem = i.responsaveis.length ? i.responsaveis.map(esc).join(", ") : "sem responsável";
  const prio = PRIORIDADES[i.prioridade] ?? esc(i.prioridade);
  return `Estado: ${esc(i.estado)} · Prioridade: ${prio} · Responsáveis: ${quem}`;
}

function botao(ref: RefIssue) {
  return {
    type: "actions",
    elements: [
      {
        type: "button",
        text: { type: "plain_text", text: "Pegar pra mim" },
        action_id: "pegar_pra_mim",
        value: JSON.stringify({ projectId: ref.projectId, issueId: ref.issueId }),
      },
    ],
  };
}

function secao(texto: string) {
  return { type: "section", text: { type: "mrkdwn", text: texto } };
}

/** O webhook pode vir sem o autor da ação; a mensagem não pode começar com um espaço vazio. */
function autor(quem: string): string {
  return esc(quem.trim() || "Alguém");
}

export function montarMensagem(
  a: Aviso,
  cfg: Config,
  issueDoComentario?: ResumoIssue
): { text: string; blocks: unknown[] } {
  switch (a.tipo) {
    case "issue_criada": {
      const texto = `Nova issue ${esc(a.issue.identificador)}: ${esc(a.issue.titulo)}`;
      return {
        text: texto,
        blocks: [secao(`Nova issue: ${citacao(cfg, a.issue)}\n${detalhes(a.issue)}`), botao(a.issue)],
      };
    }
    case "estado_mudou": {
      const texto = `${autor(a.quem)} mudou ${esc(a.issue.identificador)} para ${esc(a.issue.estado)}`;
      return {
        text: texto,
        blocks: [secao(`${autor(a.quem)} mudou o estado de ${citacao(cfg, a.issue)} para *${esc(a.issue.estado)}*`)],
      };
    }
    case "atribuido": {
      const texto = `${autor(a.quem)} atribuiu ${esc(a.issue.identificador)} a você`;
      return {
        text: texto,
        blocks: [secao(`${autor(a.quem)} atribuiu a você: ${citacao(cfg, a.issue)}\n${detalhes(a.issue)}`)],
      };
    }
    case "comentario": {
      // O webhook de comentário só traz o uuid da issue. Sem o resumo (buscado na API), o link
      // usa a rota /projects/:projectId/issues/:issueId, que o app web também atende.
      const alvo = issueDoComentario
        ? citacao(cfg, issueDoComentario)
        : `<${cfg.planeUrl}/${cfg.workspace}/projects/${a.ref.projectId}/issues/${a.ref.issueId}|uma issue>`;
      const id = issueDoComentario?.identificador ?? "uma issue";
      return {
        text: `${autor(a.quem)} comentou em ${esc(id)}`,
        blocks: [secao(`${autor(a.quem)} comentou em ${alvo}`)],
      };
    }
  }
}
