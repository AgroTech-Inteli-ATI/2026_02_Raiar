---
title: Reestruturação da análise financeira
sidebar_label: Análise financeira revisada
sidebar_position: 3
description: Orçamento restante para implantar o monitoramento da Raiar, custo de expansão por aviário e retorno estimado a partir da postura.
---

# Reestruturação da análise financeira

A Sprint 3 estimou quanto custaria construir a solução e colocá-la em campo. A Sprint 5 parte das entregas já disponíveis e examina a decisão que a Raiar tem pela frente: quanto investir para concluir a implantação, quanto custa acrescentar um aviário e que redução de perdas justificaria esse investimento. Com quatro câmeras novas, um PC industrial e um aviário, a simulação estima **R$ 42.111,27 de investimento restante** e **R$ 1.153,52 por mês de operação**. Se o benefício começar no quarto mês, o equilíbrio em 36 meses exige preservar **2.676 ovos por mês com benefício**. O início no quarto mês é ilustrativo.

Os resultados podem ser recalculados na aba **Implantação S5**. As primeiras linhas de **Resumo** apresentam a construção integral orçada na Sprint 3. A partir da linha 33, o leitor encontra os indicadores do investimento restante. Cada conjunto responde a uma decisão diferente e possui sua própria base de retorno. [Planilha financeira da Raiar, aba Implantação S5](https://docs.google.com/spreadsheets/d/19NS9ZBeKlsNQt2Qj5Ss9R78Q0CK5ok3N-m-VpRwFQYQ/edit#gid=2101101005) · [Análise original da Sprint 3](../sprint-3/Analise%20Financeira/analise-financeira.md)

## Trabalho necessário para concluir a implantação

A API já registra análises e permite consultá-las por câmera, aviário, lote e período. O painel consulta o estado da API e carrega os cadastros de câmeras e aviários. Essas entregas permitem aproveitar o fluxo de captura, ingestão e consulta. Para a operação em campo, ainda é preciso ligar as regras de alerta ao painel, integrar o módulo de distribuição por câmera, configurar o acesso de produção e verificar o comportamento do sistema sob carga e durante falhas de rede. [Backend e integração com o banco](../sprint-4/backend.md) · [Dashboard e distribuição do aviário](../sprint-4/dashboard.md)

O orçamento reserva **32 horas** para os alertas, **16 horas** para o mapa, **24 horas** para acesso e publicação e **40 horas** para ensaios de falha, revisão do manual e transferência à equipe. A R$ 100,00 por hora, são **R$ 11.200,00 de desenvolvimento compartilhado**, cobrado uma vez no cenário de implantação. As horas são estimativas editáveis. A diferença em relação aos R$ 87.053,27 da construção integral da Sprint 3 decorre da mudança de escopo e das horas reestimadas. A apuração do gasto já realizado dependeria de apontamentos de trabalho e desembolsos da equipe.

## Calibração e validação dos modelos

Cada câmera acrescenta trabalho mesmo quando o equipamento já está instalado. A proposta prevê duas horas técnicas para delimitar os níveis do Jump Start e outras duas para conferir as contagens, a R$ 100,00 por hora. A revisão de imagens usa quatro horas de anotação diurna e quatro de anotação noturna, a R$ 35,00 por hora. O total é **R$ 680,00 por câmera** ou **R$ 2.720,00 para quatro câmeras**. A equipe poderá atualizar essas quantidades depois de medir o tempo necessário em gravações com diferentes condições de iluminação e ocupação. [Validação da contagem por nível](../sprint-4/pos-processamento-yolopio.md)

A validação de amontoamentos com a **YanNet** tem um controle próprio em `B12`. Ao ativá-lo com o valor 1, a planilha acrescenta quatro horas de anotação de grupos por câmera e oito horas técnicas para avaliar os resultados do conjunto. No primeiro aviário, o acréscimo é de **R$ 1.360,00 antes da contingência**, ou **R$ 1.564,00** com a reserva de 15%. O cenário inicial usa zero porque a decisão de realizar esse ensaio é independente da validação das contagens. [Ensaio e limites da YanNet](../sprint-4/yannet.md)

## Aproveitamento de câmeras e do DVR

O manual da Sprint 5 descreve a captura de canais de um DVR. Antes da compra, a equipe deve verificar quais canais podem ser lidos pelo equipamento de processamento e quais enquadram os níveis necessários. A planilha recebe o número de câmeras aprovadas no primeiro aviário e por aviário adicional. Um canal aprovado substitui uma câmera nova. Os demais itens, como cabeamento, proteção, instalação e calibração, continuam orçados até a inspeção confirmar o que pode ser reaproveitado. Eventuais materiais de adaptação entram pelo custo por canal. [Manual de instalação e configuração](./manual_instalacao.md)

Com a referência de R$ 1.064,38 por câmera, reaproveitar **duas das quatro câmeras** do primeiro aviário reduz o investimento em **R$ 2.570,48**, considerando frete de 5%, contingência de 15% e adaptação a R$ 0,00. A base parte de zero câmeras aprovadas até que a Raiar faça o inventário. As reservas de manutenção e a estimativa de consumo consideram todos os pontos em operação, inclusive os reaproveitados.

## Custo de acrescentar um aviário

O quadro compara um e dois aviários com quatro câmeras cada. O número de PCs é arredondado para cima em cada aviário, pois o processamento é local. Os totais incluem instalação, validação das câmeras e treinamento da equipe. O desenvolvimento compartilhado entra uma única vez. A coluna de custo adicional mostra quanto a Raiar precisaria investir para passar do primeiro ao segundo aviário com a mesma capacidade por PC.

| Capacidade considerada | PCs em 1 / 2 aviários | Investimento restante em 1 aviário | Investimento restante em 2 aviários | Investimento adicional do 2º aviário | Operação mensal adicional |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 câmera por PC | 4 / 8 | R$ 81.409,93 | R$ 149.249,85 | R$ 67.839,93 | R$ 852,75 |
| 2 câmeras por PC | 2 / 4 | R$ 55.210,82 | R$ 96.851,65 | R$ 41.640,82 | R$ 650,15 |
| 4 câmeras por PC | 1 / 2 | R$ 42.111,27 | R$ 70.652,54 | R$ 28.541,27 | R$ 548,84 |

As diferenças foram calculadas antes do arredondamento para centavos. A capacidade de quatro câmeras por PC ainda depende do ensaio de desempenho. Se o equipamento sustentar apenas duas câmeras no intervalo previsto, o investimento adicional do segundo aviário sobe de R$ 28.541,27 para R$ 41.640,82. Por isso, o teste com câmeras simultâneas deve anteceder a compra dos equipamentos de expansão. [Plano de validação em campo](./proximos_passos.md)

## Custos mensais de dados e suporte

Na configuração inicial, quatro câmeras operando 16 horas por dia, com uma análise a cada 30 segundos, geram **230.400 análises em um mês de 30 dias**. Com 2 KiB por análise e 365 dias de retenção, o histórico ocupa aproximadamente 5,35 GiB. Somados aos 10 GiB reservados para métricas e outros dados, são **15,35 GiB**. O percentual de imagens enviadas pode ser ajustado independentemente. Com envio de 10% das capturas, por exemplo, imagens de 300 KiB e retenção de 30 dias, o volume de imagens armazenadas passa a **6,59 GiB**. São hipóteses para dimensionamento que devem ser substituídas por medições no servidor e no dispositivo.

O cenário inicial estima R$ 204,68 mensais para servidor, backup, pacote de imagens e domínio. O pacote contratado na análise original continua no custo fixo mesmo com retenção de imagens em zero. Suporte, visitas e conectividade somam R$ 760,00. Nesse grupo, o suporte inclui quatro horas compartilhadas e duas por aviário a cada mês, uma para acompanhar as câmeras e outra para investigar falhas de sincronização. Energia e reservas para reposição somam R$ 188,84. O total mensal de R$ 1.153,52 coincide com o da Sprint 3 porque a carga inicial cabe nas franquias e a distribuição das tarefas preserva as seis horas de suporte.

As estimativas de disco e tráfego da API passam a responder ao volume de análises. A planilha simula a ampliação do servidor quando a quantidade de câmeras ou o espaço previsto supera a capacidade considerada. Se a saída de dados da API exceder a franquia e a tarifa estiver em branco, o OPEX mostra **cotar saída**, e os indicadores dependentes ficam indisponíveis. A capacidade útil, a arquitetura de expansão do banco, a franquia e os preços precisam ser confirmados com o provedor.

## Retorno a partir da postura

A solução acompanha as aves na recria. Para estimar o benefício, a Raiar precisa acompanhar os lotes até a postura e verificar se as intervenções estiveram associadas a uma redução de perdas. A planilha conserva as hipóteses ilustrativas da Sprint 3 de 3.000 ovos preservados por mês para o conjunto atendido e R$ 0,94725 líquidos por ovo. Isso equivale a R$ 2.841,75 por mês a partir do início do benefício. Adicionar aviários altera os custos. O volume de ovos só muda quando a equipe informa uma estimativa para o novo escopo.

| Indicador para 1 aviário e 4 câmeras por PC | Benefício desde o mês 1 | Benefício desde o mês 4 |
| --- | ---: | ---: |
| Meses com benefício em 36 meses | 36 | 33 |
| Custo acumulado no horizonte | R$ 83.638,11 | R$ 83.638,11 |
| Ovos a preservar por mês com benefício para atingir o equilíbrio | 2.453 | 2.676 |
| ROI acumulado sobre o investimento restante | 44,32% | 24,08% |
| Prazo simples de retorno | 24,94 meses | 29,99 meses |

O custo começa no primeiro mês em ambos os casos. O volume de equilíbrio divide o custo acumulado pelos meses com benefício e pelo valor líquido por ovo, com arredondamento para cima. No cenário de dois aviários e quatro câmeras por PC, o equilíbrio com benefício desde o quarto mês sobe para **4.221 ovos por mês**, acima dos 3.000 usados na simulação. Esses limites permitem à Raiar avaliar o resultado observado no piloto antes de decidir pela expansão.

## Como atualizar a planilha

| Local | Dado a atualizar |
| --- | --- |
| **Implantação S5**, B4:B14 | Horas de desenvolvimento, calibração e anotação. Usar 0 ou 1 em B12 para a YanNet. |
| **Implantação S5**, B15:B17 | Câmeras aptas ao reuso no primeiro aviário e nos adicionais, seguidas do custo de adaptação por canal. |
| **Implantação S5**, B18:B27 | Tamanho dos registros, retenção, envio de imagens, tráfego, suporte e franquias. B24 controla o mês ilustrativo de início na postura. |
| **Premissas**, F6:F18 | Prazo, início do benefício, produção e perdas, valor líquido, licenças e escala. Um mês informado em F7 prevalece sobre o exemplo de B24. |
| **Custos e fontes** | Preços, valores por hora, consumo, frequência de captura e custos dos serviços herdados da análise original. |

Na aba **Implantação S5**, as colunas B a G, a partir da linha 28, permitem comparar as seis combinações de escala. A coluna H usa a quantidade de aviários e a capacidade por equipamento informadas em **Premissas**. Os indicadores dessa coluna alimentam o novo bloco da aba **Resumo**. Antes da decisão de compra, a Raiar deve substituir as estimativas de horas, capacidade por PC, tarifas, licenças e benefício pelos dados de campo e pelas cotações disponíveis. Licenças sem valor informado continuam excluídas dos totais, conforme o aviso no resumo original.
