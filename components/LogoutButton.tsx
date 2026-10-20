"use client";

import { LogOut } from "lucide-react";
import { logout } from "@/app/login/actions";
import { useUiLanguage } from "./LanguageProvider";

export function LogoutButton() {
  const { t } = useUiLanguage();
  return (
    <button type="button" onClick={() => logout()} className="outline-button full-button">
      <LogOut aria-hidden="true" size={18} />
      {t('wu.notice.logout')}
    </button>
  );
}
