---
name: print
description: Tira prints das telas do CustomMaker, no desktop (Qt) ou no mobile (app web/Android), com antes e depois lado a lado. Usar quando o usuário pedir para ver uma tela ("me mostra", "como ficou"), e para conferir uma mudança visual antes de entregar.
---

# Print das telas

Não escreva script de print do zero: monte a configuração e rode o roteiro. Ele abre o app sem
aparecer na tela, com dados em pasta temporária, a rede bloqueada e o Danbooru e o ImgChest
simulados. A configuração, a sessão e o `.env` do usuário não são lidos nem alterados.

## Passo a passo

1. Escreva o JSON da configuração no scratchpad.
2. Rode, na raiz do projeto: `.venv/Scripts/python.exe .claude/skills/print/scripts/print.py <config.json>`.
   Desktop e mobile podem rodar ao mesmo tempo. Dois do mobile com `antes`, não: usam a mesma cópia.
3. Abra cada imagem com Read antes de mostrar: o passo chegou onde devia? Há texto cortado?
4. Informe o caminho dos arquivos (`.prints/<nome>-<print>.png`, fora do git) e diga em uma ou duas
   frases o que eles mostram.

## Configuração

```json
{
  "nome": "D4-online",
  "app": "desktop",
  "tamanho": [1366, 728],
  "antes": "HEAD",
  "prints": [
    { "nome": "busca", "passos": [{ "aba": "Online" }, { "buscar": "hatsune_miku" }, { "marcar_resultados": 2 }] }
  ]
}
```

- `app`: `desktop` ou `mobile`.
- `tamanho`: padrão 1440×920 no desktop e 390×844 no mobile. Conferir também 1366×728 e 1920×1040, ou
  800×390 (celular deitado).
- `antes`: versão antiga (`HEAD` para mudanças sem commit, `main`, um commit). Sem ele, só a atual.
- `amostras`: pasta com imagens próprias. Sem ela, usa imagens geradas, sempre iguais, uma com nome longo.
- `tema` (desktop): chave de `UI_THEMES`.
- `site` (mobile): `true` mostra a versão do navegador; o padrão é o app Android.
- `armazenamento` (mobile): preferências já salvas, ex.: `{"imgchestToken": "exemplo"}`. Nunca um token real.
- `prints`: em sequência, na mesma sessão; cada um continua de onde o anterior parou.

Textos entre barras são expressão regular (`"/^Gerar/"`); sem barras, texto exato.

### Passos do desktop

| Passo | Exemplo |
|---|---|
| `imagens` (quantas abrir) | `{"imagens": 6}` |
| `selecionar_imagem` | `{"selecionar_imagem": 2}` |
| `aba` (janela ou diálogo aberto) | `{"aba": "Online"}` |
| `buscar` no Danbooru simulado | `{"buscar": "hatsune_miku"}` |
| `marcar_resultados` | `{"marcar_resultados": 3}` |
| `comando` da paleta, por id ou título | `{"comando": "review.open"}` |
| `clicar` (texto ou tooltip do botão) | `{"clicar": "Aplicar a Todas"}` |
| `escolher` (seletor que tem a opção) | `{"escolher": "Brown"}` |
| `preencher` (pelo texto de exemplo) | `{"preencher": {"campo": "Nome do preset", "valor": "Teste"}}` |
| `imgchest` (simula o envio, com quantas falhas) | `{"imgchest": 1}` |
| `tamanho`, `rolar`, `tecla`, `esperar` (ms) | `{"rolar": "fim"}`, `{"tecla": "Esc"}` |

Com um diálogo aberto, os passos e o print valem para ele. `"alvo": "janela"` no print força a janela
principal.

### Passos do mobile

| Passo | Exemplo |
|---|---|
| `buscar` (na tela inicial) | `{"buscar": "hatsune_miku"}` |
| `marcar` (primeiras miniaturas) | `{"marcar": 3}` |
| `clicar` (texto, `aria-label` ou CSS) | `{"clicar": "/^Enquadrar/"}`, `{"clicar": {"css": ".card", "indice": 4}}` |
| `preencher` e `escolher` (pelo rótulo) | `{"escolher": {"campo": "Estilo", "opcao": "Dupla"}}` |
| `tela` (`escolher`, `gerar`, `config`...) | `{"tela": "config"}` |
| `voltar`, `recarregar`, `rolar`, `tamanho`, `esperar` | `{"recarregar": true}`, `{"rolar": "fim"}` |
| `js` (o que os outros não cobrem) | `{"js": "document.activeElement.blur()"}` |
| `imgchest` (`recusar` ou `aceitar` o token) | `{"imgchest": "recusar"}` |
| `conferir` (condição em JS, com espera de 2 s) | `{"conferir": {"diz": "abre no topo", "js": "scrollY === 0"}}` |

### Conferir uma mudança do mobile

Com passos `conferir`, o roteiro também gera `.prints/<nome>.html`: cada print com o que passou (✓) ou
falhou (✗). Uma falha não para o roteiro, e o comando termina com erro. `"titulo"` no print dá nome à tela.

- Confira **só o que a mudança tocou**, e o caminho até lá. Não percorra o app inteiro.
- `diz` descreve o que a pessoa percebe, em português simples.
- Uma conferência que nunca falhou não prova nada: na primeira vez, veja-a falhar na versão anterior
  ou com a condição trocada.
- Entregue o caminho da página ao usuário.

## Limites

- Seletores de arquivo e menus do sistema não abrem. No desktop, use `imagens`.
- Se o "antes" não tem o botão novo, o passo falha nele: use passos que existam nas duas versões, ou
  tire só o depois.
- Animação de borda sai em um quadro qualquer, então o antes e o depois podem diferir.
- O mobile roda no navegador do PC. Gestos, memória e o comportamento do Android só se confirmam no
  celular: diga isso ao mostrar.
- Se um passo falhar, a mensagem diz o que não foi achado: corrija o nome em vez de mudar o roteiro.
