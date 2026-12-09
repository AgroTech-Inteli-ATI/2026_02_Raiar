---
title: YanNet — ajustes e avaliação final
sidebar_label: YanNet
sidebar_position: 1
description: Ajustes de localização e concentração, comparação temporal entre YanNet1 e YanNet2 e limitações da entrega final.
---

# YanNet — ajustes e avaliação final

Nesta sprint, procuramos corrigir três problemas observados no **YanNet**:
caixas que reuniam grupos distintos, dificuldade para separar concentrações
médias e altas e variação das detecções entre quadros do vídeo. Partimos do
protótipo descrito na [documentação da sprint 4](../tecnico/yannet.mdx), que usa
o mapa semântico do SAM 3 para localizar regiões com ocupação visual elevada.

Os ajustes produziram caixas aprovadas visualmente em imagens selecionadas,
mas não estabeleceram uma distinção confiável entre médio e alto. A avaliação
temporal também mostrou oscilações. Por isso, preservamos os experimentos como
**YanNet2** e retomamos a versão da sprint 4 como **YanNet1**, mantendo uma base
conhecida para a entrega. O estado final é um **protótipo experimental de
localização de concentrações**, sem validação de amontoamento físico ou de uso
contínuo no aviário.

## Objetivo e dados utilizados

O objetivo é localizar grupos de aves, sem contar ou identificar cada animal.
Neste projeto, um amontoamento envolve aves sobrepostas, e não apenas próximas
umas das outras. Essa diferença orientou os ensaios: uma região visualmente
cheia pode ser uma concentração normal e não comprova sobreposição física.

Mantivemos a área útil da CAM 7 e suas três faixas de relatório: esquerda,
central e direita, com a plataforma na faixa central. As faixas acompanham a
perspectiva da câmera e organizam a localização; cada concentração deve ser
delimitada individualmente, sem atribuir uma classe a toda a faixa. Também
ajustamos o escopo de exibição para deixar as concentrações baixas sem marcação
e tentar destacar somente as médias e altas. Essa era a classificação
pretendida, e não uma capacidade validada da versão final.

Recebemos uma gravação mais longa da mesma câmera, `IMG_7873.MP4`, com
aproximadamente 15 minutos e quadros de 1.920 × 888 pixels. Segundo o parceiro,
não havia registro conhecido de amontoamento no material disponibilizado.
Não recebemos imagens rotuladas. Durante o desenvolvimento, construímos
referências de calibração por revisão visual de recortes do vídeo.

Também geramos três imagens sintéticas a partir de um quadro próximo de
45 segundos, com propostas de amontoamento à esquerda, ao centro e à direita.
O realismo foi considerado limitado, e essas imagens serviram apenas para
explorar a resposta do protótipo. O grupo central de uma delas foi aceito como
referência exploratória de concentração alta. **Nenhuma imagem sintética foi
tratada como comprovação de um evento real.**

Em toda a sprint, usamos os mesmos pesos pré-treinados do SAM 3. Os ensaios
alteraram consultas, referências visuais e regras de pós-processamento;
**não houve treinamento nem ajuste dos pesos** com os dados reais ou sintéticos.

## Ajustes de localização e concentração

### Consultas ao SAM 3 e formação dos grupos

Testamos consultas como `chicks`, `cluster of chicks`, `huddled chicks`,
`pile of chicks` e `overlapping chicks`, além de exemplos visuais positivos
e de contraste. A intenção era obter um sinal mais específico de agrupamento
ou sobreposição, preservando o enquadramento da CAM 7.

Essas alternativas não resolveram a distinção de forma consistente. Algumas
respostas reuniam fileiras de aves e trechos extensos em uma mesma máscara;
outras deixavam de recuperar grupos relevantes nos recortes. As referências
sintéticas também provocaram respostas diferentes entre imagens. Portanto,
não selecionamos uma nova consulta como substituta validada para o fluxo
original.

Nas primeiras regras de classificação, experimentamos limiares de ocupação
de 0,60 para médio e 0,80 para alto, com diferentes formas de resumir a ocupação
local. A revisão mostrou marcações de níveis diferentes dentro de uma mesma
região e concentrações altas excessivamente grandes. Deixar de desenhar caixas
baixas reduziu a informação exibida, mas não corrigiu a formação dos grupos
nem transformou ocupação visual em evidência de sobreposição.

### Delimitação espacial e refinamento por atividade

