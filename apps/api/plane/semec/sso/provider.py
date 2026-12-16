# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# SEMEC: provedor OIDC do Keycloak da Prefeitura (code flow com PKCE).

# Python imports
import base64
import hashlib
import secrets
from datetime import datetime, timedelta
from urllib.parse import urlencode

# Third party imports
import pytz

# Module imports
from plane.authentication.adapter.error import (
    AUTHENTICATION_ERROR_CODES,
    AuthenticationException,
)
from plane.authentication.adapter.oauth import OauthAdapter
from plane.authentication.utils.host import base_host
from plane.semec.sso.config import descobrir, ler_config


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
            raise AuthenticationException(
                error_code=AUTHENTICATION_ERROR_CODES["OAUTH_NOT_CONFIGURED"],
                error_message="OAUTH_NOT_CONFIGURED",
            )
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
        expires_in = token_response.get("expires_in")
        refresh_expires_in = token_response.get("refresh_expires_in")
        now = datetime.now(tz=pytz.utc)
        super().set_token_data(
            {
                "access_token": token_response.get("access_token"),
                "refresh_token": token_response.get("refresh_token", None),
                "access_token_expired_at": now + timedelta(seconds=expires_in) if expires_in else None,
                "refresh_token_expired_at": now + timedelta(seconds=refresh_expires_in) if refresh_expires_in else None,
                "id_token": token_response.get("id_token", ""),
            }
        )

    def set_user_data(self):
        info = self.get_user_response()
        email = info.get("email")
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
                    "provider_id": str(info.get("sub")),
                    "email": email,
                    "avatar": "",
                    "first_name": info.get("given_name") or "",
                    "last_name": info.get("family_name") or "",
                    "is_password_autoset": True,
                },
            }
        )
