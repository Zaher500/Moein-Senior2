---
name: "Moein | معين — Academic Notebook Design System"
description: "Editorial, warm, focused RTL Arabic study workspace inspired by a calm modern study desk."
---

## Overview

**Moein | معين** is an AI study assistant for university students. The interface embodies **"a calm modern study desk"** — editorial, warm, focused, and grounded like a premium academic notebook. Every surface prioritizes clarity, long-form reading comfort, and quiet confidence without visual noise.

- **Directionality:** Fully right-to-left (`dir="rtl"`, `lang="ar"`). Layouts, navigation, progress bars, charts, and directional icons are mirrored for Arabic reading flow.
- **Style:** Minimalist editorial paper with crisp 1px borders, generous whitespace, strong typographic hierarchy, and restrained saffron highlights.

## Colors

The palette pairs warm archival paper (`#F6F3EC`) and crisp white surfaces (`#FFFFFF`) with deep ink green (`#14322B`) for primary structure and actions. Saffron (`#E0A22B`) is used sparingly for key highlights, active indicators, and high-priority moments.

```yaml
colors:
  background: "#F6F3EC"
  on-background: "#1C1C18"
  surface: "#FFFFFF"
  on-surface: "#1C1C18"
  on-surface-variant: "#5F5E59"
  surface-container-low: "#FAF8F4"
  surface-container: "#F3F0E9"
  surface-container-high: "#EBE6DC"
  outline: "#787771"
  outline-variant: "#E4DED2"
  primary: "#14322B"
  on-primary: "#FFFFFF"
  primary-container: "#E4EFEA"
  on-primary-container: "#14322B"
  accent: "#E0A22B"
  on-accent: "#281900"
  accent-container: "#FFEEDA"
  on-accent-container: "#432C00"
  success: "#2F7D5B"
  on-success: "#FFFFFF"
  success-container: "#E5F2EC"
  on-success-container: "#164631"
  warning: "#C9822B"
  on-warning: "#281900"
  warning-container: "#FDF1E2"
  on-warning-container: "#5C3809"
  error: "#B4442F"
  on-error: "#FFFFFF"
  error-container: "#FCEBE8"
  on-error-container: "#691E11"
```

## Typography

Headings use **Readex Pro** (bold, authoritative, geometric Arabic clarity) paired with **IBM Plex Sans Arabic** for all body copy, navigation, tables, and form controls. Numeric metrics, timers, scores, and citation numbers use `tabular-nums`. Icons use **Material Symbols Outlined** rendered with a thin stroke (`wght: 300`).

```yaml
typography:
  display-lg:
    fontFamily: "Readex Pro"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 46px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Readex Pro"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Readex Pro"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Readex Pro"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: 0px
  headline-sm:
    fontFamily: "Readex Pro"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: 0px
  title-md:
    fontFamily: "Readex Pro"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: 0px
  body-md:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-sm:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  label-sm:
    fontFamily: "IBM Plex Sans Arabic"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "IBM Plex Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop-first (`1440px`) responsive down to tablet (`768px`–`1024px`). Logged-in screens use a persistent right-hand RTL sidebar (`256px` wide on desktop, collapsible drawer on tablet) paired with a clean top header and a spacious main reading/workspace area. Built strictly on an `8px` grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 32px
```

## Elevation & Depth

Surfaces rely on **tonal paper layering and crisp 1px borders** (`#E4DED2`) rather than drop shadows. Dialogs, popovers, and toasts may use a minimal, dry ink shadow (`0 4px 16px rgba(20, 50, 43, 0.08)`), while cards, sidebars, and headers remain flat.

## Shapes

Consistent `10px` radius for cards, inputs, buttons, and dialogs, with `6px` for compact badges and citation chips, and `9999px` for status pills and avatars.

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 10px
  lg: 14px
  xl: 18px
  full: 9999px
```

## Motion & Micro-interaction

Quiet, immediate, paper-like transitions. Interactive controls respond in `120ms`; dialogs and drawers enter smoothly in `220ms`.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Calm, scholarly, encouraging, and direct. Written in clear Modern Standard Arabic suitable for university students.
- **Terminology:** Always use «المقررات» / «موادي» for courses, «محاضرة» for lecture, «اختبار» for quiz/exam, «تقدّمي» for progress, «معين» for the assistant.
- **Do's and Don'ts:**
  - **Do:** Set `dir="rtl"` and `lang="ar"` on `<html>`.
  - **Do:** Use `tabular-nums` for all numbers, percentages, timers, and citation indices `[1]`.
  - **Do:** Keep generous whitespace and editorial margins.
  - **Don't:** Use purple or blue gradients, glassmorphism (`backdrop-blur`), glowing orbs, sparkle/robot icons, or generic SaaS 3-column icon-title-description grids.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Modal** → `@components/modal.html` — `modal-standard`, `modal-alert`, `modal-drawer`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Toast** → `@components/toast.html` — `toast-success`
