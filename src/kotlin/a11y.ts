/**
 * How each role the web exposes is said on Android with Jetpack Compose (the View layer, Phase 3). The headless Kotlin rig builds
 * the role names itself, so this table is not used to produce traces; it tells the future View layer what to draw, and a test
 * keeps it complete: any role a recorded spec uses must have a row. Where Compose cannot say the web's role, `differs` is set
 * and `ruling` is the decision, so nobody finds out later.
 */
export type A11yRow = { compose: string; differs?: boolean; ruling?: string };

const direct = (compose: string): A11yRow => ({ compose });
const gap = (compose: string, ruling: string): A11yRow => ({ compose, differs: true, ruling });

export const A11Y_TABLE: Record<string, A11yRow> = {
  button: direct("Role.Button"),
  link: gap("Modifier.semantics { role = Role.Button } with onClickLabel", "Android has no link role; a link is announced as a button and its click label says where it goes. Navigation is native, so the destination comes from the route, not the element."),
  heading: direct("Modifier.semantics { heading() }"),
  text: direct("Text, no role"),
  paragraph: direct("Text, no role"),
  textbox: direct("TextField (EditableText semantics)"),
  spinbutton: gap("TextField with number keyboard and ProgressBarRangeInfo off", "Android has no spin button; a number field is a text field with a number keyboard. Value and name are the same as the web."),
  combobox: direct("ExposedDropdownMenuBox, Role.DropdownList"),
  listbox: direct("Role.DropdownList menu"),
  option: direct("DropdownMenuItem, Role.Button with selected state"),
  checkbox: direct("Role.Checkbox"),
  radio: direct("Role.RadioButton"),
  slider: direct("Slider, ProgressBarRangeInfo"),
  progressbar: direct("LinearProgressIndicator, ProgressBarRangeInfo"),
  img: direct("Image with contentDescription"),
  tab: direct("Role.Tab"),
  tablist: direct("TabRow (collection of tabs)"),
  tabpanel: gap("A plain container", "Android has no tab panel role; the panel is a container shown for the selected tab."),
  dialog: direct("Dialog / AlertDialog (window title is the name)"),
  navigation: gap("A plain container with a paneTitle", "Android has no navigation landmark; native navigation (back stack, bottom bar) replaces the web's nav element."),
  complementary: gap("A plain container", "Landmarks do not exist on Android; the content is kept in the same order and the region is not announced."),
  region: gap("A plain container with a paneTitle", "No landmark role on Android; the name is kept as the pane title."),
  group: direct("Modifier.semantics(mergeDescendants = true)"),
  status: direct("Modifier.semantics { liveRegion = LiveRegionMode.Polite }"),
  list: direct("LazyColumn, CollectionInfo"),
  listitem: direct("Item of LazyColumn, CollectionItemInfo"),
  table: direct("Column of rows with CollectionInfo(rowCount, columnCount)"),
  rowgroup: gap("A plain container", "No rowgroup role on Android; header and body rows are kept in order."),
  row: direct("Row, CollectionItemInfo"),
  columnheader: direct("Text with CollectionItemInfo(isHeading = true)"),
  cell: direct("Text with CollectionItemInfo"),
  term: gap("Text", "No description-list roles on Android; the term and its definition are read in order, as plain text."),
  definition: gap("Text", "See term."),
};
