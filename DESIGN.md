---
name: Online Judge
description: "A warm editorial design for browsing coding problems and writing solutions."
colors:
  light-background: "#f5f4ee"
  light-surface: "#fdfcf7"
  light-surface-raised: "#ffffff"
  light-muted-surface: "#eeefe8"
  light-text: "#172723"
  light-muted: "#52645c"
  light-line: "#d4dcd2"
  light-accent: "#14634f"
  light-accent-hover: "#0a503e"
  light-on-accent: "#ffffff"
  light-accent-soft: "#ddede3"
  light-danger: "#923a35"
  light-danger-soft: "#f6e5e1"
  light-pending: "#73520c"
  light-pending-soft: "#f5edcf"
  light-editor-background: "#f7f8f3"
  light-editor-text: "#19352b"
  light-editor-muted: "#63716a"
  light-editor-line: "#eaeee5"
  light-editor-selection: "#d5e3d7"
  dark-background: "#151e1b"
  dark-surface: "#1c2824"
  dark-surface-raised: "#23332d"
  dark-muted-surface: "#26362e"
  dark-text: "#edf2e9"
  dark-muted: "#b0c0b5"
  dark-line: "#384943"
  dark-accent: "#9ed8bc"
  dark-accent-hover: "#b7ead0"
  dark-on-accent: "#142922"
  dark-accent-soft: "#294a3c"
  dark-danger: "#ffb7ac"
  dark-danger-soft: "#4b302e"
  dark-pending: "#f5d68c"
  dark-pending-soft: "#473b26"
  dark-editor-background: "#18231f"
  dark-editor-text: "#e4efe6"
  dark-editor-muted: "#96aa9e"
  dark-editor-line: "#24342d"
  dark-editor-selection: "#294438"
typography:
  display:
    fontFamily: 'Georgia, "Times New Roman", serif'
    fontSize: "clamp(3.25rem, 8vw, 6rem)"
    fontWeight: 500
    lineHeight: 1.04
    letterSpacing: "-0.065em"
  headline:
    fontFamily: "Georgia, serif"
    fontSize: "clamp(1.9rem, 4vw, 3.1rem)"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.045em"
  title:
    fontSize: "0.96rem"
    fontWeight: 720
  body:
    fontFamily: 'Inter, "Helvetica Neue", system-ui, sans-serif'
    lineHeight: 1.67
  label:
    fontSize: "0.88rem"
    fontWeight: 670
  code:
    fontFamily: 'SFMono-Regular, Consolas, "Liberation Mono", monospace'
    fontSize: "14px"
    lineHeight: 1.75
rounded:
  small: "6px"
  field: "8px"
  control: "9px"
  list: "12px"
  panel: "13px"
  pill: "999px"
spacing:
  compact: "8px"
  toolbar: "10px"
  panel-gap: "16px"
components:
  button-primary:
    backgroundColor: "{colors.light-accent}"
    textColor: "{colors.light-on-accent}"
    rounded: "{rounded.control}"
    padding: "0 14px"
  button-outline:
    backgroundColor: "{colors.light-surface}"
    textColor: "{colors.light-text}"
    rounded: "{rounded.control}"
    padding: "0 14px"
  language-select:
    backgroundColor: "{colors.light-surface-raised}"
    textColor: "{colors.light-text}"
    rounded: "{rounded.field}"
    padding: "0 10px"
  workspace-panel:
    backgroundColor: "{colors.light-surface}"
    rounded: "{rounded.panel}"
  verdict-pending:
    backgroundColor: "{colors.light-pending-soft}"
    textColor: "{colors.light-pending}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  verdict-success:
    backgroundColor: "{colors.light-accent-soft}"
    textColor: "{colors.light-accent}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  verdict-failure:
    backgroundColor: "{colors.light-danger-soft}"
    textColor: "{colors.light-danger}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
---

# Design System: Online Judge

## Overview

**Creative North Star: "The Editorial Workbench"**

