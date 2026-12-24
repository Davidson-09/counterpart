import React, { useState } from "react";
import { ActivityIndicator, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, TextInput, View } from "react-native";
import { createApi } from "../api";
import { API_BASE_URL } from "../config";
import { topInset } from "./roles";

/** Signs in through the server's phone sign-in (the contract's signIn): email and password in, a token out. */
export function Login({ appName, onSignedIn }: { appName: string; onSignedIn: (token: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setError(null);
    try {
      const session = await createApi({ baseUrl: API_BASE_URL, token: "" }).signIn({ email, password });
      onSignedIn(session.token);
    } catch (e) {
      const status = (e as { status?: number })?.status;
      setError(status === 401 ? "That email and password did not work." : `Could not reach the server at ${API_BASE_URL}. ${e instanceof Error ? e.message : ""}`.trim());
    } finally { setBusy(false); }
  }
  return (
    <SafeAreaView style={[styles.page, { paddingTop: topInset(Platform.OS, StatusBar.currentHeight) }]}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>{appName}</Text>
        <Text style={styles.sub}>Sign in</Text>
        <TextInput accessibilityLabel="Email" placeholder="Email" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} style={styles.input} />
        <TextInput accessibilityLabel="Password" placeholder="Password" secureTextEntry value={password} onChangeText={setPassword} onSubmitEditing={submit} style={styles.input} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Sign in" disabled={busy || !email || !password} onPress={submit} style={[styles.button, (busy || !email || !password) && { opacity: 0.5 }]}>
          {busy ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.buttonText}>Sign in</Text>}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: "center", backgroundColor: "#fafafa" },
  card: { margin: 24, padding: 24, backgroundColor: "#ffffff", borderRadius: 12, borderWidth: 1, borderColor: "#e4e4e7" },
  title: { fontSize: 26, fontWeight: "700" },
  sub: { fontSize: 16, color: "#52525b", marginBottom: 16, marginTop: 4 },
  input: { borderWidth: 1, borderColor: "#d4d4d8", borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12, fontSize: 16, marginBottom: 12 },
  error: { color: "#b91c1c", marginBottom: 12 },
  button: { backgroundColor: "#18181b", paddingVertical: 13, borderRadius: 8, alignItems: "center" },
  buttonText: { color: "#fafafa", fontSize: 16, fontWeight: "600" },
});
