# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.api.views.page import PageAPIEndpoint

urlpatterns = [
    path(
        "workspaces/<str:slug>/pages/",
        PageAPIEndpoint.as_view({"get": "list", "post": "create"}),
        name="workspace-pages",
    ),
    path(
        "workspaces/<str:slug>/pages/<uuid:pk>/",
        PageAPIEndpoint.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="workspace-pages-detail",
    ),
    path(
        "workspaces/<str:slug>/pages/<uuid:pk>/archive/",
        PageAPIEndpoint.as_view({"post": "archive", "delete": "unarchive"}),
        name="workspace-pages-archive",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/",
        PageAPIEndpoint.as_view({"get": "list", "post": "create"}),
        name="project-pages",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:pk>/",
        PageAPIEndpoint.as_view({"get": "retrieve", "patch": "partial_update", "delete": "destroy"}),
        name="project-pages-detail",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/pages/<uuid:pk>/archive/",
        PageAPIEndpoint.as_view({"post": "archive", "delete": "unarchive"}),
        name="project-pages-archive",
    ),
]
