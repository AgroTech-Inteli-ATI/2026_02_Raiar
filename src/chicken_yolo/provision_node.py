"""Provisiona credencial de registro sem colocar segredos nos argumentos ou na saída."""

import argparse
import os
import sys

import requests

from .registration import registration_url


def main(argv=None):
    parser = argparse.ArgumentParser(description="Autoriza uma credencial de registro de um Raspberry.")
    parser.add_argument(
        "--url", required=True, help="URL base HTTPS do backend; HTTP só em localhost."
    )
    parser.add_argument("--raspberry-id", type=int, required=True)
    parser.add_argument("--admin-token-env", default="RAIAR_API_TOKEN")
    parser.add_argument("--node-token-env", default="RAIAR_NODE_TOKEN")
    args = parser.parse_args(argv)
    try:
        base = registration_url(args.url).removesuffix("/node/camera-sources")
        admin = os.environ.get(args.admin_token_env, "")
        node = os.environ.get(args.node_token_env, "")
        if args.raspberry_id < 1 or len(admin) < 32 or len(node) < 32:
            raise ValueError("Informe o ID e as duas credenciais no ambiente.")
        response = requests.post(
            f"{base}/raspberries/{args.raspberry_id}/registration-token",
            headers={"Authorization": f"Bearer {admin}"}, json={"token": node},
            timeout=(3, 10), allow_redirects=False,
        )
        if response.status_code != 204:
            raise ValueError(f"O backend recusou o provisionamento (HTTP {response.status_code}).")
    except (ValueError, requests.RequestException) as error:
        if isinstance(error, requests.RequestException):
            print("Não foi possível conectar ao backend de registro.", file=sys.stderr)
        else:
            print(str(error), file=sys.stderr)
        return 1
    print("Credencial do Raspberry autorizada.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
