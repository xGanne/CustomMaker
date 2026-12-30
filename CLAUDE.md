# CustomMaker

Editor de customs do Mudae (225×350). Dois apps com o mesmo resultado:

- **Desktop:** Python 3.11 + PySide6. `src/core` (lógica, sem Qt) e `src/qt` (interface).
- **Mobile:** TypeScript + Vite em `web/`, empacotado para Android com Capacitor (`web/android`).

O render do mobile é idêntico ao do PC, pixel a pixel. As regras e máscaras são geradas do Python por
`scripts/export_web_rules.py`, e as customs de referência por `scripts/web_fixtures.py`: não editar os
arquivos gerados à mão.

## Comandos

- Python: sempre `.venv/Scripts/python.exe`.
- Testes do desktop: `python scripts/test_changed.py` (só o que a mudança toca).
- Testes do mobile, em `web/`: `npx vitest related --run <arquivos>`, `npm run typecheck`.
  Entrar na pasta com `C:` maiúsculo (`cd /c/...`): com `c:` o Vitest falha com "failed to find the runner".
- A suíte inteira do desktop roda no CI. Não rodar localmente: pesa na memória da máquina.

## Como trabalhar

- Responder em português, direto ao ponto.
- Planos em `docs/planos/`. Etapas: skill `etapa`. Conferir telas: skill `print`.
- Antes de entregar, prever lista vazia, lista grande, texto longo, cancelamento e falta de internet.
- No celular, desenhar para a tarefa da pessoa, não encolher a tela do desktop.
- Afirmar a causa de um problema só com evidência direta; sem ela, dizer que é hipótese.
- Comentários dizem o que o código faz hoje e por quê. A história da mudança fica no commit.
- Textos de tela em português simples, sem termos técnicos.

## Git

- Toda mudança vai numa branch `<tipo>/<descricao>` e entra por Pull Request, um assunto por PR. Nunca commitar
  direto na `main`. O merge (Squash and merge) é do usuário. Detalhes no [CONTRIBUTING.md](CONTRIBUTING.md).
- Commits: `tipo(escopo): descrição em minúsculas`, sem acentos, como no `git log`. Uma parte pronta por
  commit. Sem coautoria nem crédito de IA na mensagem, em PRs ou em arquivos.
- Push, PR, tag e release só quando o usuário pedir naquela conversa. O merge na `main` publica o site e o
  APK de teste se mudou `web/`; uma tag `v*` publica a versão do desktop.
- O repositório é público: nada de tokens, dados pessoais ou material de trabalho.
