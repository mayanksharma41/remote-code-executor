import { basicSetup } from "codemirror";
import { cpp } from "@codemirror/lang-cpp";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useLayoutEffect, useRef } from "react";
import type { Language } from "../api/types";
import type { Theme } from "../hooks/useTheme";

const languageExtension = { CPP: cpp, JAVASCRIPT: javascript, PYTHON: python };
const externalEdit = Annotation.define<boolean>();

function editorTheme(theme: Theme) {
  const dark = theme === "dark";
  return [
    EditorView.theme({
      "&": {
        backgroundColor: "var(--editor-background)",
        color: "var(--editor-text)",
        minHeight: "100%",
      },
      "&.cm-focused": { outline: "none" },
      ".cm-scroller": { fontFamily: "var(--font-mono)", fontSize: "14px", lineHeight: "1.75" },
      ".cm-content": { padding: "18px 0", caretColor: "var(--editor-text)" },
      ".cm-line": { padding: "0 16px 0 8px" },
      ".cm-gutters": {
        backgroundColor: "var(--editor-background)", color: "var(--editor-muted)",
        border: "0", padding: "0 6px",
      },
      ".cm-activeLine": { backgroundColor: "var(--editor-line)" },
      ".cm-activeLineGutter": { backgroundColor: "var(--editor-line)", color: "var(--editor-text)" },
      ".cm-cursor": { borderLeftColor: "var(--editor-text)" },
      "& > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, & ::selection": {
        backgroundColor: "var(--editor-selection)",
      },
    }, { dark }),
    syntaxHighlighting(HighlightStyle.define([
      { tag: [tags.keyword, tags.operatorKeyword], color: dark ? "#e0b5ff" : "#76249d" },
      { tag: [tags.string, tags.special(tags.string), tags.regexp], color: dark ? "#b7dfa0" : "#356225" },
      { tag: [tags.number, tags.bool, tags.atom], color: dark ? "#ffc18d" : "#97480e" },
      { tag: [tags.function(tags.variableName), tags.typeName], color: dark ? "#8bd9e8" : "#145a76" },
      { tag: tags.comment, color: dark ? "#a2b0b1" : "#52636a" },
    ])),
  ];
}

export function CodeEditor({ language, code, theme, onChange }: {
  language: Language;
  code: string;
  theme: Theme;
  onChange: (code: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const themeSlot = useRef(new Compartment());
  const current = useRef({ language, code, theme, onChange });

  useLayoutEffect(() => { current.current = { language, code, theme, onChange }; });

  useLayoutEffect(() => {
    if (!host.current) return;
    const initial = current.current;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial.code,
        extensions: [
          basicSetup, languageExtension[initial.language](),
          themeSlot.current.of(editorTheme(initial.theme)),
          EditorView.contentAttributes.of({ "aria-label": "Solution code", spellcheck: "false" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tr) => tr.annotation(externalEdit))) {
              current.current.onChange(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
  }, []);

  useLayoutEffect(() => {
    view.current?.dispatch({ effects: themeSlot.current.reconfigure(editorTheme(theme)) });
  }, [theme]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === code) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: code },
      annotations: externalEdit.of(true),
    });
  }, [code]);

  return <div className="code-editor" ref={host} />;
}
