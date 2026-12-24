// Keeps the sign-in token between launches: the phone's secure store, or the browser's storage when it runs on the web.
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const KEY = "counterpart.token";
export async function loadToken(): Promise<string | null> {
  try { return Platform.OS === "web" ? globalThis.localStorage?.getItem(KEY) ?? null : await SecureStore.getItemAsync(KEY); } catch { return null; }
}
export async function saveToken(token: string): Promise<void> {
  if (Platform.OS === "web") globalThis.localStorage?.setItem(KEY, token); else await SecureStore.setItemAsync(KEY, token);
}
export async function clearToken(): Promise<void> {
  try { if (Platform.OS === "web") globalThis.localStorage?.removeItem(KEY); else await SecureStore.deleteItemAsync(KEY); } catch { /* nothing stored */ }
}
