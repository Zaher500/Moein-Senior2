// In this chunk and not in iconPaths.ts, which every student downloads. Same grid and style (Material Symbols
// Outlined, Apache License 2.0; the person and the shield are redrawn with our 60-unit strokes).
const PATHS = {
  students: 'M480-120 200-272v-240L40-600l440-240 440 240v320h-80v-276l-80 44v240L480-120Zm0-332 274-148-274-148-274 148 274 148Zm0 241 200-108v-151L480-360 280-470v151l200 108Z',
  admins: 'M480-90q-135-34-222-154t-87-269v-236l309-116 309 116v236q0 149-87 269T480-90Zm0-62q107-34 178-137t71-224v-194l-249-94-249 94v194q0 121 71 224t178 137Z',
  logs: 'M280-610v-60h560v60H280Zm0 160v-60h560v60H280Zm0 160v-60h560v60H280ZM125-605v-70h70v70h-70Zm0 160v-70h70v70h-70Zm0 160v-70h70v70h-70Z',
  account:
    'M480-490q-62 0-106-44t-44-106q0-62 44-106t106-44q62 0 106 44t44 106q0 62-44 106t-106 44ZM170-170v-94q0-32 17-59t46-41q61-30 123-45t124-15q62 0 124 15t123 45q29 14 46 41t17 59v94H170Zm60-60h500v-34q0-14-8-26t-23-20q-54-26-109-39t-110-13q-55 0-110 13t-109 39q-15 8-23 20t-8 26v34Zm250-320q37 0 64-27t27-63q0-37-27-64t-64-27q-37 0-64 27t-27 64q0 36 27 63t64 27Z',
};

export const AdminIcon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 -960 960 960" width={20} height={20} fill="currentColor" aria-hidden="true" className="shrink-0">
    <path d={PATHS[name]} />
  </svg>
);
