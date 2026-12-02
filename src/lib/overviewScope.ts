import { ACCENT, PURPOSES } from './presentation';
import type { Purpose } from '../types';

const PURPOSE_NAMES: Record<Purpose, string> = { production: 'Production', engineering: 'Engineering', training: 'Training', calibration: 'Calibration' };

/** Overview heading, mixed-purpose banner and Run purpose menu styling. Presentation only, no data. */
export function overviewScope(pick: Record<Purpose, boolean>) {
  const on = PURPOSES.filter(key => pick[key]);
  const onlyProd = on.length === 1 && on[0] === 'production';
  const nonProd = on.filter(key => key !== 'production').map(key => PURPOSE_NAMES[key].toLowerCase());
  const scope = {
    show: !onlyProd,
    heading: onlyProd ? 'Production overview' : (pick.production ? 'Production + ' + nonProd.join(' + ') : on.map(key => PURPOSE_NAMES[key]).join(' + ') + ' runs'),
    title: pick.production ? 'Mixed run purposes.' : 'Non-production runs only.',
    text: pick.production ? 'Numbers include ' + nonProd.join(' and ') + ' runs, so they are not production yield. Good for checking that queries and charts behave.' : 'Use this to try things out on ' + nonProd.join(' and ') + ' data. Nothing here is a production metric.',
    bg: pick.production ? 'var(--info-bg)' : 'var(--warn-bg)', fg: pick.production ? 'var(--info-fg)' : 'var(--warn-fg)',
  };
  const purposes = PURPOSES.map(key => {
    const sel = !!pick[key];
    return {
      value: key, label: PURPOSE_NAMES[key], pressed: sel,
      boxBorder: sel ? ACCENT : 'var(--line)', boxBg: sel ? ACCENT : 'transparent', checkOp: sel ? 1 : 0,
      style: 'display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 11px;border-radius:8px;cursor:pointer;font-size:13.5px;font-weight:' + (sel ? '600;border:1px solid color-mix(in srgb,' + ACCENT + ' 45%,var(--line));background:color-mix(in srgb,' + ACCENT + ' 8%,var(--panel));color:var(--ink)' : '500;border:1px solid var(--line);background:var(--panel);color:var(--ink2)'),
    };
  });
  return { accent: ACCENT, scope, purposes };
}
