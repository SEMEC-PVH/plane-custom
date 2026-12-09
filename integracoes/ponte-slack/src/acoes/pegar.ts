import { emailPlaneDe, projetoPorId, type Config } from "../config.ts";
import type { RefIssue } from "../avisos.ts";
import type { PlaneApi } from "../plane/api.ts";

export type Resultado = { ok: true; mensagem: string } | { ok: false; mensagem: string };

export type Supressor = {
  suprimir(issueId: string, pessoaId: string): void;
  suprimido(issueId: string, pessoaId: string): boolean;
};

const chave = (i: string, p: string) => `${i}:${p}`;

/** Lembra por `validadeMs` que a atribuição foi feita pela ponte, para não avisar a própria pessoa de novo. */
export function criarSupressor(agora: () => number, validadeMs = 120_000): Supressor {
  const ate = new Map<string, number>();
  return {
    suprimir(issueId, pessoaId) {
      ate.set(chave(issueId, pessoaId), agora() + validadeMs);
    },
    suprimido(issueId, pessoaId) {
      const k = chave(issueId, pessoaId);
      const limite = ate.get(k);
      if (limite === undefined) return false;
      if (limite <= agora()) {
        ate.delete(k);
        return false;
      }
      return true;
    },
  };
}

const NOME_ESTADO = "Em andamento";

export function escapar(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function pegarPraMim(
  ref: RefIssue,
  quem: { emailSlack: string; nome: string },
  deps: {
    api: PlaneApi;
    cfg: Config;
    suprimir: (issueId: string, pessoaId: string) => void;
    log?: (msg: string) => void;
  }
): Promise<Resultado> {
  try {
    const { api, cfg } = deps;
    const log = deps.log ?? console.error;
    const emailPlane = emailPlaneDe(cfg, quem.emailSlack);
    const pessoa = (await api.membros()).find((m) => m.email?.toLowerCase() === emailPlane);
    if (!pessoa) {
      return {
        ok: false,
        mensagem: `Seu e-mail (${quem.emailSlack}) não tem conta no Plane. Peça para entrar no workspace e tente de novo.`,
      };
    }

    // O PATCH do Plane descarta, sem erro, responsáveis que não são membros ativos do projeto
    // com papel de membro ou admin (role >= 15). Confere antes, para não escrever nada à toa.
    const membro = (await api.membrosDoProjeto(ref.projectId)).find((m) => m.id === pessoa.id);
    if (!membro || membro.is_active !== true || !(membro.role >= 15)) {
      const projeto = projetoPorId(cfg, ref.projectId)?.identificador ?? ref.projectId;
      return { ok: false, mensagem: `Você não é membro do projeto ${projeto} no Plane; peça para te adicionarem.` };
    }

    const issue = await api.issue(ref);
    // Falha fechado: sem a lista de responsáveis confiável, um PATCH poderia remover colegas.
    if (!Array.isArray(issue.assignees) || issue.assignees.some((a) => typeof a?.id !== "string")) {
      throw new Error("Resposta do Plane sem a lista de responsáveis");
    }
    const atuais = issue.assignees.map((a) => a.id);
    const jaResponsavel = atuais.includes(pessoa.id);

    let estadoNovo: string | undefined;
    if (issue.state?.group === "backlog" || issue.state?.group === "unstarted") {
      const estados = await api.estados(ref.projectId);
      estadoNovo = (estados.find((e) => e.name === NOME_ESTADO) ?? estados.find((e) => e.group === "started"))?.id;
    }

    if (jaResponsavel && !estadoNovo) return { ok: true, mensagem: "Esta issue já estava com você." };

    const dados: { assignees?: string[]; state?: string } = {};
    if (!jaResponsavel) {
      dados.assignees = [...atuais, pessoa.id];
      deps.suprimir(ref.issueId, pessoa.id);
    }
    if (estadoNovo) dados.state = estadoNovo;

    // Corrida inerente: entre o GET acima e este PATCH alguém pode mudar os responsáveis no Plane;
    // como a API substitui a lista inteira, uma mudança feita nesse intervalo se perde. A API
    // pública não tem "acrescentar responsável" nem controle de versão, então fica assim.
    const gravada = await api.alterarIssue(ref, dados);
    if (dados.assignees) {
      const ficaram = new Set(gravada.assignees ?? []);
      for (const id of atuais) {
        if (!ficaram.has(id))
          log(`ponte-slack: o Plane tirou ${id} dos responsáveis da issue ${ref.issueId} ao gravar`);
      }
      if (!ficaram.has(pessoa.id)) {
        log(`ponte-slack: ${pessoa.id} não ficou entre os responsáveis da issue ${ref.issueId} depois do PATCH`);
        return {
          ok: false,
          mensagem: estadoNovo
            ? "O Plane não registrou você como responsável desta issue (o estado pode ter mudado). Confira no Plane."
            : "O Plane não registrou você como responsável desta issue. Confira no Plane.",
        };
      }
    }
    try {
      await api.comentar(ref, `<p>${escapar(quem.nome)} pegou esta issue pelo Slack.</p>`);
    } catch (e) {
      log(`ponte-slack: comentário de "pegar" falhou: ${String(e)}`);
    }
    return {
      ok: true,
      mensagem: estadoNovo ? "Pronto: a issue está com você e em andamento." : "Pronto: a issue está com você.",
    };
  } catch (e) {
    (deps.log ?? console.error)(`ponte-slack: pegar pra mim falhou: ${String(e)}`);
    return { ok: false, mensagem: "Não consegui falar com o Plane agora. Tente de novo em instantes." };
  }
}
