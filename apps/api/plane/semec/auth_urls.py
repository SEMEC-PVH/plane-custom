# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# SEMEC: rotas de autenticação próprias da SEMEC (login pela conta da Prefeitura).

from django.urls import path

from plane.semec.sso.views import KeycloakCallbackEndpoint, KeycloakInitiateEndpoint

urlpatterns = [
    path("keycloak/", KeycloakInitiateEndpoint.as_view(), name="semec-keycloak-initiate"),
    path("keycloak/callback/", KeycloakCallbackEndpoint.as_view(), name="semec-keycloak-callback"),
]
