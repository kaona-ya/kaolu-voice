import React from "react";
import type { LucideIcon } from "lucide-react";

/** One sentence at the top of the screen when dictation cannot work, with what to do about it. */
export const SystemNotice: React.FC<{
  icon: LucideIcon;
  title: string;
  hint: string;
  action: string;
  onAction: () => void;
  className: string;
  textPrimary: string;
  textSecondary: string;
  btnSecondary: string;
}> = ({ icon: Icon, title, hint, action, onAction, className, textPrimary, textSecondary, btnSecondary }) => (
  <div role="status" className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${className}`}>
    <Icon className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
    <div className="min-w-0 flex-1">
      <div className={`text-xs font-semibold ${textPrimary}`}>{title}</div>
      <div className={`text-xs ${textSecondary}`}>{hint}</div>
    </div>
    <button type="button" onClick={onAction} className={`shrink-0 ${btnSecondary}`}>
      <span className="k-lab">{action}</span>
    </button>
  </div>
);
