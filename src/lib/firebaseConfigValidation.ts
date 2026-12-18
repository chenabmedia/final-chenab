export interface FirebaseStaticClientConfig {
  projectId: string;
  appId: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
  firestoreDatabaseId?: string;
  measurementId?: string;
  recaptchaSiteKey?: string;
}

export interface FirebaseResolvedConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
  firestoreDatabaseId: string;
  measurementId?: string;
}

export type ResolveFirebaseConfigResult =
  | { ok: true; config: FirebaseResolvedConfig }
  | { ok: false; error: string };

const PLACEHOLDER_API_KEY_PATTERNS = [
  /^your[_-]/i,
  /^replace[_-]/i,
  /^remixed-/i,
  /^my[_-]/i,
  /^example/i,
  /^placeholder/i,
  /^<.*>$/,
];

export function resolveFirebaseClientConfig(params: {
  apiKey: unknown;
  baseConfig: Partial<FirebaseStaticClientConfig> & { apiKey?: unknown };
}): ResolveFirebaseConfigResult {
  const { apiKey, baseConfig } = params;
  const projectId = typeof baseConfig.projectId === 'string' ? baseConfig.projectId.trim() : '';

  if (!projectId || projectId === 'remixed-project-id') {
    return {
      ok: false,
      error: 'Firebase projectId is missing in firebase-applet-config.json.',
    };
  }

  const firestoreDatabaseId =
    typeof baseConfig.firestoreDatabaseId === 'string'
      ? baseConfig.firestoreDatabaseId.trim()
      : '';

  if (firestoreDatabaseId !== '(default)') {
    return {
      ok: false,
      error: `Firestore database ID in firebase-applet-config.json must be "(default)" for project "${projectId}".`,
    };
  }

  // Strictly read from VITE_FIREBASE_API_KEY; never fall back to any static or legacy key.
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!trimmedKey) {
    return {
      ok: false,
      error: `Firebase Web API key is not configured. Set VITE_FIREBASE_API_KEY in your environment for project "${projectId}".`,
    };
  }

  if (/\s/.test(trimmedKey) || PLACEHOLDER_API_KEY_PATTERNS.some((re) => re.test(trimmedKey))) {
    return {
      ok: false,
      error: `Firebase Web API key (VITE_FIREBASE_API_KEY) is invalid for project "${projectId}". Provide a valid Web API key without whitespace or placeholder text.`,
    };
  }

  const appId = typeof baseConfig.appId === 'string' ? baseConfig.appId.trim() : '';
  const authDomain = typeof baseConfig.authDomain === 'string' ? baseConfig.authDomain.trim() : '';
  const storageBucket =
    typeof baseConfig.storageBucket === 'string' ? baseConfig.storageBucket.trim() : '';
  const messagingSenderId =
    typeof baseConfig.messagingSenderId === 'string' ? baseConfig.messagingSenderId.trim() : '';

  if (!appId || !authDomain || !storageBucket || !messagingSenderId) {
    return {
      ok: false,
      error: `Incomplete Firebase client configuration in firebase-applet-config.json for project "${projectId}".`,
    };
  }

  return {
    ok: true,
    config: {
      projectId,
      appId,
      apiKey: trimmedKey,
      authDomain,
      storageBucket,
      messagingSenderId,
      firestoreDatabaseId,
      ...(typeof baseConfig.measurementId === 'string' && baseConfig.measurementId.trim()
        ? { measurementId: baseConfig.measurementId.trim() }
        : {}),
    },
  };
}
