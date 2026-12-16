# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import base64
import hashlib
import logging
from urllib.parse import parse_qs, urlparse

import pytest
from django.core.cache import cache
from django.test import RequestFactory

from plane.authentication.adapter.error import AuthenticationException
from plane.semec.sso.config import descobrir, keycloak_configurado, ler_config, nao_configurado
from plane.semec.sso.provider import KeycloakOAuthProvider, gerar_pkce

ISSUER = "https://sso.portovelho.ro.gov.br/realms/prefeitura"
DISCOVERY = {
    "issuer": ISSUER,
    "authorization_endpoint": f"{ISSUER}/protocol/openid-connect/auth",
    "token_endpoint": f"{ISSUER}/protocol/openid-connect/token",
    "userinfo_endpoint": f"{ISSUER}/protocol/openid-connect/userinfo",
}
VARS = {
    "SEMEC_KEYCLOAK_ISSUER": ISSUER + "/",
    "SEMEC_KEYCLOAK_CLIENT_ID": "plane",
    "SEMEC_KEYCLOAK_CLIENT_SECRET": "segredo",
}


@pytest.fixture(autouse=True)
def limpa_cache():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def env(monkeypatch, settings):
    for k, v in VARS.items():
        monkeypatch.setenv(k, v)
    settings.WEB_URL = "https://plane-semec.portovelho.ro.gov.br"
    settings.APP_BASE_URL = None


def _resposta(mocker, dados):
    r = mocker.Mock()
    r.json.return_value = dados
    r.raise_for_status.return_value = None
    return r


@pytest.fixture
def discovery(mocker):
    return mocker.patch("plane.semec.sso.config.requests.get", return_value=_resposta(mocker, DISCOVERY))


def _provider(code=None, challenge="desafio", verifier="verif"):
    request = RequestFactory().get("/auth/keycloak/")
    return KeycloakOAuthProvider(request, code=code, state="st", code_challenge=challenge, code_verifier=verifier)


@pytest.mark.unit
@pytest.mark.parametrize("faltando", list(VARS))
def test_ler_config_sem_variaveis_devolve_none(monkeypatch, faltando):
    for k, v in VARS.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv(faltando)
    assert ler_config() is None
    assert keycloak_configurado() is False


@pytest.mark.unit
def test_ler_config_tira_barra_do_issuer(env):
    assert ler_config().issuer == ISSUER
    assert keycloak_configurado() is True


@pytest.mark.unit
def test_descobrir_recusa_issuer_diferente(mocker):
    outro = {**DISCOVERY, "issuer": "https://sso.portovelho.ro.gov.br/realms/outro"}
    mocker.patch("plane.semec.sso.config.requests.get", return_value=_resposta(mocker, outro))
    with pytest.raises(AuthenticationException) as exc:
        descobrir(ISSUER)
    assert exc.value.error_code == 5104


@pytest.mark.unit
def test_descobrir_usa_cache(discovery):
    descobrir(ISSUER)
    descobrir(ISSUER)
    assert discovery.call_count == 1


@pytest.mark.unit
def test_auth_url_tem_pkce_e_redirect_https(env, discovery):
    url = _provider(challenge="desafio123").get_auth_url()
    assert "code_challenge_method=S256" in url
    assert "code_challenge=desafio123" in url
    assert "redirect_uri=https%3A%2F%2Fplane-semec.portovelho.ro.gov.br%2Fauth%2Fkeycloak%2Fcallback%2F" in url
    params = parse_qs(urlparse(url).query)
    assert params["scope"] == ["openid email profile"]
    assert params["client_id"] == ["plane"]


@pytest.mark.unit
def test_sem_configuracao_levanta_oauth_not_configured(monkeypatch):
    for k in VARS:
        monkeypatch.delenv(k, raising=False)
    with pytest.raises(AuthenticationException) as exc:
        _provider()
    assert exc.value.error_code == 5104


@pytest.mark.unit
def test_gerar_pkce_challenge_confere_com_verifier():
    verifier, challenge = gerar_pkce()
    esperado = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    assert challenge == esperado
    assert 43 <= len(verifier) <= 128


@pytest.mark.unit
def test_token_envia_code_verifier(env, discovery, mocker):
    post = mocker.patch(
        "plane.authentication.adapter.oauth.requests.post",
        return_value=_resposta(mocker, {"access_token": "tok", "expires_in": 300}),
    )
    provider = _provider(code="cod", verifier="verif123")
    provider.set_token_data()
    assert post.call_args.args[0] == DISCOVERY["token_endpoint"]
    assert post.call_args.kwargs["data"] == {
        "grant_type": "authorization_code",
        "code": "cod",
        "code_verifier": "verif123",
        "redirect_uri": "https://plane-semec.portovelho.ro.gov.br/auth/keycloak/callback/",
        "client_id": "plane",
        "client_secret": "segredo",
    }


def _com_userinfo(mocker, info):
    provider = _provider(code="cod")  # o discovery roda antes de trocar o GET
    mocker.patch("plane.authentication.adapter.oauth.requests.get", return_value=_resposta(mocker, info))
    provider.token_data = {"access_token": "tok"}
    return provider


@pytest.mark.unit
@pytest.mark.parametrize("extra", [{}, {"email_verified": False}, {"email_verified": "true"}])
def test_userinfo_sem_email_verificado_recusa(env, discovery, mocker, extra):
    provider = _com_userinfo(mocker, {"sub": "abc", "email": "a@portovelho.ro.gov.br", **extra})
    with pytest.raises(AuthenticationException) as exc:
        provider.set_user_data()
    assert exc.value.error_code == 5124


