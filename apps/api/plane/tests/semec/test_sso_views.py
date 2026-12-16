# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import uuid
from urllib.parse import parse_qs, urlparse

import pytest
import requests
from django.core.cache import cache
from django.test import Client
from django.utils import timezone

from plane.db.models import Account, User
from plane.license.models import Instance
from plane.tests.semec.conftest import make_user
from plane.tests.semec.test_sso_provider import DISCOVERY, ISSUER, VARS, _resposta

APP = "https://plane-semec.portovelho.ro.gov.br"


@pytest.fixture(autouse=True)
def limpa_cache():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def env(monkeypatch, settings):
    for k, v in VARS.items():
        monkeypatch.setenv(k, v)
    settings.WEB_URL = APP
    settings.APP_BASE_URL = None


@pytest.fixture
def setup_instance(db):
    instance_id = uuid.uuid4() if not Instance.objects.exists() else Instance.objects.first().id
    instance, _ = Instance.objects.update_or_create(
        id=instance_id,
        defaults={
            "instance_name": "Test Instance",
            "instance_id": str(uuid.uuid4()),
            "current_version": "1.0.0",
            "domain": "http://localhost:8000",
            "last_checked_at": timezone.now(),
            "is_setup_done": True,
        },
    )
    return instance


@pytest.fixture
def client():
    return Client(HTTP_USER_AGENT="Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:15.0) Gecko/20100101 Firefox/15.0.1")


@pytest.fixture
def descoberta(mocker):
    return mocker.patch("plane.semec.sso.provider.descobrir", return_value=DISCOVERY)


def _erro(resp):
    assert resp.status_code == 302
    return parse_qs(urlparse(resp["Location"]).query).get("error_code")


def _sessao(client, **valores):
    sessao = client.session
    sessao["host"] = APP
    for k, v in valores.items():
        sessao[k] = v
    sessao.save()


def _simula_keycloak(mocker, info):
    mocker.patch(
        "plane.authentication.adapter.oauth.requests.post",
        return_value=_resposta(mocker, {"access_token": "tok", "refresh_token": "r", "id_token": "i"}),
    )
    mocker.patch("plane.authentication.adapter.oauth.requests.get", return_value=_resposta(mocker, info))
    mocker.patch("plane.authentication.utils.user_auth_workflow.post_user_auth_workflow")


def _retorno(client):
    _sessao(client, state="st", semec_keycloak_verifier="verif")
    return client.get("/auth/keycloak/callback/", {"state": "st", "code": "cod"})


@pytest.mark.contract
@pytest.mark.django_db
def test_inicio_redireciona_para_keycloak_e_guarda_verifier(env, setup_instance, client, descoberta):
    resp = client.get("/auth/keycloak/")
    assert resp.status_code == 302
    assert resp["Location"].startswith(DISCOVERY["authorization_endpoint"] + "?")
    assert "code_challenge_method=S256" in resp["Location"]
    assert client.session["state"]
    assert client.session["semec_keycloak_verifier"]


@pytest.mark.contract
@pytest.mark.django_db
def test_inicio_sem_configuracao_volta_com_erro(monkeypatch, settings, setup_instance, client):
    for k in VARS:
        monkeypatch.delenv(k, raising=False)
    settings.WEB_URL = APP
    settings.APP_BASE_URL = None
    resp = client.get("/auth/keycloak/")
    assert _erro(resp) == ["5104"]
    assert resp["Location"].startswith(APP)


@pytest.mark.contract
@pytest.mark.django_db
def test_inicio_com_discovery_fora_do_ar_volta_com_erro(env, setup_instance, client, mocker):
    mocker.patch("plane.semec.sso.config.requests.get", side_effect=requests.ConnectionError("fora"))
    resp = client.get("/auth/keycloak/")
    assert _erro(resp) == ["5104"]


@pytest.mark.contract
@pytest.mark.django_db
def test_callback_state_invalido_volta_com_erro(env, setup_instance, client, descoberta):
    _sessao(client, state="certo", semec_keycloak_verifier="verif")
    resp = client.get("/auth/keycloak/callback/", {"state": "errado", "code": "cod"})
    assert _erro(resp) == ["5104"]


@pytest.mark.contract
@pytest.mark.django_db
def test_callback_sem_verifier_volta_com_erro(env, setup_instance, client, descoberta):
    _sessao(client, state="st")
    resp = client.get("/auth/keycloak/callback/", {"state": "st", "code": "cod"})
    assert _erro(resp) == ["5104"]


@pytest.mark.contract
@pytest.mark.django_db
def test_login_cai_na_conta_existente(env, setup_instance, client, descoberta, mocker):
    ana = make_user("ana@portovelho.ro.gov.br")
    _simula_keycloak(mocker, {"sub": "abc", "email": "ana@portovelho.ro.gov.br", "email_verified": True})
    total = User.objects.count()
    resp = _retorno(client)
    assert resp.status_code == 302
    assert _erro(resp) is None
    assert client.session["_auth_user_id"] == str(ana.pk)
    assert User.objects.count() == total
    conta = Account.objects.get(user=ana, provider="keycloak")
    assert conta.provider_account_id == "abc"
    assert "semec_keycloak_verifier" not in client.session


@pytest.mark.contract
@pytest.mark.django_db
def test_login_email_maiusculo_cai_na_conta_existente(env, setup_instance, client, descoberta, mocker):
    ana = make_user("ana@portovelho.ro.gov.br")
    _simula_keycloak(mocker, {"sub": "abc", "email": "Ana@Portovelho.ro.gov.br", "email_verified": True})
    total = User.objects.count()
    resp = _retorno(client)
    assert _erro(resp) is None
    assert client.session["_auth_user_id"] == str(ana.pk)
    assert User.objects.count() == total


@pytest.mark.contract
@pytest.mark.django_db
def test_login_sem_conta_e_cadastro_fechado_recusa(env, setup_instance, client, descoberta, mocker, monkeypatch):
    monkeypatch.setenv("ENABLE_SIGNUP", "0")
    _simula_keycloak(mocker, {"sub": "abc", "email": "nova@portovelho.ro.gov.br", "email_verified": True})
    total = User.objects.count()
    resp = _retorno(client)
    assert _erro(resp) == ["5015"]
    assert User.objects.count() == total


@pytest.mark.contract
@pytest.mark.django_db
def test_instances_informa_keycloak(monkeypatch, setup_instance, client):
    for k in VARS:
        monkeypatch.delenv(k, raising=False)
    assert client.get("/api/instances/").json()["config"]["is_keycloak_enabled"] is False
    for k, v in VARS.items():
        monkeypatch.setenv(k, v)
    cache.clear()  # /api/instances/ é cacheado
    assert client.get("/api/instances/").json()["config"]["is_keycloak_enabled"] is True
