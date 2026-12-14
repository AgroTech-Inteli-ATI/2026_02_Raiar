# Imagens Docker

| Dockerfile | Imagem | Uso |
| --- | --- | --- |
| `chicken-yolo/Dockerfile` | `raiar/vision` | Detector `chicken_yolo` com PyTorch para CPU e os pesos escolhidos em `MODELO` embutidos no build. É a imagem dos serviços `vision`, `sync` e `dvr-sim-feed` do `compose.yaml` da raiz. |
| `raiarnet/Dockerfile` | separada | Inferência da RaiarNet. Não faz parte do Compose, e o checkpoint `best.pt` precisa ser fornecido em tempo de execução. |

Os dois builds usam a raiz do repositório como contexto:

```bash
docker compose build
docker build -f docker/raiarnet/Dockerfile -t raiar/raiarnet:0.1.0 .
```

Para gerar a imagem ARM64 do Raspberry Pi em um computador x86, veja a seção de Docker no
[README da raiz](../README.md#execução-com-docker) e o guia de
[Serviços no nó de borda](../docs/docs/tecnico/servicos.mdx).
