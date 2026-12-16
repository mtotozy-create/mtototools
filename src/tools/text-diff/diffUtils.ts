import { Change, presentableDiff } from "@codemirror/merge";
import type { DiffConfig } from "@codemirror/merge";
import { createTwoFilesPatch, diffArrays } from "diff";
import type { TextDiffStats } from "../../types";

export interface DiffCompareFlags {
  ignoreWhitespace: boolean;
  ignoreBlankLines: boolean;
  ignoreCase: boolean;
  ignoreLineEndings: boolean;
}

/** 单个差异块内执行字符级细粒度高亮的最大总字符数，超过则保持行级高亮以保证性能 */
const MAX_INLINE_CHAR_DIFF_LENGTH = 16000;

/**
 * 将字节数格式化为易读的文件体积描述
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 将文本按原始换行符风格还原（仅在关闭忽略换行符且需生成精确补丁时使用）
 */
export function applyLineEnding(text: string, lineEnding: string): string {
  const lfOnly = text.replace(/\r\n/g, "\n");
  if (lineEnding === "CRLF") {
    return lfOnly.replace(/\n/g, "\r\n");
  }
  return lfOnly;
}

/**
 * 将文本拆分为保留末尾换行符的行数组，确保拼接后与原字符串逐字节等价
 */
function splitLinesKeepingNewline(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) {
    lines.push(text.slice(start));
  }
  return lines;
}

/**
 * 计算单行用于相等性判定的规范化键
 */
function normalizeLineForCompare(line: string, flags: DiffCompareFlags): string {
  // 去掉行尾换行符本身，避免最后一行有无尾随换行被误判为整行内容不同
  let value = line.replace(/\r?\n$/, "");
  if (flags.ignoreWhitespace) {
    value = value.replace(/[ \t\r]+/g, "");
  }
  if (flags.ignoreCase) {
    value = value.toLowerCase();
  }
  return value;
}

/**
 * 将字符串映射为规范化字符串并保留「规范化索引 -> 原始字符偏移」映射表，
 * 用于在开启忽略空白 / 忽略大小写时，把行内字符级 diff 精确回映到原始坐标。
 */
function buildNormalizedProjection(
  source: string,
  ignoreWhitespace: boolean,
  ignoreCase: boolean
): { normalized: string; offsetMap: number[] } {
  const chars: string[] = [];
  const offsetMap: number[] = [];

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ignoreWhitespace && (ch === " " || ch === "\t" || ch === "\r")) {
      continue;
    }
    chars.push(ignoreCase ? ch.toLowerCase() : ch);
    offsetMap.push(i);
  }
  offsetMap.push(source.length);

  return {
    normalized: chars.join(""),
    offsetMap
  };
}

/**
 * 在单个已对齐的差异块内部计算字符级细粒度变更，并加上文档基准偏移
 */
