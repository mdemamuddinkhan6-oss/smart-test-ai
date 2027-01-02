import type { ClassItem, Question } from '../types';

export const CLASS_GRADIENTS: Record<string, string> = {
  blue: 'from-blue-600 via-indigo-700 to-slate-900',
  cyan: 'from-cyan-500 via-blue-700 to-slate-900',
  indigo: 'from-indigo-600 via-violet-700 to-slate-900',
  purple: 'from-purple-600 via-fuchsia-700 to-slate-900',
  emerald: 'from-emerald-500 via-teal-700 to-slate-900',
  amber: 'from-amber-500 via-orange-600 to-slate-900',
  rose: 'from-rose-500 via-pink-700 to-slate-900',
};

export function normalizeClassKey(value?: string): string {
  return (value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u0900-\u097F]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function doesItemMatchClass(
  item: { className?: string; classId?: string },
  targetClass: Pick<ClassItem, 'id' | 'name'>
): boolean {
  const targetNameKey = normalizeClassKey(targetClass.name);
  const targetIdKey = normalizeClassKey(targetClass.id);

  if (item.classId) {
    const itemIdKey = normalizeClassKey(item.classId);
    if (itemIdKey === targetIdKey || itemIdKey === targetNameKey) return true;
  }
  if (item.className) {
    const itemNameKey = normalizeClassKey(item.className);
    if (itemNameKey === targetNameKey || itemNameKey === targetIdKey) return true;
  }
  return false;
}

/**
 * Picks the best default class:
 * 1. Class with the highest number of questions.
 * 2. If tied (or 0 questions everywhere), prefer "Class 12 Arts" if present.
 * 3. Otherwise first available Firestore class.
 */
export function pickDefaultClassId(classes: ClassItem[], questions: Question[]): string {
  if (classes.length === 0) return '';

  const scored = classes.map((cls) => ({
    cls,
    count: questions.filter((q) => doesItemMatchClass(q, cls)).length,
    isClass12Arts: normalizeClassKey(cls.name) === 'class 12 arts',
  }));

  scored.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.isClass12Arts !== b.isClass12Arts) return a.isClass12Arts ? -1 : 1;
    return (b.cls.createdAt ?? 0) - (a.cls.createdAt ?? 0);
  });

  return scored[0]?.cls.id ?? classes[0].id;
}
