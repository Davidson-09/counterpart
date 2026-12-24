// Where the web app's phone API lives. Set EXPO_PUBLIC_API_BASE_URL to point at your server (it ends in /api/mobile/v1).
// The Android emulator reaches your computer as 10.0.2.2; everything else as localhost.
import { Platform } from "react-native";

const host = Platform.OS === "android" ? "10.0.2.2" : "localhost";
export const API_BASE_URL: string = process.env.EXPO_PUBLIC_API_BASE_URL ?? `http://${host}:3000/api/mobile/v1`;
