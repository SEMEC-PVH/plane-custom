# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.db import transaction

from plane.db.models import User


class Command(BaseCommand):
    help = "Troca o e-mail de uma conta (login pela conta da Prefeitura). Sem --aplicar, só mostra o que faria."

    def add_arguments(self, parser):
        parser.add_argument("email_atual")
        parser.add_argument("email_novo")
        parser.add_argument("--aplicar", action="store_true", help="grava a troca")

    def handle(self, *args, **options):
        atual = options["email_atual"].strip().lower()
        novo = options["email_novo"].strip().lower()

        try:
            validate_email(novo)
        except ValidationError:
            raise CommandError(f"E-mail novo inválido: {novo}")

        with transaction.atomic():
            user = User.objects.select_for_update().filter(email=atual).first()
            if user is None:
                raise CommandError(f"Não existe conta com o e-mail {atual}")
            if User.objects.filter(email=novo).exclude(pk=user.pk).exists():
                raise CommandError(f"O e-mail {novo} já pertence a outra conta")

            if not options["aplicar"]:
                self.stdout.write(f"Trocaria {atual} por {novo} (use --aplicar para gravar)")
                return

            user.email = novo
            user.is_email_verified = True
            user.save(update_fields=["email", "is_email_verified"])
            self.stdout.write(self.style.SUCCESS(f"Trocado: {atual} -> {novo}"))
