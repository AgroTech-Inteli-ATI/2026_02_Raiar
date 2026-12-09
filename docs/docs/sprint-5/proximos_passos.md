---
title: Próximos passos do projeto
sidebar_label: Próximos passos
sidebar_position: 2
description: Plano para validar a contagem de aves e os alertas em campo, dimensionar os equipamentos e avaliar a expansão para outros aviários.
---

# Próximos passos do projeto

O próximo ciclo começa em um aviário de recria, com uma câmera voltada para o Jump Start. Nesse piloto, a equipe da Raiar poderá verificar se as contagens representam o que observa durante as rondas e se o painel ajuda a decidir quando inspecionar o lote. A expansão para outros aviários depende também de conhecer a capacidade dos equipamentos, o comportamento do sistema quando a rede falha e o custo de manter cada instalação.

## Validar a contagem de aves em campo

Com uma câmera e um Raspberry Pi, a primeira tarefa é delimitar na imagem as áreas correspondentes aos níveis N0, N1 e N2. A equipe deve selecionar gravações diurnas e noturnas com diferentes condições de ocupação, anotar manualmente as aves visíveis em cada nível e reservar gravações inteiras para avaliação. Isso evita que quadros quase idênticos de uma mesma sequência sejam usados tanto para ajustar o detector quanto para medir seu desempenho.

Em cada período, a comparação deve considerar a contagem total e a distribuição entre os níveis. Uma estimativa pode acertar o total mesmo quando atribui aves ao nível errado. Os requisitos propõem, como metas preliminares, erro médio de contagem de até 15% e diferença de até 10 pontos percentuais na proporção de aves por nível. Também é preciso registrar a parcela de imagens que pôde ser avaliada. Se a iluminação impedir a leitura durante parte da noite, o resultado do piloto deve indicar em quais horários a equipe pode confiar na medição. [Requisitos do projeto](../tecnico/requisitos.mdx)

## Definir e testar os alertas com a equipe de campo

A API já recebe análises por câmera, e a aba de alertas do painel ainda apresenta exemplos. Para passar a ocorrências reais, a equipe de manejo deve revisar o histórico do piloto e definir quais mudanças de distribuição justificam uma ronda. Se a concentração de aves no piso for escolhida como sinal, por exemplo, será necessário combinar qual proporção merece atenção e por quanto tempo ela precisa persistir. Imagens sem condições de avaliação devem aparecer como lacunas na medição.

Com a regra acordada, o próximo desenvolvimento é gerar o alerta no backend e disponibilizá-lo no painel com câmera, aviário e horário. Durante o piloto, os operadores podem registrar o que encontraram nas rondas e a providência tomada. O cruzamento desses registros com o histórico do sistema permite identificar avisos repetidos, alertas sem confirmação e ocorrências observadas em campo que passaram despercebidas pelo detector. Esses casos orientam o ajuste da regra antes de aplicá-la a outro lote. [Alertas e dados esperados](../painel/alertas.mdx)

## Dimensionar o processamento por aviário

A análise financeira adota um Raspberry Pi com uma câmera para a prova de conceito e estima quatro câmeras por PC industrial na implantação. Para verificar essa segunda premissa, a proposta é testar o PC com uma, duas e quatro câmeras simultâneas. Manter o mesmo modelo, a resolução e o intervalo de captura entre os testes permite identificar o efeito de acrescentar cada câmera.

Para cada configuração, o ensaio deve comparar as capturas previstas com as análises concluídas e registrar tempo de processamento, uso de memória e temperatura. A configuração candidata à implantação deve operar por 24 horas nas condições de montagem do aviário. Se o equipamento acumular imagens à espera de processamento ou perder capturas, a equipe deve rever o número de câmeras por máquina e repetir o ensaio. A capacidade demonstrada passa a orientar a quantidade de equipamentos e o orçamento de cada instalação.

## Verificar a operação simultânea e a recuperação após falhas de rede

Além do teste de câmeras por equipamento, é preciso verificar como a plataforma central atende vários equipamentos ao mesmo tempo. Os requisitos preveem um ensaio de 24 horas com três dispositivos ativos. Durante esse período, a equipe deve acompanhar se as filas crescem e medir o tempo de consulta ao painel com o histórico acumulado. As metas preliminares em rede estável são de até três segundos para páginas comuns e cinco segundos para gráficos históricos em pelo menos 95% dos carregamentos. [Requisitos de desempenho](../tecnico/requisitos.mdx)

Em um segundo ensaio, os dispositivos devem permanecer 24 horas sem acesso à plataforma, mantendo a captura e o processamento locais. Após restabelecer a conexão de todos ao mesmo tempo, a equipe deve comparar os identificadores das análises locais com os recebidos no banco. Cada registro deve chegar uma única vez e preservar a câmera, o horário da captura e o vínculo com o lote que ocupava o aviário naquele momento. O prazo preliminar para concluir a sincronização é de duas horas em rede estável. [Histórico de ocupação e sincronização](../tecnico/backend.mdx)

## Repetir a instalação em um segundo aviário

Com a configuração validada, uma equipe de campo pode usar o manual para instalar o sistema em um segundo aviário. O ensaio deve registrar quanto tempo leva para posicionar as câmeras, calibrar os níveis, cadastrar o lote e confirmar a chegada da primeira análise. Uma nova comparação com contagens manuais permite verificar se as diferenças de iluminação e enquadramento exigem ajustes no detector. As etapas que dependerem de ajuda da equipe de desenvolvimento devem ser incorporadas ao manual. [Manual de instalação e configuração](./manual_instalacao.md)

Para dar suporte a mais de um aviário, o painel deve informar o horário da última captura de cada câmera e a quantidade de análises pendentes de envio, indicando quando essas informações foram atualizadas. Isso ajuda a equipe a decidir se precisa verificar a câmera ou a conexão. Também convém substituir o token compartilhado por credenciais individuais, para que a troca de um dispositivo possa ser feita sem reconfigurar os demais. [Condições atuais de acesso](../tecnico/backend.mdx)

## Avaliar o custo e o benefício da expansão

Os dois aviários fornecem uma base para atualizar o custo por instalação com a quantidade de equipamentos utilizada, as horas de montagem e calibração, o consumo de energia e as visitas de manutenção. A simulação original da Sprint 3 prevê retorno em aproximadamente 51,6 meses. A análise revisada da Sprint 5 calcula o retorno para o investimento restante e suas próprias hipóteses. Recalcular esse prazo com os dados do piloto permite avaliar quanto a decisão depende do custo por câmera e do benefício atribuído à solução. [Análise financeira](../apoio/financeiro.mdx)

Como o monitoramento ocorre na recria e as perdas de ovos são observadas depois, a avaliação deve acompanhar os mesmos lotes até a postura. A Raiar pode relacionar os alertas às intervenções registradas e comparar as perdas com as de lotes em condições semelhantes, considerando outras mudanças de manejo no período. Com esses resultados, será possível decidir se vale ampliar para novos aviários, ajustar a instalação ou prolongar o piloto para reunir mais evidências.
