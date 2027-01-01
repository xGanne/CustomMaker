# Plano — Usabilidade, design e otimização do Desktop

> Escrito em 2026-12-30 sobre o commit `54f8502`. Par deste plano: [Mobile](PLANO_UX_MOBILE.md).
>
> Origem: leitura do código e o app rodando sem tela, com 12 imagens de exemplo e o Danbooru
> simulado, em 1366×728, 1440×920 e 1920×1040. **[C]** = confirmado rodando; **[L]** = visto só
> no código, reproduzir antes de corrigir.

## Status

| Etapa | Tema | Itens | Esforço | Situação |
|---|---|---|---|---|
| D1 | Correções que confundem ou perdem trabalho | 1–6 | Médio | Pronta (`3623a79`) |
| D2 | Envio ao ImgChest sem atrito | 7–8 | Pequeno | Pronta (`c410147`, `96060eb`) |
| D3 | Desempenho | 9–13 | Pequeno/Médio | Pronta (`821a5d9` a `400daca`) |
| D4 | Canvas e aba Online | 14–16 | Médio | Pronta (`00d677f` a `cbbcd5b`) |
| D5 | Acabamento | 17–20 | Pequeno | Pronta (`f3fe6ee` a `fca43f1`) |

Esforço por item: **P** (mudança localizada), **M** (vários arquivos ou decisão de interface).

**Ordem:** D1 primeiro. D2, D3 e D5 são independentes entre si. D4 vem depois de D3, porque o
item 14 mexe no mesmo canvas que o item 10.

---

## Etapa D1 — Correções que confundem ou perdem trabalho

### 1. Trocar a borda não tem efeito depois de "Aplicar a Todas" — M [C]
- **Hoje:** `apply_style_to_all` ([adjustments_mixin.py](../../src/qt/mixins/adjustments_mixin.py))
  grava uma borda individual em cada imagem. O combo só muda a borda global, que a individual
  encobre. A cor **Auto** deixa a imagem no mesmo estado.
- **Fazer:**
  1. O combo e o campo hexadecimal mostram a borda **efetiva** da imagem atual.
  2. Se a imagem tem borda individual, mudar o combo altera a individual; senão, a global.
  3. A barra indica "só esta imagem" quando a borda é individual.
  4. "Aplicar a Todas" passa a definir a borda global e limpar as individuais.
  5. Novo comando "Voltar todas à borda global", também na paleta (Ctrl+K).
- **Cuidado:** a animação já é global. O texto do botão promete aplicá-la; ajustar o tooltip.
- **Pronto quando:** depois de "Aplicar a Todas" ou "Auto", trocar a cor sempre muda o canvas e o
  arquivo exportado.

### 2. Ajuste em lote apaga enquadramento manual sem desfazer — P [C]
- **Hoje:** `apply_adjustment_to_all` grava o novo estado sem passo no histórico.
- **Fazer:** chamar `save_state_for_undo_of` para cada imagem alterada, como `copy_framing_to_all`.
  Se houver imagens em `user_adjusted`, perguntar "Todas" ou "Só as não ajustadas".
- **Pronto quando:** Ctrl+Z em qualquer imagem do lote devolve o enquadramento anterior.

### 3. Abrir ou arrastar uma pasta substitui a lista sem aviso — P [L]
- **Hoje:** `load_folder` e `dropEvent` usam `add_images(replace=True)`. A sessão é regravada a
  cada 4 s, então a anterior também se perde.
- **Fazer:** se houver ajustes ou edições, perguntar "Substituir", "Adicionar à lista" ou
  "Cancelar". Lista vazia ou sem ajustes: abre direto, como hoje.
- **Pronto quando:** nenhum caminho descarta ajustes sem confirmação.

### 4. O combo abre mostrando "Aqua" com a borda White ativa — P [C]
- **Hoje:** a barra só é sincronizada quando uma imagem abre.
- **Fazer:** chamar `refresh_options_bar()` ao fim da construção da janela e aplicar a cor inicial
  ao canvas.