Para reduzir as regiões extensas, testamos a seleção de núcleos internos da
máscara, a separação de componentes e a expansão das caixas para abranger o
grupo ao redor do núcleo. Também usamos a variação da imagem para identificar
atividade na região. O contexto temporal reuniu **41 imagens em 12 segundos**,
com seis segundos anteriores e seis posteriores ao instante analisado.

A primeira proposta baseada em núcleos com atividade foi reprovada na revisão
visual: algumas caixas ficaram deslocadas, grandes demais ou pequenas demais.
O núcleo com movimento não correspondia necessariamente ao limite de todo o
grupo. Em seguida, combinamos a delimitação espacial com um refinamento das
propostas verticais alongadas, usando atividade para escolher o centro e
dimensões relativas à perspectiva.

Um exemplo foi a caixa 2 no quadro de 120 segundos. A referência manual
aprovada tinha coordenadas `[230, 570, 350, 720]`; a nova saída automática ficou
em `[228, 576, 349, 727]`. A **interseção sobre união (IoU)**, que mede a razão
entre a área de interseção e a de união das caixas, passou de aproximadamente
0,369 para 0,896 nesse recorte. O detector usou parâmetros relativos à
perspectiva e atividade, sem fixar a posição dessa referência como saída.

**Figura 1 – Ajuste da caixa 2 no quadro de 120 segundos**

![Três recortes do mesmo grupo: caixa anterior alongada à esquerda, referência manual em azul ao centro e nova caixa automática menor e deslocada para baixo à direita.](/img/yannet/sprint-5/ajuste-caixa-2.jpg)

Fonte: elaborado pelos autores (2026), a partir de
`refinamento-atividade-v1-cam7/comparacao-caixa-2.jpg`.

A Figura 1 registra um ajuste bem-sucedido **na imagem de calibração**. A
Tabela 1 reúne as propostas que receberam aprovação visual após os ajustes.

**Tabela 1 – Revisão qualitativa das caixas apresentadas**

| Instante do vídeo | Propostas revisadas | Avaliação visual |
| --- | ---: | --- |
| 120 s | 4 | Concentrações médias, com limites aprovados após o refinamento. |
| 420 s | 2 | Concentrações médias, com limites aprovados. |
| 840 s | 4 | Concentrações médias, com limites aprovados. |
| **Total** | **10** | Aprovação das propostas mostradas nos três quadros. |

Fonte: elaborado pelos autores (2026), a partir de
`referencias-concentracao-cam7.json`.

Essa revisão não mediu os grupos que o algoritmo deixou de apresentar. As cenas
também participaram dos ajustes. Portanto, a aprovação das dez propostas não
representa precisão de 100%, avaliação independente ou validação de uma regra
geral de classificação. A saída média dessa configuração permaneceu provisória.

### Tentativa de separar médio e alto

Com as caixas revisadas, examinamos sete indicadores: ocupação local mediana,
cobertura do retângulo, preenchimento convexo, compacidade do contorno, fração
de buracos, fração de cor quente e densidade de bordas. A auditoria comparou os
**dez grupos reais médios** com **uma referência alta sintética**, incluindo
variações de escala e do limiar semântico.

Nenhum dos sete indicadores manteve a separação no conjunto de variações
testadas. Um resultado contrário à hipótese inicial foi a ocupação local
mediana: um grupo real aprovado como médio atingiu aproximadamente **95,8%**,
enquanto a referência sintética alta ficou em **65,3%**, como mostra a Figura 2.
Assim, aumentar a ocupação não correspondia, nesses exemplos, a aumentar o
nível de concentração esperado.

**Figura 2 – Contradição observada no uso da ocupação como classe**

![À esquerda, recorte real aprovado como médio com ocupação local mediana de 95,8%; à direita, grupo alto sintético exploratório com 65,3%.](/img/yannet/sprint-5/limite-ocupacao.jpg)

Fonte: elaborado pelos autores (2026), a partir de
`calibracao-medio-alto-cam7/comparacao-contradicao.jpg`. A imagem da direita
é sintética e não registra um amontoamento ocorrido no aviário.

Consultas auxiliares por chão e piso visível também não forneceram um sinal
consistente para essa separação. Não promovemos uma regra de alto com base
nesses ensaios. A decisão foi registrar **alto como não calibrado**. A auditoria
rejeita os indicadores e limiares examinados; ela não demonstra que toda forma
de classificação seja inviável.

## Retomada da versão da sprint 4

Os ajustes locais não estabeleceram uma configuração substituta confiável.
Para preservar o trabalho e evitar incorporar as regras experimentais à base
final, reorganizamos o desenvolvimento conforme a Tabela 2.

**Tabela 2 – Versões preservadas na entrega**

