// Draws a screen's description (the list of items the screen's view() returns) with React Native. No logic lives here:
// a tap or typed text is handed straight back to the screen through `act`, which then redraws.
import React, { useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SvgXml } from "react-native-svg";
import type { UiNode } from "../protocol";
import * as tokens from "../tokens";
import type { Annotated } from "./annotate";
import { kindOf, labelOf } from "./roles";

const palette = ((tokens as unknown as { colors?: Record<string, string> }).colors ?? {}) as Record<string, string>;
const c = (name: string, fallback: string) => palette[name] ?? fallback;
const radiusToken = (tokens as unknown as { radius?: string }).radius;
const radiusPx = radiusToken ? (radiusToken.endsWith("rem") ? parseFloat(radiusToken) * 16 : parseFloat(radiusToken)) || 8 : 8;

export type Act = (handler: () => void | Promise<void>) => void;
type Shown = Annotated<UiNode>;
const MAX_PICTURE_WIDTH = 340; // a picture wider than a phone is scaled down, keeping its shape

/** A picture the web showed: drawn from its svg, or fetched from its address; a plain box the size it was when the factory has nothing to draw. */
function Picture({ node }: { node: Shown }) {
  const m = node.media;
  const w = m?.width && m.width > 0 ? Math.min(m.width, MAX_PICTURE_WIDTH) : undefined;
  const h = m?.width && m?.height && w ? Math.round(m.height * (w / m.width)) : m?.height;
  const label = node.name ?? m?.alt;
  let art: React.ReactNode = null;
  if (m?.svg && w && h) art = <SvgXml xml={m.svg} width={w} height={h} />;
  else if (m?.src && w && h) art = <Image accessibilityLabel={label} source={{ uri: m.src }} style={{ width: w, height: h, borderRadius: radiusPx }} resizeMode="contain" />;
  // The coloured square the web put around a small icon, so a white icon is not drawn on white.
  if (art && m?.box) return <View accessibilityLabel={label} style={[styles.picture, { width: m.box.width, height: m.box.height, backgroundColor: m.box.background, borderRadius: m.box.radius, alignItems: "center", justifyContent: "center" }]}>{art}</View>;
  if (art) return <View accessibilityLabel={label} style={styles.picture}>{art}</View>;
  return <View accessibilityLabel={node.name} style={[styles.image, { backgroundColor: c("muted", "#f4f4f5"), borderRadius: radiusPx }, w && h ? { width: w, height: h } : null]} />;
}

const looksLikeCommands = (lines: string[]) => lines.every((l) => /^[$>#]\s/.test(l));

const ROW_ROLES = new Set(["row", "navigation", "menubar", "toolbar", "tablist"]);

function Input({ node, act }: { node: UiNode; act: Act }) {
  const [text, setText] = useState(node.value ?? "");
  return (
    <TextInput
      accessibilityLabel={node.name}
      placeholder={node.name}
      value={text}
      secureTextEntry={/password/i.test(node.name ?? "")}
      autoCapitalize="none"
      onChangeText={(t) => { setText(t); if (node.onFill) act(() => node.onFill!(t)); }}
      style={[styles.input, { borderColor: c("input", "#d4d4d8"), color: c("foreground", "#111111") }]}
    />
  );
}

function One({ node, act }: { node: Shown; act: Act }) {
  const kids = node.children?.length ? <Nodes nodes={node.children as Shown[]} act={act} /> : null;
  switch (kindOf(node)) {
    case "heading":
      return <Text accessibilityRole="header" style={[styles.heading, { color: c("foreground", "#111111") }]}>{labelOf(node)}</Text>;
    case "text":
      if (node.lines?.length) return (
        <View style={styles.lines}>
          {node.lines.map((l, i) => <Text key={i} style={[styles.text, styles.line, looksLikeCommands(node.lines!) && styles.mono, { color: c("muted-foreground", "#52525b") }]}>{l}</Text>)}
        </View>
      );
      return <Text style={[styles.text, { color: c("muted-foreground", "#52525b") }]}>{labelOf(node)}</Text>;
    case "button": {
      if (kids && !node.onTap) return <View>{kids}</View>; // a wrapper with nothing to do itself
      return (
        <Pressable accessibilityRole="button" accessibilityLabel={node.name} onPress={() => node.onTap && act(node.onTap)} style={({ pressed }) => [styles.button, { backgroundColor: c("primary", "#18181b"), borderRadius: radiusPx, opacity: pressed ? 0.8 : 1 }]}>
          <Text style={[styles.buttonText, { color: c("primary-foreground", "#fafafa") }]}>{labelOf(node)}</Text>
        </Pressable>
      );
    }
    case "link":
      if (kids && !node.onTap) return <View>{kids}</View>; // a link around a button: the button is what is drawn
      return (
        <Pressable accessibilityRole="link" onPress={() => node.onTap && act(node.onTap)}>
          <Text style={[styles.link, { color: c("primary", "#2563eb") }]}>{labelOf(node)}</Text>
        </Pressable>
      );
    case "input":
      return <Input node={node} act={act} />;
    case "toggle": {
      const on = node.value === "true" || node.value === "checked" || node.value === "on";
      return (
        <View style={styles.toggle}>
          <Switch value={on} onValueChange={() => node.onTap && act(node.onTap)} />
          <Text style={[styles.text, { color: c("foreground", "#111111") }]}>{labelOf(node)}</Text>
        </View>
      );
    }
    case "image":
      return <Picture node={node} />;
    case "separator":
      return <View style={[styles.separator, { backgroundColor: c("border", "#e4e4e7") }]} />;
    default:
      return <View style={ROW_ROLES.has(node.role) ? styles.row : styles.block}>{kids}</View>;
  }
}

export function Nodes({ nodes, act }: { nodes: Shown[]; act: Act }) {
  return <>{nodes.map((n, i) => <One key={`${i}-${n.role}-${n.name ?? ""}`} node={n} act={act} />)}</>;
}

const styles = StyleSheet.create({
  heading: { fontSize: 24, fontWeight: "700", marginTop: 16, marginBottom: 6 },
  text: { fontSize: 16, lineHeight: 23, marginBottom: 8 },
  button: { paddingVertical: 12, paddingHorizontal: 16, alignSelf: "flex-start", marginVertical: 6 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  link: { fontSize: 16, textDecorationLine: "underline", marginVertical: 4 },
  input: { borderWidth: 1, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12, fontSize: 16, marginVertical: 6 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 6 },
  image: { height: 140, marginVertical: 8 },
  picture: { alignSelf: "flex-start", marginVertical: 8 },
  lines: { marginBottom: 8, padding: 12, borderRadius: 8, backgroundColor: "#f4f4f5" },
  line: { marginBottom: 2 },
  mono: { fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }), fontSize: 14 },
  separator: { height: 1, marginVertical: 10 },
  block: { marginBottom: 4 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 4 },
});
