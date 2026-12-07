/**
 * Korean helpers from es-hangul, loaded on first use (a separate chunk):
 * automatic romanization for teachers, and reading keys typed on an English
 * keyboard in Korean writing rounds. Other pages never download them.
 */
import { useEffect, useState } from 'react';
import { setKoreanKeyboard } from '../core/script';

export type Romanizer = (term: string) => string | undefined;

let loading: Promise<Romanizer> | null = null;

export function loadRomanizer(): Promise<Romanizer> {
  loading ??= import('../core/script/romanize').then((m) => m.romanizeKorean);
  return loading;
}

/** The romanizer once loaded while `active`; null before that or when off. */
export function useRomanizer(active: boolean): Romanizer | null {
  const [fn, setFn] = useState<Romanizer | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    loadRomanizer().then((r) => live && setFn(() => r));
    return () => {
      live = false;
    };
  }, [active]);
  return active ? fn : null;
}

/** Korean decks are the ones where automatic romanization applies. */
export const romanizable = (targetLang: string) => targetLang.toLowerCase().split('-')[0] === 'ko';

let keyboard: Promise<void> | null = null;

/** Start loading the Korean keyboard reader; typed answers use it once it is there. */
export function loadKoreanKeyboard(): Promise<void> {
  keyboard ??= import('es-hangul')
    .then((m) => setKoreanKeyboard(m.convertQwertyToHangul))
    .catch(() => {
      keyboard = null; // offline: try again next round; answers still work without it
    });
  return keyboard;
}
