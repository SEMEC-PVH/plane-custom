# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from io import StringIO

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from plane.db.models import User
from plane.tests.semec.conftest import make_user

ANTIGO = "ana.exemplo@exemplo.test"
NOVO = "ana@portovelho.ro.gov.br"


def rodar(*args):
    saida = StringIO()
    call_command("semec_trocar_email", *args, stdout=saida)
    return saida.getvalue()


@pytest.mark.django_db
def test_sem_aplicar_nao_grava():
    user = make_user(ANTIGO)
    saida = rodar(ANTIGO, NOVO)
    user.refresh_from_db()
    assert user.email == ANTIGO
    assert ANTIGO in saida and NOVO in saida


@pytest.mark.django_db
def test_aplicar_troca_e_marca_verificado():
    user = make_user(ANTIGO)
    rodar(ANTIGO, NOVO, "--aplicar")
    user.refresh_from_db()
    assert user.email == NOVO
    assert user.is_email_verified is True
    assert User.objects.get(email=NOVO).id == user.id


@pytest.mark.django_db
def test_aplicar_normaliza_maiusculas():
    user = make_user(ANTIGO)
    rodar(f"  {ANTIGO.upper()} ", "  Ana@Portovelho.ro.gov.br ", "--aplicar")
    user.refresh_from_db()
    assert user.email == "ana@portovelho.ro.gov.br"


@pytest.mark.django_db
def test_recusa_conta_inexistente():
    with pytest.raises(CommandError, match="Não existe conta"):
        rodar("ninguem@exemplo.test", NOVO, "--aplicar")


@pytest.mark.django_db
def test_recusa_email_novo_invalido():
    user = make_user(ANTIGO)
    with pytest.raises(CommandError, match="E-mail novo inválido"):
        rodar(ANTIGO, "isto-nao-e-email", "--aplicar")
    user.refresh_from_db()
    assert user.email == ANTIGO


@pytest.mark.django_db
def test_recusa_email_novo_em_uso():
    user = make_user(ANTIGO)
    outro = make_user(NOVO)
    with pytest.raises(CommandError, match="já pertence a outra conta"):
        rodar(ANTIGO, NOVO, "--aplicar")
    user.refresh_from_db()
    outro.refresh_from_db()
    assert user.email == ANTIGO
    assert outro.email == NOVO
