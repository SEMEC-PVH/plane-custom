/**
 * Repete `tentativa` até ela dar certo, esperando entre as falhas com recuo exponencial
 * (`inicialMs`, dobrando, até `maxMs`). Cada falha vai para o log; nunca desiste nem lança.
 */
export async function repetirAteConseguir(
  tentativa: () => Promise<void>,
  opcoes: {
    log: (msg: string) => void;
    esperar?: (ms: number) => Promise<void>;
    inicialMs?: number;
    maxMs?: number;
  }
): Promise<void> {
  const esperar = opcoes.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const maxMs = opcoes.maxMs ?? 60_000;
  let espera = opcoes.inicialMs ?? 5_000;
  for (let n = 1; ; n++) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- tentativas em sequência, de propósito
      await tentativa();
      return;
    } catch (e) {
      opcoes.log(
        `ponte-slack: inicialização falhou (tentativa ${n}), nova tentativa em ${espera / 1000} s: ${String(e)}`
      );
    }
    // oxlint-disable-next-line no-await-in-loop -- recuo entre tentativas
    await esperar(espera);
    espera = Math.min(espera * 2, maxMs);
  }
}
