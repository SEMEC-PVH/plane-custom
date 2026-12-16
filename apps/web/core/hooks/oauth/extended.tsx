/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

// plane imports
import { useSearchParams } from "next/navigation";
import { API_BASE_URL } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { SemecEmblem } from "@plane/propel/icons";
import type { TOAuthConfigs, TOAuthOption } from "@plane/types";
// hooks
import { useInstance } from "@/hooks/store/use-instance";

// SEMEC: login pela conta da Prefeitura (Keycloak)
export const useExtendedOAuthConfig = (_oauthActionText: string): TOAuthConfigs => {
  // router
  const searchParams = useSearchParams();
  // query params
  const next_path = searchParams.get("next_path");
  // store hooks
  const { config } = useInstance();
  const { t } = useTranslation();
  // derived values
  const isOAuthEnabled = !!config?.is_keycloak_enabled;
  const oAuthOptions: TOAuthOption[] = [
    {
      id: "keycloak",
      text: t("semec.auth.sso_button"),
      icon: <SemecEmblem height={18} title="SEMEC" />,
      onClick: () => {
        window.location.assign(`${API_BASE_URL}/auth/keycloak/${next_path ? `?next_path=${next_path}` : ``}`);
      },
      enabled: config?.is_keycloak_enabled,
    },
  ];

  return {
    isOAuthEnabled,
    oAuthOptions,
  };
};
