# Plano — Usabilidade, design e otimização do Mobile

> Escrito em 2026-12-30 sobre o commit `54f8502`. Par deste plano: [Desktop](PLANO_UX_DESKTOP.md).
> Escopo e arquitetura do app: [PLANO_MOBILE.md](PLANO_MOBILE.md).
>
> Origem: leitura do código e o app rodando no Edge em 390×800, simulando o app Android, com o
> Danbooru simulado. **Nada foi testado num celular real.** **[C]** = confirmado rodando;
> **[L]** = visto só no código, reproduzir antes de corrigir.

## Status

| Etapa | Tema | Itens | Esforço | Situação |
|---|---|---|---|---|
| M1 | Navegação e avisos | 1–3 | Pequeno | Pronta (`efd779f`, `df6f19f`, `ed0e655`); falta conferir no celular |
| M2 | Não perder o trabalho | 4–6 | Médio | Pronta (`7f2b005`, `593632a`, `bccdf7e`); falta conferir no celular |
| M3 | Desempenho | 7–11 | Pequeno/Médio | Pronta (`7c89ee3`, `3c07354`, `927c824`, `df06b38`, `4caec6c`); falta conferir no celular |
| M4 | Seleção e borda | 12–14 | Médio | Pronta (`af1ed6c`, `a282847`, `591a81a`); falta conferir no celular |
| M5 | Acabamento e distribuição | 15–20 | Médio | Pronta (`19e2de3`, `ce0fe7c`, `4df8278`, `29940a1`, `c522c76`, `2be321b`); falta conferir no celular, principalmente o item 17 |

As etapas M1–M5 daqui não são as fases M1–M4 do PLANO_MOBILE.md.
Esforço por item: **P** (mudança localizada), **M** (vários arquivos, plugin ou decisão de interface).

**Ordem:** M1 → M2 → M3 → M4 → M5. O item 12 usa o estado salvo do item 4, e o item 7 facilita o 12.

---

## Etapa M1 — Navegação e avisos

### 1. A rolagem não volta ao topo — P [C]
- **Hoje:** `render()` ([app.ts](../../web/src/ui/app.ts)) troca o conteúdo e mantém a rolagem. A
  página 2 abre no fim, e Enquadrar abre com o topo da imagem coberto pela barra.
- **Fazer:** ir ao topo em tela nova ou página nova. No "voltar", restaurar a posição que a tela
  tinha. Redesenhar a mesma tela não mexe na rolagem.
- **Pronto quando:** trocar de página mostra o primeiro resultado, e voltar de Enquadrar devolve o
  ponto da grade.

### 2. Avisos fora da área visível — P [C]
- **Hoje:** há uma linha `#status` no alto do conteúdo. Ao tocar em Enviar sem token no fim da tela
  Gerar, o aviso apareceu 658 px acima da área visível. O progresso do envio usa a mesma linha.
- **Fazer:** faixa de avisos fixa acima do rodapé, com `aria-live="polite"`. Erros ficam até serem
  dispensados; confirmações somem sozinhas. Progresso do envio também aparece ali.
- **Pronto quando:** toda ação do rodapé tem resposta visível em qualquer posição da rolagem.

### 3. Token ausente leva às Configurações — P [L]
- **Fazer:** o aviso ganha o botão "Abrir configurações". Ao salvar o token, mostrar "Token salvo";
  o "voltar" retorna a Gerar com título e customs como estavam.

**Testes da etapa:** novo `web/tests/navigation.test.ts` (happy-dom) para rolagem e avisos.

---

## Etapa M2 — Não perder o trabalho

### 4. Salvar a sessão no aparelho — M [C]
- **Hoje:** seleção, enquadramentos e envio só existem na memória. Recarregar volta à tela inicial
  vazia. O mesmo deve acontecer se o Android encerrar o app com você no Discord.
- **Fazer:**
  1. Salvar busca, página, posts escolhidos (só os campos usados), enquadramentos, índice, título e
     o último resultado do envio com os links.
  2. Gravar com atraso curto após mudanças e na hora em `visibilitychange`.
  3. Ao abrir, oferecer "Continuar de onde parou" ou "Começar de novo".
  4. Formato com número de versão; dados inválidos são ignorados.
- **Cuidado:** fotos do celular não cabem no `localStorage`. Primeira versão: salvar só posts do
  Danbooru e avisar que as fotos precisam ser escolhidas de novo.
- **Cuidado:** um envio interrompido não pode aparecer como concluído. Mostrar "Envio interrompido:
  confira no ImgChest antes de reenviar".
- **Pronto quando:** fechar o app à força em Enquadrar e reabrir devolve seleção e ajustes, e o
  último comando `$ai` continua disponível para copiar.

### 5. Desfazer no enquadramento — P [L]
- **Hoje:** o toque duplo reencaixa a imagem e perde o ajuste.
- **Fazer:** guardar os últimos enquadramentos por imagem e mostrar o botão Desfazer. Um gesto
  inteiro é um passo.

### 6. Nomes de arquivo repetidos — P [L]
- **Hoje:** duas fotos com o mesmo nome geram o mesmo `nome_custom.png`, e uma sobrescreve a outra
  no cache ao compartilhar.
- **Fazer:** numerar as repetidas (`nome_custom_2.png`) e limpar a pasta `customs/` do cache antes
  de cada compartilhamento.

**Testes da etapa:** novo `web/tests/session.test.ts` (ida e volta, versão antiga, dados
corrompidos), `framing.test.ts` e um teste dos nomes.

