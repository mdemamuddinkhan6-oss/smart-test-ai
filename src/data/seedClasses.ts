import type { ClassItem } from '../types';

export const STARTER_CLASSES: ClassItem[] = [
  {
    id: 'class-9',
    name: 'Class 9',
    description: 'Foundation Core',
    order: 1,
    visible: true,
    color: 'blue',
    iconKey: 'book',
    isStarter: true,
  },
  {
    id: 'class-10',
    name: 'Class 10',
    description: 'Board Mastery',
    order: 2,
    visible: true,
    color: 'cyan',
    iconKey: 'graduation',
    isStarter: true,
  },
  {
    id: 'class-11',
    name: 'Class 11',
    description: 'Senior Stream Prep',
    order: 3,
    visible: true,
    color: 'indigo',
    iconKey: 'layers',
    isStarter: true,
  },
  {
    id: 'class-12-arts',
    name: 'Class 12 Arts',
    description: 'Humanities & Polity',
    order: 4,
    visible: true,
    color: 'purple',
    iconKey: 'landmark',
    isStarter: true,
  },
  {
    id: 'class-12-science',
    name: 'Class 12 Science',
    description: 'PCM & PCB Focus',
    order: 5,
    visible: true,
    color: 'emerald',
    iconKey: 'atom',
    isStarter: true,
  },
  {
    id: 'class-12-commerce',
    name: 'Class 12 Commerce',
    description: 'Accounts & Economics',
    order: 6,
    visible: true,
    color: 'amber',
    iconKey: 'briefcase',
    isStarter: true,
  },
];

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
