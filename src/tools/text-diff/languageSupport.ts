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
import type { Locale } from "../../i18n";
import type { TextDiffLanguage } from "../../types";

export interface LanguageOption {
  value: TextDiffLanguage;
  label: string;
}

const LANGUAGE_DEFINITIONS: Array<{
  value: TextDiffLanguage;
  labelEn: string;
  labelZh: string;
}> = [
  { value: "auto", labelEn: "Auto Detect", labelZh: "自动识别" },
  { value: "plain", labelEn: "Plain Text", labelZh: "纯文本" },
  { value: "json", labelEn: "JSON", labelZh: "JSON" },
  { value: "javascript", labelEn: "JavaScript", labelZh: "JavaScript" },
  { value: "typescript", labelEn: "TypeScript", labelZh: "TypeScript" },
  { value: "python", labelEn: "Python", labelZh: "Python" },
  { value: "markdown", labelEn: "Markdown", labelZh: "Markdown" },
  { value: "html", labelEn: "HTML", labelZh: "HTML" },
  { value: "css", labelEn: "CSS", labelZh: "CSS" },
  { value: "yaml", labelEn: "YAML", labelZh: "YAML" },
  { value: "xml", labelEn: "XML", labelZh: "XML" },
  { value: "sql", labelEn: "SQL", labelZh: "SQL" }
];

export const LANGUAGE_OPTIONS: LanguageOption[] = LANGUAGE_DEFINITIONS.map((item) => ({
  value: item.value,
  label: item.labelEn
}));

/**
 * 按当前语言环境获取语法高亮语言选项列表
 */
export function getLanguageOptions(locale: Locale): LanguageOption[] {
  return LANGUAGE_DEFINITIONS.map((item) => ({
    value: item.value,
    label: locale === "zh-CN" ? item.labelZh : item.labelEn
  }));
}

/**
 * 按当前语言环境获取指定语言的展示名称
 */
export function getLanguageLabel(value: TextDiffLanguage, locale: Locale): string {
  const matched = LANGUAGE_DEFINITIONS.find((item) => item.value === value);
  if (!matched) {
    return locale === "zh-CN" ? "纯文本" : "Plain Text";
  }
  return locale === "zh-CN" ? matched.labelZh : matched.labelEn;
}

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
