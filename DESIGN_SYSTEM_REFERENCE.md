# 🎨 Design System Quick Reference

## Colors

### Primary Palette
```css
--primary: #007AFF;      /* Apple Blue - primary actions */
--secondary: #5AC8FA;    /* Sky Blue - secondary elements */
--success: #34C759;      /* Apple Green - success states */
--danger: #FF3B30;       /* Apple Red - destructive actions */
--warning: #FF9500;      /* Apple Orange - warnings */
```

### Semantic Colors
```css
--dark: #1C1C1E;         /* Apple Dark background */
--light: #F2F2F7;        /* Apple Light background */
--gray-1: #F5F5F7;       /* Light gray (backgrounds) */
--gray-2: #EBEBF0;       /* Medium-light gray */
--gray-3: #E0E0E5;       /* Medium gray (borders) */
--gray-4: #C7C7CC;       /* Darker gray */

--text-primary: #000;          /* Primary text (light mode) */
--text-secondary: #8E8E93;     /* Secondary text */
--text-tertiary: #A0A0A5;      /* Tertiary text */
--text-light: #C7C7CC;         /* Light text */
```

### Glass Effects
```css
--glass-bg: rgba(255, 255, 255, 0.8);
--glass-border: rgba(255, 255, 255, 0.25);
--glass-shadow: 0 8px 32px rgba(0, 0, 0, 0.12);
```

---

## Spacing Scale (16px Base Unit)

```css
--spacing-xs: 0.5rem;    /* 8px  - small gaps, padding */
--spacing-sm: 1rem;      /* 16px - standard padding */
--spacing-md: 1.5rem;    /* 24px - section margins */
--spacing-lg: 2rem;      /* 32px - large sections */
--spacing-xl: 2.5rem;    /* 40px - hero sections */
```

### Usage Examples
```css
padding: var(--spacing-sm);        /* 16px padding */
margin-bottom: var(--spacing-md);  /* 24px bottom margin */
gap: var(--spacing-sm);            /* 16px gap between items */
```

---

## Border Radius

```css
--radius-sm: 8px;        /* Small: inputs, close buttons */
--radius-md: 12px;       /* Medium: buttons, small cards */
--radius-lg: 16px;       /* Large: cards, panels, modals */
--radius-xl: 20px;       /* Extra large: full modals */
```

### Usage
```css
border-radius: var(--radius-md);   /* Standard buttons */
border-radius: var(--radius-lg);   /* Cards and panels */
border-radius: var(--radius-xl);   /* Large modals */
border-radius: 50%;                /* Circles (controls) */
```

---

## Shadows (Layered Depth)

```css
--shadow-xs: 0 1px 3px rgba(0, 0, 0, 0.06);      /* Subtle */
--shadow-sm: 0 2px 8px rgba(0, 0, 0, 0.08);      /* Light */
--shadow-md: 0 4px 16px rgba(0, 0, 0, 0.12);     /* Medium */
--shadow-lg: 0 8px 32px rgba(0, 0, 0, 0.16);     /* Strong */
--shadow-xl: 0 16px 48px rgba(0, 0, 0, 0.20);    /* Heavy */
```

### Usage
```css
box-shadow: var(--shadow-sm);      /* Default buttons */
box-shadow: var(--shadow-md);      /* On hover */
box-shadow: var(--shadow-lg);      /* Cards, panels */
box-shadow: var(--shadow-xl);      /* Large modals */
```

---

## Typography

### Font Family
```css
font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', sans-serif;
```

### Font Sizes & Weights

| Element | Size | Weight | Letter Spacing |
|---------|------|--------|-----------------|
| h1 | 2.5rem | 700 | -0.02em |
| h2 | 1.875rem | 700 | -0.01em |
| h3 | 1.375rem | 600 | -0.005em |
| body | 1rem | 400 | normal |
| small | 0.875rem | 400 | normal |

### Classes
```css
.text-primary    /* Primary text color */
.text-secondary  /* Secondary text color */
.text-muted      /* Tertiary/disabled text */
.text-center     /* Center alignment */
```

---

## Transitions & Animations

### Timing Functions
```css
--transition-fast: 150ms cubic-bezier(0.4, 0, 0.2, 1);
--transition-base: 250ms cubic-bezier(0.4, 0, 0.2, 1);
--transition-slow: 350ms cubic-bezier(0.4, 0, 0.2, 1);
```

### Built-in Animations
```css
animation: fadeIn var(--transition-base);
animation: slideUp var(--transition-base);
animation: pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite;
animation: spin 0.8s linear infinite;
```

---

