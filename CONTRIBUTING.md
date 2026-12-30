# Como contribuir

Toda mudança entra por **Pull Request** (PR). Ninguém faz commit direto na `main`.

## Fluxo de trabalho

1. **Atualize a `main`:** `git switch main` e `git pull`.
2. **Crie uma branch** com o tipo e um nome curto: `git switch -c feat/token-nas-configuracoes`.
3. **Faça os commits** no formato abaixo, um assunto por commit.
4. **Teste só o que mudou:**
   - Desktop: `python scripts/test_changed.py`
   - Mobile, em `web/`: `npx vitest related --run <arquivos>` e `npm run typecheck`
5. **Envie a branch e abra o PR:** `git push -u origin <branch>`. Preencha o modelo que aparece. Um assunto por PR.
6. **Revisão:** os testes do GitHub precisam ficar verdes. Se mexeu no app do celular, baixe o APK do PR em
   **Checks › App Android › Artifacts** e teste no aparelho. O PR não publica nada.
7. **Merge:** use **"Squash and merge"**. O título do PR vira o commit na `main`, então ele também segue o formato.
   Depois, apague a branch.

## O que acontece no merge

| Mudou | O que sai sozinho |
|---|---|
| App do celular (`web/`) | Site atualizado e novo APK de teste no link fixo |
| App do PC | Só os testes. A versão nova sai com uma tag `v*` (veja `src/version.py`) |
| Só documentos | Nada |

O `.exe` só é montado numa versão, quando muda o empacotamento ou pelo botão **Run workflow** em Actions › Testes.

## Formato dos commits e dos títulos de PR

```
<tipo>(<área opcional>): <descrição curta, em minúsculas e sem acentos>
```

Exemplos: `feat(web): avisos numa faixa fixa`, `fix(desktop): lote com desfazer`, `docs(planos): etapa m1 pronta`.

| Tipo | Quando usar |
|---|---|
| `feat` | Função nova |
| `fix` | Correção |
| `perf` | Desempenho |
| `refactor` | Código que não muda o comportamento |
| `test` | Testes |
| `docs` | Documentação e planos |
| `build` | Dependências e empacotamento |
| `ci` | GitHub Actions |
| `chore` | Manutenção e ferramentas |

**Áreas comuns:** `desktop`, `web`, `android`, `planos`.

**Nomes de branch:** `<tipo>/<descricao-curta>`, com o tipo do commit principal: `fix/borda-no-lote`.

## O que nunca vai para o Git

`.env`, tokens, chaves de assinatura e dados pessoais. O repositório é público: confira o `git status` antes de
cada commit.
