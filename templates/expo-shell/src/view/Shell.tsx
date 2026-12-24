// The signed-in app: runs the screens (src/screens) with the factory's own router, draws them, and gives the person a menu and a Back button.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { ActivityIndicator, Linking, Platform, Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { createApp } from "../app";
import type { Api } from "../api";
import { routes } from "../screens";
import { hints } from "../hints";
import { annotate } from "./annotate";
import { Nodes, type Act } from "./Renderer";
import { createNavigator } from "./navigator";
import { routeTitle, topInset, topLevelRoutes } from "./roles";

/** An outside link (web, mail, phone) opens in whatever the phone uses for it. */
const openOutside = (url: string) => { Linking.openURL(url).catch(() => undefined); };

/** Text a screen asks to copy goes on the phone's clipboard. */
const copyText = async (text: string) => { await Clipboard.setStringAsync(text).catch(() => false); };

export function Shell({ api, onSignOut }: { api: Api; onSignOut: () => void }) {
  const app = useMemo(() => createApp({ api, routes, now: () => new Date(), location: async () => null, copy: copyText }), [api]);
  const nav = useMemo(() => createNavigator(app), [app]);
  const [, setTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const fail = useCallback((e: unknown) => {
    if ((e as { status?: number })?.status === 401) { onSignOut(); return; } // the session ran out: sign in again
    setError(e instanceof Error ? e.message : String(e));
  }, [onSignOut]);
  const redraw = useCallback(async () => {
    try { await app.idle(); } catch (e) { fail(e); }
    nav.sync();
    if (alive.current) setTick((t) => t + 1);
  }, [app, nav, fail]);
  const act: Act = useCallback((handler) => { Promise.resolve().then(handler).catch(fail).finally(redraw); }, [fail, redraw]);
  const go = useCallback(async (route: string, fresh = false) => {
    setError(null); setMenu(false);
    try { await nav.go(route, { fresh }); } catch (e) { fail(e); }
    await redraw();
  }, [nav, fail, redraw]);

  const menuRoutes = topLevelRoutes(routes);
  useEffect(() => { go(menuRoutes.includes("/") ? "/" : menuRoutes[0] ?? "/", true).then(() => alive.current && setReady(true)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SafeAreaView style={[styles.page, { paddingTop: topInset(Platform.OS, StatusBar.currentHeight) }]}>
      <View style={styles.bar}>
        {nav.canGoBack() ? <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => { nav.back().then(redraw, fail); }}><Text style={styles.barButton}>‹ Back</Text></Pressable> : <View style={{ width: 64 }} />}
        <Text style={styles.title} numberOfLines={1}>{routeTitle(app.route || "/")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Menu" onPress={() => setMenu((m) => !m)}><Text style={styles.barButton}>{menu ? "Close" : "Menu"}</Text></Pressable>
      </View>
      {menu ? (
        <ScrollView style={styles.menu}>
          {menuRoutes.map((r) => <Pressable key={r} accessibilityRole="button" onPress={() => go(r, true)} style={styles.menuItem}><Text style={styles.menuText}>{routeTitle(r)}</Text></Pressable>)}
          <Pressable accessibilityRole="button" onPress={() => { (api as { signOut?: () => Promise<unknown> }).signOut?.()?.catch(() => undefined).finally(onSignOut); }} style={styles.menuItem}><Text style={[styles.menuText, { color: "#b91c1c" }]}>Sign out</Text></Pressable>
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text><Pressable accessibilityRole="button" onPress={() => go(app.route || "/")}><Text style={styles.retry}>Try again</Text></Pressable></View> : null}
          {ready ? <Nodes nodes={annotate(app.view(), hints, app.route || "/", openOutside)} act={act} /> : <ActivityIndicator style={{ marginTop: 40 }} />}
          {ready && !error && app.view().length === 0 ? <Text style={styles.empty}>Nothing to show on this screen.</Text> : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#ffffff" },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#e4e4e7" },
  barButton: { fontSize: 16, color: "#2563eb", minWidth: 64 },
  title: { fontSize: 17, fontWeight: "600", flexShrink: 1, textAlign: "center" },
  body: { padding: 20, paddingBottom: 60 },
  menu: { flex: 1 },
  menuItem: { paddingVertical: 16, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: "#f4f4f5" },
  menuText: { fontSize: 18 },
  error: { backgroundColor: "#fef2f2", borderColor: "#fecaca", borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 12 },
  errorText: { color: "#991b1b", fontSize: 15 },
  retry: { color: "#2563eb", marginTop: 8, fontSize: 15 },
  empty: { color: "#71717a", marginTop: 20 },
});
