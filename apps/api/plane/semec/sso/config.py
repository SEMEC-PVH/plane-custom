# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# SEMEC: configuração do login pelo Keycloak da Prefeitura (OIDC).

# Python imports
import logging
import os
from dataclasses import dataclass, field

# Third party imports
import requests
from django.core.cache import cache

# Module imports
from plane.authentication.adapter.error import (
    AUTHENTICATION_ERROR_CODES,
    AuthenticationException,
)

DISCOVERY_TTL = 3600
DISCOVERY_TIMEOUT = 10
logger = logging.getLogger("plane.authentication")
ENDPOINTS_OBRIGATORIOS = ("authorization_endpoint", "token_endpoint", "userinfo_endpoint")


@dataclass(frozen=True)
class KeycloakConfig:
    issuer: str
    client_id: str
    client_secret: str = field(repr=False)


def ler_config():
    """Lê as variáveis de ambiente; devolve None se faltar alguma."""
    issuer = os.environ.get("SEMEC_KEYCLOAK_ISSUER", "").strip().rstrip("/")
    client_id = os.environ.get("SEMEC_KEYCLOAK_CLIENT_ID", "").strip()
    client_secret = os.environ.get("SEMEC_KEYCLOAK_CLIENT_SECRET", "").strip()
    if not (issuer and client_id and client_secret):
        return None
    return KeycloakConfig(issuer=issuer, client_id=client_id, client_secret=client_secret)


def keycloak_configurado():
    return ler_config() is not None


def nao_configurado():
    return AuthenticationException(
        error_code=AUTHENTICATION_ERROR_CODES["OAUTH_NOT_CONFIGURED"],
        error_message="OAUTH_NOT_CONFIGURED",
    )


def descobrir(issuer):
    """Busca (com cache) o documento de discovery OIDC do Keycloak."""
    chave = f"semec:keycloak:discovery:{issuer}"
    doc = cache.get(chave)
    if doc:
        return doc
    try:
        resposta = requests.get(f"{issuer}/.well-known/openid-configuration", timeout=DISCOVERY_TIMEOUT)
        resposta.raise_for_status()
        doc = resposta.json()
    except (requests.RequestException, ValueError) as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        logger.warning("Keycloak: falha no discovery de %s: %s (status %s)", issuer, type(e).__name__, status)
        raise nao_configurado()
    if not isinstance(doc, dict) or doc.get("issuer") != issuer:
        recebido = doc.get("issuer") if isinstance(doc, dict) else None
        logger.warning(
            "Keycloak: issuer do discovery difere do configurado (esperado %s, recebido %s)", issuer, recebido
        )
        raise nao_configurado()
    faltando = [campo for campo in ENDPOINTS_OBRIGATORIOS if not doc.get(campo)]
    if faltando:
        logger.warning("Keycloak: discovery sem os endpoints %s", ", ".join(faltando))
        raise nao_configurado()
    cache.set(chave, doc, DISCOVERY_TTL)
    return doc