@pytest.mark.unit
def test_userinfo_monta_dados_do_usuario(env, discovery, mocker):
    provider = _com_userinfo(
        mocker,
        {
            "sub": "abc",
            "email": "a@portovelho.ro.gov.br",
            "email_verified": True,
            "given_name": "Ana",
            "family_name": "Souza",
            "cpf": "00000000000",
        },
    )
    provider.set_user_data()
    dados = provider.user_data
    assert dados["email"] == "a@portovelho.ro.gov.br"
    assert dados["user"]["provider_id"] == "abc"
    assert dados["user"]["first_name"] == "Ana"
    assert dados["user"]["last_name"] == "Souza"
    assert dados["user"]["is_password_autoset"] is True
    assert "00000000000" not in str(dados)


@pytest.mark.unit
@pytest.mark.django_db
def test_account_nao_guarda_tokens_do_keycloak(env, discovery, mocker):
    from plane.db.models import Account
    from plane.tests.semec.conftest import make_user

    mocker.patch(
        "plane.authentication.adapter.oauth.requests.post",
        return_value=_resposta(
            mocker,
            {
                "access_token": "jwt.acesso.x",
                "refresh_token": "jwt.refresh.x",
                "id_token": "jwt.id.x",
                "expires_in": 300,
                "refresh_expires_in": 1800,
            },
        ),
    )
    provider = _provider(code="cod")
    get = mocker.patch(
        "plane.authentication.adapter.oauth.requests.get",
        return_value=_resposta(mocker, {"sub": "abc", "email": "a@portovelho.ro.gov.br", "email_verified": True}),
    )
    provider.set_token_data()
    provider.set_user_data()

    assert get.call_args.kwargs["headers"] == {"Authorization": "Bearer jwt.acesso.x"}
    user = make_user("a@portovelho.ro.gov.br")
    provider.create_update_account(user)
    conta = Account.objects.get(user=user, provider="keycloak")
    assert conta.provider_account_id == "abc"
    assert conta.access_token == ""
    assert not conta.refresh_token
    assert not conta.id_token
    assert conta.access_token_expired_at is None
    assert conta.refresh_token_expired_at is None


@pytest.mark.unit
def test_descobrir_falha_de_rede_registra_aviso(mocker, caplog):
    import requests

    mocker.patch("plane.semec.sso.config.requests.get", side_effect=requests.ConnectionError("sem rede"))
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AuthenticationException) as exc:
            descobrir(ISSUER)
    assert exc.value.error_code == 5104
    assert "ConnectionError" in caplog.text


@pytest.mark.unit
def test_descobrir_issuer_diferente_registra_aviso(mocker, caplog):
    outro = {**DISCOVERY, "issuer": "https://sso.portovelho.ro.gov.br/realms/outro"}
    mocker.patch("plane.semec.sso.config.requests.get", return_value=_resposta(mocker, outro))
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AuthenticationException):
            descobrir(ISSUER)
    assert "realms/outro" in caplog.text


@pytest.mark.unit
def test_descobrir_endpoint_faltando_registra_aviso(mocker, caplog):
    incompleto = {k: v for k, v in DISCOVERY.items() if k != "token_endpoint"}
    mocker.patch("plane.semec.sso.config.requests.get", return_value=_resposta(mocker, incompleto))
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AuthenticationException):
            descobrir(ISSUER)
    assert "token_endpoint" in caplog.text


@pytest.mark.unit
def test_token_com_erro_registra_status_e_erro(env, discovery, mocker, caplog):
    import requests

    resp = mocker.Mock()
    resp.status_code = 401
    resp.json.return_value = {"error": "invalid_client", "error_description": "Invalid client credentials"}
    resp.raise_for_status.side_effect = requests.HTTPError("401", response=resp)
    mocker.patch("plane.authentication.adapter.oauth.requests.post", return_value=resp)
    provider = _provider(code="cod")
    with caplog.at_level(logging.WARNING):
        with pytest.raises(AuthenticationException) as exc:
            provider.set_token_data()
    assert exc.value.error_code == 5104
    assert "401" in caplog.text
    assert "invalid_client" in caplog.text
    assert "segredo" not in caplog.text


@pytest.mark.unit
def test_token_e_userinfo_usam_timeout(env, discovery, mocker):
    provider = _provider(code="cod")  # o discovery roda antes de trocar o GET
    post = mocker.patch(
        "plane.authentication.adapter.oauth.requests.post",
        return_value=_resposta(mocker, {"access_token": "tok"}),
    )
    get = mocker.patch(
        "plane.authentication.adapter.oauth.requests.get",
        return_value=_resposta(mocker, {"sub": "abc", "email": "a@portovelho.ro.gov.br", "email_verified": True}),
    )
    provider.set_token_data()
    provider.set_user_data()
    assert post.call_args.kwargs["timeout"] == 10
    assert get.call_args.kwargs["timeout"] == 10


@pytest.mark.unit
def test_userinfo_sem_sub_recusa(env, discovery, mocker):
    provider = _com_userinfo(mocker, {"email": "a@portovelho.ro.gov.br", "email_verified": True})
    with pytest.raises(AuthenticationException) as exc:
        provider.set_user_data()
    assert exc.value.error_code == 5104


@pytest.mark.unit
def test_repr_da_config_nao_mostra_o_segredo(env):
    assert "segredo" not in repr(ler_config())


@pytest.mark.unit
def test_nao_configurado_publico():
    assert nao_configurado().error_code == 5104