function refineBlockChanges(
  sliceA: string,
  sliceB: string,
  baseOffsetA: number,
  baseOffsetB: number,
  flags: DiffCompareFlags
): Change[] {
  if (sliceA.length === 0 || sliceB.length === 0) {
    return [
      new Change(
        baseOffsetA,
        baseOffsetA + sliceA.length,
        baseOffsetB,
        baseOffsetB + sliceB.length
      )
    ];
  }

  // 超大差异块直接保持块级高亮，避免字符级算法耗时过长
  if (sliceA.length + sliceB.length > MAX_INLINE_CHAR_DIFF_LENGTH) {
    return [
      new Change(
        baseOffsetA,
        baseOffsetA + sliceA.length,
        baseOffsetB,
        baseOffsetB + sliceB.length
      )
    ];
  }

  const inlineConfig: DiffConfig = { scanLimit: 2000, timeout: 500 };

  if (!flags.ignoreWhitespace && !flags.ignoreCase) {
    const raw = presentableDiff(sliceA, sliceB, inlineConfig);
    return raw.map(
      (ch) =>
        new Change(
          baseOffsetA + ch.fromA,
          baseOffsetA + ch.toA,
          baseOffsetB + ch.fromB,
          baseOffsetB + ch.toB
        )
    );
  }

  const projA = buildNormalizedProjection(sliceA, flags.ignoreWhitespace, flags.ignoreCase);
  const projB = buildNormalizedProjection(sliceB, flags.ignoreWhitespace, flags.ignoreCase);
  const raw = presentableDiff(projA.normalized, projB.normalized, inlineConfig);
  if (raw.length === 0) {
    return [];
  }

  const mapped: Change[] = [];
  for (const ch of raw) {
    const fromA = baseOffsetA + (projA.offsetMap[ch.fromA] ?? sliceA.length);
    const toA = baseOffsetA + (projA.offsetMap[ch.toA] ?? sliceA.length);
    const fromB = baseOffsetB + (projB.offsetMap[ch.fromB] ?? sliceB.length);
    const toB = baseOffsetB + (projB.offsetMap[ch.toB] ?? sliceB.length);

    const prev = mapped[mapped.length - 1];
    if (prev && fromA <= prev.toA && fromB <= prev.toB) {
      mapped[mapped.length - 1] = new Change(
        prev.fromA,
        Math.max(prev.toA, toA),
        prev.fromB,
        Math.max(prev.toB, toB)
      );
    } else {
      mapped.push(new Change(fromA, toA, fromB, toB));
    }
  }
  return mapped;
}

interface IndexedLine {
  text: string;
  start: number;
  end: number;
  normalized: string;
}

/**
 * 将文本拆分为带精确字节偏移的行数组，并按 flags 决定是否过滤纯空行
 */
function buildIndexedLines(text: string, flags: DiffCompareFlags): IndexedLine[] {
  const rawLines = splitLinesKeepingNewline(text);
  const result: IndexedLine[] = [];
  let offset = 0;

  for (const line of rawLines) {
    const start = offset;
    const end = offset + line.length;
    offset = end;

    if (flags.ignoreBlankLines && line.trim().length === 0) {
      continue;
    }

    result.push({
      text: line,
      start,
      end,
      normalized: normalizeLineForCompare(line, flags)
    });
  }

  return result;
}

/**
 * 两阶段精确 Diff 算法：
 * 1. 先执行行级 Myers Diff（diffArrays），确保所有一致的行 100% 精准对齐，不触发字符级降级误标；
 * 2. 再仅对差异块内部执行字符级细粒度高亮。
 */
function computeLineFirstChanges(
  a: string,
  b: string,
  flags: DiffCompareFlags
): readonly Change[] {
  if (a === b) {
    return [];
  }

  const linesA = buildIndexedLines(a, flags);
  const linesB = buildIndexedLines(b, flags);

  const normLinesA = linesA.map((item) => item.normalized);
  const normLinesB = linesB.map((item) => item.normalized);

  const parts = diffArrays(normLinesA, normLinesB);

  const changes: Change[] = [];
  let idxA = 0;
  let idxB = 0;

  let i = 0;
  while (i < parts.length) {
    const part = parts[i];
    const count = part.count ?? part.value.length;

    if (!part.added && !part.removed) {
      idxA += count;
      idxB += count;
      i += 1;
      continue;
    }

    // 收集连续的 removed / added 段作为一个对齐的差异块
    const startIdxA = idxA;
    const startIdxB = idxB;

    while (i < parts.length && (parts[i].added || parts[i].removed)) {
      const cur = parts[i];
      const curCount = cur.count ?? cur.value.length;
      if (cur.removed) {
        idxA += curCount;
      } else if (cur.added) {
        idxB += curCount;
      }
      i += 1;
    }

    const hasA = idxA > startIdxA;
    const hasB = idxB > startIdxB;

    const blockStartA = hasA
      ? linesA[startIdxA].start
      : startIdxA > 0
        ? linesA[startIdxA - 1].end
        : 0;
    const blockEndA = hasA ? linesA[idxA - 1].end : blockStartA;

    const blockStartB = hasB
      ? linesB[startIdxB].start
      : startIdxB > 0
        ? linesB[startIdxB - 1].end
        : 0;
    const blockEndB = hasB ? linesB[idxB - 1].end : blockStartB;

    const sliceA = a.slice(blockStartA, blockEndA);
    const sliceB = b.slice(blockStartB, blockEndB);
    const refined = refineBlockChanges(sliceA, sliceB, blockStartA, blockStartB, flags);
    for (const ch of refined) {
      changes.push(ch);
    }
  }

  return changes;
}

