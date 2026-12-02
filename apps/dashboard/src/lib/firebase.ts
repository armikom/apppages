import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getStorage, connectStorageEmulator } from "firebase/storage";
import { createLogger } from "./logger";

const log = createLogger("firebase");

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "demo-key",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "localhost",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "demo-apppages",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "demo-apppages.appspot.com",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "000000000000",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:000000000000:web:000000000000",
};

log.info("Initializing Firebase", { projectId: firebaseConfig.projectId });
const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
log.info("Firebase services ready");

if (import.meta.env.VITE_USE_EMULATORS === "true") {
  log.info("Connecting to Firebase emulators");
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
  log.info("Emulator connections established", {
    auth: "http://127.0.0.1:9099",
    firestore: "127.0.0.1:8080",
    storage: "127.0.0.1:9199",
  });
}