| Pasta | Conteúdo | Papel na entrega |
| --- | --- | --- |
| `src/yannet1/` | Dez arquivos históricos da sprint 4 restaurados da revisão `b1e92ea`, mais a rotina de avaliação temporal adicionada nesta sprint. | Base retomada para gerar candidatos sem classes e avaliar sua consistência. |
| `src/yannet2/` | Desenvolvimento posterior, configurações experimentais, referências de revisão e resultados locais dos ensaios. | Histórico dos ajustes; suas regras não foram promovidas à base retomada. |

Fonte: elaborado pelos autores (2026), a partir da restauração e dos arquivos
de desenvolvimento.

Conferimos os dez arquivos históricos contra a revisão do Git. Na foto
original da sprint 4, reproduzimos as mesmas seis caixas e os mesmos valores
de ocupação. Esse procedimento verificou a restauração do algoritmo; não
avaliou sua qualidade em novas cenas.

O YanNet1 voltou a usar pixels semânticos com pontuação de pelo menos 0,5,
ocupação local mínima de 0,42 e janelas ajustadas à perspectiva, conforme a
descrição da sprint anterior. Ele exporta **caixas candidatas e ocupação local
máxima**, sem atribuir médio ou alto. Os nomes YanNet1 e YanNet2 identificam
versões do desenvolvimento, e não dois conjuntos de pesos treinados.

A retomada conserva uma referência conhecida e reproduzível. Ela não implica
que a sprint 4 tenha sido comprovada como superior na detecção de amontoamentos.

## Avaliação temporal das duas versões

### Protocolo

Comparamos as versões nos mesmos **15 quadros**, distribuídos em três janelas:
116–124 s, 416–424 s e 836–844 s. Cada janela contém cinco quadros espaçados
por aproximadamente dois segundos, selecionados pelos timestamps do vídeo,
sem converter o instante em índice usando apenas o FPS médio.

Reutilizamos os mapas semânticos salvos por quadro na avaliação do YanNet2.
Conferimos os hashes das entradas e dos mapas, a correspondência dos instantes
e a igualdade da área útil entre as versões. O YanNet1 aplicou diretamente
sua função histórica de formação das caixas a esses mapas, sem alterar os
limiares. Não houve nova inferência do SAM 3 nessa comparação nem propagação
das caixas de um quadro para outro.

Para observar a permanência das caixas, usamos a mesma associação geométrica
um a um nas duas versões, com IoU mínima de 0,20 entre amostras consecutivas.
Essa associação não identifica fisicamente aves ou grupos. Recalculamos as
métricas da versão arquivada e reproduzimos seu relatório anterior. Os sete
testes técnicos da rotina temporal também passaram; eles verificam o cálculo,
e não a qualidade das detecções no aviário.

### Resultados

A Tabela 3 apresenta a quantidade de caixas em cada amostra, na ordem dos
instantes. **Esses números contam propostas de concentração, não aves.**

**Tabela 3 – Variação da quantidade de caixas entre quadros**

| Janela | Instantes-alvo, em segundos | YanNet1, base da sprint 4 | YanNet2, configuração experimental |
| --- | --- | --- | --- |
| Próxima de 2 min | 116, 118, 120, 122, 124 | 6 → 8 → 9 → 12 → 11 | 2 → 2 → 4 → 3 → 3 |
| Próxima de 7 min | 416, 418, 420, 422, 424 | 7 → 8 → 14 → 5 → 5 | 0 → 2 → 2 → 0 → 0 |
| Próxima de 14 min | 836, 838, 840, 842, 844 | 9 → 14 → 10 → 10 → 8 | 3 → 5 → 4 → 2 → 0 |

Fonte: elaborado pelos autores (2026), a partir de
`src/yannet1/outputs/avaliacao-temporal-cam7/avaliacao-temporal.json`.

O YanNet1 apresentou candidatos nos 15 quadros. O YanNet2 ficou sem marcações
em quatro: 416, 422, 424 e 844 segundos. Contudo, a ausência de quadros vazios
no YanNet1 não comprova maior acerto: ele também produziu caixas pequenas
isoladas e caixas extensas que reuniam partes diferentes da cena.

**Figura 3 – Comparação das versões nos três quadros centrais**

![Três linhas correspondentes a 120, 420 e 840 segundos. À esquerda, YanNet1 com mais caixas e regiões extensas; à direita, YanNet2 com menos caixas, mais localizadas nos quadros selecionados.](/img/yannet/sprint-5/comparacao-ancoras.jpg)

