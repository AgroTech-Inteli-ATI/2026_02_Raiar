# Site de documentação

Site da documentação do projeto Raiar Orgânicos, construído com [Docusaurus](https://docusaurus.io/). Requer Node.js 22.12 ou superior.

## Comandos

| Comando | Descrição |
| --- | --- |
| `npm install` | Instala as dependências. |
| `npm run start` | Inicia o servidor local com recarga automática. |
| `npm run build` | Gera o site estático em `build/`. Falha se houver link ou imagem quebrada. |
| `npm run serve` | Serve localmente o conteúdo de `build/`. |
| `npm run typecheck` | Verifica os tipos dos arquivos TypeScript. |

## Organização

- `docs/`: páginas da documentação. O percurso principal reúne a solução, o funcionamento, os resultados, o painel (`painel/`), o mapa das câmeras, a instalação e os próximos passos. `tecnico/` reúne a referência técnica e `apoio/` os materiais complementares. A navegação é definida em `sidebars.ts`; `legacy-routes.json` preserva os destinos e âncoras dos endereços anteriores por meio do plugin local de redirecionamento.
- `src/css/custom.css`: paleta da Raiar e formatação ABNT do corpo do texto, das figuras e das referências.
- `static/img/`: imagens, referenciadas nas páginas como `/img/...`.
- `static/arquivos/`: arquivos para download, como a apresentação da comparação Brasil–Europa.

Os padrões de nomes, frontmatter, títulos, figuras e referências estão no [guia de contribuição](../CONTRIBUTING.md).
