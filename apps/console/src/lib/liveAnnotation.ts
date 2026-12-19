import type { CSSProperties } from 'react';
import {
  storedPageMarkGroups,
  type PageMark,
  type PageMarkRect,
  type ReportAnnotations,
  type StoredPageMarkGroup,
} from '@shared/types';

export interface Size {
  width: number;
  height: number;
}

/** Live annotation passes keyed by the id of their screenshot file */
export function pageMarkGroupsByFile(
  annotations: ReportAnnotations | null | undefined
): Map<string, StoredPageMarkGroup> {
  const groups = new Map<string, StoredPageMarkGroup>();
  for (const group of storedPageMarkGroups(annotations)) groups.set(group.fileId, group);
  return groups;
}

export function formatMarkCount(count: number): string {
  return `${count} ${count === 1 ? 'mark' : 'marks'}`;
}

export function sortMarks(marks: PageMark[]): PageMark[] {
  return [...marks].sort((a, b) => a.number - b.number);
}

/** Largest first, so smaller marks render on top and keep their hover target */
export function marksByDescendingArea(marks: PageMark[]): PageMark[] {
  const area = (mark: PageMark) => mark.rect.width * mark.rect.height;
  return [...marks].sort((a, b) => area(b) - area(a) || a.number - b.number);
}

/**
 * The largest size with the aspect ratio of `natural` that fits inside `container`, which is
 * where an `object-contain` image actually renders.
 */
export function fitContain(container: Size, natural: Size): Size | null {
  if (container.width <= 0 || container.height <= 0) return null;
  if (natural.width <= 0 || natural.height <= 0) return null;
  const scale = Math.min(container.width / natural.width, container.height / natural.height);
  return { width: natural.width * scale, height: natural.height * scale };
}

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

/** Positions a normalized `0..1` rect inside a container that has the image's exact size */
export function markRectStyle(rect: PageMarkRect): CSSProperties {
  const x = clamp(rect.x);
  const y = clamp(rect.y);
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${Math.min(clamp(rect.width), 1 - x) * 100}%`,
    height: `${Math.min(clamp(rect.height), 1 - y) * 100}%`,
  };
}
