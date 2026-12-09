import type { types } from "@slack/bolt";
import { projetoPorCanal, type Config } from "../config.ts";
import { tituloDe } from "../acoes/criar-issue.ts";

export type View = types.ModalView;

export const CALLBACK_MODAL = "criar_issue_modal";

export type Metadados = { texto: string; permalink: string; canal: string; ts: string };

const LIMITE_METADADOS = 3000;
const MARCA_CORTE = "\n[texto cortado; veja a mensagem original]";

/** O Slack recusa private_metadata acima de 3000 caracteres; corta o texto (por caractere) e avisa. */
function metadadosCabendo(m: Metadados): Metadados {
  const cabe = (t: string) => JSON.stringify({ ...m, texto: t }).length <= LIMITE_METADADOS;
  if (cabe(m.texto)) return m;
  const letras = Array.from(m.texto);
  const monta = (n: number) => letras.slice(0, n).join("") + MARCA_CORTE;
  let ini = 0;
  let fim = letras.length;
  while (ini < fim) {
    const meio = Math.ceil((ini + fim) / 2);
    if (cabe(monta(meio))) ini = meio;
    else fim = meio - 1;
  }
  return { ...m, texto: monta(ini) };
}

/** Formulário do atalho "Criar issue no Plane": projeto, título e responsável. */
export function formularioCriarIssue(
  cfg: Config,
  origem: { textoInicial: string; canal: string; permalink: string; ts?: string }
): View {
  const opcoes = cfg.projetos
    .filter((p) => p.canal)
    .map((p) => ({ text: { type: "plain_text" as const, text: p.identificador }, value: p.projectId }));
  const atual = projetoPorCanal(cfg, origem.canal);
  const inicial = atual ? opcoes.find((o) => o.value === atual.projectId) : undefined;
  const metadados = metadadosCabendo({
    texto: origem.textoInicial,
    permalink: origem.permalink,
    canal: origem.canal,
    ts: origem.ts ?? "",
  });

  return {
    type: "modal",
    callback_id: CALLBACK_MODAL,
    title: { type: "plain_text", text: "Criar issue no Plane" },
    submit: { type: "plain_text", text: "Criar" },
    close: { type: "plain_text", text: "Cancelar" },
    private_metadata: JSON.stringify(metadados),
    blocks: [
      {
        type: "input",
        block_id: "projeto",
        label: { type: "plain_text", text: "Projeto" },
        element: {
          type: "static_select",
          action_id: "projeto",
          placeholder: { type: "plain_text", text: "Escolha o projeto" },
          options: opcoes,
          ...(inicial ? { initial_option: inicial } : {}),
        },
      },
      {
        type: "input",
        block_id: "titulo",
        label: { type: "plain_text", text: "Título" },
        element: {
          type: "plain_text_input",
          action_id: "titulo",
          max_length: 255,
          initial_value: tituloDe(origem.textoInicial),
        },
      },
      {
        type: "input",
        block_id: "responsavel",
        optional: true,
        label: { type: "plain_text", text: "Responsável" },
        element: { type: "users_select", action_id: "responsavel" },
      },
    ],
  };
}
