import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { en } from "./en";
import type { TranslationDict } from "./en";
import { zhCN } from "./zh-CN";

export type Locale = "en" | "zh-CN";

const LOCALE_STORAGE_KEY = "mtototools.locale";

const DICTIONARIES: Record<Locale, TranslationDict> = {
  en,
  "zh-CN": zhCN
};

/**
 * 读取本地持久化的语言设置，未设置或无效时默认返回英文
 */
function readInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "en" || saved === "zh-CN") {
      return saved;
    }
  } catch {
    // 忽略本地存储读取异常
  }
  return "en";
}

/**
 * 简单占位符插值工具：将 `{key}` 替换为对应参数值
 */
export function formatMessage(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    return key in params ? String(params[key]) : match;
  });
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  dict: TranslationDict;
  /** 快捷双语文本辅助，适合未抽离到全局字典的页面级文案 */
  pick: (enText: string, zhText: string) => string;
  format: typeof formatMessage;
}

const I18nContext = createContext<I18nContextValue | null>(null);

interface I18nProviderProps {
  children: ReactNode;
}

/**
 * 全局国际化上下文提供者，默认语言为英文
 */
export function I18nProvider({ children }: I18nProviderProps) {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // 忽略本地存储写入异常
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => {
    const dict = DICTIONARIES[locale];
    return {
      locale,
      setLocale,
      dict,
      pick: (enText: string, zhText: string) => (locale === "zh-CN" ? zhText : enText),
      format: formatMessage
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * 获取当前语言、切换方法与翻译字典
 */
export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within I18nProvider");
  }
  return ctx;
}
