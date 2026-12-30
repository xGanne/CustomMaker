---
name: etapa
description: Executa uma etapa dos planos de docs/planos (ex. /etapa D1 do desktop, /etapa M2 do mobile, /etapa D3 item 9), da reprodução do problema até os commits, parando antes do push. Usar quando o usuário pedir para fazer ou continuar uma etapa ou item do plano.
---

# Executar uma etapa do plano

`D<n>` está em `docs/planos/PLANO_UX_DESKTOP.md`; `M<n>`, em `docs/planos/PLANO_UX_MOBILE.md`.
Sem etapa informada, mostre a tabela de Status dos dois, sugira a próxima e espere a escolha.
Uma etapa por vez. Não avance para a seguinte sozinho.

## 1. Preparar

1. Leia a etapa, a linha dela em "Decisões em aberto" e o `git status`. Mudanças alheias na pasta não
   entram nos commits; se estiverem nos mesmos arquivos, pergunte antes.
2. Faça as perguntas em aberto da etapa de uma vez, com a recomendação do plano. Sem perguntas, siga.
3. Confira se o código ainda é como o plano descreve. Se um item já foi resolvido ou mudou, avise e
   ajuste o plano.
4. Crie a branch da etapa a partir da `main` atualizada: `feat/<descricao-curta>` (ou `fix/`).

## 2. Cada item

1. **Reproduza.** Itens **[L]** só foram vistos no código: escreva um teste que falhe ou mostre o
   problema rodando. Se não reproduzir, não corrija no escuro: marque no plano e siga para o próximo.
2. **Pense no que pode quebrar** antes de escrever: lista vazia, 200 imagens, texto longo, diálogo
   fechado no meio, tarefa cancelada, os "Cuidados" do item.
3. **Implemente** só o item. Outro problema encontrado: correção de poucas linhas entra junto e é
   citada; o resto vira linha nova no plano.
4. **Teste** só o escopo, numa chamada:
   - Desktop: `.venv/Scripts/python.exe scripts/test_changed.py`
   - Mobile, em `web/`: `npx vitest related --run <arquivos>` e `npm run typecheck`
   Falha fora do escopo: avise uma vez e siga.
5. **Commit** do item, sem esperar a etapa toda, no formato do `CLAUDE.md`.

## 3. Fechar a etapa

1. Se mudou tela, use a skill `print` com `"antes"` na versão anterior à etapa, e confira as imagens.
   No mobile, inclua passos `conferir` para cada item, só do que a etapa mudou.
2. Confira cada "Pronto quando". O que só dá para ver num celular de verdade fica como roteiro curto
   para o usuário, e não como concluído.
3. Atualize a tabela de Status (situação, commits, itens pendentes) num commit `docs(planos)`.
4. **Pare antes do push.** Responda com: o que mudou para quem usa, o que foi testado, o que ficou
   pendente, os prints e a pergunta sobre enviar a branch e abrir o PR (modelo em `.github/`).
