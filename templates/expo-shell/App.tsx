import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { createApi } from "./src/api";
import { API_BASE_URL } from "./src/config";
import { Login } from "./src/view/Login";
import { Shell } from "./src/view/Shell";
import { clearToken, loadToken, saveToken } from "./src/view/session";
import app from "./app.json";

function Signed({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const api = useMemo(() => createApi({ baseUrl: API_BASE_URL, token }), [token]);
  return <Shell api={api} onSignOut={onSignOut} />;
}

export default function App() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => { loadToken().then(setToken); }, []);
  const signOut = useCallback(() => { clearToken().then(() => setToken(null)); }, []);
  if (token === undefined) return <View style={{ flex: 1, justifyContent: "center" }}><ActivityIndicator /></View>;
  if (!token) return <Login appName={app.expo.name} onSignedIn={(t) => { saveToken(t).then(() => setToken(t)); }} />;
  return <Signed token={token} onSignOut={signOut} />;
}
