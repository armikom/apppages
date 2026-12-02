import type { AppData, Language } from "../types/index.js";
import { getTranslations } from "../i18n/index.js";

export type SuccessType = "support" | "deletion" | "data_deletion";

export function renderSuccessContent(
  app: AppData,
  lang: Language,
  successType: SuccessType,
  baseUrl: string
): string {
  const t = getTranslations(lang);
  const s = t.successPage;

  let heading: string;
  let body: string;
  let showConfirmation = false;

  switch (successType) {
    case "support":
      heading = s.supportHeading;
      body = s.supportBody;
      break;
    case "deletion":
      heading = s.deletionHeading;
      body = s.deletionBody;
      showConfirmation = true;
      break;
    case "data_deletion":
      heading = s.dataDeletionHeading;
      body = s.dataDeletionBody;
      showConfirmation = true;
      break;
  }

  let html = "";

  html += `<div class="success-page">`;
  html += `<div class="success-icon">✓</div>`;
  html += `<h2>${heading}</h2>`;
  html += `<p>${body}</p>`;

  if (showConfirmation) {
    html += `<div class="alert alert-info"><p>${s.confirmationReminder}</p></div>`;
  }

  html += `<div class="success-actions">`;
  html += `<a href="${baseUrl}" class="btn">${s.backToApp}</a>`;
  html += `</div>`;
  html += `</div>`;

  return html;
}
