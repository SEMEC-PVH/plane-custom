/** Apresentação do SEMEC Bot: mensagem privada de boas-vindas, disparo único e aba "Início". */
export type Apresentacao = { text: string; blocks: unknown[] };

const secao = (texto: string) => ({ type: "section", text: { type: "mrkdwn", text: texto } });

/** `canais` são ids de canal (`C…`) dos sistemas; repetidos são ignorados. */
export function apresentacao(canais: string[]): Apresentacao {
  const unicos = [...new Set(canais.filter(Boolean))];
  const avisos = [
    "*Avisos de issues do Plane*",
    "Issue criada ou alterada aparece no canal do sistema. Quando alguém atribui uma issue a você, eu aviso aqui, em privado.",
    ...(unicos.length ? [`Canais dos sistemas: ${unicos.map((c) => `<#${c}>`).join(" ")}`] : []),
  ].join("\n");

  return {
    text: "Oi, eu sou o SEMEC Bot: ligo o Slack ao Plane, ao Gitea e ao Portal de Reuniões. Veja o que eu faço.",
    blocks: [
      { type: "header", text: { type: "plain_text", text: "Oi, eu sou o SEMEC Bot 👋" } },
      secao("Eu ligo o Slack da equipe ao *Plane*, ao *Gitea* e ao *Portal de Reuniões*. Veja o que eu faço:"),
      { type: "divider" },
      secao(avisos),
      secao(
        "*Pegar pra mim*\nNos avisos de issue há o botão *Pegar pra mim*: um clique e a issue fica atribuída a você no Plane."
      ),
      secao(
        "*Criar issue no Plane*\nQualquer mensagem pode virar issue: passe o mouse sobre ela → *⋮ Mais ações* → *Criar issue no Plane*, confira o projeto e o título e clique em *Criar*."
      ),
      secao("*Gitea*\nPRs abertos e mesclados, versões e pacotes publicados aparecem no canal do sistema."),
      secao("*Reuniões*\nAs reuniões da equipe publicadas no Portal de Reuniões aparecem no #reunioes."),
      { type: "divider" },
      secao("Dúvidas ou sugestões sobre mim? Fale no #ferramentas."),
    ],
  };
}
