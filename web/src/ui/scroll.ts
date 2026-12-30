/**
 * Rolagem entre telas: tela ou página nova abre no topo, e "voltar" devolve o ponto
 * em que a pessoa estava. Redesenhar a mesma tela não mexe na rolagem.
 *
 * Cada entrada do histórico ganha um número (em history.state); uma entrada sem
 * número é uma tela recém-aberta. O navegador não restaura sozinho porque o conteúdo
 * só existe depois do nosso desenho.
 */
export interface ScrollMemory {
  /** Antes de trocar o conteúdo: guarda a posição da tela que está saindo. Devolve se mudou de tela. */
  beforeRender(): boolean;
  /** Depois de trocar: `content` identifica o que está na tela (outra página = outro conteúdo). */
  afterRender(content: string): void;
}

export function createScrollMemory(): ScrollMemory {
  const positions = new Map<string, { content: string; y: number }>();
  let entry = "";
  let shown = "";
  let entered = false;
  let count = 0;
  const currentEntry = () => (history.state as { entry?: string } | null)?.entry;

  history.scrollRestoration = "manual";
  return {
    beforeRender() {
      entered = !entry || currentEntry() !== entry;
      if (!entered) return false;
      if (entry) positions.set(entry, { content: shown, y: window.scrollY });
      entry = currentEntry() ?? "";
      if (entry) return true;
      entry = `${Date.now()}-${count++}`; // único também depois de recarregar a página
      history.replaceState({ entry }, "");
      return true;
    },
    afterRender(content) {
      if (entered) {
        const saved = positions.get(entry);
        window.scrollTo(0, saved?.content === content ? saved.y : 0);
      } else if (content !== shown) {
        window.scrollTo(0, 0);
      }
      shown = content;
    },
  };
}