### 5. O quadradinho de cor não mostra a cor da borda — P [C]
- **Hoje:** `_update_options_color_swatch` sempre usa a cor personalizada.
- **Fazer:** usar a cor efetiva (`resolve_border_hex`) e pôr uma amostra de cor em cada opção do
  combo, reaproveitando `EditorTab._swatch_icon`.

### 6. Mudar cor ou animação não conta como "não exportado" — P [C]
- **Hoje:** só o **estilo** marca as imagens. Confirmado com a cor e com "Aplicar a Todas"; a
  animação e a cor Auto foram vistas no código.
- **Fazer:** marcar as imagens cuja aparência mudou, e apenas elas.

**Testes da etapa:** `tests/test_editor_state.py`, `tests/test_adjustments_mixin.py`,
`tests/test_ui_flows.py`, `tests/test_history.py`.

**Commits:** borda (1, 4, 5, 6), histórico do lote (2), confirmação de pasta (3).

---

## Etapa D2 — Envio ao ImgChest sem atrito

### 7. Token do ImgChest em Configurações — P [L]
- **Hoje:** só editando o `.env` à mão, embora a conta do Danbooru já tenha campos.
- **Fazer:** campo com máscara em Configurações › Exportação, gravado por `update_env_values`, só no
  `.env`. O aviso de token ausente passa a abrir essa aba. Chamar `reload_token` ao salvar.
- **Pronto quando:** dá para configurar e enviar sem abrir um editor de texto nem reiniciar.

### 8. Título sugerido e um resultado só — P [L]
- **Hoje:** o título vem vazio, o comando não é copiado e, no fim, aparecem a janela de links e
  outra de resumo.
- **Fazer:**
  1. Sugerir o título: última busca do Danbooru, senão o nome da pasta. Criar no
     [mudae.py](../../src/core/mudae.py) o equivalente ao `suggestTitle` do mobile.
  2. Copiar a primeira parte do comando ao terminar, como "Gerar customs" já faz.
  3. Juntar resumo, erros e botões de copiar numa janela.
- **Pronto quando:** enviar termina em uma janela, com o comando já copiado.

**Testes da etapa:** `tests/test_uploader.py`, `tests/test_mudae_command.py`, `tests/test_ui_flows.py`.

---

## Etapa D3 — Desempenho

| # | Item | Hoje | Fazer | Pronto quando |
|---|---|---|---|---|
| 9 | Miniaturas da lista — P [C] | Adicionar 1 imagem a uma lista de 12 gera as 13 de novo | `set_paths` reaproveita as prontas, por caminho e data do arquivo | Adicionar 1 gera 1 |
| 10 | Troca de imagem — P [C] | Com a prévia em cache, `set_image` roda 2 vezes (~84 ms somados, imagens de teste) | Pular a segunda se nada mudou; pré-carregar a anterior e a próxima | 1 montagem por troca |
| 11 | Galeria expandida — P [C] | Cada clique recria a grade principal | Atualizar só a seleção; recriar ao fechar se necessário | 0 recriações por clique |
| 12 | Cache em disco — P [L] | Cada `set` percorre a pasta inteira | Total em memória, calculado na abertura; varrer só ao passar do limite | Gravar não lista a pasta |
| 13 | "Testar conexão" — P [L] | A janela espera a resposta da rede | Rodar no `task_runner`; tratar o diálogo fechado no meio | A janela responde durante o teste |

- **Cuidado no 10:** a segunda montagem também entrega o enquadramento padrão calculado em segundo
  plano. Só pular quando a imagem já tinha estado.
- **Cuidado no 10:** a pré-carga respeita o limite do cache de prévias e é cancelada ao navegar.
- **Cuidado no 12:** o total precisa do mesmo lock da limpeza, e regravar uma chave não pode somar
  duas vezes.

