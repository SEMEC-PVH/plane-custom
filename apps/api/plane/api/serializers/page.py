# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from plane.api.serializers.base import BaseSerializer
from plane.db.models import Page


class PageSerializer(BaseSerializer):
    class Meta:
        model = Page
        fields = [
            "id",
            "name",
            "description_html",
            "access",
            "color",
            "is_locked",
            "archived_at",
            "parent",
            "workspace",
            "owned_by",
            "sort_order",
            "external_id",
            "external_source",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "workspace",
            "owned_by",
            "archived_at",
            "created_at",
            "updated_at",
        ]
