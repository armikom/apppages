import { initializeApp } from "firebase-admin/app";

initializeApp();

export { publicPages } from "./publicPages.js";
export { api } from "./api.js";
export { createApp } from "./createApp.js";
export { createDraftApp } from "./createDraftApp.js";
export { finalizeDraftApp } from "./finalizeDraftApp.js";
export { onUserCreated } from "./triggers/onUserCreated.js";
export { onAppWrite } from "./triggers/onAppWrite.js";
export { onRequestCreated } from "./triggers/onRequestCreated.js";
export { saveSmtpSettings, testSmtpSettings, getSmtpSettings } from "./smtpSettings.js";