**Testes da etapa:** `tests/test_image_list_panel.py`, `tests/test_image_loader_mixin.py`,
`tests/test_danbooru_grid.py`, `tests/test_cache_manager.py`, `tests/test_danbooru_account.py`.
Contar chamadas, não tempo: tempo varia no CI.

---

## Etapa D4 — Canvas e aba Online

### 14. Ampliar a visualização da custom — M [C]
- **Hoje:** a custom aparece sempre em 225×350. Em 1920×1040 ela ocupa cerca de 7% do canvas.
- **Fazer:** escala de **visualização** (Ajustar, 1×, 1,5×, 2×) no `QGraphicsView`, sem mudar as
  coordenadas da cena nem o enquadramento salvo. Lembrar a escolha.
- **Cuidado:** separar do zoom da imagem (roda do mouse), inclusive no nome e no indicador. Conferir
  encaixe (8 px de tela), lupa, guias, hachura e `_layout_border`, que hoje supõem 1:1.
- **Pronto quando:** o arquivo exportado é idêntico em qualquer escala. Cobrir em
  `tests/test_preview_export_parity.py`.

### 15. Ações da aba Online sempre visíveis — M [C]
- **Hoje:** cabem 2 cards inteiros, e "Gerar customs" fica abaixo da rolagem até em 1440×920.
- **Fazer:** rodapé fixo com "Gerar customs" e "Importar"; a grade ocupa a altura que sobra; a lista
  de imagens fica recolhível nessa aba, e o app lembra a escolha.
- **Pronto quando:** em 1366×728, "Gerar customs" aparece sem rolar, com ao menos uma linha
  inteira de cards.

### 16. Ajuste fino pelo teclado — P [L]
- **Fazer:** Shift+setas move 1 px, Ctrl+Shift+setas move 10 px, `+`/`-` dá zoom. As setas sozinhas
  continuam trocando de imagem.
- **Cuidado:** toques seguidos viram um passo só no histórico, como na roda do mouse. Não capturar
  teclas de campos de texto.

**Testes da etapa:** `tests/test_qt_image_canvas.py`, `tests/test_canvas_guides.py`,
`tests/test_color_picker.py`, `tests/test_online_tab.py`, `tests/test_ui_flows.py`.

---

## Etapa D5 — Acabamento

| # | Item | Fazer |
|---|---|---|
| 17 | Configurações [C] | Corrigir campos numéricos sobrepostos; Cancelar com aparência secundária; modos da IA com nomes em português, mantendo os valores salvos |
| 18 | Barra lateral [C] | Ícones distintos para girar à esquerda e à direita (hoje parecem "atualizar"); ícone de conta-gotas reconhecível; rótulos curtos |
| 19 | Mensagens | "Prévia rotacionada para left" em português [C]; "Nenhum rosto detectado" na barra de status, sem janela [L] |
| 20 | Janela [L] | Lembrar tamanho, posição, maximizado e divisórias; se o monitor salvo não existir mais, abrir no principal |

**Testes da etapa:** `tests/test_theme.py`, `tests/test_adjustments_mixin.py`, `tests/test_app_config.py`.

---

## Como validar cada etapa

1. `python scripts/test_changed.py`: só os testes ligados à mudança. A suíte inteira roda no CI.
2. Abrir o app em 1366×728 e 1920×1040 e repetir o "Pronto quando" de cada item.
3. Atualizar a tabela de Status com o commit.

## Decisões em aberto

| # | Pergunta | Recomendação |
|---|---|---|
| 1 | "Aplicar a Todas" vira borda global ou continua individual? | Global: menos estados para entender |
| 14 | Qual escala ao abrir? | Ajustar, limitada a 2× |
| 15 | Lista de imagens recolhida por padrão na aba Online? | Sim em telas com menos de 900 px de altura |

## Fora deste plano

Recursos novos (animações, IA, formatos) e mudanças nas regras do ★ Auto. Mudanças no render
exigem gerar de novo as referências do mobile; nenhum item daqui deve precisar disso.
