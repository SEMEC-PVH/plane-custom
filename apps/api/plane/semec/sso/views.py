# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# SEMEC: rotas de início e retorno do login pela conta da Prefeitura (Keycloak).

# Python imports
import uuid
from urllib.parse import urlencode, urljoin

# Django imports
from django.http import HttpResponseRedirect
from django.views import View

# Module imports
from plane.authentication.adapter.error import (
    AUTHENTICATION_ERROR_CODES,
    AuthenticationException,
)
from plane.authentication.utils.host import base_host
from plane.authentication.utils.login import user_login
from plane.authentication.utils.redirection_path import get_redirection_path
from plane.authentication.utils.user_auth_workflow import post_user_auth_workflow
from plane.license.models import Instance
from plane.semec.sso.provider import KeycloakOAuthProvider, gerar_pkce
from plane.utils.path_validator import validate_next_path

VERIFIER_KEY = "semec_keycloak_verifier"


def _nao_configurado():
    return AuthenticationException(
        error_code=AUTHENTICATION_ERROR_CODES["OAUTH_NOT_CONFIGURED"],
        error_message="OAUTH_NOT_CONFIGURED",
    )


def _volta_com_erro(host, exc, next_path=None):
    params = exc.get_error_dict()
    if next_path:
        params["next_path"] = str(validate_next_path(next_path))
    return HttpResponseRedirect(urljoin(host, "?" + urlencode(params)))


class KeycloakInitiateEndpoint(View):
    def get(self, request):
        host = base_host(request=request, is_app=True)
        request.session["host"] = host
        next_path = request.GET.get("next_path")
        if next_path:
            request.session["next_path"] = str(validate_next_path(next_path))

        instance = Instance.objects.first()
        if instance is None or not instance.is_setup_done:
            exc = AuthenticationException(
                error_code=AUTHENTICATION_ERROR_CODES["INSTANCE_NOT_CONFIGURED"],
                error_message="INSTANCE_NOT_CONFIGURED",
            )
            return _volta_com_erro(host, exc, next_path)
        try:
            state = uuid.uuid4().hex
            verifier, challenge = gerar_pkce()
            provider = KeycloakOAuthProvider(request=request, state=state, code_challenge=challenge)
            request.session["state"] = state
            request.session[VERIFIER_KEY] = verifier
            return HttpResponseRedirect(provider.get_auth_url())
        except AuthenticationException as e:
            return _volta_com_erro(host, e, next_path)


class KeycloakCallbackEndpoint(View):
    def get(self, request):
        code = request.GET.get("code")
        state = request.GET.get("state")
        host = request.session.get("host") or base_host(request=request, is_app=True)
        next_path = request.session.get("next_path")
        # O verifier vale uma única volta: sai da sessão qualquer que seja o resultado.
        verifier = request.session.pop(VERIFIER_KEY, None)

        if not state or state != request.session.get("state", "") or not code or not verifier:
            return _volta_com_erro(host, _nao_configurado(), next_path)

        try:
            provider = KeycloakOAuthProvider(
                request=request,
                code=code,
                code_verifier=verifier,
                callback=post_user_auth_workflow,
            )
            user = provider.authenticate()
            user_login(request=request, user=user, is_app=True)
            if next_path:
                path = str(validate_next_path(next_path))
            else:
                path = get_redirection_path(user=user)
            return HttpResponseRedirect(urljoin(host, path))
        except AuthenticationException as e:
            return _volta_com_erro(host, e, next_path)