/**
 * 构造传递给 CodeMirror MergeView / unifiedMergeView 的 diffConfig。
 * 始终使用两阶段行级优先 Diff，彻底避免原生字符级 diff 达到 scanLimit 后降级把一致行标为不一致。
 */
export function buildCodeMirrorDiffConfig(flags: DiffCompareFlags): DiffConfig {
  return {
    override: (a: string, b: string): readonly Change[] =>
      computeLineFirstChanges(a, b, flags)
  };
}

/**
 * 计算左右文本的差异统计（变更块数、新增行数、删除行数、是否完全一致），
 * 与编辑器内部使用同一套行级比较逻辑，保证统计与高亮严格一致。
 */
export function computeTextDiffStats(
  leftText: string,
  rightText: string,
  leftLineEnding: string,
  rightLineEnding: string,
  flags: DiffCompareFlags
): TextDiffStats {
  const preparedLeft = flags.ignoreLineEndings
    ? leftText.replace(/\r\n/g, "\n")
    : applyLineEnding(leftText, leftLineEnding);
  const preparedRight = flags.ignoreLineEndings
    ? rightText.replace(/\r\n/g, "\n")
    : applyLineEnding(rightText, rightLineEnding);

  const linesA = buildIndexedLines(preparedLeft, flags).map((item) => item.normalized);
  const linesB = buildIndexedLines(preparedRight, flags).map((item) => item.normalized);

  const parts = diffArrays(linesA, linesB);

  let addedLines = 0;
  let removedLines = 0;
  let chunkCount = 0;
  let inChangedChunk = false;

  for (const part of parts) {
    const count = part.count ?? part.value.length;
    if (part.added) {
      addedLines += count;
      if (!inChangedChunk) {
        chunkCount += 1;
        inChangedChunk = true;
      }
    } else if (part.removed) {
      removedLines += count;
      if (!inChangedChunk) {
        chunkCount += 1;
        inChangedChunk = true;
      }
    } else {
      inChangedChunk = false;
    }
  }

  return {
    chunkCount,
    addedLines,
    removedLines,
    isIdentical: chunkCount === 0 && addedLines === 0 && removedLines === 0
  };
}

/**
 * 生成标准 Unified Diff (.patch) 文本，供一键复制或分享
 */
export function generateUnifiedPatch(params: {
  leftLabel: string;
  rightLabel: string;
  leftText: string;
  rightText: string;
  leftLineEnding: string;
  rightLineEnding: string;
  flags: DiffCompareFlags;
}): string {
  const leftPrepared = params.flags.ignoreLineEndings
    ? params.leftText.replace(/\r\n/g, "\n")
    : applyLineEnding(params.leftText, params.leftLineEnding);
  const rightPrepared = params.flags.ignoreLineEndings
    ? params.rightText.replace(/\r\n/g, "\n")
    : applyLineEnding(params.rightText, params.rightLineEnding);

  return createTwoFilesPatch(
    params.leftLabel,
    params.rightLabel,
    leftPrepared,
    rightPrepared,
    "",
    "",
    {
      context: 3,
      ignoreWhitespace: params.flags.ignoreWhitespace
    }
  );
}
