# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response

from plane.api.serializers.page import PageSerializer
from plane.api.views.base import BaseViewSet
from plane.app.permissions import ProjectEntityPermission, WorkspaceUserPermission
from plane.db.models import Page, Project, ProjectPage, Workspace


class PageAPIEndpoint(BaseViewSet):
    serializer_class = PageSerializer
    model = Page
    use_read_replica = True

    def get_permissions(self):
        if self.kwargs.get("project_id"):
            return [ProjectEntityPermission()]
        return [WorkspaceUserPermission()]

    def get_queryset(self):
        slug = self.kwargs.get("slug")
        project_id = self.kwargs.get("project_id")
        qs = (
            super()
            .get_queryset()
            .filter(workspace__slug=slug)
            .distinct()
        )
        if project_id:
            return qs.filter(projects__id=project_id)
        return qs.filter(is_global=True)

    def list(self, request, slug, project_id=None):
        queryset = self.get_queryset().filter(archived_at__isnull=True).order_by("-created_at")
        return self.paginate(
            request=request,
            queryset=queryset,
            on_results=lambda pages: PageSerializer(pages, many=True).data,
            default_per_page=20,
        )

    def create(self, request, slug, project_id=None):
        workspace = Workspace.objects.get(slug=slug)
        serializer = PageSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        page = serializer.save(
            workspace_id=workspace.id,
            owned_by_id=request.user.id,
            is_global=(project_id is None),
        )
        if project_id:
            project = Project.objects.get(pk=project_id, workspace_id=workspace.id)
            ProjectPage.objects.create(
                project=project,
                page=page,
                workspace_id=workspace.id,
            )

        return Response(PageSerializer(page).data, status=status.HTTP_201_CREATED)

    def retrieve(self, request, slug, pk, project_id=None):
        page = self.get_queryset().get(pk=pk)
        return Response(PageSerializer(page).data, status=status.HTTP_200_OK)

    def partial_update(self, request, slug, pk, project_id=None):
        page = self.get_queryset().get(pk=pk)
        if page.is_locked or page.archived_at is not None:
            return Response(
                {"error": "Locked or archived pages cannot be updated"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = PageSerializer(page, data=request.data, partial=True)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_200_OK)

    def destroy(self, request, slug, pk, project_id=None):
        page = self.get_queryset().get(pk=pk)
        page.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def archive(self, request, slug, pk, project_id=None):
        page = self.get_queryset().get(pk=pk)
        page.archived_at = timezone.now().date()
        page.save(update_fields=["archived_at"])
        return Response({"archived_at": page.archived_at}, status=status.HTTP_200_OK)

    def unarchive(self, request, slug, pk, project_id=None):
        page = self.get_queryset().get(pk=pk)
        page.archived_at = None
        page.save(update_fields=["archived_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)
