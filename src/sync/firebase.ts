/**
 * Firebase, only when this copy of the app has been given a project (Vercel env vars).
 * With no config `cloud` is null and nothing below is ever downloaded: the SDK is
 * imported lazily, so it adds nothing to the first load when the cloud is off.
 *
 * Spark (free) plan: Auth + Firestore only. No Cloud Functions, no Cloud Storage.
 */
import type { FirebaseApp } from 'firebase/app'
import type { Auth } from 'firebase/auth'
import type { Firestore } from 'firebase/firestore'

const env = import.meta.env

export const firebaseConfig = env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_AUTH_DOMAIN && env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_APP_ID
  ? {
    apiKey: env.VITE_FIREBASE_API_KEY as string,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string,
    projectId: env.VITE_FIREBASE_PROJECT_ID as string,
    appId: env.VITE_FIREBASE_APP_ID as string,
  }
  : null

export interface Cloud {
  app: FirebaseApp
  auth: Auth
  db: Firestore
  /** the modular SDKs, so callers don't import them statically */
  au: typeof import('firebase/auth')
  fs: typeof import('firebase/firestore')
}

let loading: Promise<Cloud> | null = null

async function init(config: NonNullable<typeof firebaseConfig>): Promise<Cloud> {
  const [{ initializeApp }, au, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')])
  const app = initializeApp(config)
  const auth = au.getAuth(app)
  const db = fs.initializeFirestore(app, { ignoreUndefinedProperties: true })
  // Local development and e2e against the emulators: VITE_FIREBASE_EMULATORS=1
  if (env.VITE_FIREBASE_EMULATORS) {
    au.connectAuthEmulator(auth, `http://127.0.0.1:${env.VITE_FIREBASE_AUTH_PORT ?? 9099}`, { disableWarnings: true })
    fs.connectFirestoreEmulator(db, '127.0.0.1', Number(env.VITE_FIREBASE_FIRESTORE_PORT ?? 8080))
  }
  return { app, auth, db, au, fs }
}

/** null when no Firebase project is configured: the app is local-only. */
export const cloud = firebaseConfig
  ? { config: firebaseConfig, load: () => (loading ??= init(firebaseConfig)) }
  : null