---

## Etapa M3 — Desempenho

| # | Item | Hoje | Fazer | Pronto quando |
|---|---|---|---|---|
| 7 | Toque na miniatura — P [C] | Recria os 40 cards (até 200) | Atualizar só o card, o contador e os botões | Os outros cards são os mesmos elementos |
| 8 | ★ Auto — P [L] | Baixa e avalia as prévias uma a uma | 4 a 6 em paralelo, com cancelamento | Mesmas escolhas, na mesma ordem |
| 9 | Próxima imagem — P [L] | Só começa a baixar após o toque | Pré-carregar a seguinte quando a atual abrir | "Próxima" usa a imagem já carregada |
| 10 | Seletor de cor — P [L] | Cada movimento reinicia a geração | Esperar ~200 ms sem mudança | Um arrasto gera uma vez |
| 11 | PNG — M [L] | Filtro das linhas roda na thread da tela | Mover `encodePng` para o Worker, com o mesmo plano B do render | A tela responde durante a geração |

- **Cuidado no 8:** o resultado precisa continuar igual ao do PC. Somar as notas na ordem original,
  não na ordem em que os downloads terminam.
- **Cuidado no 9:** só 2 imagens abertas ficam na memória (`SOURCES_KEPT`). Não aumentar sem medir
  num celular.
- **Cuidado no 11:** os bytes do PNG não podem mudar (`png.test.ts`, `parity.test.ts`).

**Testes da etapa:** `scorer.test.ts`, `png.test.ts`, `parity.test.ts`, `dom.test.ts`.

---

## Etapa M4 — Seleção e borda

### 12. Bandeja "Escolhidas" — M [L]
- **Hoje:** uma busca nova apaga a seleção, e não há como ver o que o Auto pegou em outras páginas.
- **Fazer:** manter a seleção entre buscas. O contador abre uma bandeja com as escolhidas, para
  remover e reordenar. "Limpar" pede confirmação ou oferece desfazer.
- **Cuidado:** com personagens misturados, o título sugerido deixa de valer. Sugerir só quando todas
  vierem da mesma busca.
- **Pronto quando:** dá para juntar imagens de duas buscas e conferir todas antes de enquadrar.

### 13. Cores em bolinhas — P [C]
- **Hoje:** lista de nomes; o quadrado "Personalizada" não acompanha a cor escolhida.
- **Fazer:** faixa horizontal com as cores de `rules.colors` e a personalizada no fim, igual em
  Enquadrar e Gerar. Marca na escolhida e nome para leitor de tela.

### 14. Celular deitado — M [C]
- **Hoje:** em 800×390 só a imagem e o botão Gerar aparecem; os controles ficam abaixo.
- **Fazer:** em tela baixa e larga, imagem à esquerda e controles à direita.

---

## Etapa M5 — Acabamento e distribuição

| # | Item | Fazer |
|---|---|---|
| 15 | Toque e foco — P [C nos links] | Estado pressionado e foco visível em todos os controles; "Compartilhar" de cada custom com ao menos 44 px (hoje 32) |
| 16 | Textos — P [C] | Tirar "Tempo médio... ms" da tela; encurtar o subtítulo de Gerar; dica dos gestos só nas primeiras vezes; o aviso do ★ Auto manda tocar em "Gerar", mas o botão é "Enquadrar" |
| 17 | Salvar na galeria — M [L] | Botão próprio, além de Compartilhar. Exige plugin ou código nativo com MediaStore: avaliar antes o plugin e as permissões por versão do Android |
| 18 | Site — P [C] | No navegador, destacar "Usar fotos do celular" e um botão "Baixar o app"; não oferecer uma busca que não funciona |
| 19 | Versão nova e README — P [L] | Avisar com link quando houver APK mais novo; seção do Android no README, com instalação |
| 20 | Instalar o site — M [L] | Manifest, ícones e service worker, previstos no PLANO_MOBILE.md |

- **Cuidado no 19:** o APK sai na pré-release fixa `android-teste`, então comparar pela versão nas
  notas ou por um arquivo de versão publicado junto. Uma falha na consulta não pode atrapalhar o uso.
- **Cuidado no 20:** o service worker é só para o site, nunca no app Android, e precisa trocar de
  versão sem prender o usuário na antiga.

---

## Como validar cada etapa

1. Em `web/`: `npm test` e `npm run build` (o build já confere os tipos).
2. Conferir em 390×800 e 800×390 no navegador.
3. Instalar o APK do CI num Android e repetir o "Pronto quando". Obrigatório em M2 (app encerrado
   pelo sistema), M3 (memória e fluidez) e no item 17.
4. Atualizar a tabela de Status com o commit.

## Decisões em aberto

| # | Pergunta | Recomendação |
|---|---|---|
| 4 | Restaurar sozinho ou perguntar? | Perguntar, com "Continuar" em destaque |
| 4 | Salvar também as fotos do celular (IndexedDB)? | Não na primeira versão |
| 12 | Misturar fotos do celular e posts do Danbooru? | Deixar para depois da bandeja |
| 17 | Plugin pronto ou código nativo? | Decidido: código próprio (`GalleryPlugin.java`), sem dependência nova; só o Android 7 a 9 pede permissão |

## Fora deste plano

Itens da versão 2 do PLANO_MOBILE.md: bordas animadas, ajustes de cor, presets, enquadramento pelo
rosto e login do Danbooru.