Fonte: elaborado pelos autores (2026), a partir da avaliação temporal. Os
números nas caixas são locais a cada quadro, sem identidade persistente.

O diagnóstico do YanNet2 mostrou duas causas para os quadros vazios. Em
416 segundos, havia sete candidatos espaciais, mas nenhum passou pela
confirmação de atividade. Em 422, 424 e 844 segundos, a fragmentação dos núcleos
e o corte de área mínima impediram a formação de candidatos espaciais. Essas
causas explicam os descartes, sem confirmar falsos negativos na ausência de
anotações completas.

O YanNet1 também oscilou: no trecho próximo de sete minutos, passou de 14 para
cinco caixas entre 420 e 422 segundos. A Figura 4 permite observar as mudanças
de posição, tamanho e presença das propostas nas duas versões.

**Figura 4 – Comparação temporal no trecho próximo de sete minutos**

![Animação com cinco quadros entre 416 e 424 segundos, mostrando YanNet1 à esquerda e YanNet2 à direita; as caixas variam entre amostras.](/img/yannet/sprint-5/comparacao-temporal-420s.gif)

Fonte: elaborado pelos autores (2026), a partir dos quadros amostrados. A
animação exibe uma imagem a cada dois segundos e não representa vídeo contínuo.

A avaliação encerrou a hipótese de que voltar à base anterior, por si só,
resolveria a instabilidade. A base retomada evita os quatro quadros vazios
observados, mas mantém mudanças de geometria e de quantidade de caixas.
Também não transforma concentrações candidatas em amontoamentos confirmados.

As três janelas somam 24 segundos entre o primeiro e o último instante de cada
trecho, com apenas 15 imagens efetivamente analisadas. Elas não constituem
avaliação integral dos aproximadamente 15 minutos da gravação. Como as cenas
já haviam sido inspecionadas durante o desenvolvimento e não receberam
anotação temporal completa, não calculamos precisão, recall ou acerto por classe.

## Artefatos e reprodução da avaliação

As figuras desta página foram copiadas das saídas locais dos experimentos para
os arquivos estáticos da documentação. Elas permanecem disponíveis no site,
mesmo sem o vídeo e os mapas completos, que não são versionados.

**Tabela 4 – Arquivos que sustentam os resultados da entrega**

| Arquivo ou diretório | Conteúdo |
| --- | --- |
| `src/yannet1/explorar_grupos.py` | Regra histórica de ocupação e formação das caixas candidatas. |
| `src/yannet1/avaliar_temporal.py` | Comparação sobre mapas salvos, verificações de integridade e geração das prévias. Reutiliza as métricas do avaliador em `yannet2`. |
| `src/yannet2/referencias-concentracao-cam7.json` | Respostas da revisão visual, referências aprovadas e limites das aprovações. |
| `src/yannet2/outputs/calibracao-medio-alto-cam7/calibracao.json` | Auditoria dos sete indicadores para médio e alto sintético. |
| `src/yannet2/outputs/avaliacao-temporal-cam7/` | Quadros, mapas por amostra, manifesto e resultados temporais da configuração experimental. |
| `src/yannet1/outputs/avaliacao-temporal-cam7/` | Relatório comparativo, resultados da base retomada e imagens estáticas e animadas. |

Fonte: elaborado pelos autores (2026), a partir dos arquivos da entrega.

No ambiente local usado nesta entrega, a reprodução da comparação exige as
duas pastas de código, o vídeo original no caminho do manifesto e a pasta
completa de amostras do YanNet2 indicada na Tabela 4. Ela contém os quadros,
mapas `aves.npy`, resultados por amostra e relatórios usados nas verificações.
Esses arquivos locais precisam ser disponibilizados separadamente para outra
máquina; clonar o repositório não recupera os dados nem o ambiente virtual.

Com o ambiente Python já preparado, execute da raiz do repositório, escolhendo
uma pasta de saída que ainda não exista:

```bash
PYTHONPATH=src src/yannet2/.venv/bin/python -m yannet1.avaliar_temporal \
  --origem src/yannet2/outputs/avaliacao-temporal-cam7 \
  --saida src/yannet1/outputs/avaliacao-temporal-reproducao
```

Esse comando não carrega pesos nem solicita autenticação no Hugging Face,
pois trabalha sobre mapas já calculados. Para gerar novos mapas com o SAM 3,
é necessário obter acesso ao `facebook/sam3` com a própria conta e autenticar
o ambiente, como descrito na sprint 4, usando agora o pacote `yannet1` e sua
nova pasta. Os registros antigos podem conter o caminho histórico
`src/yannet/`; seus artefatos foram preservados em `src/yannet2/`, sem
reescrever o histórico dos ensaios.

