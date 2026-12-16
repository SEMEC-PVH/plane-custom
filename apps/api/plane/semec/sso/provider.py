# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# SEMEC: provedor OIDC do Keycloak da Prefeitura (code flow com PKCE).

# Python imports
import base64
import hashlib
import logging
import secrets
from urllib.parse import urlencode

# Third party imports
import requests

# Module imports
from plane.authentication.adapter.error import (
    AUTHENTICATION_ERROR_CODES,
    AuthenticationException,
)
from plane.authentication.adapter.oauth import OauthAdapter
from plane.authentication.utils.host import base_host
from plane.semec.sso.config import descobrir, ler_config, nao_configurado

logger = logging.getLogger("plane.authentication")
TIMEOUT = 10


def gerar_pkce():
    """Devolve (code_verifier, code_challenge) do PKCE S256."""
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


class KeycloakOAuthProvider(OauthAdapter):
    provider = "keycloak"
    scope = "openid email profile"

    def __init__(self, request, code=None, state=None, code_challenge=None, code_verifier=None, callback=None):
        config = ler_config()
        if config is None:
            raise nao_configurado()
        discovery = descobrir(config.issuer)
        self.code_verifier = code_verifier

        redirect_uri = base_host(request=request, is_app=True).rstrip("/") + "/auth/keycloak/callback/"
        url_params = {
            "client_id": config.client_id,
            "scope": self.scope,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        auth_url = f"{discovery['authorization_endpoint']}?{urlencode(url_params)}"

        super().__init__(
            request,
            self.provider,
            config.client_id,
            self.scope,
            redirect_uri,
            auth_url,
            discovery["token_endpoint"],
            discovery["userinfo_endpoint"],
            config.client_secret,
            code,
            callback=callback,
        )

    def authentication_error_code(self):
        return "OAUTH_NOT_CONFIGURED"

    def _falha(self, etapa, resposta):
        """Registra só o status e o erro do Keycloak (nunca o corpo de sucesso, os dados enviados nem os headers)."""
        erro = descricao = None
        try:
            corpo = resposta.json() if resposta is not None else None
            if isinstance(corpo, dict):
                erro = corpo.get("error")
                descricao = corpo.get("error_description")
        except ValueError:
            pass
        status = getattr(resposta, "status_code", None)
        logger.warning(
            "Keycloak: falha em %s (status %s, error=%s, error_description=%s)", etapa, status, erro, descricao
        )
        code = self.authentication_error_code()
        raise AuthenticationException(error_code=AUTHENTICATION_ERROR_CODES[code], error_message=str(code))

    def get_user_token(self, data, headers=None):
        resposta = None
        try:
            resposta = requests.post(self.get_token_url(), data=data, headers=headers or {}, timeout=TIMEOUT)
            resposta.raise_for_status()
            return resposta.json()
        except (requests.RequestException, ValueError):
            self._falha("token", resposta)

    def get_user_response(self):
        resposta = None
        try:
            headers = {"Authorization": f"Bearer {self.token_data.get('access_token')}"}
            resposta = requests.get(self.get_user_info_url(), headers=headers, timeout=TIMEOUT)
            resposta.raise_for_status()
            return resposta.json()
        except (requests.RequestException, ValueError):
            self._falha("userinfo", resposta)

    def set_token_data(self):
        data = {
            "grant_type": "authorization_code",
            "code": self.code,
            "code_verifier": self.code_verifier,
            "redirect_uri": self.redirect_uri,
            "client_id": self.client_id,
            "client_secret": self.client_secret,
        }
        token_response = self.get_user_token(data=data, headers={"Accept": "application/json"})
        # O access token fica só em memória, para a chamada ao userinfo (set_user_data
        # o apaga em seguida). Nada de refresh token, id_token nem datas de expiração.
        super().set_token_data({"access_token": token_response.get("access_token")})

    def set_user_data(self):
        try:
            info = self.get_user_response()
        finally:
            # Os JWTs do Keycloak trazem outros dados (nome de usuário, CPF, matrícula):
            # o que chega ao Account precisa ficar em branco.
            self.token_data = {
                "access_token": "",
                "refresh_token": None,
                "access_token_expired_at": None,
                "refresh_token_expired_at": None,
                "id_token": "",
            }
        email = info.get("email")
        if not info.get("sub"):
            logger.warning("Keycloak: userinfo sem o campo sub")
            raise nao_configurado()
        # Só aceita e-mail verificado (booleano True): "true" ou ausente recusa.
        if not email or info.get("email_verified") is not True:
            raise AuthenticationException(
                error_code=AUTHENTICATION_ERROR_CODES["OAUTH_PROVIDER_UNVERIFIED_EMAIL"],
                error_message="OAUTH_PROVIDER_UNVERIFIED_EMAIL",
            )
        super().set_user_data(
            {
                "email": email,
                "user": {
                    "provider_id": str(info["sub"]),
                    "email": email,
                    "avatar": "",
                    "first_name": info.get("given_name") or "",
                    "last_name": info.get("family_name") or "",
                    "is_password_autoset": True,
                },
            }
        )
