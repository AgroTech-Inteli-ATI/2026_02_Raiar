# Nó de borda (Raspberry Pi)

Scripts para preparar o Raspberry Pi 4 que roda a captura e o detector perto do aviário, com
Arch Linux ARM enxuto e Docker. O passo a passo completo, com os pré-requisitos e as
verificações, está em [Dispositivo de borda](../../docs/docs/tecnico/dispositivo.mdx).

| Script | Onde executar | O que faz |
| --- | --- | --- |
| `provision_arch_rpi4.sh` | Notebook, como root | Grava o Arch Linux ARM no cartão SD e pré-configura rede e nome do nó. **Apaga todo o dispositivo informado.** |
| `setup_raiar_node.sh` | Raspberry Pi, no primeiro boot | Instala o Docker e a captura de câmera com o mínimo de pacotes. |
| `slim_arch_rpi4.sh` | Raspberry Pi | Remove pacotes desnecessários para liberar armazenamento e memória. |
| `add_wifi.sh` | Raspberry Pi | Adiciona ou atualiza uma rede Wi-Fi sem apagar as anteriores. |
| `clone_to_sd.sh` | Raspberry Pi iniciado por pen drive | Caminho alternativo para quem não tem leitor de cartão: copia o sistema para o cartão SD. |

Exemplo de provisionamento do cartão:

```bash
sudo WIFI_SSID="NOME_DA_REDE" WIFI_PSK="SENHA" src/edge/provision_arch_rpi4.sh /dev/sdX
```

Depois do primeiro boot, altere as senhas padrão de `root` e `alarm` com `passwd`.

## Material de aprendizagem

`guia-docker-para-iniciantes.md` e a pasta `exemplos-docker/` são material didático usado
para apresentar containers à equipe: `01-contador` é um exemplo mínimo e `02-raiar-vision`,
um rascunho anterior do serviço de visão com um backend falso. A configuração usada no nó é
o `compose.yaml` da raiz do repositório.
