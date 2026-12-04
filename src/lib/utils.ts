/**
 * shadcn/ui class helper (standard from the shadcn docs): merges conditional
 * class lists and resolves Tailwind class conflicts so wrapper classes can
 * override primitive defaults (last one wins).
 */
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