The Editorial Workbench pairs warm, editorial typography with a practical coding layout. Large serif titles orient the reader, while compact controls and a monospaced editor leave room for the task.

Warm paper and deep pine give the two themes distinct character. The interface is quietly layered, with crisp borders separating the catalog, statement, editor, and result.

**Key Characteristics:**

- Serif page titles and compact sans-serif controls.
- Warm paper in light mode and deep pine in dark mode.
- A single green accent for primary actions and focus.

## Colors

- **Primary.** Deep green in light mode and soft mint in dark mode mark primary actions, focus rings, and directional arrows. Use the matching on-accent text color for filled controls.
- **Neutral.** The warm paper and deep pine backdrops sit below subtle panel, muted, and raised surfaces. Primary text carries content, muted text carries supporting labels, and the line color separates adjacent regions.
- **Feedback.** Amber marks queued and judging states, green marks acceptance, and red marks failure. Pair each tone with a written status. Editor background, selection, current line, and gutter colors are scoped to code, with language syntax colors defined in `CodeEditor.tsx`.

The light and dark values correspond to `frontend/src/styles/global.css`. The site follows system preference until the user chooses a theme. The header toggle saves that choice locally. Component tokens above show light defaults; the live components resolve theme variables.

## Typography

- **Display.** Georgia at weight 500 with tight tracking gives the catalog its editorial title. Problem titles use the smaller Georgia headline scale.
- **Interface.** The Inter-first system stack handles navigation, controls, labels, and body copy. Statement text uses 1.67 line height for long passages.
- **Code.** The SFMono-Regular stack is shared by the editor and examples. The editor uses 14 px text at 1.75 line height. Example output uses 0.87 rem at 1.5.

## Layout

The catalog is centered, capped at 900 px, with at least 20 px gutters. Its problem list is a bordered group of full-width rows at least 69 px tall. The header and workspace cap at 1520 px with gutters that scale from 16 to 64 px.

The workspace splits the statement and editor into a 2:3 grid with a 16 px gap. At 760 px and below, a Problem/Code switch shows one panel at a time. At 465 px and below, the header drops its separate navigation link and uses a shorter bar. The editor height scales between 340 and 720 px on desktop and 300 and 580 px in the single-panel layout.

## Elevation & Depth

Tonal layers and one-pixel borders create depth. Panels and cards sit flat at rest. The editor gains an inset accent ring when focused, and catalog rows and outline controls gain a muted surface on hover.

## Shapes

Fields and the brand mark use 8 px corners. Buttons and example blocks use 9 px, the catalog group uses 12 px, and workspace panels use 13 px. Verdict labels use a pill shape with a small circular status dot.

## Components

- **Header and navigation.** A rounded terminal mark leads the brand. The theme toggle and outlined sign-in action sit at the opposite edge.
- **Buttons.** The filled accent button marks submission. Outline buttons handle sign-in, pagination, and retry. Reset draft uses a text button. Standard controls are at least 40 px tall and receive a 2 px accent focus outline with a 4 px offset.
- **Catalog row.** The full row is a link. A small accent arrow shifts on hover, and the focus outline sits inside the clipped list.
- **Statement and examples.** The title and limits lead the statement. Example input and expected output sit in muted blocks with monospaced values and scrollable overflow.
- **Editor.** A native language select and Reset draft action sit above CodeMirror. The submission controls and result appear below it.
- **Result.** A polite live region announces the text verdict alongside its tone. Errors have a separate alert, with an outline retry action when a status check can be retried.
- **Motion.** Press, hover, and state-entry effects run between 160 and 220 ms. Reduced motion disables the fades, transitions, and positional feedback.

## Do's and Don'ts

- Keep page titles serif, controls sans-serif, and code monospace.
- Pair verdict colors with visible labels and polite announcements.
- Use the existing focus ring and respect reduced motion.
- Avoid decorative shadows on panels and cards.
- Avoid using color alone to communicate verdicts.
- Avoid placing editor syntax colors on general interface controls.
