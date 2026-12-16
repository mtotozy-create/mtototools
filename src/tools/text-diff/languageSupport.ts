import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import type { Extension } from "@codemirror/state";
import type { TextDiffLanguage } from "../../types";

export interface LanguageOption {
  value: TextDiffLanguage;
  label: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { value: "auto", label: "自动识别" },
  { value: "plain", label: "纯文本" },
  { value: "json", label: "JSON" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "python", label: "Python" },
  { value: "markdown", label: "Markdown" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "yaml", label: "YAML" },
  { value: "xml", label: "XML" },
  { value: "sql", label: "SQL" }
];

const EXTENSION_LANGUAGE_MAP: Record<string, Exclude<TextDiffLanguage, "auto">> = {
  json: "json",
  jsonc: "json",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  py: "python",
  pyw: "python",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  html: "html",
  htm: "html",
  css: "css",
  scss: "css",
  less: "css",
  yml: "yaml",
  yaml: "yaml",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  sql: "sql"
};

/**
 * 根据文件扩展名推断语言类型，未匹配时回退为纯文本
 */
export function detectLanguageByExtension(
  extension?: string | null
): Exclude<TextDiffLanguage, "auto"> {
  if (!extension) {
    return "plain";
  }
  const normalized = extension.replace(/^\./, "").trim().toLowerCase();
  return EXTENSION_LANGUAGE_MAP[normalized] ?? "plain";
}

/**
 * 解析当前生效的语法高亮语言（当处于 auto 模式时优先取左侧扩展名，其次右侧）
 */
export function resolveEffectiveLanguage(
  selected: TextDiffLanguage,
  leftExt?: string | null,
  rightExt?: string | null
): Exclude<TextDiffLanguage, "auto"> {
  if (selected !== "auto") {
    return selected;
  }
  const fromLeft = detectLanguageByExtension(leftExt);
  if (fromLeft !== "plain") {
    return fromLeft;
  }
  return detectLanguageByExtension(rightExt);
}

/**
 * 获取指定语言对应的 CodeMirror 6 语法高亮扩展
 */
export function getLanguageExtension(
  lang: Exclude<TextDiffLanguage, "auto">
): Extension[] {
  switch (lang) {
    case "json":
      return [json()];
    case "javascript":
      return [javascript({ jsx: true })];
    case "typescript":
      return [javascript({ jsx: true, typescript: true })];
    case "python":
      return [python()];
    case "markdown":
      return [markdown()];
    case "html":
      return [html()];
    case "css":
      return [css()];
    case "yaml":
      return [yaml()];
    case "xml":
      return [xml()];
    case "sql":
      return [sql()];
    case "plain":
    default:
      return [];
  }
}