## Button Styles

### Primary Button
```html
<button class="btn btn-primary">Action</button>
```
- Background: `var(--primary)` (#007AFF)
- Hover: darker blue + lift effect
- Active: scale(0.96)

### Success Button
```html
<button class="btn btn-success">Confirm</button>
```
- Background: `var(--success)` (#34C759)

### Danger Button
```html
<button class="btn btn-danger">Delete</button>
```
- Background: `var(--danger)` (#FF3B30)

### Large Button (Hero)
```html
<button class="btn btn-lg">Host</button>
```
- Glassmorphic effect
- 2rem padding
- Flex column layout

### Control Button (Circular)
```html
<button class="btn-control">🎤</button>
```
- 60×60px circle
- Glassmorphic
- Perfect for video controls

---

## Glassmorphism Pattern

### Glass Background
```css
.glass {
  background: var(--glass-bg);
  backdrop-filter: blur(20px);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-lg);
}
```

### Applied To
- Modals & overlays
- Control buttons
- Notifications
- Large buttons
- Recording panels

---

## Input Styling

### Text Input Focus
```css
input:focus {
  border-color: var(--primary);
  background: white;
  box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.1);
}
```

### Classes
- `.form-group` - wrapper with proper spacing
- `label` - styled form labels
- `input[type="text"]` - modern input styling

---

## Component Patterns

### Modal
```html
<div class="modal">
  <div class="modal-content">
    <div class="modal-header">
      <h2>Title</h2>
      <button class="btn-close">✕</button>
    </div>
    <!-- Content -->
  </div>
</div>
```

### Notification
```html
<div class="notification success">
  Success message
</div>
```
Classes: `.success`, `.error`, `.warning`

### Status Indicator
```html
<span class="status-indicator connected">
  <span class="dot"></span>
  Connected
</span>
```
Classes: `.connecting`, `.connected`, `.recording`

### Panel
```html
<div class="glass">
  Panel content
</div>
```

---

## Hover & Active States

### Standard Button Hover
```css
.btn:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}

.btn:active {
  transform: scale(0.96);
}
```

### Control Button Hover
```css
.btn-control:hover {
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 255, 255, 0.35);
  box-shadow: var(--shadow-md);
  transform: scale(1.05);
}
```

---

## Dark Mode Override Example

In dark mode, these override:
```css
@media (prefers-color-scheme: dark) {
  :root {
    --text-primary: #F5F5F7;
    --light: #1C1C1E;
    --glass-bg: rgba(28, 28, 30, 0.85);
  }
}
```

---

## Common Component Classes

```css
/* Utilities */
.hidden        /* display: none !important */
.text-center   /* text-align: center */
.text-muted    /* text-secondary color */

/* Screens */
.screen        /* full viewport screen */
.container     /* centered content wrapper */

/* Forms */
.form-group    /* form field wrapper */
.button-group  /* button collection */

/* Modals */
.modal         /* overlay */
.modal-content /* content box */
.modal-header  /* header section */
.btn-close     /* close button */

/* Status */
.status-indicator  /* status badge */
.dot              /* status dot */
.pulse            /* animated pulse */

/* Notifications */
.notification  /* toast notification */
```

---

## Code Examples

### Creating a Custom Component

```html
<div class="glass" style="padding: var(--spacing-md); border-radius: var(--radius-lg);">
  <h3>Title</h3>
  <p class="text-secondary">Description</p>
  <button class="btn btn-primary">Action</button>
</div>
```

### Button with Loading State

```html
<button class="btn btn-primary" id="save-btn">
  Save
</button>

<style>
  .btn.loading {
    opacity: 0.6;
    cursor: not-allowed;
    pointer-events: none;
  }
</style>
```

### Conditional Dark Mode

```css
@media (prefers-color-scheme: dark) {
  .custom-element {
    background: var(--gray-1);
    color: var(--text-primary);
  }
}
```

---

## Best Practices

1. **Always use CSS variables** - never hardcode colors, spacing, shadows
2. **Follow spacing scale** - use `--spacing-*` for all padding/margins
3. **Consistent border radius** - use semantic sizes for different contexts
4. **Proper shadows** - use shadow variables for depth consistency
5. **Dark mode ready** - all colors must work in dark mode
6. **Smooth transitions** - use transition variables, not custom durations
7. **Semantic colors** - use color-semantic tokens (primary, success, danger)
8. **Typography hierarchy** - use h1-h3, don't override size arbitrarily

---

**Last Updated**: 2026-02-02
**Design System**: Apple Design System (iOS/macOS)
**Status**: Production Ready
