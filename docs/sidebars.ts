import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    {type: 'doc', id: 'index', label: 'A solução e seu escopo'},
    'funcionamento',
    'resultados',
    {
      type: 'category', label: 'Painel',
      link: {type: 'doc', id: 'painel/visao-geral'},
      items: [
        'painel/visao-geral', 'painel/como-rodar', 'painel/arquitetura',
        'painel/integracao-com-backend', 'painel/alertas', 'painel/configuracao',
        'painel/mapa-do-aviario', 'painel/faixas-e-limites',
        'painel/testes-e-qualidade', 'painel/limitacoes-e-pendencias',
      ],
    },
    'mapa-cameras',
    {
      type: 'category', label: 'Referência técnica',
      link: {type: 'generated-index', slug: '/guia/referencia', description: 'Procedimentos, contratos e reprodução dos experimentos para a equipe técnica.'},
      items: [
        'sprint-5/manual_instalacao', 'sprint-5/proximos_passos', 'sprint-5/reestruturacao-analise-financeira', 'tecnico/dispositivo', 'tecnico/captura-operacao', 'tecnico/servicos',
        'tecnico/backend', 'tecnico/dados', 'tecnico/requisitos',
        'tecnico/raiarnet', 'tecnico/yolo', 'tecnico/pio', 'tecnico/yannet', 'sprint-5/yannet',
      ],
    },
    {
      type: 'category', label: 'Material de apoio',
      link: {type: 'generated-index', slug: '/apoio', description: 'Público, referências, custos e material de aprendizagem do projeto.'},
      items: [
        'apoio/perfis', 'apoio/canvas', 'apoio/bem-estar', 'apoio/financeiro',
        'apoio/docker', 'apoio/glossario', 'apoio/historico',
      ],
    },
  ],
};

export default sidebars;