## Limitações do modelo e caminhos para atingir o comportamento esperado

A limitação central é a diferença entre **ocupação aparente na imagem** e
**sobreposição física das aves**. A máscara semântica indica regiões associadas
ao conceito consultado, mas não mede altura, pressão entre animais ou risco.
A perspectiva, as estruturas do aviário e a oclusão podem tornar grupos
diferentes visualmente semelhantes. As tentativas desta sprint não produziram
um indicador confiável para resolver essa ambiguidade.

**Tabela 5 – Limitações verificadas e condições para evolução**

| Limitação da entrega | Consequência | Trabalho necessário para avançar |
| --- | --- | --- |
| Ausência de amontoamentos reais confirmados nas referências. | A classe alta permanece não calibrada; o sintético não mede desempenho real. | Obter registros reais e revisar a definição de cada classe com o parceiro. Usar geração sintética apenas como apoio. |
| Caixas dependentes da continuidade da máscara. | Fileiras podem ser reunidas; fragmentos podem gerar caixas pequenas ou ser descartados. | Avaliar as propostas contra anotações de grupos completos, incluindo grupos próximos que precisam permanecer separados. |
| Uso de atividade na configuração experimental. | Aves paradas podem ser omitidas; iluminação e movimento de câmera podem alterar a seleção. | Separar evidência de presença de evidência de movimento e incluir grupos parados nos testes. |
| Detecções calculadas por quadro, sem persistência incorporada à saída. | Há aparecimentos, desaparecimentos e mudanças bruscas de caixa. | Testar associação temporal, tolerância a falhas curtas e critérios de entrada e saída de um evento. |
| Contexto experimental com seis segundos futuros. | A configuração de atividade é offline e não equivale a uma solução em tempo real. | Para operação ao vivo, testar um contexto que use somente o passado e medir o atraso resultante. |
| Uma câmera e poucas cenas revisadas. | Não há evidência de generalização para outros enquadramentos, idades ou iluminação. | Separar gravações de desenvolvimento e teste por sequência, dia ou câmera e ampliar as condições avaliadas. |
| Coordenadas em pixels, sem calibração física do aviário. | As caixas localizam regiões na imagem; não fornecem posição ou área real no espaço. | Se houver necessidade de mapa físico, calibrar o enquadramento e as superfícies visíveis, em etapa separada. |

Fonte: elaborado pelos autores (2026), a partir das revisões e dos ensaios.

Para uma continuidade do projeto, a primeira prioridade seria construir uma
**base pequena de referência por grupo**, sem exigir identificação individual
de todas as aves. Ela precisaria conter limites dos grupos, classe revisada,
trechos sem concentração e instantes de início e fim dos eventos. Casos de
proximidade normal, grupos imóveis e estruturas confundidas com aves devem
participar dessa revisão. Quando a imagem não permitir confirmar sobreposição,
o caso deve ser registrado como indeterminado, em vez de receber um rótulo
forçado. Sem exemplos reais altos, essa classe deve continuar sem validação.

Com essas referências, seria possível testar persistência temporal e separação
dos grupos mantendo o SAM 3 como ponto de partida. A suavização não pode apenas
conservar caixas erradas: deve ser comparada à saída por quadro para verificar
se reduz oscilações sem esconder eventos curtos. Se o erro estiver na própria
segmentação, os dados revisados poderiam sustentar um ajuste supervisionado
do modelo existente. Se a câmera não oferecer evidência suficiente de
sobreposição, será necessário rever o enquadramento ou complementar a observação;
trocar limiares não recupera informação que a imagem não mostra.

A validação posterior precisaria usar gravações separadas das usadas nos
ajustes e critérios de aceitação definidos com o parceiro. As medidas devem
incluir localização dos grupos, precisão e recall, confusão entre médio e alto,
falsos alertas por hora, atraso para identificar um evento e custo de execução
na máquina de destino. Nenhuma dessas metas foi demonstrada pela revisão das
dez propostas ou pela comparação dos 15 quadros desta entrega.

Encerramos, portanto, com a base YanNet1 reproduzida, os experimentos YanNet2
preservados e a instabilidade temporal registrada. O protótipo permite
inspecionar candidatos a concentração na CAM 7, mas **não oferece uma regra
validada de médio e alto nem confirma amontoamentos físicos**. Os caminhos
descritos nesta seção são propostas de continuidade, não funcionalidades
implementadas ou resultados garantidos nesta entrega.
